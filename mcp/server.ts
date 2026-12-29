// Tidysmith MCP server: lets an AI assistant clean a table step by step.
// The assistant profiles the data, previews a step, adds it, and checks the rows.
// Steps are recorded in the project the user has open, so every change is visible
// in the app and can be undone or edited by hand. The original file is never changed.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readFileSync, statSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, extname, basename, dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { APP_VERSION, FILTER_TESTS, STEP_OPS, UserError, cellText, emptyProject, findColumn, makeStep, sourceTable, type Cell, type Project, type Step, type Table } from '../core/model.ts';
import { applyRecipe, applyStep, completeStep } from '../core/steps.ts';
import { guessKey } from '../core/join.ts';
import { stepTitle, recipeMarkdown } from '../core/describe.ts';
import { profileColumn, profileTable } from '../core/profile.ts';
import { findClusters } from '../core/cluster.ts';
import { toDelimited } from '../core/csv.ts';
import { Store } from '../app/store.ts';
import { DATA_EXT, readOther, readSource, sourceFromColumns } from '../app/importer.ts';
import { readXlsx, writeXlsx, xlsxSheetNames } from '../app/xlsx.ts';
import { exampleProject } from '../app/example.ts';
import { parseRecipe } from '../app/server.ts';

const MAX_FILE = 200 * 1024 * 1024;

/** Parameters of each step, for the add_step description. */
export const STEP_HELP = `Steps (give "op" plus its fields; "columns": [] or omitted means all columns):
- trim {columns, collapse=true}: remove leading/trailing spaces; collapse runs of spaces
- case {columns, mode: lower|upper|title|sentence}
- replace {columns, find, replace="", regex=false, matchCase=true, wholeCell=false}
- missing {columns, tokens=[NA, N/A, null, -, ?, 无, …]}: these values (and blanks) become empty
- to_number {columns, decimal: auto|.|, , percent: number|fraction ("12%" → 12 or 0.12), stripUnits=true ("3.5 kg" → 3.5), invalid: keep|empty}. Understands "1,234.5", "1.234,5", "$3", "(45)", "1.2k", "1.2万".
- to_date {columns, order: auto|YMD|DMY|MDY, time=true, excelSerial=false, invalid: keep|empty}: any common written date → YYYY-MM-DD
- to_text {columns}
- fill {columns, mode: value|down|up, value}: fill empty cells
- map_values {column, mapping: [{from: [values…], to: value}], similar=true}: unify spellings (use find_clusters); with similar, other spellings differing only in case, spaces or punctuation are changed too
- set_cell {column, row, value}: row = original row number (0-based "row" field from get_rows)
- drop_empty_rows {}
- dedupe {columns (key; [] = whole row), keep: first|last, ignoreCase=false}
- filter {column, test: ${FILTER_TESTS.join('|')}, value, action: keep|remove}
- sort {column, descending=false}
- split {column, separator, regex=false, maxParts=10, names=[], keepOriginal=false}
- merge {columns (2+), separator=" ", name, keepOriginal=false, skipEmpty=true}
- join {path, sheet?, on: [{here, there}], kind: left|both|all (default left), take: [columns; omitted = all], many: first|all, match: loose|exact}: look up columns in a second file by one or more key columns ("here" in this table, "there" in the file; omit "on" to use the best guess). left keeps every row; both keeps rows found in both; all also adds rows found only there. Read the warnings: rows without a match and keys that occur twice
- append {path, sheet?, newColumns=true, sourceColumn=""}: add the rows of a second file underneath, columns matched by name; sourceColumn names a new column with the file each row comes from
- rename {column, to}
- delete_columns {columns}
- move_column {column, to (0-based position)}
- header_row {row}: use a data row (0-based, as in get_rows positions) as the column names and drop the rows above it; the names are remembered, so a reused recipe finds the right row (or does nothing if the file already has them)
Every step may have a "note" (why it was done), shown in the methods write-up.`;

export function createMcpServer(store: Store): McpServer {
  const server = new McpServer(
    { name: 'tidysmith', version: APP_VERSION },
    {
      instructions:
        'Tidysmith cleans tables (CSV, TSV, Excel) with recorded steps the user can see, undo and reuse. The original data is never changed: each step is replayed on it. Flow: create_project with a file path (or list_projects to use an open one) → profile to see column types and issues (each issue suggests a step) → get_rows to look at the data → preview_step to check what a step would change → add_step → repeat → export (CSV/Excel) and, if useful, export the recipe or methods text. Use find_clusters to unify spellings of the same value. Columns are referred to by name. Ask the user before removing many rows.',
    },
  );
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });
  const fail = (e: unknown) => ({
    isError: true,
    content: [{ type: 'text' as const, text: e instanceof UserError ? (e.message === 'Project not found.' ? 'Project not found. Call list_projects to see project ids.' : e.message) : `Unexpected error: ${(e as Error)?.message ?? e}` }],
  });
  const wrap =
    <A,>(fn: (a: A) => Promise<unknown> | unknown) =>
    async (a: A) => {
      try {
        return ok(await fn(a));
      } catch (e) {
        return fail(e);
      }
    };
  const exportRoot = () => process.env.TIDYSMITH_EXPORT_DIR || join(homedir(), 'Downloads');

  const absPath = (path: string) => {
    if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2));
    if (!isAbsolute(path)) throw new UserError(`Give an absolute path (for example /Users/me/data/${basename(path)}); "${path}" is relative.`);
    return resolve(path);
  };
  const readFile = (path: string) => {
    const file = absPath(path);
    let st;
    try {
      st = statSync(file);
    } catch {
      throw new UserError(`File not found: ${file}`);
    }
    if (!st.isFile()) throw new UserError(`Not a file: ${file}`);
    if (st.size > MAX_FILE) throw new UserError('The file is larger than 200 MB.');
    const ext = extname(file).toLowerCase();
    if (!DATA_EXT.includes(ext)) throw new UserError(`Unsupported file type "${ext}". Use ${DATA_EXT.join(', ')}.`);
    return { file, buf: readFileSync(file) };
  };

  /** The cleaned table, and the per-step reports. */
  const result = (p: Project, upTo?: number) => applyRecipe(sourceTable(p.source), p.steps, upTo ?? p.steps.length);
  const needData = (p: Project) => {
    if (!p.source) throw new UserError('This project has no data yet. Use import_data with a file path.');
  };

  const shape = (t: Table) => ({ rows: t.src.length, columns: t.columns.map((c) => c.name) });

  const stepsOutline = (p: Project) => {
    const r = result(p);
    return p.steps.map((s, i) => {
      const rep = r.reports[i];
      return {
        index: i + 1,
        id: s.id,
        step: stepTitle(s, 'en'),
        ...(rep ? { changed: rep.changed, rows_removed: rep.removed || undefined, rows_added: rep.added || undefined, warnings: rep.warnings.length ? rep.warnings.map((w) => w.en) : undefined } : {}),
        ...(r.failed?.index === i ? { error: r.failed.en } : {}),
        ...(r.failed && i > r.failed.index ? { skipped: true } : {}),
      };
    });
  };

  const outline = (id: string, p: Project) => {
    const r = result(p);
    return {
      id,
      name: p.name,
      original: p.source ? { file: p.source.name, sheet: p.source.sheet || undefined, encoding: p.source.encoding, rows: p.source.rows.length, columns: p.source.columns.length } : null,
      current: shape(r.table),
      steps: stepsOutline(p),
      ...(r.failed ? { error: `Step ${r.failed.index + 1} fails: ${r.failed.en.replace(/\.$/, '')}. Later steps are not applied; fix or remove it.` } : {}),
    };
  };

  const pid = z.string().describe('Project id');
  const stepInput = z.record(z.string(), z.any()).describe('A step: {"op": …, …fields}. See add_step for the list.');

  // Turn loose input into a checked step, with friendly errors for common slips
  const toStep = (raw: Record<string, unknown>, p?: Project, t?: Table): Step => {
    const op = String(raw.op ?? '');
    if (!(STEP_OPS as readonly string[]).includes(op)) throw new UserError(`Unknown step "${op}". Steps: ${STEP_OPS.join(', ')}.`);
    const { id: _id, ...rest } = raw;
    // A single column given as "column" for a step that takes "columns"
    if (typeof rest.column === 'string' && rest.columns === undefined && ['trim', 'case', 'replace', 'missing', 'to_number', 'to_date', 'to_text', 'fill', 'dedupe', 'delete_columns'].includes(op)) {
      rest.columns = [rest.column];
      delete rest.column;
    }
    if ((op === 'join' || op === 'append') && rest.other === undefined) {
      if (typeof rest.path !== 'string') throw new UserError(`"${op}" needs "path": the absolute path of the second file (.csv, .tsv, .txt or .xlsx).`);
      const { file, buf } = readFile(rest.path);
      const other = readOther(basename(file), buf, { sheet: typeof rest.sheet === 'string' ? rest.sheet : undefined, delimiter: typeof rest.delimiter === 'string' ? rest.delimiter : undefined, header: rest.header !== false });
      rest.other = other;
      for (const k of ['path', 'sheet', 'delimiter', 'header']) delete rest[k];
      if (op === 'append' && !rest.hereName) rest.hereName = p?.source?.name ?? '';
      if (op === 'join' && rest.on === undefined && t) {
        const g = guessKey(t, other);
        if (!g) throw new UserError(`No column of this table matches one in "${other.name}". Give "on". Its columns: ${other.columns.join(', ')}.`);
        rest.on = [g];
      }
    }
    return makeStep(rest);
  };

  /** Check the columns a step names exist at that point, so mistakes fail early. */
  const checkColumns = (t: Table, s: Step) => {
    const names: string[] = [];
    if ('columns' in s && Array.isArray(s.columns)) names.push(...s.columns);
    if ('column' in s && typeof s.column === 'string') names.push(s.column);
    for (const n of names) findColumn(t, n);
  };

  const preview = (t: Table, s: Step) => {
    checkColumns(t, s);
    const r = applyStep(t, s);
    return {
      step: stepTitle(s, 'en'),
      cells_changed: r.report.changed,
      rows_removed: r.report.removed,
      rows_added: r.report.added || undefined,
      columns_added: r.report.columnsDelta > 0 ? r.report.columnsDelta : undefined,
      columns_removed: r.report.columnsDelta < 0 ? -r.report.columnsDelta : undefined,
      examples: r.report.samples.map((x) => `${x.column}: ${JSON.stringify(x.before)} → ${JSON.stringify(x.after)}`),
      warnings: r.report.warnings.map((w) => w.en),
      after: shape(r.table),
    };
  };

  // ---------- Tools ----------

  server.registerTool(
    'list_projects',
    { title: 'List projects', description: 'Tidysmith projects, most recently changed first, with their data file, size and number of steps.', inputSchema: {}, annotations: { readOnlyHint: true } },
    wrap(() => store.list().map((p) => ({ id: p.id, name: p.name, file: p.source, rows: p.rows, columns: p.columns, steps: p.steps, modified: new Date(p.modified).toISOString() }))),
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create project',
      description: 'Create a project from a data file (CSV, TSV, text or Excel .xlsx; absolute path), from inline columns, or the example (a messy survey export). The file itself is never changed.',
      inputSchema: {
        name: z.string().max(200).optional().describe('Project name (default: the file name)'),
        path: z.string().optional().describe('Absolute path to the data file'),
        sheet: z.string().optional().describe('Excel: sheet name (default: the first sheet)'),
        delimiter: z.string().max(5).optional().describe('Text files: delimiter; detected when omitted'),
        header: z.boolean().optional().describe('First row holds the column names (default true)'),
        columns: z.array(z.object({ name: z.string(), values: z.array(z.union([z.string(), z.number(), z.null()])) })).max(500).optional().describe('Inline data instead of a file'),
        example: z.boolean().optional(),
      },
    },
    wrap((a: { name?: string; path?: string; sheet?: string; delimiter?: string; header?: boolean; columns?: { name: string; values: Cell[] }[]; example?: boolean }) => {
      let p: Project;
      if (a.example) p = exampleProject('en');
      else {
        p = emptyProject(a.name || 'Untitled');
        if (a.path) {
          const { file, buf } = readFile(a.path);
          p.source = readSource(basename(file), buf, { sheet: a.sheet, delimiter: a.delimiter, header: a.header });
          if (!a.name) p.name = basename(file).replace(/\.[^.]+$/, '');
        } else if (a.columns) p.source = sourceFromColumns(a.name || 'data', a.columns);
      }
      if (a.name) p.name = a.name;
      const id = store.create(p);
      return { ...outline(id, p), next: p.source ? 'Call profile to see column types and suggested fixes.' : 'Call import_data to add a data file.' };
    }),
  );

  server.registerTool(
    'import_data',
    {
      title: 'Import data',
      description: 'Load a data file into a project as its original data (replacing any earlier data). By default the existing steps are kept and replayed on the new file: this is how a saved cleaning recipe is reused on next month\'s file.',
      inputSchema: {
        project_id: pid,
        path: z.string().describe('Absolute path to a .csv, .tsv, .txt or .xlsx file'),
        sheet: z.string().optional(),
        delimiter: z.string().max(5).optional(),
        header: z.boolean().optional(),
        keep_steps: z.boolean().optional().describe('Default true'),
      },
    },
    wrap((a: { project_id: string; path: string; sheet?: string; delimiter?: string; header?: boolean; keep_steps?: boolean }) => {
      const { file, buf } = readFile(a.path);
      const p = store.read(a.project_id);
      const source = readSource(basename(file), buf, { sheet: a.sheet, delimiter: a.delimiter, header: a.header });
      const next: Project = { ...p, source, steps: a.keep_steps === false ? [] : p.steps };
      store.write(a.project_id, next);
      const extra = extname(file).toLowerCase().startsWith('.xls') ? { sheets: xlsxSheetNames(buf), sheet: source.sheet } : { encoding: source.encoding, delimiter: source.delimiter === '\t' ? 'tab' : source.delimiter };
      return { ...outline(a.project_id, next), ...extra };
    }),
  );

  server.registerTool(
    'get_project',
    { title: 'Get project', description: 'The project: original file, current columns and row count, and every step with what it changed (and any warnings or errors).', inputSchema: { project_id: pid }, annotations: { readOnlyHint: true } },
    wrap(({ project_id }: { project_id: string }) => outline(project_id, store.read(project_id))),
  );

  server.registerTool(
    'profile',
    {
      title: 'Profile columns',
      description:
        'For each column of the current (cleaned so far) table: kind of values, empty and distinct counts, most common values, numeric summary, and issues found (extra spaces, numbers or dates stored as text, "missing" words like N/A, spellings that differ only in case, values far outside the rest), each with a suggested step. Also empty and duplicate rows.',
      inputSchema: { project_id: pid, columns: z.array(z.string()).optional().describe('Only these columns'), top: z.number().int().min(1).max(50).optional().describe('Most common values to list (default 5)') },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, columns, top }: { project_id: string; columns?: string[]; top?: number }) => {
      const p = store.read(project_id);
      needData(p);
      const t = result(p).table;
      const idx = columns?.length ? columns.map((c) => findColumn(t, c)) : t.columns.map((_, i) => i);
      const tp = profileTable(t);
      return {
        table: { ...tp, ...(tp.headerRow !== null ? { note: `Row ${tp.headerRow} (0-based) looks like the real column names; the file starts with a title or notes.`, suggested_step: { op: 'header_row', row: tp.headerRow } } : {}) },
        columns: idx.map((i) => {
          const c = profileColumn(t, i, top ?? 5);
          return {
            name: c.name,
            type: c.type,
            empty: c.empty,
            distinct: c.distinct,
            kinds: c.counts,
            top: c.top.map((x) => `${x.value} (${x.count})`),
            ...(c.numeric ? { numeric: Object.fromEntries(Object.entries(c.numeric).map(([k, v]) => [k, Number(v.toPrecision(6))])) } : {}),
            issues: c.issues.map((x) => ({ issue: x.en, examples: x.examples.length ? x.examples : undefined, suggested_step: x.fix ? (x.fix.op === 'cluster' ? `find_clusters on "${c.name}"` : { ...x.fix, columns: [c.name] }) : undefined })),
          };
        }),
      };
    }),
  );

  server.registerTool(
    'get_rows',
    {
      title: 'Get rows',
      description: 'Rows of the current table as tab-separated text. "row" is the row\'s number in the original data (0-based, counting the lines after the header line), used by set_cell; it does not change when rows above are removed or sorted. Optionally only rows matching a condition, or the table as it was after an earlier step.',
      inputSchema: {
        project_id: pid,
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(500).optional().describe('Default 30'),
        columns: z.array(z.string()).optional(),
        where: z.object({ column: z.string(), test: z.enum(FILTER_TESTS), value: z.string().optional() }).optional(),
        after_step: z.number().int().min(0).optional().describe('Show the table after this many steps (0 = original data)'),
      },
      annotations: { readOnlyHint: true },
    },
    wrap((a: { project_id: string; offset?: number; limit?: number; columns?: string[]; where?: { column: string; test: (typeof FILTER_TESTS)[number]; value?: string }; after_step?: number }) => {
      const p = store.read(a.project_id);
      needData(p);
      let t = result(p, a.after_step).table;
      let matched: number | undefined;
      if (a.where) {
        t = applyStep(t, makeStep({ op: 'filter', column: a.where.column, test: a.where.test, value: a.where.value ?? '', action: 'keep' })).table;
        matched = t.src.length;
      }
      const idx = a.columns?.length ? a.columns.map((c) => findColumn(t, c)) : t.columns.map((_, i) => i);
      const off = a.offset ?? 0;
      const lim = a.limit ?? 30;
      // Text that would be ambiguous in a tab-separated line (edge spaces, tabs, newlines, quotes) is shown as a JSON string
      const esc = (v: Cell) => (v === null ? '' : typeof v === 'number' ? cellText(v) : /[\t\n\r"\\]|^\s|\s$/.test(v) ? JSON.stringify(v) : v);
      const lines = [['row', ...idx.map((i) => t.columns[i].name)].join('\t')];
      for (let r = off; r < Math.min(t.src.length, off + lim); r++) lines.push([String(t.src[r]), ...idx.map((i) => esc(t.columns[i].values[r]))].join('\t'));
      const head = `${t.src.length} rows${matched !== undefined ? ' match' : ''}; showing ${Math.min(lim, Math.max(0, t.src.length - off))} from ${off}. Text with spaces at the ends is shown in quotes; numbers are numbers, other values are text.`;
      return `${head}\n${lines.join('\n')}`;
    }),
  );

  server.registerTool(
    'preview_step',
    {
      title: 'Preview step',
      description: `What a step would change, without saving it: cells changed, rows removed, examples (before → after) and warnings.\n\n${STEP_HELP}`,
      inputSchema: { project_id: pid, step: stepInput },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, step }: { project_id: string; step: Record<string, unknown> }) => {
      const p = store.read(project_id);
      needData(p);
      const t = result(p).table;
      return preview(t, completeStep(t, toStep(step, p, t)));
    }),
  );

  server.registerTool(
    'add_step',
    {
      title: 'Add step',
      description: `Add a cleaning step at the end (or at a position) and apply it. The user sees it in the step list and can undo it. Returns what it changed.\n\n${STEP_HELP}`,
      inputSchema: { project_id: pid, step: stepInput, position: z.number().int().min(1).optional().describe('1-based position in the step list; default: at the end') },
    },
    wrap(({ project_id, step, position }: { project_id: string; step: Record<string, unknown>; position?: number }) => {
      const p = store.read(project_id);
      needData(p);
      const at = position ? Math.min(position - 1, p.steps.length) : p.steps.length;
      const before = result(p, at);
      if (before.failed) throw new UserError(`Step ${before.failed.index + 1} fails (${before.failed.en.replace(/\.$/, '')}); fix or remove it first.`);
      const s = completeStep(before.table, toStep(step, p, before.table));
      const pre = preview(before.table, s);
      const steps = [...p.steps.slice(0, at), s, ...p.steps.slice(at)];
      const next = { ...p, steps };
      store.write(project_id, next);
      const after = result(next);
      return {
        added: { index: at + 1, id: s.id, ...pre },
        ...(after.failed ? { error: `Step ${after.failed.index + 1} now fails: ${after.failed.en}` } : {}),
        current: shape(after.table),
      };
    }),
  );

  server.registerTool(
    'remove_step',
    {
      title: 'Remove step',
      description: 'Remove a step (by 1-based index or id). The table is recomputed without it.',
      inputSchema: { project_id: pid, step: z.string().describe('1-based index or step id') },
      annotations: { destructiveHint: true },
    },
    wrap(({ project_id, step }: { project_id: string; step: string }) => {
      const p = store.read(project_id);
      const i = /^\d+$/.test(step) ? Number(step) - 1 : p.steps.findIndex((s) => s.id === step);
      if (i < 0 || i >= p.steps.length) throw new UserError(`No step "${step}". There are ${p.steps.length} steps.`);
      const next = { ...p, steps: p.steps.filter((_, k) => k !== i) };
      store.write(project_id, next);
      return { removed: stepTitle(p.steps[i], 'en'), ...outline(project_id, next) };
    }),
  );

  server.registerTool(
    'find_clusters',
    {
      title: 'Find similar values',
      description:
        'Groups of different values in a column that are probably the same thing written differently ("New York", "new york ", "New-York"). method: fingerprint (case, spaces, punctuation, word order), ngram (also small spelling differences), distance (edit distance up to radius). Each group comes with a ready map_values mapping; pass the ones you agree with to add_step as {"op":"map_values","column":…,"mapping":[…]}.',
      inputSchema: {
        project_id: pid,
        column: z.string(),
        method: z.enum(['fingerprint', 'ngram', 'distance']).optional().describe('Default fingerprint'),
        radius: z.number().int().min(1).max(5).optional().describe('distance: maximum edits (default 2)'),
        limit: z.number().int().min(1).max(200).optional().describe('Default 30 groups'),
      },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, column, method, radius, limit }: { project_id: string; column: string; method?: 'fingerprint' | 'ngram' | 'distance'; radius?: number; limit?: number }) => {
      const p = store.read(project_id);
      needData(p);
      const t = result(p).table;
      const i = findColumn(t, column);
      const cl = findClusters(t, i, method ?? 'fingerprint', radius ?? 2, limit ?? 30);
      return {
        column: t.columns[i].name,
        groups: cl.map((c) => ({ values: c.values.map((v) => `${JSON.stringify(v.value)} (${v.count})`), suggestion: c.suggestion, mapping: { from: c.values.map((v) => v.value).filter((v) => v !== c.suggestion), to: c.suggestion } })),
        next: cl.length ? 'Check the groups (some may be genuinely different values), then add_step map_values with the mappings you accept.' : 'No similar values found with this method; try ngram or distance.',
      };
    }),
  );

  server.registerTool(
    'export',
    {
      title: 'Export',
      description: 'Save the cleaned table as CSV (UTF-8 with BOM so Excel shows accents and Chinese correctly), TSV or Excel .xlsx; or save the recipe (steps as JSON, reusable with apply_recipe) or a methods description (Markdown). Relative paths go to the Downloads folder.',
      inputSchema: {
        project_id: pid,
        path: z.string().describe('Output file, e.g. /Users/me/data/clean.xlsx; the extension picks the format unless format is given'),
        format: z.enum(['csv', 'tsv', 'xlsx', 'recipe', 'md']).optional(),
        after_step: z.number().int().min(0).optional().describe('Export the table as it was after this many steps'),
        overwrite: z.boolean().optional(),
      },
    },
    wrap((a: { project_id: string; path: string; format?: 'csv' | 'tsv' | 'xlsx' | 'recipe' | 'md'; after_step?: number; overwrite?: boolean }) => {
      const p = store.read(a.project_id);
      let out = isAbsolute(a.path) || a.path.startsWith('~') ? absPath(a.path) : resolve(exportRoot(), a.path);
      const ext = extname(out).toLowerCase().slice(1);
      const format = a.format ?? (ext === 'xlsx' ? 'xlsx' : ext === 'tsv' || ext === 'txt' ? 'tsv' : ext === 'md' ? 'md' : ext === 'json' ? 'recipe' : 'csv');
      const want = { csv: '.csv', tsv: '.tsv', xlsx: '.xlsx', recipe: '.json', md: '.md' }[format];
      if (!ext) out += want;
      else if (a.format && `.${ext}` !== want && !(format === 'tsv' && ext === 'txt')) throw new UserError(`The file extension .${ext} does not match format "${format}". Make them match.`);
      if (existsSync(out) && !a.overwrite) throw new UserError(`File exists: ${out}. Set overwrite=true to replace it.`);
      let data: string | Buffer;
      let info: Record<string, unknown> = {};
      if (format === 'recipe') data = JSON.stringify({ format: 'tidysmith-recipe', version: 1, app: `Tidysmith ${APP_VERSION}`, steps: p.steps.map(({ id: _id, ...s }) => s) }, null, 2);
      else if (format === 'md') data = recipeMarkdown(p.name, p.source?.name ?? '', p.steps, 'en', APP_VERSION);
      else {
        needData(p);
        const r = result(p, a.after_step);
        if (r.failed) info.warning = `Step ${r.failed.index + 1} fails (${r.failed.en}); exported the data as it was before it.`;
        data = format === 'xlsx' ? writeXlsx(r.table, p.name) : format === 'tsv' ? toDelimited(r.table, '\t') : '﻿' + toDelimited(r.table, ',');
        info = { ...info, rows: r.table.src.length, columns: r.table.columns.length };
      }
      try {
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, data);
      } catch (e: any) {
        throw new UserError(`Cannot write ${out} (${e?.code ?? e?.message}).`);
      }
      return { saved: out, format, ...info };
    }),
  );

  server.registerTool(
    'apply_recipe',
    {
      title: 'Apply recipe',
      description: 'Use the steps of another project, or of a recipe file saved with export (format "recipe"), on this project. mode "replace" (default) swaps the steps; "append" adds them at the end.',
      inputSchema: {
        project_id: pid,
        from_project: z.string().optional().describe('Project id to copy the steps from'),
        recipe_path: z.string().optional().describe('Absolute path to a .json recipe'),
        mode: z.enum(['replace', 'append']).optional(),
      },
    },
    wrap((a: { project_id: string; from_project?: string; recipe_path?: string; mode?: 'replace' | 'append' }) => {
      let steps: Step[];
      if (a.from_project) steps = store.read(a.from_project).steps.map(({ id: _id, ...s }) => makeStep(s));
      else if (a.recipe_path) {
        const file = absPath(a.recipe_path);
        if (!existsSync(file)) throw new UserError(`File not found: ${file}`);
        steps = parseRecipe(readFileSync(file, 'utf8'));
      } else throw new UserError('Give from_project or recipe_path.');
      const p = store.read(a.project_id);
      const next = { ...p, steps: a.mode === 'append' ? [...p.steps, ...steps] : steps };
      store.write(a.project_id, next);
      return outline(a.project_id, next);
    }),
  );

  server.registerTool(
    'methods_text',
    {
      title: 'Methods text',
      description: 'A numbered, plain-language list of the cleaning steps, for a methods section or appendix (English or Chinese).',
      inputSchema: { project_id: pid, language: z.enum(['en', 'zh']).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap(({ project_id, language }: { project_id: string; language?: 'en' | 'zh' }) => {
      const p = store.read(project_id);
      return recipeMarkdown(p.name, p.source?.name ?? '', p.steps, language ?? 'en', APP_VERSION);
    }),
  );

  server.registerTool(
    'list_sheets',
    {
      title: 'List Excel sheets',
      description: 'Sheet names of an Excel workbook and the first rows of one sheet, to choose what to import.',
      inputSchema: { path: z.string(), sheet: z.string().optional(), rows: z.number().int().min(1).max(50).optional() },
      annotations: { readOnlyHint: true },
    },
    wrap(({ path, sheet, rows }: { path: string; sheet?: string; rows?: number }) => {
      const { buf } = readFile(path);
      const s = readXlsx(buf, sheet);
      return { sheets: xlsxSheetNames(buf), sheet: s.name, rows: s.rows.length, first_rows: s.rows.slice(0, rows ?? 8).map((r) => r.map((v) => (v === null ? '' : v))) };
    }),
  );

  server.registerTool(
    'delete_project',
    {
      title: 'Delete project',
      description: 'Move a project to the trash folder inside the data folder (the user can restore it from there). The original data file is not touched. Ask the user before deleting projects you did not create.',
      inputSchema: { project_id: pid },
      annotations: { destructiveHint: true },
    },
    wrap(({ project_id }: { project_id: string }) => {
      const name = store.read(project_id).name;
      store.remove(project_id);
      return { deleted: name, moved_to: join(store.root, '.trash') };
    }),
  );

  return server;
}

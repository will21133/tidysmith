// Project model. A project keeps the original table untouched and a list of cleaning
// steps. The cleaned table is always recomputed from the original by replaying the
// steps, so every change is visible, can be undone, and can be reused on new files.
import { z } from 'zod';

export const APP_VERSION = '0.2.1';
export const FILE_EXT = '.tidysmith';
export const MAX_ROWS = 500_000;
export const MAX_COLS = 500;
export const MAX_CELLS = 10_000_000;

export class UserError extends Error {
  zh: string;
  constructor(en: string, zh?: string) {
    super(en);
    this.name = 'UserError';
    this.zh = zh ?? en;
  }
}

export type Cell = string | number | null;

/** Column-oriented table. `src` is each row's index in the original data. */
export interface Table {
  columns: { name: string; values: Cell[] }[];
  src: number[];
}

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const colName = z.string().min(1).max(300);
const cols = z.array(colName).max(MAX_COLS);
const text = z.string().max(10_000);

/** Columns a step works on; an empty list means every column. */
const target = { columns: cols.default([]) };

export const STEP_OPS = [
  'trim',
  'case',
  'replace',
  'missing',
  'to_number',
  'to_date',
  'to_text',
  'fill',
  'map_values',
  'set_cell',
  'drop_empty_rows',
  'dedupe',
  'filter',
  'sort',
  'split',
  'merge',
  'join',
  'append',
  'rename',
  'delete_columns',
  'move_column',
  'header_row',
] as const;
export type StepOp = (typeof STEP_OPS)[number];

export const FILTER_TESTS = ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with', 'matches', 'empty', 'not_empty', 'gt', 'ge', 'lt', 'le', 'is_number', 'not_number'] as const;
export type FilterTest = (typeof FILTER_TESTS)[number];

const base = { id, note: z.string().max(2000).default('') };

/** A second table, kept inside the step that uses it */
export const MAX_OTHER_CELLS = 1_000_000;
export const otherSchema = z
  .object({ name: z.string().max(300), columns: z.array(colName).min(1).max(MAX_COLS), rows: z.array(z.array(z.any())).max(MAX_ROWS) })
  .superRefine((o, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (o.rows.length * o.columns.length > MAX_OTHER_CELLS) return bad(`the second table is too large (over ${MAX_OTHER_CELLS.toLocaleString('en')} cells)`);
    if (new Set(o.columns.map((c) => c.toLowerCase())).size !== o.columns.length) return bad('the second table has two columns with the same name');
    for (const [i, row] of o.rows.entries()) for (const v of row) if (row.length > o.columns.length || !(v === null || (typeof v === 'string' && v.length <= 100_000) || (typeof v === 'number' && Number.isFinite(v)))) return bad(`row ${i + 1} of the second table is not valid`);
  });

export const stepSchema = z.discriminatedUnion('op', [
  z.object({ ...base, op: z.literal('trim'), ...target, collapse: z.boolean().default(true) }),
  z.object({ ...base, op: z.literal('case'), ...target, mode: z.enum(['lower', 'upper', 'title', 'sentence']) }),
  z.object({
    ...base,
    op: z.literal('replace'),
    ...target,
    find: text.min(1),
    replace: text.default(''),
    regex: z.boolean().default(false),
    matchCase: z.boolean().default(true),
    wholeCell: z.boolean().default(false),
  }),
  z.object({ ...base, op: z.literal('missing'), ...target, tokens: z.array(z.string().max(100)).max(100).default(['NA', 'N/A', '-', '?', 'n/a', 'na', 'NaN', 'null', 'NULL', 'None', '--', '#N/A', '无', '缺失']) }),
  z.object({
    ...base,
    op: z.literal('to_number'),
    ...target,
    decimal: z.enum(['auto', '.', ',']).default('auto'),
    percent: z.enum(['number', 'fraction']).default('number'),
    stripUnits: z.boolean().default(true),
    invalid: z.enum(['keep', 'empty']).default('keep'),
  }),
  z.object({
    ...base,
    op: z.literal('to_date'),
    ...target,
    order: z.enum(['auto', 'YMD', 'DMY', 'MDY']).default('auto'),
    time: z.boolean().default(true),
    excelSerial: z.boolean().default(false),
    invalid: z.enum(['keep', 'empty']).default('keep'),
  }),
  z.object({ ...base, op: z.literal('to_text'), ...target }),
  z.object({ ...base, op: z.literal('fill'), ...target, mode: z.enum(['value', 'down', 'up']), value: text.default('') }),
  z.object({
    ...base,
    op: z.literal('map_values'),
    column: colName,
    mapping: z.array(z.object({ from: z.array(z.string().max(2000)).min(1).max(10_000), to: z.string().max(2000) })).min(1).max(10_000),
    /** Also change spellings that differ only in case, spaces or punctuation (useful when the recipe is reused) */
    similar: z.boolean().default(true),
  }),
  z.object({
    ...base,
    op: z.literal('set_cell'),
    column: colName,
    /** Row in the original data (0-based), so the edit follows the row through sorting and filtering */
    row: z.number().int().min(0),
    value: z.union([z.string().max(10_000), z.number(), z.null()]),
    /** The value before the edit, to describe it and to notice different data when the recipe is reused */
    was: z.union([z.string().max(10_000), z.number(), z.null()]).optional(),
  }),
  z.object({ ...base, op: z.literal('drop_empty_rows') }),
  z.object({ ...base, op: z.literal('dedupe'), ...target, keep: z.enum(['first', 'last']).default('first'), ignoreCase: z.boolean().default(false) }),
  z.object({
    ...base,
    op: z.literal('filter'),
    column: colName,
    test: z.enum(FILTER_TESTS),
    value: text.default(''),
    action: z.enum(['keep', 'remove']).default('keep'),
  }),
  z.object({ ...base, op: z.literal('sort'), column: colName, descending: z.boolean().default(false) }),
  z.object({
    ...base,
    op: z.literal('split'),
    column: colName,
    separator: text.min(1),
    regex: z.boolean().default(false),
    maxParts: z.number().int().min(2).max(50).default(10),
    names: z.array(colName).max(50).default([]),
    keepOriginal: z.boolean().default(false),
  }),
  z.object({ ...base, op: z.literal('merge'), columns: z.array(colName).min(2).max(50), separator: text.default(' '), name: colName, keepOriginal: z.boolean().default(false), skipEmpty: z.boolean().default(true) }),
  z.object({
    ...base,
    op: z.literal('join'),
    other: otherSchema,
    /** Columns whose values say which rows belong together */
    on: z.array(z.object({ here: colName, there: colName })).min(1).max(8),
    /** left: every row of this table; both: only rows found in both; all: also the rows that are only in the other table */
    kind: z.enum(['left', 'both', 'all']).default('left'),
    match: z.enum(['loose', 'exact']).default('loose'),
    /** When a key occurs more than once in the other table */
    many: z.enum(['first', 'all']).default('first'),
    /** Columns to bring in; none listed means all but the keys */
    take: cols.default([]),
  }),
  z.object({
    ...base,
    op: z.literal('append'),
    other: otherSchema,
    /** Also add the columns that only the other table has */
    newColumns: z.boolean().default(true),
    /** Name of a column that says where each row comes from; empty for none */
    sourceColumn: z.string().max(300).default(''),
    /** What that column says for the rows that were already there */
    hereName: z.string().max(300).default(''),
  }),
  z.object({ ...base, op: z.literal('rename'), column: colName, to: colName }),
  z.object({ ...base, op: z.literal('delete_columns'), columns: z.array(colName).min(1).max(MAX_COLS) }),
  z.object({ ...base, op: z.literal('move_column'), column: colName, to: z.number().int().min(0).max(MAX_COLS) }),
  z.object({
    ...base,
    op: z.literal('header_row'),
    row: z.number().int().min(0).max(1000),
    /** The column names expected in that row: when the recipe is reused, the row with these names is used (or none, if the file already has them) */
    names: z.array(z.string().max(1000)).max(MAX_COLS).default([]),
  }),
]);

export type OtherTable = Omit<z.infer<typeof otherSchema>, 'rows'> & { rows: Cell[][] };
export type Step = z.infer<typeof stepSchema>;
export type StepOf<K extends StepOp> = Extract<Step, { op: K }>;

export const sourceSchema = z.object({
  name: z.string().max(300),
  /** How the file was read, for the record */
  encoding: z.string().max(40).default('utf-8'),
  delimiter: z.string().max(10).default(','),
  sheet: z.string().max(300).default(''),
  columns: z.array(z.string().max(1000)).max(MAX_COLS),
  // Cells are checked by a plain loop in parseProject: much faster than a schema for millions of cells
  rows: z.array(z.array(z.any())).max(MAX_ROWS),
});

export const projectSchema = z.object({
  format: z.literal('tidysmith'),
  version: z.literal(1),
  name: z.string().max(200),
  notes: z.string().max(20_000).default(''),
  source: sourceSchema.nullable(),
  steps: z.array(stepSchema).max(5000),
});

export type Source = Omit<z.infer<typeof sourceSchema>, 'rows'> & { rows: Cell[][] };
export type Project = Omit<z.infer<typeof projectSchema>, 'source'> & { source: Source | null };

let counter = 0;
export function newId(prefix: string): string {
  counter = (counter + 1) % 1296;
  const rnd = Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0');
  return `${prefix}${Date.now().toString(36)}${counter.toString(36).padStart(2, '0')}${rnd}`;
}

export function emptyProject(name = 'Untitled'): Project {
  return { format: 'tidysmith', version: 1, name, notes: '', source: null, steps: [] };
}

export function parseProject(raw: unknown): Project {
  const r = projectSchema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new UserError(`The project file is not valid (${first?.path.join('.') || 'root'}: ${first?.message}).`, `项目文件格式不正确（${first?.path.join('.') || '根'}：${first?.message}）。`);
  }
  const p = r.data as Project;
  if (p.source) {
    const s = p.source;
    if (s.rows.length * Math.max(1, s.columns.length) > MAX_CELLS) throw new UserError('The table is too large.', '表格太大。');
    for (let i = 0; i < s.rows.length; i++) {
      const row = s.rows[i];
      if (row.length > s.columns.length) throw new UserError(`Row ${i + 1} has more cells than there are columns.`, `第 ${i + 1} 行的单元格比列多。`);
      for (const v of row) {
        if (v === null || (typeof v === 'string' && v.length <= 100_000) || (typeof v === 'number' && Number.isFinite(v))) continue;
        throw new UserError(`Row ${i + 1} has an invalid cell.`, `第 ${i + 1} 行有无效的单元格。`);
      }
    }
  }
  return p;
}

/** Make a step from loose input (fills defaults, checks values). */
export function makeStep(input: Record<string, unknown>): Step {
  const r = stepSchema.safeParse({ id: newId('st'), ...input });
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.join('.') || 'step';
    throw new UserError(`Invalid step (${where}: ${first?.message}).`, `步骤参数不正确（${where}：${first?.message}）。`);
  }
  return r.data;
}

/** The original data as a table. */
export function sourceTable(s: Source | null): Table {
  if (!s) return { columns: [], src: [] };
  return {
    columns: s.columns.map((name, c) => ({ name, values: s.rows.map((r) => (r[c] === undefined ? null : r[c])) })),
    src: s.rows.map((_, i) => i),
  };
}

export function rowCount(t: Table): number {
  return t.src.length;
}

export function isEmpty(v: Cell): boolean {
  return v === null || (typeof v === 'string' && v.trim() === '');
}

export function cellText(v: Cell): string {
  if (v === null) return '';
  if (typeof v === 'number') return formatNumber(v);
  return v;
}

/** Shortest round-trip form, without exponent for ordinary magnitudes. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  if (v !== 0 && (Math.abs(v) >= 1e15 || Math.abs(v) < 1e-6)) return String(v);
  const s = String(v);
  return s.includes('e') ? v.toFixed(12).replace(/\.?0+$/, '') : s;
}

export function columnLetter(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

/** Unique, non-empty column names: blanks become A, B, …; repeats get " 2", " 3". */
export function cleanHeaders(names: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  names.forEach((n, i) => {
    let base = String(n ?? '').replace(/\s+/g, ' ').trim() || columnLetter(i);
    if (base.length > 300) base = base.slice(0, 300);
    let name = base;
    for (let k = 2; seen.has(name.toLowerCase()); k++) name = `${base} ${k}`;
    seen.add(name.toLowerCase());
    out.push(name);
  });
  return out;
}

/** Find a column by name: exact, then ignoring case and spaces. */
export function findColumn(t: Table, name: string): number {
  let i = t.columns.findIndex((c) => c.name === name);
  if (i >= 0) return i;
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  i = t.columns.findIndex((c) => norm(c.name) === norm(name));
  if (i >= 0) return i;
  if (/^\d+$/.test(name)) {
    const k = Number(name) - 1;
    if (k >= 0 && k < t.columns.length) return k;
  }
  const list = t.columns.map((c) => `"${c.name}"`).join(', ');
  throw new UserError(`No column "${name}". Columns: ${list || '(none)'}.`, `没有名为“${name}”的列。现有列：${list || '（无）'}。`);
}

// Cleaning steps: each one takes a table and returns a new table plus a short report.
// Steps refer to columns by name, so a saved recipe works on next month's file too.
import { cellText, cleanHeaders, findColumn, isEmpty, MAX_COLS, UserError, type Cell, type Step, type StepOf, type Table } from './model.ts';
import { fingerprint } from './cluster.ts';
import { append, join } from './join.ts';
import { numberTag, excelSerialToDate, guessDateOrder, guessDecimal, halfWidth, parseDate, parseNumber, sentenceCase, titleCase } from './parse.ts';

export interface StepReport {
  /** Cells whose value changed */
  changed: number;
  /** Rows removed */
  removed: number;
  /** Rows added */
  added: number;
  /** Columns added (+) or removed (−) */
  columnsDelta: number;
  /** Up to 8 examples of changed values */
  samples: { column: string; before: Cell; after: Cell }[];
  warnings: { en: string; zh: string }[];
}

const MAX_SAMPLES = 8;

function report(): StepReport {
  return { changed: 0, removed: 0, added: 0, columnsDelta: 0, samples: [], warnings: [] };
}

/** Indices of the columns a step works on (all when the list is empty). */
function targets(t: Table, names: string[]): number[] {
  if (!names.length) return t.columns.map((_, i) => i);
  return [...new Set(names.map((n) => findColumn(t, n)))];
}

/** Apply fn to every cell of the chosen columns, counting changes. */
function mapCells(t: Table, idx: number[], rep: StepReport, fn: (v: Cell, col: number) => Cell): Table {
  const columns = t.columns.map((c, i) => {
    if (!idx.includes(i)) return c;
    const values = new Array<Cell>(c.values.length);
    for (let r = 0; r < c.values.length; r++) {
      const before = c.values[r];
      const after = fn(before, i);
      values[r] = after;
      if (after !== before) {
        rep.changed++;
        if (rep.samples.length < MAX_SAMPLES) rep.samples.push({ column: c.name, before, after });
      }
    }
    return { name: c.name, values };
  });
  return { columns, src: t.src };
}

/** Keep only the rows at the given positions. */
function pickRows(t: Table, keep: number[]): Table {
  return { columns: t.columns.map((c) => ({ name: c.name, values: keep.map((r) => c.values[r]) })), src: keep.map((r) => t.src[r]) };
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compile(pattern: string, flags: string): RegExp {
  try {
    return new RegExp(pattern, flags);
  } catch (e) {
    throw new UserError(`Invalid regular expression: ${(e as Error).message}`, `正则表达式有误：${(e as Error).message}`);
  }
}

/** One collator for all text comparisons (creating one per comparison is very slow). */
const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function asNumber(v: Cell): number | null {
  if (typeof v === 'number') return v;
  if (v === null) return null;
  return parseNumber(v, { decimal: '.', percent: 'number', stripUnits: false });
}

type Apply<K extends Step['op']> = (t: Table, s: StepOf<K>, rep: StepReport) => Table;

const APPLY: { [K in Step['op']]: Apply<K> } = {
  trim: (t, s, rep) =>
    mapCells(t, targets(t, s.columns), rep, (v) => {
      if (typeof v !== 'string') return v;
      let out = v.replace(/^[\s 　​﻿]+|[\s 　​﻿]+$/g, '');
      if (s.collapse) out = out.replace(/[ \t 　]{2,}/g, ' ');
      return out === '' ? null : out;
    }),

  case: (t, s, rep) =>
    mapCells(t, targets(t, s.columns), rep, (v) => {
      if (typeof v !== 'string') return v;
      return s.mode === 'lower' ? v.toLowerCase() : s.mode === 'upper' ? v.toUpperCase() : s.mode === 'title' ? titleCase(v) : sentenceCase(v);
    }),

  replace: (t, s, rep) => {
    const flags = s.matchCase ? 'g' : 'gi';
    const body = s.regex ? s.find : escapeRegex(s.find);
    const re = compile(s.wholeCell ? `^(?:${body})$` : body, flags);
    // In plain mode "$" in the replacement is literal
    const by = s.regex ? s.replace : s.replace.replace(/\$/g, '$$$$');
    return mapCells(t, targets(t, s.columns), rep, (v) => {
      if (v === null) return v;
      const text = cellText(v);
      re.lastIndex = 0;
      if (!re.test(text)) return v;
      re.lastIndex = 0;
      const out = text.replace(re, by);
      return out === '' ? null : out;
    });
  },

  missing: (t, s, rep) => {
    const tokens = new Set(s.tokens.map((x) => x.trim()));
    return mapCells(t, targets(t, s.columns), rep, (v) => (typeof v === 'string' && (v.trim() === '' || tokens.has(v.trim())) ? null : v));
  },

  to_number: (t, s, rep) => {
    const idx = targets(t, s.columns);
    let bad = 0;
    const badSamples: string[] = [];
    const decimals = new Map<number, '.' | ','>();
    for (const i of idx) decimals.set(i, s.decimal === 'auto' ? guessDecimal(t.columns[i].values) : s.decimal);
    const out = mapCells(t, idx, rep, (v, col) => {
      if (v === null || typeof v === 'number') return v;
      if (v.trim() === '') return null;
      const n = parseNumber(v, { decimal: decimals.get(col)!, percent: s.percent, stripUnits: s.stripUnits });
      if (n === null) {
        bad++;
        if (badSamples.length < 5 && !badSamples.includes(v)) badSamples.push(v);
        return s.invalid === 'empty' ? null : v;
      }
      return n;
    });
    if (bad) {
      const list = badSamples.map((x) => `“${x}”`).join(', ');
      rep.warnings.push(
        s.invalid === 'empty'
          ? { en: `${bad} cell(s) were not numbers and were emptied, e.g. ${list}.`, zh: `${bad} 个单元格不是数字，已清空，例如 ${list}。` }
          : { en: `${bad} cell(s) are not numbers and were left as text, e.g. ${list}.`, zh: `${bad} 个单元格不是数字，保留为文字，例如 ${list}。` },
      );
    }
    // Different currencies or units in one column are converted as plain numbers: say so
    for (const i of idx) {
      const tags = new Map<string, string>();
      for (const v of t.columns[i].values) {
        if (typeof v !== 'string') continue;
        const tag = numberTag(v);
        if (tag && !tags.has(tag)) tags.set(tag, v.trim());
        if (tags.size > 4) break;
      }
      if (tags.size > 1) {
        const list = [...tags.entries()].map(([k, ex]) => `${k} (“${ex}”)`).join(', ');
        rep.warnings.push({ en: `“${t.columns[i].name}” mixes currencies or units: ${list}. They were not converted into each other.`, zh: `“${t.columns[i].name}”中混有不同的货币或单位：${list}。转换时没有换算。` });
      }
    }
    for (const [i, d] of decimals) if (s.decimal === 'auto' && d === ',') rep.warnings.push({ en: `“${t.columns[i].name}” uses a decimal comma (1.234,5).`, zh: `“${t.columns[i].name}”使用小数逗号（1.234,5）。` });
    return out;
  },

  to_date: (t, s, rep) => {
    const idx = targets(t, s.columns);
    let bad = 0;
    const badSamples: string[] = [];
    const orders = new Map<number, 'YMD' | 'DMY' | 'MDY'>();
    for (const i of idx) {
      if (s.order === 'auto') {
        const g = guessDateOrder(t.columns[i].values);
        orders.set(i, g.order);
        if (!g.ambiguous && t.columns[i].values.some((v) => typeof v === 'string' && /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(v.trim())))
          rep.warnings.push({ en: `Dates like 03/04/2024 in “${t.columns[i].name}” were read as ${g.order === 'DMY' ? 'day/month/year' : 'month/day/year'} (decided from values where the day is over 12).`, zh: `“${t.columns[i].name}”中 03/04/2024 这类日期按${g.order === 'DMY' ? '“日/月/年”' : '“月/日/年”'}读取（根据日大于 12 的值判断）。` });
        if (g.ambiguous)
          rep.warnings.push({
            en: `Dates in “${t.columns[i].name}” such as 03/04/2024 could be day-first or month-first; read as day/month/year. Choose the order if that is wrong.`,
            zh: `“${t.columns[i].name}”中的日期（如 03/04/2024）无法判断是“日/月”还是“月/日”，已按“日/月/年”读取。如有误请指定顺序。`,
          });
      } else orders.set(i, s.order);
    }
    const out = mapCells(t, idx, rep, (v, col) => {
      if (v === null) return v;
      if (typeof v === 'number') {
        if (!s.excelSerial) return v;
        const d = excelSerialToDate(v);
        if (d === null) {
          bad++;
          return s.invalid === 'empty' ? null : v;
        }
        return s.time ? d : d.slice(0, 10);
      }
      if (v.trim() === '') return null;
      if (s.excelSerial && /^\d{4,6}(\.\d+)?$/.test(v.trim())) {
        const d = excelSerialToDate(Number(v));
        if (d) return s.time ? d : d.slice(0, 10);
      }
      const d = parseDate(v, orders.get(col)!, s.time);
      if (d === null) {
        bad++;
        if (badSamples.length < 5 && !badSamples.includes(v)) badSamples.push(v);
        return s.invalid === 'empty' ? null : v;
      }
      return d;
    });
    if (bad) {
      const list = badSamples.map((x) => `“${x}”`).join(', ');
      rep.warnings.push(
        s.invalid === 'empty'
          ? { en: `${bad} cell(s) were not dates and were emptied${list ? `, e.g. ${list}` : ''}.`, zh: `${bad} 个单元格不是日期，已清空${list ? `，例如 ${list}` : ''}。` }
          : { en: `${bad} cell(s) are not recognisable dates and were left as they were${list ? `, e.g. ${list}` : ''}.`, zh: `${bad} 个单元格无法识别为日期，保持原样${list ? `，例如 ${list}` : ''}。` },
      );
    }
    return out;
  },

  to_text: (t, s, rep) => mapCells(t, targets(t, s.columns), rep, (v) => (typeof v === 'number' ? cellText(v) : v)),

  fill: (t, s, rep) => {
    const idx = targets(t, s.columns);
    if (s.mode === 'value') {
      const fill: Cell = s.value === '' ? null : s.value;
      return mapCells(t, idx, rep, (v) => (isEmpty(v) ? fill : v));
    }
    const columns = t.columns.map((c, i) => {
      if (!idx.includes(i)) return c;
      const values = c.values.slice();
      const n = values.length;
      let last: Cell = null;
      for (let k = 0; k < n; k++) {
        const r = s.mode === 'down' ? k : n - 1 - k;
        if (isEmpty(values[r])) {
          if (last !== null) {
            if (rep.samples.length < MAX_SAMPLES) rep.samples.push({ column: c.name, before: values[r], after: last });
            values[r] = last;
            rep.changed++;
          }
        } else last = values[r];
      }
      return { name: c.name, values };
    });
    return { columns, src: t.src };
  },

  map_values: (t, s, rep) => {
    const i = findColumn(t, s.column);
    const map = new Map<string, string>();
    for (const m of s.mapping) for (const f of m.from) map.set(f, m.to);
    // Same fingerprint as a listed value or as the target: "BOSTON " → "Boston"
    const fp = new Map<string, string>();
    if (s.similar) {
      for (const m of s.mapping) {
        for (const f of [...m.from, m.to]) {
          const k = fingerprint(f);
          if (k && !fp.has(k)) fp.set(k, m.to);
        }
      }
    }
    return mapCells(t, [i], rep, (v) => {
      if (v === null) return v;
      const k = cellText(v);
      if (map.has(k)) return map.get(k)!;
      if (s.similar && typeof v === 'string') {
        const to = fp.get(fingerprint(k));
        if (to !== undefined && to !== k) return to;
      }
      return v;
    });
  },

  set_cell: (t, s, rep) => {
    const i = findColumn(t, s.column);
    const r = t.src.indexOf(s.row);
    if (r < 0) {
      rep.warnings.push({ en: `Row ${s.row + 1} of the original data is no longer in the table; the edit was skipped.`, zh: `原始数据的第 ${s.row + 1} 行已不在表中，这次修改被跳过。` });
      return t;
    }
    return {
      columns: t.columns.map((c, k) => {
        if (k !== i) return c;
        const values = c.values.slice();
        let value: Cell = s.value === '' ? null : s.value;
        // A number typed into a column of numbers is stored as a number
        if (typeof value === 'string' && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value.trim())) {
          const nums = c.values.filter((v) => typeof v === 'number').length;
          if (nums > c.values.filter((v) => typeof v === 'string').length) value = Number(value.trim());
        }
        if (s.was !== undefined && values[r] !== s.was && values[r] !== value)
          rep.warnings.push({ en: `Row ${s.row + 1} of “${c.name}” was ${JSON.stringify(values[r])}, not ${JSON.stringify(s.was)} as when this edit was made (different data?).`, zh: `“${c.name}”第 ${s.row + 1} 行原为 ${JSON.stringify(values[r])}，与做这次修改时的 ${JSON.stringify(s.was)} 不同（数据换了吗？）。` });
        if (values[r] !== value) {
          rep.changed = 1;
          rep.samples = [{ column: c.name, before: values[r], after: value }];
        }
        values[r] = value;
        return { name: c.name, values };
      }),
      src: t.src,
    };
  },

  drop_empty_rows: (t, _s, rep) => {
    const keep: number[] = [];
    for (let r = 0; r < t.src.length; r++) if (t.columns.some((c) => !isEmpty(c.values[r]))) keep.push(r);
    rep.removed = t.src.length - keep.length;
    return rep.removed ? pickRows(t, keep) : t;
  },

  dedupe: (t, s, rep) => {
    const idx = targets(t, s.columns);
    const key = (r: number) => idx.map((i) => {
      const v = t.columns[i].values[r];
      const k = typeof v === 'number' ? `n:${v}` : v === null ? '' : `s:${v.trim()}`;
      return s.ignoreCase ? k.toLowerCase() : k;
    }).join('\u0001');
    const seen = new Map<string, number>();
    const n = t.src.length;
    const order = s.keep === 'first' ? Array.from({ length: n }, (_, r) => r) : Array.from({ length: n }, (_, r) => n - 1 - r);
    const keep = new Set<number>();
    for (const r of order) {
      const k = key(r);
      if (seen.has(k)) continue;
      seen.set(k, r);
      keep.add(r);
    }
    const rows = [...keep].sort((a, b) => a - b);
    rep.removed = n - rows.length;
    const shownCol = idx[0] ?? 0;
    for (let r = 0; r < n && rep.samples.length < 8; r++) if (!keep.has(r)) rep.samples.push({ column: t.columns[shownCol]?.name ?? '', before: t.columns[shownCol]?.values[r] ?? null, after: null });
    return rep.removed ? pickRows(t, rows) : t;
  },

  filter: (t, s, rep) => {
    const i = findColumn(t, s.column);
    const vals = t.columns[i].values;
    const needle = s.value;
    const lower = needle.toLowerCase();
    const num = Number(needle);
    let re: RegExp | null = null;
    if (s.test === 'matches') re = compile(needle, 'i');
    if (['gt', 'ge', 'lt', 'le'].includes(s.test) && (needle.trim() === '' || !Number.isFinite(num))) throw new UserError(`“${needle}” is not a number to compare with.`, `“${needle}”不是可以比较的数字。`);
    const test = (v: Cell): boolean => {
      const text = cellText(v);
      switch (s.test) {
        case 'equals': return text === needle || (typeof v === 'number' && Number.isFinite(num) && needle.trim() !== '' && v === num);
        case 'not_equals': return !(text === needle || (typeof v === 'number' && Number.isFinite(num) && needle.trim() !== '' && v === num));
        case 'contains': return text.toLowerCase().includes(lower);
        case 'not_contains': return !text.toLowerCase().includes(lower);
        case 'starts_with': return text.toLowerCase().startsWith(lower);
        case 'ends_with': return text.toLowerCase().endsWith(lower);
        case 'matches': return re!.test(text);
        case 'empty': return isEmpty(v);
        case 'not_empty': return !isEmpty(v);
        case 'is_number': return asNumber(v) !== null;
        case 'not_number': return !isEmpty(v) && asNumber(v) === null;
        default: {
          const x = asNumber(v);
          if (x === null) return false;
          return s.test === 'gt' ? x > num : s.test === 'ge' ? x >= num : s.test === 'lt' ? x < num : x <= num;
        }
      }
    };
    const keep: number[] = [];
    for (let r = 0; r < vals.length; r++) if (test(vals[r]) === (s.action === 'keep')) keep.push(r);
    rep.removed = vals.length - keep.length;
    return rep.removed ? pickRows(t, keep) : t;
  },

  sort: (t, s) => {
    const i = findColumn(t, s.column);
    const vals = t.columns[i].values;
    // Keys computed once: numbers first, then text (natural order), empty cells last either way
    const n = vals.length;
    const rank = new Uint8Array(n);
    for (let r = 0; r < n; r++) rank[r] = isEmpty(vals[r]) ? 2 : typeof vals[r] === 'number' ? 0 : 1;
    const dir = s.descending ? -1 : 1;
    const order = Array.from({ length: n }, (_, r) => r).sort((a, b) => {
      if (rank[a] !== rank[b]) {
        if (rank[a] === 2 || rank[b] === 2) return rank[a] - rank[b];
        return dir * (rank[a] - rank[b]);
      }
      if (rank[a] === 2) return a - b;
      const c = rank[a] === 0 ? (vals[a] as number) - (vals[b] as number) : COLLATOR.compare(vals[a] as string, vals[b] as string);
      return dir * c || a - b;
    });
    return pickRows(t, order);
  },

  split: (t, s, rep) => {
    const i = findColumn(t, s.column);
    const sep = s.regex ? compile(s.separator, 'g') : s.separator;
    const parts = t.columns[i].values.map((v) => {
      if (isEmpty(v)) return [] as string[];
      const text = cellText(v);
      const all = typeof sep === 'string' ? text.split(sep) : text.split(sep);
      if (all.length <= s.maxParts) return all.map((x) => x.trim());
      return [...all.slice(0, s.maxParts - 1), all.slice(s.maxParts - 1).join(typeof sep === 'string' ? sep : ' ')].map((x) => x.trim());
    });
    const width = Math.max(1, ...parts.map((p) => p.length));
    if (width === 1) rep.warnings.push({ en: `The separator does not occur in “${t.columns[i].name}”.`, zh: `“${t.columns[i].name}”中没有出现这个分隔符。` });
    if (t.columns.length - (s.keepOriginal ? 0 : 1) + width > MAX_COLS) throw new UserError('Too many columns.', '列数太多。');
    const base = t.columns[i].name;
    const wanted = Array.from({ length: width }, (_, k) => s.names[k]?.trim() || `${base} ${k + 1}`);
    const others = t.columns.filter((_, k) => k !== i || s.keepOriginal).map((c) => c.name);
    const names = cleanHeaders([...others, ...wanted]).slice(others.length);
    const added = names.map((name, k) => ({ name, values: parts.map((p) => (p[k] === undefined || p[k] === '' ? null : p[k])) as Cell[] }));
    const columns = [...t.columns.slice(0, i + (s.keepOriginal ? 1 : 0)), ...added, ...t.columns.slice(i + 1)];
    rep.columnsDelta = added.length - (s.keepOriginal ? 0 : 1);
    rep.changed = parts.filter((p) => p.length > 1).length;
    for (let r = 0; r < parts.length && rep.samples.length < 4; r++) if (parts[r].length > 1) rep.samples.push({ column: base, before: t.columns[i].values[r], after: parts[r].join(' | ') });
    return { columns, src: t.src };
  },

  merge: (t, s, rep) => {
    const idx = s.columns.map((n) => findColumn(t, n));
    if (new Set(idx).size !== idx.length) throw new UserError('A column is listed twice.', '有一列重复了。');
    const values: Cell[] = t.src.map((_, r) => {
      const parts = idx.map((i) => t.columns[i].values[r]).filter((v) => !s.skipEmpty || !isEmpty(v)).map(cellText);
      const out = parts.join(s.separator);
      return out === '' ? null : out;
    });
    const remaining = t.columns.filter((_, k) => s.keepOriginal || !idx.includes(k));
    const [name] = cleanHeaders([...remaining.map((c) => c.name), s.name]).slice(remaining.length);
    if (name !== s.name.trim()) rep.warnings.push({ en: `A column “${s.name}” already exists, so the new one is “${name}”.`, zh: `已有名为“${s.name}”的列，新列命名为“${name}”。` });
    const at = Math.min(...idx);
    const before = t.columns.slice(0, at + 1).filter((_, k) => s.keepOriginal || !idx.includes(k)).length;
    const columns = [...remaining];
    columns.splice(s.keepOriginal ? Math.max(...idx) + 1 : before, 0, { name, values });
    rep.columnsDelta = 1 - (s.keepOriginal ? 0 : idx.length);
    rep.changed = values.filter((v) => v !== null).length;
    for (let r = 0; r < values.length && rep.samples.length < 4; r++) if (values[r] !== null) rep.samples.push({ column: name, before: idx.map((i) => cellText(t.columns[i].values[r])).join(' | '), after: values[r] });
    return { columns, src: t.src };
  },

  join: (t, s, rep) => join(t, s, rep),

  append: (t, s, rep) => append(t, s, rep),

  rename: (t, s, rep) => {
    const i = findColumn(t, s.column);
    const to = s.to.trim();
    if (!to) throw new UserError('The new name is empty.', '新名称为空。');
    if (t.columns.some((c, k) => k !== i && c.name.toLowerCase() === to.toLowerCase())) throw new UserError(`There is already a column named “${to}”.`, `已经有名为“${to}”的列。`);
    rep.changed = t.columns[i].name === to ? 0 : 1;
    return { columns: t.columns.map((c, k) => (k === i ? { name: to, values: c.values } : c)), src: t.src };
  },

  delete_columns: (t, s, rep) => {
    const idx = new Set(s.columns.map((n) => findColumn(t, n)));
    rep.columnsDelta = -idx.size;
    return { columns: t.columns.filter((_, k) => !idx.has(k)), src: t.src };
  },

  move_column: (t, s) => {
    const i = findColumn(t, s.column);
    const columns = t.columns.slice();
    const [c] = columns.splice(i, 1);
    columns.splice(Math.min(s.to, columns.length), 0, c);
    return { columns, src: t.src };
  },

  header_row: (t, s, rep) => {
    // Use a data row as the column names and drop it and everything above it
    let row = s.row;
    if (s.names.length) {
      // Reused on another file: look for the row with the expected names
      const norm = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
      const want = s.names.map(norm).filter(Boolean);
      const score = (cells: string[]) => want.filter((w) => cells.includes(w)).length / Math.max(1, want.length);
      if (score(t.columns.map((c) => norm(c.name))) >= 0.8) {
        rep.warnings.push({ en: 'The table already has these column names; nothing to do.', zh: '表格已经是这些列名，无需处理。' });
        return t;
      }
      let found = -1;
      for (let r = 0; r < Math.min(30, t.src.length) && found < 0; r++) if (score(t.columns.map((c) => norm(cellText(c.values[r])))) >= 0.8) found = r;
      if (found >= 0) row = found;
      else rep.warnings.push({ en: `No row with the expected column names was found; used row ${s.row + 1}.`, zh: `没有找到含预期列名的行，使用了第 ${s.row + 1} 行。` });
    }
    if (row >= t.src.length) throw new UserError(`There is no row ${row + 1}.`, `没有第 ${row + 1} 行。`);
    const names = cleanHeaders(t.columns.map((c) => cellText(c.values[row])));
    rep.removed = row + 1;
    const keep = Array.from({ length: t.src.length - row - 1 }, (_, k) => k + row + 1);
    const rest = pickRows(t, keep);
    return { columns: rest.columns.map((c, k) => ({ name: names[k], values: c.values })), src: rest.src };
  },
};

/** Fill in what a step should remember about the table it was made on (the header names of header_row). */
export function completeStep(t: Table, s: Step): Step {
  if (s.op === 'header_row' && !s.names.length && s.row < t.src.length) return { ...s, names: t.columns.map((c) => cellText(c.values[s.row])).filter((x) => x.trim() !== '') };
  if (s.op === 'set_cell' && s.was === undefined) {
    const r = t.src.indexOf(s.row);
    const c = t.columns.findIndex((x) => x.name === s.column);
    if (r >= 0 && c >= 0) return { ...s, was: t.columns[c].values[r] ?? null };
  }
  return s;
}

export function applyStep(t: Table, s: Step): { table: Table; report: StepReport } {
  const rep = report();
  const table = (APPLY[s.op] as Apply<typeof s.op>)(t, s as never, rep);
  return { table, report: rep };
}

export interface RecipeResult {
  table: Table;
  reports: StepReport[];
  /** Index of the first step that failed (later steps are not applied) */
  failed: { index: number; en: string; zh: string } | null;
}

/** Replay steps on a table. A failing step stops the replay and is reported, not thrown. */
export function applyRecipe(start: Table, steps: Step[], upTo = steps.length): RecipeResult {
  let table = start;
  const reports: StepReport[] = [];
  for (let k = 0; k < Math.min(upTo, steps.length); k++) {
    try {
      const r = applyStep(table, steps[k]);
      table = r.table;
      reports.push(r.report);
    } catch (e) {
      const en = (e as Error).message;
      return { table, reports, failed: { index: k, en, zh: (e as UserError).zh ?? en } };
    }
  }
  return { table, reports, failed: null };
}

/** halfWidth is exported for the profile; re-exported here so callers need one import. */
export { halfWidth };

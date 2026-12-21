// Column profiles: what kind of values a column holds and what looks wrong with them.
import { cellText, isEmpty, type Cell, type Table } from './model.ts';
import { kindOf } from './parse.ts';
import { fingerprint } from './cluster.ts';

export interface ColumnProfile {
  name: string;
  rows: number;
  empty: number;
  distinct: number;
  /** Most common kind of value */
  type: 'number' | 'date' | 'text' | 'empty' | 'mixed';
  counts: { number: number; numericText: number; date: number; text: number };
  top: { value: string; count: number }[];
  numeric?: { min: number; max: number; mean: number; sd: number; median: number };
  /** Things worth cleaning, each with a suggested step */
  issues: Issue[];
}

export interface Issue {
  kind: 'spaces' | 'case_variants' | 'numbers_as_text' | 'dates_as_text' | 'missing_tokens' | 'mixed_types' | 'outliers';
  count: number;
  en: string;
  zh: string;
  examples: string[];
  /** A step that would fix it (op and parameters, without columns) */
  fix?: Record<string, unknown>;
}

const MISSING = new Set(['na', 'n/a', 'nan', 'null', 'none', '-', '--', '?', '#n/a', '无', '缺失', '不详']);

export function profileColumn(t: Table, i: number, topN = 10): ColumnProfile {
  const c = t.columns[i];
  const counts = { number: 0, numericText: 0, date: 0, text: 0 };
  let empty = 0;
  const freq = new Map<string, number>();
  const nums: number[] = [];
  let spaces = 0;
  const spaceEx: string[] = [];
  let missingTok = 0;
  const missingEx = new Set<string>();
  const numericTextEx: string[] = [];
  const dateEx: string[] = [];
  let writtenDates = 0;
  for (const v of c.values as Cell[]) {
    const k = kindOf(v);
    if (k === 'empty') {
      empty++;
      continue;
    }
    const text = cellText(v);
    freq.set(text, (freq.get(text) ?? 0) + 1);
    if (k === 'number') {
      counts.number++;
      nums.push(v as number);
    } else if (k === 'numeric-text') {
      counts.numericText++;
      if (numericTextEx.length < 3) numericTextEx.push(text);
    } else if (k === 'date') {
      counts.date++;
      if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}(:\d{2})?)?$/.test(text.trim())) {
        writtenDates++;
        if (dateEx.length < 3) dateEx.push(text);
      }
    } else counts.text++;
    if (typeof v === 'string') {
      if (v !== v.trim() || /\s{2,}/.test(v)) {
        spaces++;
        if (spaceEx.length < 3) spaceEx.push(JSON.stringify(v));
      }
      if (MISSING.has(v.trim().toLowerCase())) {
        missingTok++;
        missingEx.add(v.trim());
      }
    }
  }
  const filled = c.values.length - empty;
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, topN).map(([value, count]) => ({ value, count }));
  const numberish = counts.number + counts.numericText;
  const ranked = [
    ['number', numberish],
    ['date', counts.date],
    ['text', counts.text - missingTok],
  ] as const;
  const best = [...ranked].sort((a, b) => b[1] - a[1])[0];
  const type: ColumnProfile['type'] = !filled || best[1] === 0 ? (filled ? 'text' : 'empty') : best[1] >= (filled - missingTok) * 0.9 ? best[0] : 'mixed';
  const issues: Issue[] = [];
  if (spaces)
    issues.push({ kind: 'spaces', count: spaces, en: `${spaces} value(s) have extra spaces`, zh: `${spaces} 个值有多余空格`, examples: spaceEx, fix: { op: 'trim' } });
  if (missingTok)
    issues.push({ kind: 'missing_tokens', count: missingTok, en: `${missingTok} value(s) look like “missing” (${[...missingEx].slice(0, 4).join(', ')})`, zh: `${missingTok} 个值表示缺失（${[...missingEx].slice(0, 4).join('、')}）`, examples: [...missingEx].slice(0, 3), fix: { op: 'missing' } });
  // Identifiers, codes and phone numbers are often meant to stay text
  const idLike = /(^|\b|_)(id|no|nr|code|zip|postcode|postal|phone|tel|mobile|sku|isbn)(\b|_|$)|编号|代码|号码|电话|手机|邮编|学号|工号/i.test(c.name);
  if (counts.numericText && numberish >= (filled - missingTok) * 0.6 && !idLike)
    issues.push({ kind: 'numbers_as_text', count: counts.numericText, en: `${counts.numericText} number(s) stored as text`, zh: `${counts.numericText} 个数字以文字形式保存`, examples: numericTextEx, fix: { op: 'to_number' } });
  if (writtenDates && counts.date >= (filled - missingTok) * 0.6)
    issues.push({ kind: 'dates_as_text', count: writtenDates, en: `${writtenDates} date(s) not in YYYY-MM-DD form`, zh: `${writtenDates} 个日期不是 YYYY-MM-DD 格式`, examples: dateEx, fix: { op: 'to_date' } });
  // Same text apart from case and spacing: "Beijing", "beijing ", "BEIJING"
  const variants = new Map<string, Set<string>>();
  for (const k of freq.keys()) {
    const norm = fingerprint(k) || k.trim().toLowerCase();
    if (!variants.has(norm)) variants.set(norm, new Set());
    variants.get(norm)!.add(k);
  }
  const groups = [...variants.values()].filter((s) => s.size > 1);
  if (groups.length && counts.text)
    issues.push({ kind: 'case_variants', count: groups.length, en: `${groups.length} value(s) written in several ways (case, spaces or punctuation)`, zh: `${groups.length} 个值有多种写法（大小写、空格、标点等不同）`, examples: [...groups[0]].slice(0, 3), fix: { op: 'cluster' } });
  if (type === 'mixed' || (type === 'number' && counts.text - missingTok > 0)) {
    const n = type === 'number' ? counts.text - missingTok : Math.min(...ranked.filter((r) => r[1] > 0).map((r) => r[1]));
    if (n > 0) issues.push({ kind: 'mixed_types', count: n, en: `${n} value(s) do not match the rest of the column`, zh: `${n} 个值与这一列的其他值类型不一致`, examples: [] });
  }
  let numeric: ColumnProfile['numeric'];
  if (nums.length) {
    const sorted = nums.slice().sort((a, b) => a - b);
    const mean = nums.reduce((s, v) => s + v, 0) / nums.length;
    const sd = nums.length > 1 ? Math.sqrt(nums.reduce((s, v) => s + (v - mean) ** 2, 0) / (nums.length - 1)) : 0;
    const q = (p: number) => {
      const x = (sorted.length - 1) * p;
      const lo = Math.floor(x);
      return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (x - lo);
    };
    numeric = { min: sorted[0], max: sorted[sorted.length - 1], mean, sd, median: q(0.5) };
    // Tukey's fences (3 × IQR: only far-out values)
    const q1 = q(0.25);
    const q3 = q(0.75);
    const iqr = q3 - q1;
    if (iqr > 0 && nums.length >= 8) {
      const far = sorted.filter((v) => v < q1 - 3 * iqr || v > q3 + 3 * iqr);
      if (far.length)
        issues.push({ kind: 'outliers', count: far.length, en: `${far.length} value(s) far outside the rest (beyond 3 × IQR)`, zh: `${far.length} 个值远离其余数据（超出 3 倍四分位距）`, examples: far.slice(0, 3).map(String) });
    }
  }
  return { name: c.name, rows: c.values.length, empty, distinct: freq.size, type, counts, top, numeric, issues };
}

export interface TableProfile {
  rows: number;
  columns: number;
  emptyRows: number;
  duplicateRows: number;
  /** A data row that looks like the real column names (the file starts with a title or notes) */
  headerRow: number | null;
}

/** Column names like A, B, C (or "B 2") were made up because the header cells were empty. */
const madeUp = (n: string) => /^[A-Z]{1,2}( \d+)?$/.test(n);

function findHeaderRow(t: Table): number | null {
  if (t.columns.length < 2) return null;
  const named = t.columns.filter((c) => !madeUp(c.name)).length;
  if (named > t.columns.length / 2) return null;
  // The first of the top rows where most cells are short, distinct text
  for (let r = 0; r < Math.min(10, t.src.length); r++) {
    const cells = t.columns.map((c) => c.values[r]);
    const texts = cells.filter((v) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= 60 && kindOf(v) === 'text') as string[];
    if (texts.length >= Math.max(2, t.columns.length * 0.6) && new Set(texts.map((s) => s.trim().toLowerCase())).size === texts.length) return r;
  }
  return null;
}

export function profileTable(t: Table): TableProfile {
  let emptyRows = 0;
  const seen = new Set<string>();
  let dup = 0;
  for (let r = 0; r < t.src.length; r++) {
    if (t.columns.every((c) => isEmpty(c.values[r]))) {
      emptyRows++;
      continue;
    }
    const key = t.columns.map((c) => cellText(c.values[r]).trim()).join('\u0001');
    if (seen.has(key)) dup++;
    else seen.add(key);
  }
  return { rows: t.src.length, columns: t.columns.length, emptyRows, duplicateRows: dup, headerRow: findHeaderRow(t) };
}

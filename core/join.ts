// Putting a second table to the first: columns looked up by a key (join), or rows underneath (append).
// The second table is kept inside the step, so that the recipe stays complete and can be replayed.
import { cellText, cleanHeaders, findColumn, isEmpty, MAX_CELLS, MAX_COLS, MAX_ROWS, UserError, type Cell, type OtherTable, type StepOf, type Table } from './model.ts';
import type { StepReport } from './steps.ts';
import { halfWidth } from './parse.ts';

/** Row numbers from here on belong to rows that a step has added. */
export const ADDED = 1_000_000;
const nextBlock = (t: Table) => (Math.floor(t.src.reduce((m, v) => Math.max(m, v), 0) / ADDED) + 1) * ADDED;

const asTable = (o: OtherTable): Table => ({ columns: o.columns.map((name, c) => ({ name, values: o.rows.map((r) => r[c] ?? null) })), src: o.rows.map((_, i) => i) });

/** What two cells are compared by. Loosely: "7", 7 and "7.0" are the same, and so are "Ana " and "ana"; "007" stays apart from "7". */
export function joinKey(v: Cell, exact: boolean): string {
  const s = cellText(v);
  if (exact) return s;
  const t = halfWidth(s).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const m = t.match(/^(-?)(0|[1-9]\d*)(?:\.(\d*?)0*)?$/);
  if (!m) return t;
  const plain = m[2] + (m[3] ? `.${m[3]}` : '');
  return (plain === '0' ? '' : m[1]) + plain;
}

function limits(rows: number, columns: number) {
  if (columns > MAX_COLS) throw new UserError(`The result would have more than ${MAX_COLS} columns.`, `结果会超过 ${MAX_COLS} 列。`);
  if (rows > MAX_ROWS || rows * columns > MAX_CELLS) throw new UserError(`The result would be too large (${rows.toLocaleString('en')} rows). Is the key column the right one?`, `结果会太大（${rows.toLocaleString('en')} 行）。对应的列选对了吗？`);
}

export function join(t: Table, s: StepOf<'join'>, rep: StepReport): Table {
  const o = asTable(s.other);
  const here = s.on.map((k) => findColumn(t, k.here));
  const there = s.on.map((k) => findColumn(o, k.there));
  if (new Set(there).size !== there.length || new Set(here).size !== here.length) throw new UserError('A column is used twice as a key.', '同一列被用了两次来对应。');
  const take = s.take.length ? [...new Set(s.take.map((c) => findColumn(o, c)))] : o.columns.map((_, i) => i).filter((i) => !there.includes(i));
  const exact = s.match === 'exact';
  // An empty key never matches: two people without a number are not the same person
  const key = (x: Table, idx: number[], r: number): string | null => (idx.some((i) => isEmpty(x.columns[i].values[r])) ? null : JSON.stringify(idx.map((i) => joinKey(x.columns[i].values[r], exact))));

  const index = new Map<string, number[]>();
  for (let r = 0; r < o.src.length; r++) {
    const k = key(o, there, r);
    if (k === null) continue;
    const l = index.get(k);
    if (l) l.push(r);
    else index.set(k, [r]);
  }
  const left: number[] = [];
  const right: number[] = [];
  const src: number[] = [];
  const base = nextBlock(t);
  const used = new Set<string>();
  const doubled = new Set<string>();
  const missing: string[] = [];
  let unmatched = 0;
  let copies = 0;
  for (let r = 0; r < t.src.length; r++) {
    const k = key(t, here, r);
    const hits = k === null ? undefined : index.get(k);
    if (!hits) {
      unmatched++;
      const shown = here.map((i) => cellText(t.columns[i].values[r])).join(' / ');
      if (missing.length < 3 && k !== null && !missing.includes(shown)) missing.push(shown);
      if (s.kind !== 'both') left.push(r), right.push(-1), src.push(t.src[r]);
      continue;
    }
    used.add(k!);
    if (hits.length > 1) doubled.add(k!);
    for (const [i, h] of (s.many === 'all' ? hits : hits.slice(0, 1)).entries()) {
      left.push(r), right.push(h), src.push(i ? base + MAX_ROWS + copies++ : t.src[r]);
      if (left.length > MAX_ROWS) limits(left.length, t.columns.length + take.length);
    }
  }
  let alone = 0;
  for (let r = 0; r < o.src.length; r++) {
    const k = key(o, there, r);
    if (k !== null && used.has(k)) continue;
    alone++;
    if (s.kind === 'all') left.push(-1), right.push(r), src.push(base + r);
  }
  limits(left.length, t.columns.length + take.length);

  const names = cleanHeaders([...t.columns.map((c) => c.name), ...take.map((i) => o.columns[i].name)]).slice(t.columns.length);
  const columns = [
    ...t.columns.map((c, i) => {
      const k = here.indexOf(i);
      return { name: c.name, values: left.map((l, n) => (l >= 0 ? c.values[l] : k >= 0 ? o.columns[there[k]].values[right[n]] : null)) };
    }),
    ...take.map((i, n) => ({ name: names[n], values: right.map((r) => (r < 0 ? null : o.columns[i].values[r])) })),
  ];

  const total = t.src.length;
  rep.columnsDelta = take.length;
  rep.changed = total - unmatched;
  rep.removed = s.kind === 'both' ? unmatched : 0;
  rep.added = left.length - (total - rep.removed);
  const first = right.findIndex((r) => r >= 0);
  if (first >= 0) for (const [n, i] of take.slice(0, 3).entries()) rep.samples.push({ column: names[n], before: here.map((h, k) => cellText(left[first] >= 0 ? t.columns[h].values[left[first]] : o.columns[there[k]].values[right[first]])).join(' / '), after: o.columns[i].values[right[first]] });
  const eg = missing.length ? [` (${missing.map((x) => `“${x}”`).join(', ')}${unmatched > missing.length ? ' …' : ''})`, `（${missing.map((x) => `“${x}”`).join('、')}${unmatched > missing.length ? ' 等' : ''}）`] : ['', ''];
  if (total && unmatched === total) rep.warnings.push({ en: 'No row was found in the other table. Check which columns belong together.', zh: '没有一行能在另一张表里找到。请检查对应的列是否选对。' });
  else if (unmatched) rep.warnings.push({ en: `${unmatched} of ${total} rows have no match in “${s.other.name}”${eg[0]}${s.kind === 'both' ? ' and were removed' : ''}.`, zh: `${total} 行中有 ${unmatched} 行在“${s.other.name}”里找不到对应${eg[1]}${s.kind === 'both' ? '，已删除' : ''}。` });
  if (doubled.size)
    rep.warnings.push(
      s.many === 'all'
        ? { en: `${doubled.size} keys occur more than once in “${s.other.name}”, so ${copies} rows were repeated.`, zh: `有 ${doubled.size} 个值在“${s.other.name}”里出现多次，因此多出了 ${copies} 行。` }
        : { en: `${doubled.size} keys occur more than once in “${s.other.name}”; the first row was used.`, zh: `有 ${doubled.size} 个值在“${s.other.name}”里出现多次，只用了第一行。` },
    );
  if (alone && s.kind !== 'all') rep.warnings.push({ en: `${alone} rows of “${s.other.name}” were not used.`, zh: `“${s.other.name}”里有 ${alone} 行没有用到。` });
  const renamed = take.map((i, n) => [o.columns[i].name, names[n]]).filter(([a, b]) => a !== b);
  if (renamed.length) rep.warnings.push({ en: `Column names that already exist were changed: ${renamed.slice(0, 3).map(([a, b]) => `“${a}” → “${b}”`).join(', ')}.`, zh: `列名重复，已改名：${renamed.slice(0, 3).map(([a, b]) => `“${a}” → “${b}”`).join('、')}。` });
  return { columns, src };
}

export function append(t: Table, s: StepOf<'append'>, rep: StepReport): Table {
  const o = asTable(s.other);
  const norm = (x: string) => halfWidth(x).replace(/\s+/g, ' ').trim().toLowerCase();
  const at = new Map(o.columns.map((c, i) => [norm(c.name), i]));
  const pair = t.columns.map((c) => at.get(norm(c.name)) ?? -1);
  if (pair.every((i) => i < 0)) throw new UserError('The two tables have no column name in common.', '两张表没有相同的列名。');
  const extra = o.columns.map((_, i) => i).filter((i) => !pair.includes(i));
  const n = t.src.length;
  const [own, added] = [new Array<Cell>(n).fill(null), new Array<Cell>(o.src.length).fill(null)];
  const columns = [
    ...t.columns.map((c, k) => ({ name: c.name, values: c.values.concat(pair[k] < 0 ? added : o.columns[pair[k]].values) })),
    ...(s.newColumns ? extra.map((i) => ({ name: o.columns[i].name, values: own.concat(o.columns[i].values) })) : []),
  ];
  if (s.sourceColumn.trim()) {
    const [name] = cleanHeaders([...columns.map((c) => c.name), s.sourceColumn]).slice(columns.length);
    columns.push({ name, values: [...new Array<Cell>(n).fill(s.hereName || null), ...new Array<Cell>(o.src.length).fill(s.other.name)] });
  }
  limits(n + o.src.length, columns.length);
  rep.added = o.src.length;
  rep.columnsDelta = columns.length - t.columns.length;
  const names = (l: string[]) => [l.slice(0, 4).map((x) => `“${x}”`).join(', ') + (l.length > 4 ? ' …' : ''), l.slice(0, 4).map((x) => `“${x}”`).join('、') + (l.length > 4 ? ' 等' : '')];
  const gone = t.columns.filter((_, k) => pair[k] < 0).map((c) => c.name);
  if (gone.length) rep.warnings.push({ en: `“${s.other.name}” has no ${names(gone)[0]}; those cells are empty.`, zh: `“${s.other.name}”里没有${names(gone)[1]}，这些格子留空。` });
  if (extra.length && !s.newColumns) rep.warnings.push({ en: `Columns only in “${s.other.name}” were left out: ${names(extra.map((i) => o.columns[i].name))[0]}.`, zh: `只在“${s.other.name}”里有的列没有加入：${names(extra.map((i) => o.columns[i].name))[1]}。` });
  const base = nextBlock(t);
  return { columns, src: t.src.concat(o.src.map((i) => base + i)) };
}

/** Columns that most likely belong together: the same name first, then the most values in common. */
export function guessKey(t: Table, other: OtherTable): { here: string; there: string } | null {
  const o = asTable(other);
  let best: { here: string; there: string } | null = null;
  let top = 0;
  for (const c of t.columns) {
    const mine = new Set(c.values.slice(0, 2000).filter((v) => !isEmpty(v)).map((v) => joinKey(v, false)));
    if (!mine.size) continue;
    for (const d of o.columns) {
      const theirs = new Set(d.values.filter((v) => !isEmpty(v)).map((v) => joinKey(v, false)));
      let hit = 0;
      for (const k of mine) if (theirs.has(k)) hit++;
      if (!hit) continue;
      // A key has many different values; "m / f" in common says little
      const unique = theirs.size / Math.max(1, d.values.length);
      const score = (hit / mine.size) * unique * Math.min(1, mine.size / 5) + (joinKey(c.name, false) === joinKey(d.name, false) ? 0.3 : 0);
      if (score > top) (top = score), (best = { here: c.name, there: d.name });
    }
  }
  return best;
}

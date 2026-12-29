import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStep, parseProject, emptyProject, type Cell, type Table } from '../core/model.ts';
import { applyRecipe, applyStep } from '../core/steps.ts';
import { ADDED, guessKey, joinKey } from '../core/join.ts';
import { recipeMarkdown } from '../core/describe.ts';

const T = (o: Record<string, Cell[]>): Table => ({ columns: Object.entries(o).map(([name, values]) => ({ name, values })), src: Object.values(o)[0].map((_, i) => i) });
const other = (name: string, o: Record<string, Cell[]>) => ({ name, columns: Object.keys(o), rows: Object.values(o)[0].map((_, i) => Object.values(o).map((v) => v[i])) });
const col = (t: Table, n: string) => t.columns.find((c) => c.name === n)!.values;

const left = T({ id: ['1', '02', 'B ', null, '9'], x: [10, 20, 30, 40, 50] });
const right = other('r.csv', { ID: [1, '02', 'b', 'b', 7, null], y: ['one', 'two', 'b1', 'b2', 'seven', 'none'], x: ['p', 'q', 'r', 's', 't', 'u'] });

test('keys: numbers and text agree, codes with leading zeros stay apart', () => {
  assert.equal(joinKey('7.00', false), joinKey(7, false));
  assert.equal(joinKey('ＡＢ １', false), joinKey('ab 1', false));
  assert.notEqual(joinKey('007', false), joinKey('7', false));
  assert.notEqual(joinKey('12345678901234567891', false), joinKey('12345678901234567890', false));
  assert.equal(joinKey('-0.0', false), joinKey(0, false));
  assert.notEqual(joinKey('Ana', true), joinKey('ana', true));
});
test('left join keeps every row, in order, and tells what did not match', () => {
  const { table: t, report: r } = applyStep(left, makeStep({ op: 'join', other: right, on: [{ here: 'id', there: 'ID' }] }));
  assert.deepEqual(t.columns.map((c) => c.name), ['id', 'x', 'y', 'x 2']);
  assert.deepEqual(col(t, 'y'), ['one', 'two', 'b1', null, null]);
  assert.deepEqual(t.src, left.src);
  assert.equal(r.changed, 3);
  const w = r.warnings.map((x) => x.en).join('\n');
  assert.match(w, /2 of 5 rows have no match.*“9”/);
  assert.match(w, /1 keys occur more than once.*first row was used/);
  assert.match(w, /2 rows of “r.csv” were not used/);
  assert.match(w, /“x” → “x 2”/);
});
test('both, all and several matches; added rows have numbers of their own', () => {
  const step = (o: object) => makeStep({ op: 'join', other: right, on: [{ here: 'id', there: 'ID' }], take: ['y'], ...o });
  const both = applyStep(left, step({ kind: 'both', many: 'all' }));
  assert.deepEqual(col(both.table, 'y'), ['one', 'two', 'b1', 'b2']);
  assert.deepEqual([both.report.removed, both.report.added], [2, 1]);
  const all = applyStep(left, step({ kind: 'all' }));
  assert.deepEqual(col(all.table, 'y'), ['one', 'two', 'b1', null, null, 'seven', 'none']);
  assert.deepEqual(col(all.table, 'id'), ['1', '02', 'B ', null, '9', 7, null]);
  assert.deepEqual(col(all.table, 'x').slice(5), [null, null]);
  for (const t of [both.table, all.table]) assert.equal(new Set(t.src).size, t.src.length);
  const edit = applyStep(all.table, makeStep({ op: 'set_cell', column: 'x', row: all.table.src[5], value: 5 }));
  assert.equal(col(edit.table, 'x')[5], 5);
});
test('random joins agree with comparing every pair of rows', () => {
  let seed = 3;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
  for (let k = 0; k < 200; k++) {
    const make = (n: number) => ({ a: Array.from({ length: n }, () => (rnd(8) ? rnd(6) : null)), b: Array.from({ length: n }, () => 'uvw'[rnd(3)]), n: Array.from({ length: n }, (_, i) => i) });
    const [l, r] = [make(1 + rnd(12)), make(1 + rnd(12))];
    const kind = (['left', 'both', 'all'] as const)[k % 3];
    const two = k % 2 === 0;
    const same = (i: number, j: number) => l.a[i] !== null && l.a[i] === r.a[j] && (!two || l.b[i] === r.b[j]);
    const want: [number | null, number | null][] = [];
    l.n.forEach((i) => { const h = r.n.filter((j) => same(i, j)); h.forEach((j) => want.push([i, j])); if (!h.length && kind !== 'both') want.push([i, null]); });
    if (kind === 'all') r.n.forEach((j) => l.n.some((i) => same(i, j)) || want.push([null, j]));
    const { table } = applyStep(T(l), makeStep({ op: 'join', other: other('r', { a: r.a, b: r.b, m: r.n }), on: [{ here: 'a', there: 'a' }, ...(two ? [{ here: 'b', there: 'b' }] : [])], kind, many: 'all', take: ['m'] }));
    assert.deepEqual(table.src.map((_, i) => [col(table, 'n')[i], col(table, 'm')[i]]), want);
  }
});
test('append matches columns by name and can say where rows come from', () => {
  const o = other('feb.csv', { X: [1, 2], ID: ['a', 'b'], extra: ['e', 'f'] });
  const a = applyStep(left, makeStep({ op: 'append', other: o, sourceColumn: 'file', hereName: 'jan.csv' }));
  assert.deepEqual(a.table.columns.map((c) => c.name), ['id', 'x', 'extra', 'file']);
  assert.deepEqual(col(a.table, 'id').slice(-2), ['a', 'b']);
  assert.deepEqual(col(a.table, 'extra'), [null, null, null, null, null, 'e', 'f']);
  assert.deepEqual(col(a.table, 'file').slice(3, 6), ['jan.csv', 'jan.csv', 'feb.csv']);
  assert.deepEqual(a.table.src.slice(-2), [ADDED, ADDED + 1]);
  const b = applyStep(a.table, makeStep({ op: 'append', other: o, newColumns: false }));
  assert.equal(new Set(b.table.src).size, 9);
  assert.throws(() => applyStep(left, makeStep({ op: 'append', other: other('z', { q: [1] }) })), /no column name in common/);
});
test('a wrong key gives a clear message, not millions of rows', () => {
  const n = 1000;
  const same = Array(n).fill('m');
  assert.throws(() => applyStep(T({ s: same }), makeStep({ op: 'join', other: other('r', { s: same, v: same }), on: [{ here: 's', there: 's' }], many: 'all' })), /too large/);
  assert.throws(() => makeStep({ op: 'join', other: { name: 'r', columns: ['a', 'A'], rows: [] }, on: [{ here: 'a', there: 'a' }] }), /same name/);
});
test('the key is guessed from names and values, and the recipe survives saving', () => {
  const people = T({ sex: ['m', 'f', 'm', 'f', 'm', 'f'], no: ['1', '2', '3', '4', '5', '6'] });
  const marks = other('marks.xlsx', { gender: ['m', 'f', 'm', 'f'], student: [3, 1, 2, 9], mark: [70, 80, 90, 60] });
  assert.deepEqual(guessKey(people, marks), { here: 'no', there: 'student' });
  const steps = [makeStep({ op: 'join', other: marks, on: [{ here: 'no', there: 'student' }], take: ['mark'] })];
  const p = parseProject(JSON.parse(JSON.stringify({ ...emptyProject('t'), steps })));
  assert.deepEqual(col(applyRecipe(people, p.steps).table, 'mark'), [80, 90, 70, null, null, null]);
  assert.match(recipeMarkdown('t', 'a.csv', p.steps, 'en', '1'), /Look up “mark” in “marks.xlsx” \(4 rows\) by “no” = “student”/);
  assert.match(recipeMarkdown('t', 'a.csv', p.steps, 'zh', '1'), /按 “no” = “student” 从“marks.xlsx”（4 行）带入“mark”/);
});

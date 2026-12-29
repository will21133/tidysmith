// Cleaning steps, parsing, profiles and clustering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStep, sourceTable, type Cell, type Table } from '../core/model.ts';
import { applyRecipe, applyStep } from '../core/steps.ts';
import { parseDate, parseNumber, guessDateOrder, guessDecimal, excelSerialToDate } from '../core/parse.ts';
import { decodeBytes, detectDelimiter, parseDelimited, splitDelimited, toDelimited } from '../core/csv.ts';
import { profileColumn, profileTable } from '../core/profile.ts';
import { editDistance, findClusters, fingerprint, ngramFingerprint } from '../core/cluster.ts';
import { recipeMarkdown, stepTitle } from '../core/describe.ts';
import { STEP_OPS } from '../core/model.ts';

const table = (cols: Record<string, Cell[]>): Table => {
  const names = Object.keys(cols);
  const n = Math.max(...names.map((k) => cols[k].length));
  return { columns: names.map((name) => ({ name, values: Array.from({ length: n }, (_, i) => cols[name][i] ?? null) })), src: Array.from({ length: n }, (_, i) => i) };
};
const run = (t: Table, s: Record<string, unknown>) => applyStep(t, makeStep(s));
const col = (t: Table, name: string) => t.columns.find((c) => c.name === name)!.values;

test('numbers as people write them', () => {
  const o = { decimal: '.' as const, percent: 'number' as const, stripUnits: true };
  const cases: [string, number | null][] = [
    ['1,234.5', 1234.5], ['(45)', -45], ['−7', -7], ['12 %', 12], ['$3.20', 3.2], ['¥1,200', 1200], ['3.5 kg', 3.5], ['12.5°C', 12.5],
    ['1.2万', 12000], ['3亿', 3e8], ['1.1k', 1100], ['１２３', 123], ['1e3', 1000], ['2.5E-3 mol', 0.0025], ['.5', 0.5], ['+4', 4],
    ['abc', null], ['-', null], ['1,2,3', null], ['', null], ['12-3', null],
  ];
  for (const [s, want] of cases) assert.equal(parseNumber(s, o), want, s);
  assert.equal(parseNumber('12%', { ...o, percent: 'fraction' }), 0.12);
  assert.equal(parseNumber('1.234,5', { ...o, decimal: ',' }), 1234.5);
  assert.equal(parseNumber('3,14', { ...o, decimal: ',' }), 3.14);
  assert.equal(parseNumber('3 kg', { ...o, stripUnits: false }), null);
  assert.equal(guessDecimal(['1.234,5', '3,14', '10']), ',');
  assert.equal(guessDecimal(['1,234.5', '3.14', '10']), '.');
});

test('dates as people write them', () => {
  const cases: [string, string | null][] = [
    ['2024-03-05', '2024-03-05'], ['2024/3/5', '2024-03-05'], ['2024.03.05', '2024-03-05'], ['20240305', '2024-03-05'],
    ['05/03/2024', '2024-03-05'], ['5.3.24', '2024-03-05'], ['5 March 2024', '2024-03-05'], ['14-Mar-24', '2024-03-14'],
    ['March 5, 2024', '2024-03-05'], ['Mar 5 2024', '2024-03-05'], ['2024年3月5日', '2024-03-05'], ['2024年3月5号', '2024-03-05'],
    ['2024-03-05 14:30', '2024-03-05 14:30'], ['2024-03-05T08:05:09Z', '2024-03-05 08:05:09'], ['2024年3月5日 下午3:05', '2024-03-05 15:05'],
    ['2024-03-05 11:20 PM', '2024-03-05 23:20'], ['31/02/2024', null], ['2024-13-01', null], ['soon', null], ['2024-02-29', '2024-02-29'], ['2023-02-29', null],
  ];
  for (const [s, want] of cases) assert.equal(parseDate(s, 'DMY'), want, s);
  assert.equal(parseDate('03/04/2024', 'MDY'), '2024-03-04');
  assert.equal(parseDate('2024-03-05 14:30', 'DMY', false), '2024-03-05');
  assert.deepEqual(guessDateOrder(['13/04/2024', '01/02/2024']), { order: 'DMY', ambiguous: false });
  assert.deepEqual(guessDateOrder(['04/13/2024', '01/02/2024']), { order: 'MDY', ambiguous: false });
  assert.equal(guessDateOrder(['01/02/2024']).ambiguous, true);
  assert.equal(excelSerialToDate(45356), '2024-03-05');
  assert.equal(excelSerialToDate(45356.5), '2024-03-05 12:00');
});

test('CSV reading: quotes, newlines in fields, BOM, delimiters, encodings', () => {
  assert.deepEqual(splitDelimited('a,"b,c","d ""q"""\r\n1,"x\ny",3\n', ','), [['a', 'b,c', 'd "q"'], ['1', 'x\ny', '3']]);
  assert.equal(detectDelimiter('a;b;c\n1;2;3\n'), ';');
  assert.equal(detectDelimiter('a\tb\n1\t2\n'), '\t');
  assert.equal(detectDelimiter('name,note\nx,"a; b; c"\n'), ',');
  const raw = parseDelimited('\uFEFFName,,Name\n1,2,3\n4,5,6,,\n');
  assert.deepEqual(raw.header, ['Name', 'B', 'Name 2']);
  assert.deepEqual(raw.rows[1], ['4', '5', '6']);
  // GB18030 (Chinese Excel) and UTF-16
  const gbk = new Uint8Array([0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0x61, 0x0a]); // 姓名,a
  assert.equal(decodeBytes(gbk).encoding, 'gb18030');
  assert.ok(decodeBytes(gbk).text.startsWith('姓名'));
  const u16 = new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x2c, 0x00, 0x62, 0x00]);
  assert.equal(decodeBytes(u16).text, 'a,b');
  // Writing quotes what needs quoting
  const t = table({ a: ['x,y', ' lead', 'q"', 1.5, null] });
  assert.equal(toDelimited(t), 'a\r\n"x,y"\r\n" lead"\r\n"q"""\r\n1.5\r\n\r\n');
});

test('text steps: trim, case, replace, missing', () => {
  const t = table({ a: ['  New   York ', 'boston', 'N/A', '\u3000上海\u3000', '-'], b: ['x', 'y', 'z', 'w', 'v'] });
  let r = run(t, { op: 'trim' });
  assert.deepEqual(col(r.table, 'a'), ['New York', 'boston', 'N/A', '上海', '-']);
  assert.equal(r.report.changed, 2);
  r = run(r.table, { op: 'case', columns: ['a'], mode: 'title' });
  assert.equal(col(r.table, 'a')[1], 'Boston');
  r = run(r.table, { op: 'missing', columns: ['a'] });
  assert.deepEqual(col(r.table, 'a'), ['New York', 'Boston', null, '上海', null]);
  r = run(r.table, { op: 'replace', columns: ['a'], find: 'new', replace: 'NEW', matchCase: false });
  assert.equal(col(r.table, 'a')[0], 'NEW York');
  r = run(r.table, { op: 'replace', columns: ['a'], find: '^(\\w+) (\\w+)$', replace: '$2, $1', regex: true });
  assert.equal(col(r.table, 'a')[0], 'York, NEW');
  // Plain mode treats $ literally
  r = run(table({ p: ['5 USD'] }), { op: 'replace', find: 'USD', replace: '$' });
  assert.equal(col(r.table, 'p')[0], '5 $');
  assert.throws(() => run(t, { op: 'replace', find: '(', regex: true }), /regular expression/);
  assert.throws(() => run(t, { op: 'trim', columns: ['nope'] }), /No column "nope"/);
});

test('conversions report what they could not convert', () => {
  const t = table({ n: ['1,200', '3.5 kg', 'twelve', null, '45%'], d: ['2024-03-05', '05/03/2024', 'later', null, '2024年3月7日'] });
  let r = run(t, { op: 'to_number', columns: ['n'] });
  assert.deepEqual(col(r.table, 'n'), [1200, 3.5, 'twelve', null, 45]);
  assert.match(r.report.warnings[0].en, /1 cell\(s\) are not numbers.*twelve/);
  r = run(t, { op: 'to_number', columns: ['n'], invalid: 'empty', percent: 'fraction' });
  assert.deepEqual(col(r.table, 'n'), [1200, 3.5, null, null, 0.45]);
  r = run(t, { op: 'to_date', columns: ['d'] });
  assert.deepEqual(col(r.table, 'd'), ['2024-03-05', '2024-03-05', 'later', null, '2024-03-07']);
  assert.ok(r.report.warnings.some((w) => /could be day-first/.test(w.en)));
  r = run(table({ s: [45356, 45357.25] }), { op: 'to_date', excelSerial: true });
  assert.deepEqual(col(r.table, 's'), ['2024-03-05', '2024-03-06 06:00']);
  r = run(table({ v: [1.5, 2] }), { op: 'to_text' });
  assert.deepEqual(col(r.table, 'v'), ['1.5', '2']);
});

test('fill, map, set cell', () => {
  const t = table({ g: ['A', null, '', 'B', null], v: [1, 2, 3, 4, 5] });
  assert.deepEqual(col(run(t, { op: 'fill', columns: ['g'], mode: 'down' }).table, 'g'), ['A', 'A', 'A', 'B', 'B']);
  assert.deepEqual(col(run(t, { op: 'fill', columns: ['g'], mode: 'up' }).table, 'g'), ['A', 'B', 'B', 'B', null]);
  assert.deepEqual(col(run(t, { op: 'fill', columns: ['g'], mode: 'value', value: '?' }).table, 'g'), ['A', '?', '?', 'B', '?']);
  const m = run(t, { op: 'map_values', column: 'g', mapping: [{ from: ['A', 'B'], to: 'AB' }] });
  assert.deepEqual(col(m.table, 'g'), ['AB', null, '', 'AB', null]);
  // set_cell follows the original row even after rows were removed or sorted
  const sorted = run(t, { op: 'sort', column: 'v', descending: true }).table;
  const s = run(sorted, { op: 'set_cell', column: 'v', row: 1, value: 99 });
  assert.equal(col(s.table, 'v')[s.table.src.indexOf(1)], 99);
  const gone = run(run(t, { op: 'filter', column: 'v', test: 'gt', value: '3', action: 'keep' }).table, { op: 'set_cell', column: 'v', row: 0, value: 7 });
  assert.match(gone.report.warnings[0].en, /no longer in the table/);
});

test('row steps: empty rows, duplicates, filters, sort', () => {
  const t = table({ name: ['Ann', 'ann ', null, 'Bob', 'Ann'], n: [1, 1, null, 2, 1] });
  let r = run(t, { op: 'drop_empty_rows' });
  assert.equal(r.report.removed, 1);
  r = run(r.table, { op: 'dedupe' });
  assert.deepEqual(r.table.src, [0, 1, 3]);
  r = run(table({ name: ['Ann', 'ann ', 'Bob'], n: [1, 1, 2] }), { op: 'dedupe', columns: ['name'], ignoreCase: true, keep: 'last' });
  assert.deepEqual(r.table.src, [1, 2]);
  const f = table({ x: ['10', '2', 'abc', null, '7.5'] });
  assert.deepEqual(run(f, { op: 'filter', column: 'x', test: 'gt', value: '5' }).table.src, [0, 4]);
  assert.deepEqual(run(f, { op: 'filter', column: 'x', test: 'not_number', action: 'remove' }).table.src, [0, 1, 3, 4]);
  assert.deepEqual(run(f, { op: 'filter', column: 'x', test: 'empty', action: 'remove' }).table.src, [0, 1, 2, 4]);
  assert.deepEqual(run(f, { op: 'filter', column: 'x', test: 'matches', value: '^\\d+$' }).table.src, [0, 1]);
  assert.throws(() => run(f, { op: 'filter', column: 'x', test: 'gt', value: 'abc' }), /not a number/);
  // Sort: numbers by value, text naturally, empty cells last
  const s = table({ v: [10, null, 2, 'b10', 'b9'] });
  assert.deepEqual(col(run(s, { op: 'sort', column: 'v' }).table, 'v'), [2, 10, 'b9', 'b10', null]);
  assert.deepEqual(col(run(s, { op: 'sort', column: 'v', descending: true }).table, 'v'), ['b10', 'b9', 10, 2, null]);
});

test('column steps: split, merge, rename, delete, move, header row', () => {
  const t = table({ full: ['Lee, Ann', 'Diaz, Pablo, Jr', null], age: [30, 41, 25] });
  let r = run(t, { op: 'split', column: 'full', separator: ',', maxParts: 2, names: ['Last', 'First'] });
  assert.deepEqual(r.table.columns.map((c) => c.name), ['Last', 'First', 'age']);
  assert.deepEqual(col(r.table, 'First'), ['Ann', 'Pablo, Jr', null]);
  r = run(r.table, { op: 'merge', columns: ['First', 'Last'], separator: ' ', name: 'Name' });
  assert.deepEqual(r.table.columns.map((c) => c.name), ['Name', 'age']);
  assert.equal(col(r.table, 'Name')[0], 'Ann Lee');
  r = run(r.table, { op: 'rename', column: 'age', to: 'Age (years)' });
  assert.throws(() => run(r.table, { op: 'rename', column: 'Name', to: 'age (YEARS)' }), /already/);
  r = run(r.table, { op: 'move_column', column: 'Age (years)', to: 0 });
  assert.deepEqual(r.table.columns.map((c) => c.name), ['Age (years)', 'Name']);
  r = run(r.table, { op: 'delete_columns', columns: ['Name'] });
  assert.deepEqual(r.table.columns.map((c) => c.name), ['Age (years)']);
  const h = run(table({ A: ['Report 2024', 'Name', 'Ann'], B: [null, 'Score', '9'] }), { op: 'header_row', row: 1 });
  assert.deepEqual(h.table.columns.map((c) => c.name), ['Name', 'Score']);
  assert.deepEqual(h.table.src, [2]);
});

test('a recipe replays on new data and stops at a failing step without throwing', () => {
  const steps = [makeStep({ op: 'trim' }), makeStep({ op: 'to_number', columns: ['Spend'] }), makeStep({ op: 'rename', column: 'Spend', to: 'Spend (USD)' })];
  const march = sourceTable({ name: 'm.csv', encoding: 'utf-8', delimiter: ',', sheet: '', columns: ['Spend'], rows: [[' $1,200 '], ['980']] });
  const april = sourceTable({ name: 'a.csv', encoding: 'utf-8', delimiter: ',', sheet: '', columns: ['Spend'], rows: [['$2,000'], [' 15 ']] });
  for (const t of [march, april]) {
    const r = applyRecipe(t, steps);
    assert.equal(r.failed, null);
    assert.ok(col(r.table, 'Spend (USD)').every((v) => typeof v === 'number'));
  }
  const other = sourceTable({ name: 'x.csv', encoding: 'utf-8', delimiter: ',', sheet: '', columns: ['Amount'], rows: [['1']] });
  const r = applyRecipe(other, steps);
  assert.equal(r.failed?.index, 1);
  assert.match(r.failed!.en, /No column "Spend"/);
  assert.equal(r.reports.length, 1);
});

test('profiles point at the problems and suggest steps', () => {
  const t = table({
    city: ['Boston', 'boston ', 'BOSTON', 'Austin', 'N/A'],
    spend: ['1,200', '980', '$75', 'n/a', '1.1k'],
    when: ['2024-03-05', '05/03/2024', 'March 7, 2024', null, '2024年3月8日'],
    v: [1, 2, 3, 2, 1000],
  });
  const city = profileColumn(t, 0);
  assert.deepEqual(city.issues.map((x) => x.kind).sort(), ['case_variants', 'missing_tokens', 'spaces']);
  const spend = profileColumn(t, 1);
  assert.equal(spend.type, 'number');
  assert.ok(spend.issues.some((x) => x.kind === 'numbers_as_text' && x.fix?.op === 'to_number'));
  const when = profileColumn(t, 2);
  assert.ok(when.issues.some((x) => x.kind === 'dates_as_text'));
  const v = profileColumn(t, 3);
  assert.equal(v.numeric?.median, 2);
  const tp = profileTable(table({ a: ['x', null, 'x'], b: [1, null, 1] }));
  assert.deepEqual(tp, { rows: 3, columns: 2, emptyRows: 1, duplicateRows: 1, headerRow: null });
  // A title line above the header: the real header is suggested
  const raw = parseDelimited('Export generated 2024-04-01\nID,Name,City\n1,Ann,Boston\n');
  assert.equal(raw.delimiter, ',');
  const titled = sourceTable({ name: 'x', encoding: '', delimiter: ',', sheet: '', columns: raw.header, rows: raw.rows });
  assert.equal(profileTable(titled).headerRow, 0);
});

test('similar values: fingerprint, n-grams, edit distance', () => {
  assert.equal(fingerprint('  Smith, John '), 'john smith');
  assert.equal(fingerprint('Café  Münster'), fingerprint('cafe munster'));
  assert.equal(fingerprint('北京市'), fingerprint('北京'));
  assert.notEqual(fingerprint('北京'), fingerprint('南京'));
  assert.equal(ngramFingerprint('Krakow'), ngramFingerprint('krakow'));
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('abc', 'abcdefgh', 2), 3);
  const t = table({ c: ['New York', 'new york', 'New-York', 'New York', 'Boston', 'Bostn', 'Seattle', 'Cat', 'Car'] });
  const fp = findClusters(t, 0, 'fingerprint');
  assert.equal(fp.length, 1);
  assert.equal(fp[0].suggestion, 'New York');
  assert.equal(fp[0].rows, 4);
  const dist = findClusters(t, 0, 'distance', 2);
  assert.ok(dist.some((c) => c.values.some((v) => v.value === 'Bostn')));
  // Short words are not merged just because one letter differs
  assert.ok(!dist.some((c) => c.values.some((v) => v.value === 'Cat')));
});

test('every step has a description in both languages and a methods text', () => {
  const samples: Record<string, Record<string, unknown>> = {
    trim: {}, case: { mode: 'upper' }, replace: { find: 'a' }, missing: {}, to_number: {}, to_date: {}, to_text: {}, fill: { mode: 'down' },
    map_values: { column: 'a', mapping: [{ from: ['x'], to: 'y' }] }, set_cell: { column: 'a', row: 0, value: 'v' }, drop_empty_rows: {}, dedupe: {},
    filter: { column: 'a', test: 'gt', value: '1' }, sort: { column: 'a' }, split: { column: 'a', separator: ',' }, merge: { columns: ['a', 'b'], name: 'c' },
    rename: { column: 'a', to: 'b' }, delete_columns: { columns: ['a'] }, move_column: { column: 'a', to: 1 }, header_row: { row: 0 },
    join: { other: { name: 'b.csv', columns: ['a', 'z'], rows: [['1', '2']] }, on: [{ here: 'a', there: 'a' }] }, append: { other: { name: 'b.csv', columns: ['a'], rows: [['1']] } },
  };
  assert.deepEqual(Object.keys(samples).sort(), [...STEP_OPS].sort());
  for (const [op, extra] of Object.entries(samples)) {
    const s = makeStep({ op, ...extra });
    for (const lang of ['en', 'zh'] as const) assert.ok(stepTitle(s, lang).length >= 4, `${op} ${lang}`);
  }
  const md = recipeMarkdown('Survey', 'survey.csv', [makeStep({ op: 'trim', note: 'stray spaces from the form' })], 'en', '0.1.0');
  assert.match(md, /1\. Trim and collapse spaces in all columns — stray spaces from the form/);
});

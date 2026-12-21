// Issues found when an AI assistant cleaned a messy order export through MCP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStep, type Cell, type Table } from '../core/model.ts';
import { applyStep, completeStep, applyRecipe } from '../core/steps.ts';
import { profileColumn } from '../core/profile.ts';
import { findClusters, fingerprint } from '../core/cluster.ts';
import { numberTag } from '../core/parse.ts';
import { readXlsx, writeXlsx } from '../app/xlsx.ts';
import { inflateRawSync } from 'node:zlib';

const table = (cols: Record<string, Cell[]>): Table => {
  const names = Object.keys(cols);
  const n = Math.max(...names.map((k) => cols[k].length));
  return { columns: names.map((name) => ({ name, values: Array.from({ length: n }, (_, i) => cols[name][i] ?? null) })), src: Array.from({ length: n }, (_, i) => i) };
};

test('Excel export writes YYYY-MM-DD as real dates and reads them back', () => {
  const t = table({ d: ['2024-03-28', '2024-03-06 14:30', 'not a date', null], n: [1, 2, 3, 4] });
  const buf = writeXlsx(t);
  assert.deepEqual(readXlsx(buf).rows, [['d', 'n'], ['2024-03-28', 1], ['2024-03-06 14:30', 2], ['not a date', 3], [null, 4]]);
  // The cell is a number with a date style, not text
  const xml = (() => {
    const i = buf.indexOf('xl/worksheets/sheet1.xml');
    const hdr = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), i);
    const size = buf.readUInt32LE(hdr + 18);
    const start = hdr + 30 + buf.readUInt16LE(hdr + 26) + buf.readUInt16LE(hdr + 28);
    return inflateRawSync(buf.subarray(start, start + size)).toString();
  })();
  assert.match(xml, /<c r="A2" s="2"><v>45379<\/v><\/c>/);
});

test('mixed currencies or units are pointed out when converting', () => {
  assert.equal(numberTag('$3'), 'USD');
  assert.equal(numberTag('87.50 EUR'), 'EUR');
  assert.equal(numberTag('12 USD'), 'USD');
  assert.equal(numberTag('3.5 kg'), 'kg');
  assert.equal(numberTag('1.2k'), null);
  assert.equal(numberTag('42'), null);
  const r = applyStep(table({ a: ['$1,200', '980 USD', '87.50 EUR'] }), makeStep({ op: 'to_number', columns: ['a'] }));
  assert.ok(r.report.warnings.some((w) => /mixes currencies or units: USD .*EUR/.test(w.en)), JSON.stringify(r.report.warnings));
  const same = applyStep(table({ a: ['$1,200', '980 USD', '5'] }), makeStep({ op: 'to_number', columns: ['a'] }));
  assert.ok(!same.report.warnings.some((w) => /mixes/.test(w.en)));
});

test('U.S.A. and USA count as the same spelling', () => {
  assert.equal(fingerprint('U.S.A.'), fingerprint('usa'));
  const t = table({ c: ['USA', 'U.S.A.', 'usa', 'United States'] });
  const r = applyStep(t, makeStep({ op: 'map_values', column: 'c', mapping: [{ from: ['USA'], to: 'United States' }] }));
  assert.deepEqual(r.table.columns[0].values, ['United States', 'United States', 'United States', 'United States']);
  assert.ok(profileColumn(t, 0).issues.some((x) => x.kind === 'case_variants'));
});

test('a reused header step finds the header row, or does nothing when the file already has it', () => {
  const titled = table({ A: ['Export 2024-04-01', 'Order ID', '1001'], B: [null, 'City', 'Boston'] });
  const s = completeStep(titled, makeStep({ op: 'header_row', row: 1 }));
  assert.deepEqual(s.op === 'header_row' && s.names, ['Order ID', 'City']);
  // Same file: as before
  assert.deepEqual(applyStep(titled, s).table.columns.map((c) => c.name), ['Order ID', 'City']);
  // Next month: two title lines
  const two = table({ A: ['Export', 'generated 2024-05-01', 'Order ID', '1002'], B: [null, null, 'City', 'Lisbon'] });
  const r2 = applyStep(two, s);
  assert.deepEqual(r2.table.columns.map((c) => c.name), ['Order ID', 'City']);
  assert.deepEqual(r2.table.columns[1].values, ['Lisbon']);
  // A file without the title line: nothing is dropped
  const plain = table({ 'Order ID': ['1003'], City: ['Osaka'] });
  const r3 = applyStep(plain, s);
  assert.equal(r3.table.src.length, 1);
  assert.match(r3.report.warnings[0].en, /already has these column names/);
});

test('dates already in YYYY-MM-DD are not reported again', () => {
  const t = table({ d: ['2024-03-28', '2024-03-06', '2024-03-07 10:00'] });
  assert.ok(!profileColumn(t, 0).issues.some((x) => x.kind === 'dates_as_text'));
  const w = table({ d: ['2024-03-28', '06/03/2024', 'March 7, 2024'] });
  assert.equal(profileColumn(w, 0).issues.find((x) => x.kind === 'dates_as_text')?.count, 2);
});

test('cluster suggestions prefer the properly capitalised spelling; abbreviations stay', () => {
  const t = table({ c: ['chicago', 'chicago', 'chicago', 'Chicago', 'CHICAGO', 'USA', 'USA', 'Usa'] });
  const cl = findClusters(t, 0, 'fingerprint');
  assert.equal(cl.find((c) => c.values.some((v) => v.value === 'chicago'))?.suggestion, 'Chicago');
  assert.equal(cl.find((c) => c.values.some((v) => v.value === 'USA'))?.suggestion, 'USA');
});

test('a number typed into a number column is stored as a number', () => {
  const t = table({ q: [5, 9, 'two', 3] });
  const r = applyStep(t, makeStep({ op: 'set_cell', column: 'q', row: 2, value: '2' }));
  assert.deepEqual(r.table.columns[0].values, [5, 9, 2, 3]);
  const text = applyStep(table({ code: ['A1', 'B2', 'x'] }), makeStep({ op: 'set_cell', column: 'code', row: 2, value: '7' }));
  assert.equal(text.table.columns[0].values[2], '7');
});

test('duplicate removal shows which rows went; automatic date order is explained', () => {
  const d = applyStep(table({ id: [1, 2, 1], x: ['a', 'b', 'a'] }), makeStep({ op: 'dedupe', columns: ['id'] }));
  assert.equal(d.report.samples.length, 1);
  const r = applyRecipe(table({ d: ['15/03/2024', '06/03/2024'] }), [makeStep({ op: 'to_date' })]);
  assert.ok(r.reports[0].warnings.some((w) => /read as day\/month\/year/.test(w.en)));
});

test('interface round: cell edits remember the old value; ID columns; merge and split examples', () => {
  const t = table({ name: ['Ana Lopez', 'Ben'], 'Order ID': ['1001', '1002'] });
  const s = completeStep(t, makeStep({ op: 'set_cell', column: 'name', row: 0, value: 'Ana López' }));
  assert.equal(s.op === 'set_cell' && s.was, 'Ana Lopez');
  const other = applyStep(table({ name: ['Zoe', 'Ben'] }), s);
  assert.match(other.report.warnings[0].en, /not "Ana Lopez" as when this edit was made/);
  assert.ok(!profileColumn(t, 1).issues.some((x) => x.kind === 'numbers_as_text'), 'IDs stay text without a warning');
  const m = applyStep(table({ a: ['x', 'y'], b: ['1', '2'] }), makeStep({ op: 'merge', columns: ['a', 'b'], name: 'ab' }));
  assert.deepEqual(m.report.samples[0], { column: 'ab', before: 'x | 1', after: 'x 1' });
  const sp = applyStep(table({ a: ['x-1', 'y'] }), makeStep({ op: 'split', column: 'a', separator: '-' }));
  assert.equal(sp.report.samples.length, 1);
});

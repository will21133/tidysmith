// End-to-end: an MCP client cleans a messy table over stdio, as Claude would.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readXlsx } from '../app/xlsx.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let dir: string;
let client: Client;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tidysmith-mcp-'));
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ROOT, 'mcp', 'main.ts')],
      env: { ...process.env, TIDYSMITH_DATA_DIR: join(dir, 'data'), TIDYSMITH_EXPORT_DIR: join(dir, 'exports') } as Record<string, string>,
      stderr: 'pipe',
    }),
  );
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>) {
  const r: any = await client.callTool({ name, arguments: args });
  const text = r.content?.find((c: any) => c.type === 'text')?.text ?? '';
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* plain text */
  }
  return { isError: !!r.isError, data, text };
}

test('tools are listed with descriptions and input schemas', async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  for (const n of ['list_projects', 'create_project', 'import_data', 'get_project', 'profile', 'get_rows', 'preview_step', 'add_step', 'remove_step', 'find_clusters', 'export', 'apply_recipe', 'methods_text', 'list_sheets', 'delete_project']) assert.ok(names.includes(n), n);
  for (const t of tools) {
    assert.ok((t.description ?? '').length > 30, t.name);
    assert.equal(t.inputSchema.type, 'object');
  }
});

test('an assistant cleans a messy CSV end to end', async () => {
  const csv = join(dir, 'orders.csv');
  writeFileSync(
    csv,
    [
      'Customer,City,Order date,Amount,Rating',
      ' Ann Lee,new york,2024-03-05,"$1,200.50",4',
      'Bob Diaz,New York ,05/03/2024,980,5',
      'Cy Wu,NEW-YORK,March 7 2024,N/A,3',
      'Dee Fox,Boston,2024/3/8,"1,050",-',
      'Dee Fox,Boston,2024/3/8,"1,050",-',
      ',,,,',
      'Eve Ng,boston,13/03/2024,75.5,4',
    ].join('\n'),
  );
  const c = await call('create_project', { path: csv });
  assert.ok(!c.isError, c.text);
  const id = c.data.id;
  assert.equal(c.data.original.rows, 7);

  const prof = await call('profile', { project_id: id });
  assert.equal(prof.data.table.emptyRows, 1);
  assert.equal(prof.data.table.duplicateRows, 1);
  const amount = prof.data.columns.find((x: any) => x.name === 'Amount');
  assert.ok(amount.issues.some((i: any) => i.suggested_step?.op === 'to_number'), JSON.stringify(amount));

  // Preview does not save
  const pv = await call('preview_step', { project_id: id, step: { op: 'to_number', column: 'Amount' } });
  assert.equal(pv.data.cells_changed, 5);
  assert.equal((await call('get_project', { project_id: id })).data.steps.length, 0);

  for (const step of [
    { op: 'drop_empty_rows' },
    { op: 'trim' },
    { op: 'missing' },
    { op: 'dedupe' },
    { op: 'to_number', columns: ['Amount', 'Rating'] },
    { op: 'to_date', columns: ['Order date'], note: 'dates were typed in several formats' },
  ]) {
    const r = await call('add_step', { project_id: id, step });
    assert.ok(!r.isError, r.text);
  }
  const cl = await call('find_clusters', { project_id: id, column: 'City' });
  const ny = cl.data.groups.find((g: any) => g.suggestion === 'New York');
  assert.ok(ny, JSON.stringify(cl.data));
  const bos = cl.data.groups.find((g: any) => g.suggestion === 'Boston');
  const add = await call('add_step', { project_id: id, step: { op: 'map_values', column: 'City', mapping: [ny.mapping, bos.mapping] } });
  assert.ok(!add.isError, add.text);

  const rows = await call('get_rows', { project_id: id });
  assert.match(rows.text, /^5 rows/);
  assert.match(rows.text, /Ann Lee\tNew York\t2024-03-05\t1200\.5\t4/);
  assert.match(rows.text, /Eve Ng\tBoston\t2024-03-13\t75\.5\t4/);
  const where = await call('get_rows', { project_id: id, where: { column: 'Amount', test: 'empty' } });
  assert.match(where.text, /^1 rows match/);
  const before = await call('get_rows', { project_id: id, after_step: 0, limit: 2 });
  assert.match(before.text, /"\sAnn Lee"|" Ann Lee"/);

  const out = join(dir, 'out', 'orders-clean.xlsx');
  const e = await call('export', { project_id: id, path: out });
  assert.ok(!e.isError, e.text);
  const x = readXlsx(readFileSync(out));
  assert.equal(x.rows.length, 6);
  assert.deepEqual(x.rows[1], ['Ann Lee', 'New York', '2024-03-05', 1200.5, 4]);
  const again = await call('export', { project_id: id, path: out });
  assert.ok(again.isError && /overwrite/.test(again.text));
  const recipe = join(dir, 'out', 'orders.recipe.json');
  assert.ok(!(await call('export', { project_id: id, path: recipe })).isError);
  const md = await call('methods_text', { project_id: id });
  assert.match(md.text, /6\. Convert “Order date” to dates \(YYYY-MM-DD\) — dates were typed in several formats/);

  // Next month's file, same recipe
  const april = join(dir, 'april.csv');
  writeFileSync(april, 'Customer,City,Order date,Amount,Rating\nFay Ko, BOSTON,2024-04-02,"$20",5\n');
  const c2 = await call('create_project', { path: april });
  const ap = await call('apply_recipe', { project_id: c2.data.id, recipe_path: recipe });
  assert.ok(!ap.isError, ap.text);
  assert.equal(ap.data.steps.length, 7);
  assert.ok(!ap.data.error, ap.data.error);
  const r2 = await call('get_rows', { project_id: c2.data.id });
  assert.match(r2.text, /Fay Ko\tBoston\t2024-04-02\t20\t5/);

  const rm = await call('remove_step', { project_id: id, step: '7' });
  assert.match(rm.data.removed, /City/);
});

test('mistakes give clear errors', async () => {
  let r = await call('create_project', { path: 'relative.csv' });
  assert.ok(r.isError && /absolute path/.test(r.text));
  r = await call('create_project', { path: join(dir, 'missing.csv') });
  assert.ok(r.isError && /not found/.test(r.text));
  r = await call('create_project', { name: 'Inline', columns: [{ name: 'a', values: ['1', 'x'] }] });
  const id = r.data.id;
  r = await call('add_step', { project_id: id, step: { op: 'explode' } });
  assert.ok(r.isError && /Unknown step "explode". Steps:/.test(r.text));
  r = await call('add_step', { project_id: id, step: { op: 'trim', columns: ['b'] } });
  assert.ok(r.isError && /No column "b". Columns: "a"/.test(r.text));
  r = await call('add_step', { project_id: id, step: { op: 'case', columns: ['a'], mode: 'shout' } });
  assert.ok(r.isError && /mode/.test(r.text));
  r = await call('export', { project_id: id, path: join(dir, 'x.csv'), format: 'xlsx' });
  assert.ok(r.isError && /does not match/.test(r.text));
  assert.ok(!existsSync(join(dir, 'x.csv')));
  r = await call('get_project', { project_id: 'nope' });
  assert.match(r.text, /list_projects/);
});

test('example project and Excel sheets through MCP', async () => {
  const c = await call('create_project', { example: true });
  assert.equal(c.data.steps.length, 2);
  const s = await call('list_sheets', { path: join(ROOT, 'tests', 'fixtures', 'survey.xlsx') });
  assert.deepEqual(s.data.sheets, ['Survey 2024', 'Other']);
  const x = await call('create_project', { path: join(ROOT, 'tests', 'fixtures', 'survey.xlsx'), sheet: 'Survey 2024' });
  assert.equal(x.data.original.rows, 3);
});

test('an assistant looks up a second file and adds a third underneath', async () => {
  const [a, b, c] = ['people.csv', 'marks.csv', 'more.csv'].map((n) => join(dir, n));
  writeFileSync(a, 'No,Name\n1,Ana\n2,Leo\n3,Mia\n');
  writeFileSync(b, 'student,mark\n3,90\n1,80\n1,85\n');
  writeFileSync(c, 'name,no\nKai,4\n');
  const p = await call('create_project', { path: a });
  const id = p.data?.id ?? p.id;
  const j = await call('add_step', { project_id: id, step: { op: 'join', path: b } });
  const text = JSON.stringify(j);
  assert.match(text, /“No” = “student”/);
  assert.match(text, /1 of 3 rows have no match/);
  assert.match(text, /occur more than once/);
  const k = JSON.stringify(await call('add_step', { project_id: id, step: { op: 'append', path: c, sourceColumn: 'file' } }));
  assert.match(k, /rows_added/);
  const rows = JSON.stringify(await call('get_rows', { project_id: id }));
  assert.match(rows, /4\\+tKai\\+t\\+tmore\.csv/);
  assert.match(JSON.stringify(await call('preview_step', { project_id: id, step: { op: 'join' } })), /needs/);
});

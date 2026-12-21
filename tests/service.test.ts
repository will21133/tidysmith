// The local HTTP service and the project store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Store } from '../app/store.ts';
import { emptyProject, makeStep } from '../core/model.ts';
import { readXlsx } from '../app/xlsx.ts';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
let dir: string;
let base: string;
let server: import('node:http').Server;
let store: Store;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tidysmith-svc-'));
  process.env.TIDYSMITH_EXPORT_DIR = join(dir, 'exports');
  const { makeServer } = await import('../app/server.ts');
  store = new Store(join(dir, 'data'));
  const probe = (await import('node:http')).createServer();
  await new Promise<void>((r) => probe.listen(0, '127.0.0.1', () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));
  server = makeServer(store, port);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

test('store: revisions, conflicts, patches, trash, path tricks, damaged files', () => {
  const id = store.create(emptyProject('A'));
  const rev = store.rev(id);
  const rev2 = store.patch(id, { name: 'B', steps: [makeStep({ op: 'trim' })] }, rev);
  assert.notEqual(rev2, rev);
  assert.throws(() => store.patch(id, { name: 'C' }, rev), /changed elsewhere/);
  assert.equal(store.read(id).steps.length, 1);
  assert.throws(() => store.read('../etc/passwd'), /Invalid project id/);
  writeFileSync(join(store.root, 'broken.tidysmith'), '{not json');
  assert.throws(() => store.read('broken'), /damaged/);
  store.remove(id);
  assert.equal(readdirSync(join(store.root, '.trash')).length, 1);
});

test('HTTP: a project from a CSV file, steps by PATCH, exports', async () => {
  const csv = 'Name,City,Spend\n Ann ,boston,"$1,200"\nBob,Boston,980\nBob,Boston,980\n';
  let r = await json('POST', '/api/inspect-file', { fileName: 'spend.csv', data: b64(csv) });
  const ins = await r.json();
  assert.equal(ins.kind, 'text');
  assert.equal(ins.delimiter, ',');
  assert.equal(ins.rows, 4);
  r = await json('POST', '/api/projects', { fileName: 'spend.csv', data: b64(csv), lang: 'en' });
  const { id, rev } = await r.json();
  const got = await (await fetch(`${base}/api/projects/${id}`)).json();
  assert.equal(got.project.name, 'spend');
  assert.deepEqual(got.project.source.columns, ['Name', 'City', 'Spend']);
  // Cells are kept exactly as written
  assert.equal(got.project.source.rows[0][0], ' Ann ');
  const steps = [makeStep({ op: 'trim' }), makeStep({ op: 'case', columns: ['City'], mode: 'title' }), makeStep({ op: 'to_number', columns: ['Spend'] }), makeStep({ op: 'dedupe' })];
  r = await json('PATCH', `/api/projects/${id}`, { steps, baseRev: rev });
  assert.equal(r.status, 200);
  r = await json('PATCH', `/api/projects/${id}`, { steps: [{ op: 'nope' }] });
  assert.equal(r.status, 400);
  r = await json('PATCH', `/api/projects/${id}`, { name: 'x', baseRev: rev });
  assert.equal(r.status, 409);
  // CSV with BOM, Excel, recipe, methods
  r = await json('POST', `/api/projects/${id}/export`, { format: 'csv', lang: 'en', fileName: '../../evil' });
  const out = await r.json();
  assert.ok(out.path.startsWith(join(dir, 'exports')), out.path);
  assert.equal(readFileSync(out.path, 'utf8'), '﻿Name,City,Spend\r\nAnn,Boston,1200\r\nBob,Boston,980\r\n');
  r = await json('POST', `/api/projects/${id}/export`, { format: 'xlsx', lang: 'en' });
  const x = readXlsx(readFileSync((await r.json()).path));
  assert.deepEqual(x.rows, [['Name', 'City', 'Spend'], ['Ann', 'Boston', 1200], ['Bob', 'Boston', 980]]);
  r = await json('POST', `/api/projects/${id}/export`, { format: 'recipe', lang: 'en' });
  const recipe = readFileSync((await r.json()).path, 'utf8');
  assert.equal(JSON.parse(recipe).steps.length, 4);
  r = await json('POST', `/api/projects/${id}/export`, { format: 'md', lang: 'zh' });
  assert.match(readFileSync((await r.json()).path, 'utf8'), /# 数据清洗步骤/);
  // The recipe reused on a new project
  r = await json('POST', '/api/projects', { name: 'April', fileName: 'april.csv', data: b64('Name,City,Spend\nCy,  denver ,"$5"\n') });
  const april = (await r.json()).id;
  r = await json('POST', `/api/projects/${april}/recipe`, { text: recipe, mode: 'replace' });
  assert.equal((await r.json()).steps, 4);
  r = await json('POST', `/api/projects/${april}/export`, { format: 'csv', lang: 'en' });
  assert.match(readFileSync((await r.json()).path, 'utf8'), /Cy,Denver,5/);
});

test('HTTP: Excel import keeps numbers and dates; replacing data keeps steps', async () => {
  const xlsx = readFileSync(join(FIX, 'survey.xlsx'));
  let r = await json('POST', '/api/inspect-file', { fileName: 'survey.xlsx', data: b64(xlsx) });
  const ins = await r.json();
  assert.deepEqual(ins.sheets, ['Survey 2024', 'Other']);
  r = await json('POST', '/api/projects', { fileName: 'survey.xlsx', data: b64(xlsx) });
  const { id } = await r.json();
  let p = (await (await fetch(`${base}/api/projects/${id}`)).json()).project;
  assert.equal(p.source.sheet, 'Survey 2024');
  assert.deepEqual(p.source.rows[0], [1, '  Li Wei', '2024-03-05', 88.5, 'TRUE', null]);
  await json('PATCH', `/api/projects/${id}`, { steps: [makeStep({ op: 'trim' })] });
  r = await json('POST', `/api/projects/${id}/source`, { fileName: 'survey.xlsx', data: b64(xlsx), sheet: 'Other', keepSteps: true });
  assert.equal(r.status, 200);
  p = (await (await fetch(`${base}/api/projects/${id}`)).json()).project;
  assert.equal(p.source.sheet, 'Other');
  assert.equal(p.steps.length, 1);
  r = await json('POST', '/api/inspect-file', { fileName: 'old.xls', data: b64('x') });
  assert.match((await r.json()).error, /\.xls/);
});

test('HTTP security: host, origin and content type checks', async () => {
  const { request } = await import('node:http');
  const status = await new Promise<number>((resolve, reject) => {
    const u = new URL(base);
    const q = request({ host: '127.0.0.1', port: u.port, path: '/api/projects', headers: { Host: 'evil.example' } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    q.on('error', reject);
    q.end();
  });
  assert.equal(status, 403);
  let r = await json('POST', '/api/projects', { name: 'x' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  r = await fetch(`${base}/api/projects`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  r = await fetch(`${base}/%2e%2e/package.json`);
  assert.equal(r.status, 404);
  r = await json('POST', '/api/reveal', { path: '/etc/passwd' });
  assert.equal(r.status, 400);
  r = await json('POST', '/api/selftest', { step: 'x' });
  assert.equal(r.status, 400);
});

test('every change request from the interface sends JSON (the service refuses anything else)', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'src', 'api.ts'), 'utf8');
  const calls = [...src.matchAll(/req<[^>]*>\('(POST|PUT|PATCH|DELETE)',\s*(`[^`]*`|'[^']*')\s*\)/g)];
  assert.deepEqual(calls.map((m) => `${m[1]} ${m[2]}`), [], 'requests without a body');
});

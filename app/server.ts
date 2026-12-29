// Local HTTP service for the interface. Listens on 127.0.0.1 only.
// - Checks the Host header (DNS rebinding) and the Origin of every change request.
// - Change requests must be JSON, which cross-site forms cannot send.
import { updates } from './update.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { join, normalize, extname, sep, basename, dirname } from 'node:path';
import { APP_VERSION, FILE_EXT, UserError, emptyProject, parseProject, makeStep, sourceTable, stepSchema, type Project, type Step } from '../core/model.ts';
import { toDelimited } from '../core/csv.ts';
import { applyRecipe } from '../core/steps.ts';
import { recipeMarkdown } from '../core/describe.ts';
import { exampleProject } from './example.ts';
import { inspectFile, readOther, readSource } from './importer.ts';
import { writeXlsx } from './xlsx.ts';
import { Store, APP_ROOT } from './store.ts';
import { z } from 'zod';

const SELF = fileURLToPath(import.meta.url);
const MCP_ENTRY = process.env.TIDYSMITH_MCP_ENTRY || (SELF.endsWith('.mjs') ? join(dirname(SELF), 'mcp.mjs') : join(APP_ROOT, 'mcp', 'main.ts'));
const MAX_BODY = 110 * 1024 * 1024;
const DIST = join(APP_ROOT, 'dist');

const SAVE_EXT = new Set(['csv', 'tsv', 'xlsx', 'json', 'md', 'tidysmith']);
const savedPaths = new Set<string>();

export function exportDir(): string {
  return process.env.TIDYSMITH_EXPORT_DIR || join(homedir(), 'Downloads');
}

/** Save into the export folder without overwriting: "name (2).png" etc. */
export function saveFile(name: string, data: Buffer | string) {
  const base = basename(name).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 150);
  const ext = extname(base).slice(1).toLowerCase();
  if (!base || !SAVE_EXT.has(ext)) throw new UserError('This file type cannot be saved.', '不支持保存这种文件。');
  const dir = exportDir();
  mkdirSync(dir, { recursive: true });
  const stem = base.slice(0, base.length - ext.length - 1) || 'data';
  let target = join(dir, `${stem}.${ext}`);
  for (let k = 2; existsSync(target); k++) target = join(dir, `${stem} (${k}).${ext}`);
  writeFileSync(target, data, { flag: 'wx' });
  savedPaths.add(target);
  return { path: target, name: basename(target) };
}

function openPath(p: string, select = false) {
  const plat = process.platform;
  const [cmd, args] =
    plat === 'darwin' ? ['open', select ? ['-R', p] : [p]] : plat === 'win32' ? ['explorer', select ? [`/select,${p}`] : [p]] : ['xdg-open', [select ? dirname(p) : p]];
  spawn(cmd, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

const stemOf = (name: string) => basename(name).replace(/\.[^.]+$/, '').slice(0, 200) || 'Data';

/** File bytes sent by the interface as base64. */
function fileData(b: any): Buffer {
  const data = String(b.data ?? '');
  if (!data) throw new UserError('No file data.', '没有文件内容。');
  return Buffer.from(data, 'base64');
}

function readOpts(b: any) {
  return {
    sheet: typeof b.sheet === 'string' && b.sheet ? b.sheet : undefined,
    delimiter: typeof b.delimiter === 'string' && b.delimiter ? b.delimiter : undefined,
    header: b.header === false ? false : true,
  };
}

/** Steps from a recipe file: either { steps: [...] } or a bare array. New ids are given. */
export function parseRecipe(text: string): Step[] {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new UserError('This is not a Tidysmith recipe file.', '这不是 Tidysmith 步骤文件。');
  }
  const list = Array.isArray(raw) ? raw : raw?.steps;
  if (!Array.isArray(list)) throw new UserError('This is not a Tidysmith recipe file.', '这不是 Tidysmith 步骤文件。');
  return list.map((s: any) => {
    const { id: _id, ...rest } = s ?? {};
    return makeStep(rest);
  });
}

/** The cleaned table (or the recipe) saved into the export folder. */
export function exportProject(p: Project, b: any) {
  const format = String(b.format ?? 'csv');
  const base = safeName(String(b.fileName || p.name || 'data'));
  const lng: 'en' | 'zh' = b.lang === 'zh' ? 'zh' : 'en';
  if (format === 'recipe') {
    return saveFile(`${base}.recipe.json`, JSON.stringify({ format: 'tidysmith-recipe', version: 1, app: `Tidysmith ${APP_VERSION}`, steps: p.steps.map(({ id: _id, ...s }) => s) }, null, 2));
  }
  if (format === 'md') return saveFile(`${base}.md`, recipeMarkdown(p.name, p.source?.name ?? '', p.steps, lng, APP_VERSION));
  if (!p.source) throw new UserError('There is no data to export.', '没有可以导出的数据。');
  const upTo = typeof b.upTo === 'number' ? b.upTo : p.steps.length;
  const r = applyRecipe(sourceTable(p.source), p.steps, upTo);
  const warn = r.failed ? { en: `Step ${r.failed.index + 1} failed (${r.failed.en}); the data is exported as it was before that step.`, zh: `第 ${r.failed.index + 1} 步出错（${r.failed.zh}），导出的是这一步之前的数据。` } : null;
  let saved;
  if (format === 'xlsx') saved = saveFile(`${base}.xlsx`, writeXlsx(r.table, p.name));
  else if (format === 'tsv') saved = saveFile(`${base}.tsv`, toDelimited(r.table, '\t'));
  else saved = saveFile(`${base}.csv`, (b.bom === false ? '' : '\uFEFF') + toDelimited(r.table, ','));
  return { ...saved, rows: r.table.src.length, columns: r.table.columns.length, warning: warn };
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 100) || 'data';

export function makeServer(store: Store, port: number) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://127.0.0.1:5173', 'http://localhost:5173']);

  const send = (res: ServerResponse, code: number, body: unknown, type = 'application/json; charset=utf-8') => {
    const data = typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify(body);
    res.writeHead(code, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(data);
  };

  const readBody = (req: IncomingMessage): Promise<any> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new UserError('The file is too large (over 100 MB).', '文件太大（超过 100 MB）。'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new UserError('Malformed request.', '请求格式不正确。'));
        }
      });
      req.on('error', reject);
    });

  const serveStatic = (res: ServerResponse, urlPath: string) => {
    let p = decodeURIComponent(urlPath.split('?')[0]);
    if (!existsSync(DIST)) {
      if (extname(p)) send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      else send(res, 200, '<h1>Interface not built</h1><p>Run <code>npm run build</code> first.</p>', 'text/html; charset=utf-8');
      return;
    }
    if (p === '/' || !extname(p)) p = '/index.html';
    const file = normalize(join(DIST, p));
    if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
      send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      return;
    }
    const types: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    };
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
      'Cache-Control': p === '/index.html' ? 'no-store' : 'public, max-age=31536000, immutable',
    });
    res.end(readFileSync(file));
  };

  const lang = (b: any): 'en' | 'zh' => (b?.lang === 'zh' ? 'zh' : 'en');

  const update = updates('tidysmith', APP_VERSION, store.root);
  type Handler = (m: RegExpMatchArray, body: any, url: URL) => Promise<unknown> | unknown;
  const routes: [string, RegExp, Handler][] = [
    [
      'GET',
      /^\/api\/info$/,
      () => ({
        version: APP_VERSION,
        dataDir: store.root,
        exportDir: exportDir(),
        desktop: process.env.TIDYSMITH_DESKTOP === '1',
        platform: process.platform,
        mcp: { command: process.execPath, args: [MCP_ENTRY], env: { TIDYSMITH_DATA_DIR: store.root } },
      }),
    ],
    ['GET', /^\/api\/update$/, () => update.get()],
    ['POST', /^\/api\/update$/, (_m, b) => (typeof b.auto === 'boolean' ? update.setAuto(b.auto) : b.open === true ? (openPath(update.page), update.get()) : update.check())],
    ['GET', /^\/api\/projects$/, () => store.list()],
    [
      'POST',
      /^\/api\/projects$/,
      (_m, b) => {
        const taken = store.list().map((x) => x.name);
        const unique = (n: string) => {
          if (!taken.includes(n)) return n;
          for (let i = 2; ; i++) if (!taken.includes(`${n} ${i}`)) return `${n} ${i}`;
        };
        const ex = b.example ? exampleProject(lang(b)) : null;
        if (ex) ex.name = unique(ex.name);
        let p = ex ?? emptyProject(String(b.name || (lang(b) === 'zh' ? '未命名项目' : 'Untitled project')).slice(0, 200));
        if (!ex && b.data) {
          const source = readSource(String(b.fileName ?? 'data'), fileData(b), readOpts(b));
          p = { ...p, name: unique(b.name ? p.name : stemOf(source.name)), source };
        }
        const id = store.create(p);
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects-import$/,
      (_m, b) => {
        let raw: unknown;
        try {
          raw = JSON.parse(String(b.text ?? ''));
        } catch {
          throw new UserError('This is not a Tidysmith project file.', '这不是 Tidysmith 项目文件。');
        }
        const id = store.create(parseProject(raw));
        return { id, rev: store.rev(id) };
      },
    ],
    ['GET', /^\/api\/projects\/([^/]+)$/, (m) => ({ project: store.read(m[1]), rev: store.rev(m[1]) })],
    ['GET', /^\/api\/projects\/([^/]+)\/rev$/, (m) => ({ rev: store.rev(m[1]) })],
    [
      'PATCH',
      /^\/api\/projects\/([^/]+)$/,
      (m, b) => {
        const patch: Partial<Pick<Project, 'name' | 'notes' | 'steps'>> = {};
        if (typeof b.name === 'string') patch.name = b.name.slice(0, 200);
        if (typeof b.notes === 'string') patch.notes = b.notes.slice(0, 20000);
        if (Array.isArray(b.steps)) {
          const r = z.array(stepSchema).max(5000).safeParse(b.steps);
          if (!r.success) {
            const i = r.error.issues[0];
            throw new UserError(`Invalid step (${i?.path.join('.')}: ${i?.message}).`, `步骤参数不正确（${i?.path.join('.')}：${i?.message}）。`);
          }
          patch.steps = r.data as Step[];
        }
        return { rev: store.patch(m[1], patch, typeof b.baseRev === 'number' ? b.baseRev : undefined) };
      },
    ],
    ['DELETE', /^\/api\/projects\/([^/]+)$/, (m) => (store.remove(m[1]), { ok: true })],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/duplicate$/,
      (m, b) => {
        const p = store.read(m[1]);
        const id = store.create({ ...p, name: `${p.name} ${lang(b) === 'zh' ? '副本' : 'copy'}` });
        return { id, rev: store.rev(id) };
      },
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/export$/,
      (m, b) => exportProject(store.read(m[1]), b),
    ],
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/save-file$/,
      (m) => {
        const p = store.read(m[1]);
        return saveFile(`${safeName(p.name)}${FILE_EXT}`, JSON.stringify(p));
      },
    ],
    // Look at a file before importing (sheets, delimiter, first rows)
    ['POST', /^\/api\/inspect-file$/, (_m, b) => inspectFile(String(b.fileName ?? ''), fileData(b), readOpts(b))],
    // A second table for a join or append step
    ['POST', /^\/api\/read-table$/, (_m, b) => readOther(String(b.fileName ?? 'table'), fileData(b), readOpts(b))],
    // Replace the original data of a project; the steps stay and are replayed on the new data
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/source$/,
      (m, b) => {
        const p = store.read(m[1]);
        const source = readSource(String(b.fileName ?? 'data'), fileData(b), readOpts(b));
        const keep = b.keepSteps !== false;
        const next: Project = { ...p, source, steps: keep ? p.steps : [], name: p.source || p.name.trim() ? p.name : stemOf(source.name) };
        return { rev: store.write(m[1], next), columns: source.columns.length, rows: source.rows.length };
      },
    ],
    // Steps from a recipe file (JSON) appended to or replacing the project's steps
    [
      'POST',
      /^\/api\/projects\/([^/]+)\/recipe$/,
      (m, b) => {
        const steps = parseRecipe(String(b.text ?? ''));
        const p = store.read(m[1]);
        return { rev: store.write(m[1], { ...p, steps: b.mode === 'append' ? [...p.steps, ...steps] : steps }), steps: steps.length };
      },
    ],
    [
      'POST',
      /^\/api\/reveal$/,
      (_m, b) => {
        const p = String(b.path ?? '');
        if (!savedPaths.has(p)) throw new UserError('File not found.', '找不到这个文件。');
        openPath(p, true);
        return { ok: true };
      },
    ],
    ['POST', /^\/api\/open-data-folder$/, () => (openPath(store.root), { ok: true })],
    [
      'POST',
      /^\/api\/selftest$/,
      (_m, b) => {
        if (process.env.TIDYSMITH_SELFTEST !== '1') throw new UserError('Not found.', '找不到。');
        const line = JSON.stringify({ at: new Date().toISOString(), ...b });
        console.log('[selftest] ' + line);
        appendFileSync(join(store.root, 'selftest.log'), line + '\n');
        return { ok: true };
      },
    ],
  ];

  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!allowedHosts.has(host)) return send(res, 403, { error: 'Forbidden host' });
      const url = new URL(req.url ?? '/', `http://${host}`);
      const method = req.method ?? 'GET';
      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
        return serveStatic(res, url.pathname);
      }
      if (method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: 'Forbidden origin' });
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'JSON required' });
      }
      for (const [m, re, h] of routes) {
        if (m !== method) continue;
        const match = url.pathname.match(re);
        if (!match) continue;
        const body = method === 'GET' ? {} : await readBody(req);
        const out = await h(match, body, url);
        return send(res, 200, out);
      }
      send(res, 404, { error: 'Not found' });
    } catch (e: any) {
      if (e instanceof UserError) return send(res, e && (e as any).status ? (e as any).status : 400, { error: e.message, zh: e.zh });
      console.error(e);
      send(res, 500, { error: `Unexpected error: ${e?.message ?? e}`, zh: `意外错误：${e?.message ?? e}` });
    }
  });
}

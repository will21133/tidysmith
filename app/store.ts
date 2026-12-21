// Project files on disk. One JSON file per project: <data dir>/<id>.tidysmith
// Writes are atomic (temp file + rename); deleted projects go to a .trash folder.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptyProject, parseProject, UserError, FILE_EXT, type Project } from '../core/model.ts';

const SELF = fileURLToPath(import.meta.url);
/** Repository root in development; the resources folder in the desktop app. */
export const APP_ROOT = process.env.TIDYSMITH_APP_ROOT || join(dirname(SELF), '..');

export function defaultDataDir() {
  return process.env.TIDYSMITH_DATA_DIR || join(homedir(), 'Documents', 'Tidysmith');
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface ProjectInfo {
  id: string;
  name: string;
  modified: number;
  source: string | null;
  rows: number;
  columns: number;
  steps: number;
  rev: number;
}

export class Store {
  root: string;
  constructor(root = defaultDataDir()) {
    this.root = root;
    mkdirSync(root, { recursive: true });
  }

  private file(id: string) {
    if (!ID.test(id)) throw new UserError('Invalid project id.', '项目编号不正确。');
    return join(this.root, id + FILE_EXT);
  }

  exists(id: string) {
    return ID.test(id) && existsSync(this.file(id));
  }

  /** Revision = hash of the file contents; changes whenever anyone writes something different. */
  rev(id: string): number {
    let buf: Buffer;
    try {
      buf = readFileSync(this.file(id));
    } catch {
      throw new UserError('Project not found.', '找不到这个项目。');
    }
    let h = 0x811c9dc5;
    for (let i = 0; i < buf.length; i++) h = Math.imul(h ^ buf[i], 0x01000193);
    return (h >>> 0) * 1024 + (buf.length % 1024);
  }

  list(): ProjectInfo[] {
    const out: ProjectInfo[] = [];
    for (const f of readdirSync(this.root)) {
      if (!f.endsWith(FILE_EXT)) continue;
      const id = f.slice(0, -FILE_EXT.length);
      if (!ID.test(id)) continue;
      try {
        const p = this.read(id);
        out.push({
          id,
          name: p.name,
          modified: Math.floor(statSync(join(this.root, f)).mtimeMs),
          source: p.source?.name ?? null,
          rows: p.source?.rows.length ?? 0,
          columns: p.source?.columns.length ?? 0,
          steps: p.steps.length,
          rev: this.rev(id),
        });
      } catch {
        /* skip unreadable files */
      }
    }
    return out.sort((a, b) => b.modified - a.modified);
  }

  read(id: string): Project {
    const file = this.file(id);
    if (!existsSync(file)) throw new UserError('Project not found.', '找不到这个项目。');
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new UserError('The project file is damaged and cannot be read.', '项目文件已损坏，无法读取。');
    }
    return parseProject(raw);
  }

  /** Save; when baseRev is given and the file changed since, refuse with a conflict. */
  write(id: string, p: Project, baseRev?: number): number {
    const file = this.file(id);
    if (baseRev !== undefined && existsSync(file) && this.rev(id) !== baseRev) {
      const e = new UserError('The project was changed elsewhere (for example by an AI assistant). Reload to see the latest version.', '项目已在别处被修改（例如 AI 助手）。请重新载入查看最新内容。');
      (e as any).status = 409;
      throw e;
    }
    const valid = parseProject(p);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(valid));
    renameSync(tmp, file);
    const rev = this.rev(id);
    return rev;
  }

  /** Change name, notes or steps without sending the table again. */
  patch(id: string, patch: Partial<Pick<Project, 'name' | 'notes' | 'steps'>>, baseRev?: number): number {
    const p = this.read(id);
    if (baseRev !== undefined && this.rev(id) !== baseRev) {
      const e = new UserError('The project was changed elsewhere (for example by an AI assistant). Reload to see the latest version.', '项目已在别处被修改（例如 AI 助手）。请重新载入查看最新内容。');
      (e as any).status = 409;
      throw e;
    }
    return this.write(id, { ...p, ...patch });
  }

  create(p: Project = emptyProject()): string {
    const id = `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.write(id, p);
    return id;
  }

  remove(id: string) {
    const file = this.file(id);
    if (!existsSync(file)) throw new UserError('Project not found.', '找不到这个项目。');
    const trash = join(this.root, '.trash');
    mkdirSync(trash, { recursive: true });
    renameSync(file, join(trash, `${id}-${Date.now()}${FILE_EXT}`));
    // Keep the 50 most recent deleted projects
    const old = readdirSync(trash)
      .filter((f) => f.endsWith(FILE_EXT))
      .map((f) => ({ f, t: statSync(join(trash, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .slice(50);
    for (const { f } of old) rmSync(join(trash, f), { force: true });
  }
}

// Calls to the local service.
import type { Cell, Project, Step, OtherTable } from '../../core/model.ts';

export class ApiError extends Error {
  zh?: string;
  status: number;
  constructor(message: string, status: number, zh?: string) {
    super(message);
    this.status = status;
    this.zh = zh;
  }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(data.error ?? `HTTP ${r.status}`, r.status, data.zh);
  return data as T;
}

export interface Info {
  version: string;
  dataDir: string;
  exportDir: string;
  desktop: boolean;
  platform: string;
  mcp: { command: string; args: string[]; env: Record<string, string> };
}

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

export interface Saved {
  path: string;
  name: string;
  rows?: number;
  warning?: { en: string; zh: string } | null;
}

export interface FileOpts {
  fileName: string;
  data: string;
  sheet?: string;
  delimiter?: string;
  header?: boolean;
}

export interface Inspected {
  kind: 'text' | 'excel';
  sheets: string[];
  encoding: string;
  delimiter: string;
  preview: Cell[][];
  rows: number;
}

export const api = {
  info: () => req<Info>('GET', '/api/info'),
  list: () => req<ProjectInfo[]>('GET', '/api/projects'),
  create: (b: { name?: string; example?: boolean; lang?: string } & Partial<FileOpts>) => req<{ id: string; rev: number }>('POST', '/api/projects', b),
  importProject: (text: string) => req<{ id: string; rev: number }>('POST', '/api/projects-import', { text }),
  get: (id: string) => req<{ project: Project; rev: number }>('GET', `/api/projects/${id}`),
  rev: (id: string) => req<{ rev: number }>('GET', `/api/projects/${id}/rev`),
  patch: (id: string, b: { name?: string; notes?: string; steps?: Step[]; baseRev?: number }) => req<{ rev: number }>('PATCH', `/api/projects/${id}`, b),
  remove: (id: string) => req<{ ok: boolean }>('DELETE', `/api/projects/${id}`, {}),
  duplicate: (id: string, lang: string) => req<{ id: string }>('POST', `/api/projects/${id}/duplicate`, { lang }),
  inspect: (b: FileOpts) => req<Inspected>('POST', '/api/inspect-file', b),
  readTable: (b: FileOpts) => req<OtherTable>('POST', '/api/read-table', b),
  setSource: (id: string, b: FileOpts & { keepSteps: boolean }) => req<{ rev: number }>('POST', `/api/projects/${id}/source`, b),
  recipe: (id: string, text: string, mode: 'replace' | 'append') => req<{ rev: number; steps: number }>('POST', `/api/projects/${id}/recipe`, { text, mode }),
  export: (id: string, b: { format: string; fileName?: string; lang: string; upTo?: number }) => req<Saved>('POST', `/api/projects/${id}/export`, b),
  saveFile: (id: string) => req<Saved>('POST', `/api/projects/${id}/save-file`, {}),
  reveal: (path: string) => req<{ ok: boolean }>('POST', '/api/reveal', { path }),
  openDataFolder: () => req<{ ok: boolean }>('POST', '/api/open-data-folder', {}),
  selftest: (b: unknown) => req<{ ok: boolean }>('POST', '/api/selftest', b),
};

/** File contents as base64, for sending to the service. */
export async function fileBase64(f: Blob): Promise<string> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

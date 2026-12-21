// Delimited text in and out. Cells are kept exactly as written (as text); turning
// text into numbers or dates is a cleaning step the user can see and undo.
import { cleanHeaders, MAX_COLS, MAX_ROWS, UserError, cellText, type Cell, type Table } from './model.ts';

/** Decode file bytes: BOM, UTF-8, UTF-16, else GB18030 (Chinese Excel), else Windows-1252. */
export function decodeBytes(buf: Uint8Array): { text: string; encoding: string } {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8' };
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    /* not UTF-8 */
  }
  try {
    return { text: new TextDecoder('gb18030', { fatal: true }).decode(buf), encoding: 'gb18030' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(buf), encoding: 'windows-1252' };
  }
}

/** Split delimited text into rows of fields. Handles quotes, escaped quotes, CRLF and a BOM. */
export function splitDelimited(input: string, delim: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === '' && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
      i++;
      continue;
    }
    if (ch === delim) {
      row.push(field);
      field = '';
      wasQuoted = false;
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      row.push(field);
      rows.push(row);
      if (rows.length > MAX_ROWS + 1) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
      row = [];
      field = '';
      wasQuoted = false;
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++;
      continue;
    }
    field += ch;
    i++;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].every((f) => f.trim() === '')) rows.pop();
  return rows;
}

/** Guess the delimiter from the first lines: tab, comma, semicolon or pipe. */
export function detectDelimiter(text: string): string {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim()).slice(0, 30);
  if (!lines.length) return ',';
  let best = ',';
  let bestScore = 0;
  for (const d of ['\t', ',', ';', '|']) {
    const counts = lines.map((l) => splitDelimited(l, d)[0]?.length ?? 1);
    // The most common field count (a title line above the header does not decide)
    const freq = new Map<number, number>();
    for (const c of counts) freq.set(c, (freq.get(c) ?? 0) + 1);
    const [mode, n] = [...freq.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    if (mode < 2) continue;
    const consistent = n / counts.length;
    const s = mode * consistent * consistent;
    if (s > bestScore + 1e-9) {
      best = d;
      bestScore = s;
    }
  }
  return best;
}

export const DELIMITER_NAMES: Record<string, string> = { ',': 'comma', '\t': 'tab', ';': 'semicolon', '|': 'pipe' };

export interface RawTable {
  header: string[];
  rows: string[][];
}

/** Text → header + rows. The first row is the header unless header=false. */
export function parseDelimited(text: string, opts: { delimiter?: string; header?: boolean } = {}): RawTable & { delimiter: string } {
  if (!text.trim()) throw new UserError('The file is empty.', '文件是空的。');
  const delimiter = opts.delimiter ?? detectDelimiter(text);
  const all = splitDelimited(text, delimiter);
  return { ...toRaw(all, opts.header ?? true), delimiter };
}

export function toRaw(all: string[][], header = true): RawTable {
  const width = Math.max(0, ...all.map((r) => r.length));
  if (!width) throw new UserError('No data found in the file.', '文件里没有数据。');
  if (width > MAX_COLS) throw new UserError(`Too many columns (limit ${MAX_COLS}).`, `列数太多（上限 ${MAX_COLS} 列）。`);
  const head = header ? all[0] : [];
  const body = header ? all.slice(1) : all;
  if (body.length > MAX_ROWS) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
  // Drop trailing columns that are empty everywhere (trailing delimiters)
  let w = width;
  while (w > 1 && !(head[w - 1] ?? '').trim() && body.every((r) => !(r[w - 1] ?? '').trim())) w--;
  return {
    header: cleanHeaders(Array.from({ length: w }, (_, c) => head[c] ?? '')),
    rows: body.map((r) => Array.from({ length: w }, (_, c) => r[c] ?? '')),
  };
}

function quote(s: string, delim: string): string {
  return s.includes(delim) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Table → CSV (or TSV) text with CRLF line ends, as Excel writes. */
export function toDelimited(t: Table, delim = ','): string {
  const lines = [t.columns.map((c) => quote(c.name, delim)).join(delim)];
  for (let r = 0; r < t.src.length; r++) lines.push(t.columns.map((c) => quote(cellText(c.values[r] as Cell), delim)).join(delim));
  return lines.join('\r\n') + '\r\n';
}

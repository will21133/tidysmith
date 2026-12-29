// Delimited text in and out. Cells are kept exactly as written (as text); turning
// text into numbers or dates is a cleaning step the user can see and undo.
import { cleanHeaders, MAX_COLS, MAX_ROWS, UserError, cellText, type Cell, type Table } from './model.ts';

/**
 * Whether bytes that are no UTF-8 are Chinese (GB18030) rather than Western European (Windows-1252).
 * Chinese characters are pairs of high bytes, often several in a row; in European words a high byte mostly stands alone among ASCII letters.
 */
export function looksChinese(b: Uint8Array): boolean {
  const letter = (c: number | undefined) => c !== undefined && ((c >= 65 && c <= 90) || (c >= 97 && c <= 122));
  let chinese = 0;
  let western = 0;
  const n = Math.min(b.length, 200_000);
  for (let i = 0; i < n; i++) {
    if (b[i] < 0x80) continue;
    let j = i;
    while (j < b.length && b[j] >= 0x80) j++;
    const [x, y] = [b[i], b[i + 1]];
    const before = letter(b[i - 1]);
    const after = letter(b[j]);
    // Three and more in a row do not occur in European words
    if (j - i > 2) chinese += (j - i) >> 1;
    // One alone: é. Before a sign such as _ it may also be the first half of a rare Chinese character
    else if (j - i === 1) western += b[j] >= 0x40 && b[j] <= 0x7e && !after ? 0 : 1;
    // Two accented letters inside a word, a doubled one at its end, or "¡Él": HÄÄT, SÄÄ
    else if ((before && after) || ((before || after) && x === y) || (x === 0xa1 && after && [0xc1, 0xc9, 0xcd, 0xd3, 0xda].includes(y))) western++;
    // Punctuation, Greek and the 3755 common characters
    else if (y >= 0xa1 && ((x >= 0xa1 && x <= 0xa9) || (x >= 0xb0 && x <= 0xd7))) chinese++;
    // Rare characters next to a letter look like two accented letters: pää
    else if (before || after) western++;
    else chinese++;
    i = j;
  }
  // A tie speaks for Chinese: a column of European words gives far more single letters
  return chinese > 0 && chinese >= western && !new TextDecoder('gb18030').decode(b.subarray(0, n)).slice(0, -2).includes('\ufffd');
}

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
  const encoding = looksChinese(buf) ? 'gb18030' : 'windows-1252';
  return { text: new TextDecoder(encoding).decode(buf), encoding };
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

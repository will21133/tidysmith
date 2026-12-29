// Read a data file (CSV, TSV, text, Excel) into the original table of a project.
import { extname } from 'node:path';
import { cleanHeaders, MAX_OTHER_CELLS, UserError, type Cell, type OtherTable, type Source } from '../core/model.ts';
import { decodeBytes, parseDelimited, toRaw } from '../core/csv.ts';
import { readXlsx, xlsxSheetNames } from './xlsx.ts';

export const DATA_EXT = ['.csv', '.tsv', '.txt', '.tab', '.dat', '.xlsx', '.xlsm'];

export interface ReadOptions {
  /** Excel: sheet name (default: first) */
  sheet?: string;
  /** Text files: delimiter (default: detected) */
  delimiter?: string;
  /** First row is the header (default true) */
  header?: boolean;
}

export interface Inspected {
  kind: 'text' | 'excel';
  sheets: string[];
  encoding: string;
  delimiter: string;
  /** First rows as read, header included */
  preview: Cell[][];
  rows: number;
}

function isZip(buf: Buffer) {
  return buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function kind(name: string, buf: Buffer): 'text' | 'excel' {
  const ext = extname(name).toLowerCase();
  if (ext === '.xls') throw new UserError('Old Excel files (.xls) are not supported. Save the sheet as .xlsx or CSV first.', '不支持旧版 Excel 文件（.xls）。请先另存为 .xlsx 或 CSV。');
  if (ext === '.xlsx' || ext === '.xlsm' || isZip(buf)) return 'excel';
  if (!DATA_EXT.includes(ext) && ext) throw new UserError(`“${ext}” files are not supported. Use CSV, TSV, text or Excel (.xlsx).`, `不支持“${ext}”文件。请使用 CSV、TSV、文本或 Excel（.xlsx）。`);
  return 'text';
}

/** Look at a file before importing it: sheets, delimiter, first rows. */
export function inspectFile(name: string, buf: Buffer, opts: ReadOptions = {}): Inspected {
  const k = kind(name, buf);
  if (k === 'excel') {
    const sheets = xlsxSheetNames(buf);
    const s = readXlsx(buf, opts.sheet);
    return { kind: k, sheets, encoding: 'xlsx', delimiter: '', preview: s.rows.slice(0, 12), rows: s.rows.length };
  }
  const { text, encoding } = decodeBytes(buf);
  const t = parseDelimited(text, { delimiter: opts.delimiter, header: false });
  return { kind: k, sheets: [], encoding, delimiter: t.delimiter, preview: t.rows.slice(0, 12), rows: t.rows.length };
}

/** Read a file into a Source (the original table). Cells stay as written. */
export function readSource(name: string, buf: Buffer, opts: ReadOptions = {}): Source {
  const k = kind(name, buf);
  const header = opts.header !== false;
  if (k === 'excel') {
    const s = readXlsx(buf, opts.sheet);
    if (!s.rows.length) throw new UserError('The sheet is empty.', '工作表是空的。');
    const asText = s.rows.map((r) => r.map((v) => (v === null ? '' : String(v))));
    const raw = toRaw(asText, header);
    const body = header ? s.rows.slice(1) : s.rows;
    // Keep Excel numbers as numbers; text as written
    const rows: Cell[][] = body.map((r) => raw.header.map((_, c) => {
      const v = r[c] ?? null;
      return v === '' ? null : v;
    }));
    return { name, encoding: 'xlsx', delimiter: '', sheet: s.name, columns: raw.header, rows };
  }
  const { text, encoding } = decodeBytes(buf);
  const t = parseDelimited(text, { delimiter: opts.delimiter, header });
  return {
    name,
    encoding,
    delimiter: t.delimiter,
    sheet: '',
    columns: t.header,
    rows: t.rows.map((r) => r.map((v) => (v === '' ? null : v))),
  };
}

/** A second table for a join or append step, called by its file and sheet. */
export function readOther(name: string, buf: Buffer, opts: ReadOptions = {}): OtherTable {
  const s = readSource(name, buf, opts);
  if (!s.columns.length || !s.rows.length) throw new UserError('This table has no rows.', '这张表没有数据行。');
  if (s.rows.length * s.columns.length > MAX_OTHER_CELLS) throw new UserError('This second table is too large (over a million cells). Remove the columns you do not need first.', '第二张表太大（超过一百万个单元格）。请先删掉不需要的列。');
  return { name: (opts.sheet && s.sheet ? `${name} · ${s.sheet}` : name).slice(0, 300), columns: s.columns, rows: s.rows };
}

/** A source from inline columns (MCP, tests). */
export function sourceFromColumns(name: string, columns: { name: string; values: (string | number | null)[] }[]): Source {
  if (!columns.length) throw new UserError('Give at least one column.', '至少需要一列。');
  const names = cleanHeaders(columns.map((c) => c.name));
  const n = Math.max(...columns.map((c) => c.values.length));
  const rows: Cell[][] = Array.from({ length: n }, (_, r) =>
    columns.map((c) => {
      const v = c.values[r];
      if (v === undefined || v === null || v === '') return null;
      return typeof v === 'number' ? (Number.isFinite(v) ? v : null) : String(v);
    }),
  );
  return { name, encoding: 'utf-8', delimiter: '', sheet: '', columns: names, rows };
}

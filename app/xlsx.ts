// Minimal Excel .xlsx reader and writer (Office Open XML): zip + a few XML parts.
// Reads cell values, shared and inline strings, booleans and dates (by cell style).
import { inflateRawSync, deflateRawSync, crc32 } from 'node:zlib';
import { UserError, MAX_ROWS, MAX_COLS, cellText, type Cell, type Table } from '../core/model.ts';
import { excelSerialToDate } from '../core/parse.ts';

// ---------- Zip ----------

interface ZipEntry {
  name: string;
  method: number;
  size: number;
  offset: number;
}

function zipEntries(buf: Buffer): Map<string, ZipEntry> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new UserError('This is not a valid .xlsx file.', '这不是有效的 .xlsx 文件。');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, ZipEntry>();
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new UserError('The .xlsx file is damaged.', '.xlsx 文件已损坏。');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.set(name.replace(/^\//, ''), { name, method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipRead(buf: Buffer, e: ZipEntry): Buffer {
  const p = e.offset;
  if (buf.readUInt32LE(p) !== 0x04034b50) throw new UserError('The .xlsx file is damaged.', '.xlsx 文件已损坏。');
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + e.size);
  if (e.method === 0) return data;
  if (e.method === 8) return inflateRawSync(data, { maxOutputLength: 1_500_000_000 });
  throw new UserError('This .xlsx file uses an unsupported compression method.', '这个 .xlsx 文件使用了不支持的压缩方式。');
}

// ---------- XML helpers ----------

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e],
  ).replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}
function escapeXml(s: string): string {
  // Characters not allowed in XML 1.0 are dropped
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
/** All text inside <t> elements of a fragment (rich text runs joined). */
function texts(xml: string): string {
  let s = '';
  for (const m of xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) s += m[1];
  return unescapeXml(s);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

// Built-in number formats that are dates or times
const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

export interface XlsxSheet {
  name: string;
  rows: Cell[][];
}

export function xlsxSheetNames(buf: Buffer): string[] {
  const z = zipEntries(buf);
  const wb = z.get('xl/workbook.xml');
  if (!wb) throw new UserError('This is not an Excel workbook.', '这不是 Excel 工作簿。');
  return [...zipRead(buf, wb).toString('utf8').matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => unescapeXml(attr(m[0], 'name') ?? ''));
}

/** Read one worksheet (by name, or the first) as rows of cells. */
export function readXlsx(buf: Buffer, sheetName?: string): XlsxSheet {
  const z = zipEntries(buf);
  const get = (n: string) => {
    const e = z.get(n);
    return e ? zipRead(buf, e).toString('utf8') : null;
  };
  const wb = get('xl/workbook.xml');
  if (!wb) throw new UserError('This is not an Excel workbook.', '这不是 Excel 工作簿。');
  const sheets = [...wb.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map((m) => ({ name: unescapeXml(attr(m[0], 'name') ?? ''), rid: attr(m[0], 'r:id') ?? attr(m[0], 'id') ?? '' }));
  if (!sheets.length) throw new UserError('The workbook has no sheets.', '工作簿中没有工作表。');
  const sheet = sheetName ? sheets.find((s) => s.name === sheetName) : sheets[0];
  if (!sheet) throw new UserError(`No sheet named “${sheetName}”. Sheets: ${sheets.map((s) => s.name).join(', ')}.`, `没有名为“${sheetName}”的工作表。现有：${sheets.map((s) => s.name).join('、')}。`);
  const rels = get('xl/_rels/workbook.xml.rels') ?? '';
  let target = '';
  for (const m of rels.matchAll(/<Relationship\s[^>]*>/g)) if (attr(m[0], 'Id') === sheet.rid) target = attr(m[0], 'Target') ?? '';
  const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`) : `xl/worksheets/sheet${sheets.indexOf(sheet) + 1}.xml`;
  const xml = get(path);
  if (xml === null) throw new UserError('The worksheet could not be found in the file.', '文件中找不到这个工作表。');

  const shared: string[] = [];
  const sst = get('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)) shared.push(texts(m[1].replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '')));

  // Which cell styles are dates
  const dateStyles = new Set<number>();
  const styles = get('xl/styles.xml');
  if (styles) {
    const custom = new Map<number, string>();
    for (const m of styles.matchAll(/<(?:\w+:)?numFmt\s[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), unescapeXml(attr(m[0], 'formatCode') ?? ''));
    const xfs = styles.match(/<(?:\w+:)?cellXfs[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] ?? '';
    let k = 0;
    for (const m of xfs.matchAll(/<(?:\w+:)?xf\s[^>]*?\/?>/g)) {
      const id = Number(attr(m[0], 'numFmtId') ?? 0);
      const code = custom.get(id)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '') ?? '';
      if (DATE_FORMATS.has(id) || (code && /[dy]|(^|[^h])m{1,2}([^m]|$).*[dy]|[dy].*m/i.test(code) && !/^[#0.,%\s]+$/.test(code))) dateStyles.add(k);
      k++;
    }
  }

  const rows: Cell[][] = [];
  let width = 0;
  for (const rm of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>|<(?:\w+:)?row\b([^>]*)\/>/g)) {
    const rAttr = rm[1] ?? rm[3] ?? '';
    const rowNo = Number(attr(rAttr, 'r') ?? rows.length + 1) - 1;
    if (rowNo >= MAX_ROWS + 1) throw new UserError(`Too many rows (limit ${MAX_ROWS.toLocaleString('en')}).`, `行数太多（上限 ${MAX_ROWS} 行）。`);
    const row: Cell[] = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const a = cm[1];
      const ref = attr(a, 'r');
      const ci = ref ? colIndex(ref) : next;
      next = ci + 1;
      if (ci >= MAX_COLS) continue;
      const type = attr(a, 't') ?? 'n';
      const style = Number(attr(a, 's') ?? -1);
      const inner = cm[2] ?? '';
      const v = inner.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
      let cell: Cell = null;
      if (type === 's') cell = v !== undefined ? shared[Number(v)] ?? '' : null;
      else if (type === 'inlineStr') cell = texts(inner);
      else if (type === 'str') cell = v !== undefined ? unescapeXml(v) : null;
      else if (type === 'b') cell = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e') cell = v !== undefined ? unescapeXml(v) : null;
      else if (v !== undefined && v !== '') {
        const n = Number(v);
        if (!Number.isFinite(n)) cell = unescapeXml(v);
        else if (dateStyles.has(style)) cell = excelSerialToDate(n) ?? n;
        else cell = n;
      }
      if (cell === '') cell = null;
      while (row.length < ci) row.push(null);
      row[ci] = cell;
    }
    while (rows.length < rowNo) rows.push([]);
    rows[rowNo] = row;
    width = Math.max(width, row.length);
  }
  // Trim trailing empty rows
  while (rows.length && rows[rows.length - 1].every((c) => c === null || c === '')) rows.pop();
  return { name: sheet.name, rows: rows.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? null)) };
}

// ---------- Writer ----------

function colName(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const comp = deflateRawSync(f.data, { level: 6 });
    const crc = crc32(f.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0, 12);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(f.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

/** Write a table as a one-sheet .xlsx: bold header row, numbers as numbers, everything else as text. */
export function writeXlsx(t: Table, sheetName = 'Data'): Buffer {
  const name = (sheetName.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Data').slice(0, 31);
  const rows: string[] = [];
  const cell = (r: number, c: number, v: Cell, style = 0) => {
    const ref = `${colName(c)}${r + 1}`;
    const s = style ? ` s="${style}"` : '';
    if (v === null) return '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
    // YYYY-MM-DD (and with a time) are written as real Excel dates, shown as yyyy-mm-dd
    const d = typeof v === 'string' && !style ? v.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/) : null;
    if (d) {
      const ms = Date.UTC(+d[1], +d[2] - 1, +d[3], +(d[4] ?? 0), +(d[5] ?? 0), +(d[6] ?? 0));
      const serial = ms / 86400000 + 25569;
      if (serial >= 61) return `<c r="${ref}" s="${d[4] ? 3 : 2}"><v>${Number(serial.toFixed(8))}</v></c>`;
    }
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${escapeXml(cellText(v))}</t></is></c>`;
  };
  rows.push(`<row r="1">${t.columns.map((c, i) => cell(0, i, c.name, 1)).join('')}</row>`);
  for (let r = 0; r < t.src.length; r++) rows.push(`<row r="${r + 2}">${t.columns.map((c, i) => cell(r + 1, i, c.values[r] as Cell)).join('')}</row>`);
  const widths = t.columns.map((c, i) => {
    let w = c.name.length;
    for (let r = 0; r < Math.min(t.src.length, 200); r++) w = Math.max(w, cellText(c.values[r] as Cell).length);
    return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, w + 2))}" customWidth="1"/>`;
  });
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${widths.length ? `<cols>${widths.join('')}</cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`;
  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\-mm\-dd"/><numFmt numFmtId="165" formatCode="yyyy\-mm\-dd\ hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ];
  return zip(files.map((f) => ({ name: f.name, data: Buffer.from(f.data, 'utf8') })));
}

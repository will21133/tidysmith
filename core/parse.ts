// Reading numbers and dates the way people write them.
import type { Cell } from './model.ts';

/** Full-width digits, letters and punctuation (common in Chinese text) → ASCII. */
export function halfWidth(s: string): string {
  return s.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ');
}

const SPACES = /[\s     ​']/g;
const CURRENCY = /^[$€£¥₹₩₽₺฿₫]|^(?:US\$|USD|EUR|GBP|CNY|RMB|JPY|HK\$|A\$|C\$|R\$)\s*|[$€£¥₹₩₽元円]$|\s*(?:USD|EUR|GBP|CNY|RMB|JPY)$/i;

export type DecimalMark = '.' | ',';

/** Which decimal mark a column uses, judged from its values ("1.234,5" or "3,14" → comma). */
export function guessDecimal(values: Cell[]): DecimalMark {
  let comma = 0;
  let dot = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const s = halfWidth(v).replace(SPACES, '');
    if (/^[^\d]*\d{1,3}(\.\d{3})+,\d+/.test(s) || /^[^\d]*\d+,\d{1,2}(?!\d)/.test(s) || /^[^\d]*\d+,\d{4,}/.test(s)) comma++;
    else if (/^[^\d]*\d{1,3}(,\d{3})+\.\d+/.test(s) || /^[^\d]*\d*\.\d+/.test(s)) dot++;
  }
  return comma > dot ? ',' : '.';
}

export interface NumberOptions {
  decimal: DecimalMark;
  percent: 'number' | 'fraction';
  stripUnits: boolean;
}

/** Parse "1,234.5", "1.234,5", "12 %", "$3.20", "(45)", "−7", "3.5 kg", "1.2万". Returns null if it is not a number. */
export function parseNumber(raw: Cell, o: NumberOptions): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (raw === null) return null;
  let s = halfWidth(raw).trim();
  if (!s) return null;
  s = s.replace(/[−‒–﹣]/g, '-');
  let neg = false;
  const paren = s.match(/^\((.*)\)$/);
  if (paren) {
    neg = true;
    s = paren[1].trim();
  }
  s = s.replace(CURRENCY, '').trim();
  let scale = 1;
  if (s.endsWith('%')) {
    s = s.slice(0, -1).trim();
    if (o.percent === 'fraction') scale = 0.01;
  } else if (s.endsWith('‰')) {
    s = s.slice(0, -1).trim();
    if (o.percent === 'fraction') scale = 0.001;
  }
  // "1.2k" (thousands)
  const kilo = s.match(/^([+-]?[\d.,]*\d)\s?[kK]$/);
  if (kilo) {
    s = kilo[1];
    scale *= 1000;
  }
  // Chinese large-number words
  const cn = s.match(/^(.*?)(万亿|亿|万|千)$/);
  if (cn && /\d/.test(cn[1])) {
    s = cn[1].trim();
    scale *= cn[2] === '万亿' ? 1e12 : cn[2] === '亿' ? 1e8 : cn[2] === '万' ? 1e4 : 1e3;
  }
  if (o.stripUnits) {
    // A trailing unit: letters, µ, °, /, ², ³ and Chinese characters after the number
    const u = s.match(/^([+-]?[\d.,\s'  ]*\d[\d.,]*(?:[eE][+-]?\d+)?)\s*(?![eE][+-]?\d)[A-Za-zµμ°Ω/²³·一-鿿][A-Za-zµμ°Ω/²³·一-鿿0-9^-]*\.?$/);
    if (u) s = u[1];
  }
  s = s.replace(SPACES, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  }
  if (o.decimal === ',') {
    if (!/^(\d{1,3}(\.\d{3})+|\d+)?(,\d+)?([eE][+-]?\d+)?$/.test(s) || !/\d/.test(s)) return null;
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    if (!/^(\d{1,3}(,\d{3})+|\d+)?(\.\d*)?([eE][+-]?\d+)?$/.test(s) || !/\d/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  const out = (neg ? -v : v) * scale;
  // Avoid 0.1 + binary noise from scaling (12% → 0.12, not 0.12000000000000001)
  return scale === 1 ? out : Number(out.toPrecision(15));
}

const CURRENCY_GROUPS: [RegExp, string][] = [
  [/^(US\$|USD|\$)$/i, 'USD'],
  [/^(€|EUR)$/i, 'EUR'],
  [/^(£|GBP)$/i, 'GBP'],
  [/^(CNY|RMB|元)$/i, 'CNY'],
  [/^(JPY|円)$/i, 'JPY'],
  [/^(HK\$)$/i, 'HKD'],
  [/^(A\$)$/i, 'AUD'],
  [/^(C\$)$/i, 'CAD'],
];

/** The currency or unit written with a number ("$3" → USD, "87.50 EUR" → EUR, "3.5 kg" → kg), or null. */
export function numberTag(raw: string): string | null {
  const s = halfWidth(raw).trim();
  const tok = s.match(/^(US\$|HK\$|A\$|C\$|[$€£¥₹₩₽])/)?.[1] ?? s.match(/([A-Za-zµμ°Ω/²³\u4e00-\u9fff$€£¥元円%‰]+)\.?$/)?.[1] ?? null;
  if (!tok || /^[eE]$/.test(tok) || /^(k|K|万|亿|千|万亿)$/.test(tok)) return null;
  for (const [re, name] of CURRENCY_GROUPS) if (re.test(tok)) return name;
  return tok.toLowerCase();
}

export type DateOrder = 'YMD' | 'DMY' | 'MDY';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function valid(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || y < 1000 || y > 9999) return false;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= dim;
}

function year(y: string): number {
  const n = Number(y);
  if (y.length === 2) return n < 50 ? 2000 + n : 1900 + n; // as Excel does with two-digit years
  return n;
}

function timePart(rest: string): string | null {
  let t = rest.trim().replace(/^T/, '');
  if (!t) return '';
  // Chinese writes the half of the day first: 下午3:05
  const half = t.match(/^(上午|下午|AM|PM|am|pm)\s*(.*)$/);
  if (half) t = `${half[2]} ${half[1]}`;
  const m = t.match(/^(\d{1,2})[:：](\d{2})(?:[:：](\d{2})(?:\.\d+)?)?\s*(am|pm|AM|PM|上午|下午)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const ap = m[4]?.toLowerCase();
  if (ap === 'pm' || ap === '下午') h = h % 12 + 12;
  if (ap === 'am' || ap === '上午') h = h % 12;
  if (h > 23 || Number(m[2]) > 59 || (m[3] && Number(m[3]) > 59)) return null;
  return ` ${pad(h)}:${m[2]}${m[3] ? ':' + m[3] : ''}`;
}

export interface DateParts {
  /** First and second numbers of an a/b/yyyy date, to work out the order */
  ambiguous?: [number, number];
}

/** Excel's day count (1900 system) → ISO date. */
export function excelSerialToDate(n: number): string | null {
  if (!(n >= 1 && n < 2958466)) return null;
  const ms = Math.round((n - 25569) * 86400000);
  const d = new Date(ms);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const secs = Math.round((n % 1) * 86400);
  if (!secs) return date;
  return `${date} ${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}${secs % 60 ? ':' + pad(secs % 60) : ''}`;
}

/**
 * Parse a date as people write it, returning "YYYY-MM-DD" (with " HH:MM[:SS]" when a time is given and keepTime is set).
 * order decides between 03/04/2024 as 3 April (DMY) and March 4 (MDY).
 */
export function parseDate(raw: Cell, order: DateOrder, keepTime = true): string | null {
  if (raw === null || typeof raw === 'number') return null;
  const s = halfWidth(raw).trim().replace(/\s+/g, ' ');
  if (!s) return null;
  const out = (y: number, m: number, d: number, rest = ''): string | null => {
    if (!valid(y, m, d)) return null;
    const t = timePart(rest);
    if (t === null) return null;
    return `${y}-${pad(m)}-${pad(d)}${keepTime ? t : ''}`;
  };
  let m: RegExpMatchArray | null;
  // 2024年3月5日 (Chinese), optionally with 号 and a time
  if ((m = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?(.*)$/))) return out(+m[1], +m[2], +m[3], m[4]);
  // ISO-like: 2024-03-05, 2024/3/5, 2024.03.05, with time
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/))) return out(+m[1], +m[2], +m[3], m[4]);
  // 20240305
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return out(+m[1], +m[2], +m[3]);
  // 5 March 2024, 5-Mar-24, 05 Mar 2024 10:00
  if ((m = s.match(/^(\d{1,2})[\s\-./]*([A-Za-z]{3,9})\.?[\s\-./,]*(\d{4}|\d{2})(.*)$/))) {
    const mo = MONTHS[m[2].toLowerCase()];
    if (mo) return out(year(m[3]), mo, +m[1], m[4]);
  }
  // March 5, 2024 / Mar 5 2024
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(.*)$/))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) return out(+m[3], mo, +m[2], m[4]);
  }
  // 05/03/2024, 5.3.24, 3-5-2024: order decides
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(.*)$/))) {
    const a = +m[1];
    const b = +m[2];
    const y = year(m[3]);
    if (order === 'MDY') return out(y, a, b, m[4]);
    return out(y, b, a, m[4]);
  }
  // 2024-03 or 2024年3月 → first of the month is not assumed; keep as invalid
  return null;
}

/** Look at a column's a/b/yyyy dates to decide day-first or month-first. */
export function guessDateOrder(values: Cell[]): { order: DateOrder; ambiguous: boolean } {
  let dayFirst = 0;
  let monthFirst = 0;
  let slashDates = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const m = halfWidth(v).trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})/);
    if (!m) continue;
    slashDates++;
    if (+m[1] > 12 && +m[2] <= 12) dayFirst++;
    if (+m[2] > 12 && +m[1] <= 12) monthFirst++;
  }
  if (dayFirst > monthFirst) return { order: 'DMY', ambiguous: false };
  if (monthFirst > dayFirst) return { order: 'MDY', ambiguous: false };
  return { order: 'DMY', ambiguous: slashDates > 0 };
}

/** Rough type of a cell, for column profiles. */
export function kindOf(v: Cell): 'empty' | 'number' | 'numeric-text' | 'date' | 'text' {
  if (v === null) return 'empty';
  if (typeof v === 'number') return 'number';
  const s = v.trim();
  if (!s) return 'empty';
  if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s) || /^\d{4}年/.test(s) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s) || /^\d{1,2}[\s-][A-Za-z]{3,9}[\s-]\d{2,4}$/.test(s) || /^[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}$/.test(s)) {
    if (parseDate(s, 'DMY') || parseDate(s, 'MDY')) return 'date';
  }
  if (parseNumber(s, { decimal: '.', percent: 'number', stripUnits: false }) !== null || parseNumber(s, { decimal: ',', percent: 'number', stripUnits: false }) !== null) return 'numeric-text';
  return 'text';
}

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-/(“"'‘])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

export function sentenceCase(s: string): string {
  const l = s.toLowerCase();
  return l.replace(/^(\s*)(\p{L})/u, (_, a: string, b: string) => a + b.toUpperCase());
}

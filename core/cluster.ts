// Find values that are probably the same thing written differently, as OpenRefine's
// "Cluster and edit" does: key collision (fingerprint, n-gram) and nearest neighbours
// (edit distance). The user picks which groups to merge; that becomes a map_values step.
import { cellText, isEmpty, type Table } from './model.ts';
import { halfWidth } from './parse.ts';

export type ClusterMethod = 'fingerprint' | 'ngram' | 'distance';

export interface Cluster {
  values: { value: string; count: number }[];
  /** Suggested value to keep: the most common spelling */
  suggestion: string;
  rows: number;
}

/** Remove accents, punctuation and case; sort the unique words. "Smith, John" → "john smith". */
export function fingerprint(s: string): string {
  const t = halfWidth(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\p{L})[.'’](?=\p{L})/gu, '$1')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .trim();
  const words = [...new Set(t.split(/\s+/).filter(Boolean))].sort();
  // Chinese place names are often written with or without their administrative suffix: 北京 / 北京市
  return words.map((w) => (/^[\u4e00-\u9fff]{2,}(市|省|区|县|自治区|特别行政区)$/.test(w) ? w.replace(/(自治区|特别行政区|市|省|区|县)$/, '') : w)).join(' ');
}

/** Character n-grams of the text without spaces or punctuation, unique and sorted. */
export function ngramFingerprint(s: string, n = 2): string {
  const t = halfWidth(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  if (t.length <= n) return t;
  const grams = new Set<string>();
  for (let i = 0; i + n <= t.length; i++) grams.add(t.slice(i, i + n));
  return [...grams].sort().join('');
}

/** Levenshtein distance with an early exit above `max`. */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function counts(t: Table, col: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of t.columns[col].values) {
    if (isEmpty(v) || typeof v === 'number') continue;
    const k = cellText(v);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

function toCluster(vals: [string, number][]): Cluster {
  const values = vals.map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  // Prefer the most common spelling; on a tie, the one without stray spaces and with more capitals
  // Rank: no stray spaces, then mixed case ("Beijing") over all-lower or ALL-CAPS
  // Short ALL-CAPS words are usually abbreviations written that way on purpose (USA, NASA)
  const rank = (v: string) => (v !== v.trim() || /\s{2,}/.test(v) ? 4 : 0) + (/\p{Lu}/u.test(v) && /\p{Ll}/u.test(v) ? 0 : /^[\p{Lu}.]{2,5}$/u.test(v.trim()) ? 0 : /\p{Ll}/u.test(v) ? 1 : !/\p{L}/u.test(v) ? 0 : 2);
  const best = values.slice().sort((a, b) => rank(a.value) - rank(b.value) || b.count - a.count)[0];
  return { values, suggestion: best.value.trim(), rows: values.reduce((s, v) => s + v.count, 0) };
}

/**
 * Groups of different values in one column that are probably the same.
 * distance: values within `radius` edits (relative to length) of each other.
 */
export function findClusters(t: Table, col: number, method: ClusterMethod, radius = 2, limit = 500): Cluster[] {
  const freq = counts(t, col);
  const entries = [...freq.entries()];
  const out: Cluster[] = [];
  if (method === 'fingerprint' || method === 'ngram') {
    const groups = new Map<string, [string, number][]>();
    for (const e of entries) {
      const k = method === 'fingerprint' ? fingerprint(e[0]) : ngramFingerprint(e[0]);
      if (!k) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(e);
    }
    for (const g of groups.values()) if (g.length > 1) out.push(toCluster(g));
  } else {
    // Block by a short prefix of the fingerprint and by length to keep this fast on many values
    if (entries.length > 20000) entries.length = 20000;
    const norm = entries.map(([v]) => fingerprint(v) || v.toLowerCase());
    const parent = entries.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const blocks = new Map<string, number[]>();
    norm.forEach((n, i) => {
      for (const key of [n.slice(0, 2), n.slice(-2)]) {
        if (!blocks.has(key)) blocks.set(key, []);
        blocks.get(key)!.push(i);
      }
    });
    for (const ids of blocks.values()) {
      if (ids.length > 3000) continue;
      for (let a = 0; a < ids.length; a++) {
        for (let b = a + 1; b < ids.length; b++) {
          const i = ids[a];
          const j = ids[b];
          if (find(i) === find(j)) continue;
          const x = norm[i];
          const y = norm[j];
          // Short values need closer matches: "cat"/"car" are different words
          const r = Math.min(radius, Math.floor(Math.min(x.length, y.length) / 4));
          if (r < 1) continue;
          if (editDistance(x, y, r) <= r) parent[find(i)] = find(j);
        }
      }
    }
    const groups = new Map<number, [string, number][]>();
    entries.forEach((e, i) => {
      const r = find(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r)!.push(e);
    });
    for (const g of groups.values()) if (g.length > 1) out.push(toCluster(g));
  }
  return out.sort((a, b) => b.rows - a.rows || b.values.length - a.values.length).slice(0, limit);
}

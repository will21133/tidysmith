// Read-only table view of the data at one point in the recipe. Only the visible rows and
// columns are drawn, so large files stay fast. Cells changed by the chosen step are marked.
import { ADDED } from '../../core/join.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cellText, type Cell, type Table } from '../../core/model.ts';
import { kindOf } from '../../core/parse.ts';
import { t } from './i18n.ts';

const ROW_H = 26;
const HEAD_H = 44;
const COL_W = 156;
const NUM_W = 56;

export type Marks = Map<number, Set<number>>;

/** Rough type of a column from a sample of its values, for the header badge. */
export function columnKind(values: Cell[]): 'number' | 'numtext' | 'date' | 'text' | 'empty' | 'mixed' {
  let n = 0;
  let d = 0;
  let s = 0;
  let nt = 0;
  const step = Math.max(1, Math.floor(values.length / 2000));
  for (let i = 0; i < values.length; i += step) {
    const k = kindOf(values[i]);
    if (k === 'number') n++;
    else if (k === 'numeric-text') nt++;
    else if (k === 'date') d++;
    else if (k === 'text') s++;
  }
  const total = n + d + s + nt;
  if (!total) return 'empty';
  if (n === total) return 'number';
  // Numbers still stored as text (as every CSV is read): "to numbers" will fix them
  if (n + nt === total) return 'numtext';
  if (d === total) return 'date';
  return s >= total * 0.9 ? 'text' : 'mixed';
}

const BADGE: Record<string, string> = { number: '123', numtext: '123', date: 'D', text: 'Aa', empty: '—', mixed: '?' };

export function DataGrid({
  table,
  selected,
  onSelect,
  marks,
  onEdit,
  removedNote,
}: {
  table: Table;
  selected: number | null;
  onSelect: (col: number | null) => void;
  marks?: Marks;
  onEdit?: (row: number, col: number, value: string) => void;
  removedNote?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, w: 800, h: 600 });
  const [edit, setEdit] = useState<{ r: number; c: number; value: string } | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Bring the selected column into view
  useEffect(() => {
    const el = wrap.current;
    if (!el || selected === null) return;
    const left = NUM_W + selected * COL_W;
    if (left < el.scrollLeft + NUM_W) el.scrollLeft = left - NUM_W;
    else if (left + COL_W > el.scrollLeft + el.clientWidth) el.scrollLeft = left + COL_W - el.clientWidth;
  }, [selected]);

  const kinds = useMemo(() => table.columns.map((c) => columnKind(c.values)), [table]);
  const nRows = table.src.length;
  const r0 = Math.max(0, Math.floor(view.top / ROW_H) - 4);
  const r1 = Math.min(nRows, Math.ceil((view.top + view.h) / ROW_H) + 4);
  const c0 = Math.max(0, Math.floor((view.left - NUM_W) / COL_W) - 1);
  const c1 = Math.min(table.columns.length, Math.ceil((view.left + view.w) / COL_W) + 1);
  const cols = Array.from({ length: Math.max(0, c1 - c0) }, (_, k) => c0 + k);
  const rows = Array.from({ length: Math.max(0, r1 - r0) }, (_, k) => r0 + k);

  const commit = () => {
    if (edit && onEdit) {
      const before = cellText(table.columns[edit.c].values[edit.r] as Cell);
      if (edit.value !== before) onEdit(edit.r, edit.c, edit.value);
    }
    setEdit(null);
  };

  return (
    <div
      className="dgrid"
      ref={wrap}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        setView((v) => ({ ...v, top: el.scrollTop, left: el.scrollLeft }));
      }}
      onKeyDown={(e) => {
        if (edit) return;
        if (selected === null) return;
        if (e.key === 'ArrowRight' && selected < table.columns.length - 1) (onSelect(selected + 1), e.preventDefault());
        if (e.key === 'ArrowLeft' && selected > 0) (onSelect(selected - 1), e.preventDefault());
        if (e.key === 'Escape') onSelect(null);
      }}
    >
      <div className="dgrid-inner" style={{ width: NUM_W + table.columns.length * COL_W, height: HEAD_H + nRows * ROW_H }}>
        <div className="dgrid-head" style={{ width: NUM_W + table.columns.length * COL_W }}>
          <div className="dgrid-corner" style={{ width: NUM_W }}>
            #
          </div>
          {cols.map((c) => (
            <button
              type="button"
              key={c}
              className={`dgrid-colhead${selected === c ? ' selected' : ''}`}
              style={{ left: NUM_W + c * COL_W, width: COL_W }}
              onClick={() => onSelect(c)}
              title={table.columns[c].name}
            >
              <span className={`badge k-${kinds[c]}`}>{BADGE[kinds[c]]}</span>
              <span className="dgrid-colname">{table.columns[c].name}</span>
            </button>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r} className="dgrid-row" style={{ top: HEAD_H + r * ROW_H, width: NUM_W + table.columns.length * COL_W }}>
            <div className="dgrid-num" style={{ width: NUM_W }} title={table.src[r] >= ADDED ? t('addedRow') : `#${table.src[r] + 1}`}>
              {r + 1}
            </div>
            {cols.map((c) => {
              const v = table.columns[c].values[r] as Cell;
              const marked = marks?.get(c)?.has(r);
              const editing = edit && edit.r === r && edit.c === c;
              const text = cellText(v);
              const spaced = typeof v === 'string' && v !== v.trim();
              return (
                <div
                  key={c}
                  className={`dgrid-cell${typeof v === 'number' ? ' num' : ''}${v === null ? ' nil' : ''}${marked ? ' marked' : ''}${selected === c ? ' selcol' : ''}`}
                  style={{ left: NUM_W + c * COL_W, width: COL_W }}
                  onDoubleClick={() => onEdit && setEdit({ r, c, value: text })}
                  title={text.length > 18 ? text : undefined}
                >
                  {editing ? (
                    <input
                      className="dgrid-edit"
                      autoFocus
                      value={edit.value}
                      onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                      onBlur={commit}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') commit();
                        if (e.key === 'Escape') setEdit(null);
                      }}
                    />
                  ) : spaced ? (
                    <span className="spaced">{text.replace(/^\s+|\s+$/g, (m) => '·'.repeat(m.length))}</span>
                  ) : (
                    text
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {!nRows && <div className="dgrid-empty muted">{removedNote ?? t('noData')}</div>}
      </div>
    </div>
  );
}

/** Which cells differ between two tables, matched by original row and column name. */
export function diffMarks(before: Table, after: Table): Marks {
  const marks: Marks = new Map();
  const rowOf = new Map<number, number>();
  before.src.forEach((s, i) => rowOf.set(s, i));
  const sameRows = before.src.length === after.src.length && before.src.every((s, i) => after.src[i] === s);
  after.columns.forEach((c, ci) => {
    const bi = before.columns.findIndex((b) => b.name === c.name);
    const set = new Set<number>();
    if (bi < 0) {
      // A new column: every filled cell is new
      c.values.forEach((v, r) => v !== null && set.add(r));
    } else {
      const bv = before.columns[bi].values;
      for (let r = 0; r < c.values.length; r++) {
        const br = sameRows ? r : rowOf.get(after.src[r]);
        if (br === undefined || bv[br] !== c.values[r]) set.add(r);
      }
    }
    if (set.size) marks.set(ci, set);
  });
  return marks;
}

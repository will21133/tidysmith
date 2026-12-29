// Right-hand panel: what a column holds, what looks wrong, and the steps to fix it.
// With no column selected it shows the whole table and the row-level steps.
import { useMemo } from 'react';
import { AlertTriangle, ArrowDownUp, Columns2, Combine, Eraser, Filter, Hash, CalendarDays, Type, Replace, Scissors, PenLine, Trash2, Rows3, Rows4, Table2, CopyMinus, Ban, PaintBucket, Heading, MoveHorizontal, CaseSensitive } from 'lucide-react';
import type { StepOp, Table } from '../../core/model.ts';
import { profileColumn, profileTable, type Issue } from '../../core/profile.ts';
import { loc, t, type Key } from './i18n.ts';
import { Section } from './ui.tsx';

const TYPE_KEY: Record<string, Key> = { number: 'typeNumber', date: 'typeDate', text: 'typeText', empty: 'typeEmpty', mixed: 'typeMixed' };

const fmtNum = (v: number) => (Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(3) : Number(v.toPrecision(6)).toLocaleString(undefined, { maximumFractionDigits: 6 }));

function Action({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" className="action" onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function ColumnPanel({ table, column, onAction, onCluster, onSelect }: { table: Table; column: number | null; onAction: (op: StepOp, quick?: Record<string, unknown>) => void; onCluster: () => void; onSelect: (c: number) => void }) {
  const prof = useMemo(() => (column !== null && table.columns[column] ? profileColumn(table, column, 8) : null), [table, column]);
  const tprof = useMemo(() => (column === null ? profileTable(table) : null), [table, column]);
  // Issue counts for the column list come from a sample, so large tables stay responsive
  const allIssues = useMemo(() => {
    if (column !== null) return [];
    const n = Math.min(table.src.length, 20000);
    const sample: Table = n === table.src.length ? table : { columns: table.columns.map((c) => ({ name: c.name, values: c.values.slice(0, n) })), src: table.src.slice(0, n) };
    return sample.columns.map((_, i) => profileColumn(sample, i, 1).issues.length);
  }, [table, column]);

  const fixIssue = (x: Issue) => {
    if (!x.fix) return;
    if (x.fix.op === 'cluster') onCluster();
    else onAction(x.fix.op as StepOp);
  };

  if (column === null || !prof) {
    return (
      <div className="inspector">
        <Section title={t('table')}>
          {tprof!.headerRow !== null && (
            <div className="issue">
              <AlertTriangle size={13} />
              <div>{t('headerSuggest', { n: tprof!.headerRow + 1 })}</div>
              <button type="button" className="btn small" onClick={() => onAction('header_row', { row: tprof!.headerRow })}>
                {t('apply')}
              </button>
            </div>
          )}
          <div className="stats">
            <div>
              <span className="muted">{t('rows')}</span>
              <strong>{tprof!.rows.toLocaleString()}</strong>
            </div>
            <div>
              <span className="muted">{t('columns')}</span>
              <strong>{tprof!.columns}</strong>
            </div>
            <div>
              <span className="muted">{t('emptyRows')}</span>
              <strong className={tprof!.emptyRows ? 'warn' : ''}>{tprof!.emptyRows}</strong>
            </div>
            <div>
              <span className="muted">{t('duplicateRows')}</span>
              <strong className={tprof!.duplicateRows ? 'warn' : ''}>{tprof!.duplicateRows}</strong>
            </div>
          </div>
          <div className="actions">
            <Action icon={<Rows3 size={14} />} label={t('opDropEmpty')} onClick={() => onAction('drop_empty_rows')} />
            <Action icon={<CopyMinus size={14} />} label={t('opDedupe')} onClick={() => onAction('dedupe')} />
            <Action icon={<Filter size={14} />} label={t('opFilter')} onClick={() => onAction('filter')} />
            <Action icon={<Table2 size={14} />} label={t('opJoin')} onClick={() => onAction('join')} />
            <Action icon={<Rows4 size={14} />} label={t('opAppend')} onClick={() => onAction('append')} />
            <Action icon={<Combine size={14} />} label={t('opMerge')} onClick={() => onAction('merge')} />
            <Action icon={<Eraser size={14} />} label={t('opTrim')} onClick={() => onAction('trim')} />
            <Action icon={<Ban size={14} />} label={t('opMissing')} onClick={() => onAction('missing')} />
            <Action icon={<Heading size={14} />} label={t('opHeader')} onClick={() => onAction('header_row')} />
          </div>
        </Section>
        <Section title={t('columns')}>
          <p className="muted small">{t('clickColumn')}</p>
          <div className="col-list">
            {table.columns.map((c, i) => (
              <button type="button" key={i} className="col-item" onClick={() => onSelect(i)}>
                <span className="ellipsis">{c.name}</span>
                {allIssues[i] > 0 && (
                  <span className="issue-count" title={t('issues')}>
                    <AlertTriangle size={12} />
                    {allIssues[i]}
                  </span>
                )}
              </button>
            ))}
          </div>
        </Section>
      </div>
    );
  }

  const filled = prof.rows - prof.empty;
  const maxTop = Math.max(1, ...prof.top.map((x) => x.count));
  return (
    <div className="inspector">
      <Section title={`${t('column')}: ${prof.name}`}>
        <div className="stats">
          <div>
            <span className="muted">{t('type')}</span>
            <strong>{t(TYPE_KEY[prof.type])}</strong>
          </div>
          <div>
            <span className="muted">{t('filled')}</span>
            <strong>{filled.toLocaleString()}</strong>
          </div>
          <div>
            <span className="muted">{t('empty')}</span>
            <strong>{prof.empty.toLocaleString()}</strong>
          </div>
          <div>
            <span className="muted">{t('distinct')}</span>
            <strong>{prof.distinct.toLocaleString()}</strong>
          </div>
        </div>
        {prof.numeric && (
          <div className="stats five">
            {(['min', 'median', 'mean', 'max', 'sd'] as const).map((k) => (
              <div key={k}>
                <span className="muted">{t(k)}</span>
                <strong>{fmtNum(prof.numeric![k])}</strong>
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title={t('issues')}>
        {prof.issues.length === 0 ? (
          <p className="muted small">{t('noIssues')}</p>
        ) : (
          prof.issues.map((x, i) => (
            <div key={i} className="issue">
              <AlertTriangle size={13} />
              <div>
                <div>{loc(x)}</div>
                {x.examples.length > 0 && <div className="muted small ellipsis">{x.examples.join('  ·  ')}</div>}
              </div>
              {x.fix && (
                <button type="button" className="btn small" onClick={() => fixIssue(x)}>
                  {t('fix')}
                </button>
              )}
            </div>
          ))
        )}
      </Section>
      <Section title={t('topValues')}>
        <div className="topvals">
          {prof.top.map((x) => (
            <div key={x.value} className="topval">
              <span className="bar" style={{ width: `${(x.count / maxTop) * 100}%` }} />
              <span className="ellipsis">{x.value === x.value.trim() ? x.value : `“${x.value}”`}</span>
              <span className="muted">{x.count}</span>
            </div>
          ))}
        </div>
      </Section>
      <Section title={t('actText')}>
        <div className="actions">
          <Action icon={<Eraser size={14} />} label={t('opTrim')} onClick={() => onAction('trim')} />
          <Action icon={<CaseSensitive size={14} />} label={t('opCase')} onClick={() => onAction('case')} />
          <Action icon={<Replace size={14} />} label={t('opReplace')} onClick={() => onAction('replace')} />
          <Action icon={<Ban size={14} />} label={t('opMissing')} onClick={() => onAction('missing')} />
          <Action icon={<Combine size={14} />} label={t('opCluster')} onClick={onCluster} />
          <Action icon={<PaintBucket size={14} />} label={t('opFill')} onClick={() => onAction('fill')} />
        </div>
      </Section>
      <Section title={t('actConvert')}>
        <div className="actions">
          <Action icon={<Hash size={14} />} label={t('opToNumber')} onClick={() => onAction('to_number')} />
          <Action icon={<CalendarDays size={14} />} label={t('opToDate')} onClick={() => onAction('to_date')} />
          <Action icon={<Type size={14} />} label={t('opToText')} onClick={() => onAction('to_text')} />
        </div>
      </Section>
      <Section title={t('actRows')}>
        <div className="actions">
          <Action icon={<Filter size={14} />} label={t('opFilter')} onClick={() => onAction('filter')} />
          <Action icon={<ArrowDownUp size={14} />} label={t('opSort')} onClick={() => onAction('sort')} />
          <Action icon={<CopyMinus size={14} />} label={t('opDedupe')} onClick={() => onAction('dedupe')} />
        </div>
      </Section>
      <Section title={t('actColumns')}>
        <div className="actions">
          <Action icon={<PenLine size={14} />} label={t('opRename')} onClick={() => onAction('rename')} />
          <Action icon={<Scissors size={14} />} label={t('opSplit')} onClick={() => onAction('split')} />
          <Action icon={<Table2 size={14} />} label={t('opJoin')} onClick={() => onAction('join')} />
          <Action icon={<Columns2 size={14} />} label={t('opMerge')} onClick={() => onAction('merge')} />
          <Action icon={<MoveHorizontal size={14} />} label={t('opMove')} onClick={() => onAction('move_column')} />
          <Action icon={<Trash2 size={14} />} label={t('opDelete')} onClick={() => onAction('delete_columns', { columns: [prof.name] })} />
        </div>
      </Section>
    </div>
  );
}

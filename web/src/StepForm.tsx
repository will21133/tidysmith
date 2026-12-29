// A form for one kind of step, with a live preview of what it would change.
import { Fragment, useEffect, useMemo, useState } from 'react';
import { FILTER_TESTS, makeStep, type Step, type OtherTable, type StepOp, type Table } from '../../core/model.ts';
import { guessKey } from '../../core/join.ts';
import { applyStep, completeStep, type StepReport } from '../../core/steps.ts';
import { errText, loc, t, type Key } from './i18n.ts';
import { Check, NumberInput, Row, Segmented, Select, TextInput } from './ui.tsx';

const COLUMN_OPS: StepOp[] = ['trim', 'case', 'replace', 'missing', 'to_number', 'to_date', 'to_text', 'fill'];
const DEFAULT_TOKENS = ['NA', 'N/A', '-', '?', 'n/a', 'na', 'NaN', 'null', 'NULL', 'None', '--', '#N/A', '无', '缺失'];

export const OP_LABEL: Record<StepOp, Key> = {
  trim: 'opTrim',
  case: 'opCase',
  replace: 'opReplace',
  missing: 'opMissing',
  to_number: 'opToNumber',
  to_date: 'opToDate',
  to_text: 'opToText',
  fill: 'opFill',
  map_values: 'opMap',
  set_cell: 'opSetCell',
  drop_empty_rows: 'opDropEmpty',
  dedupe: 'opDedupe',
  filter: 'opFilter',
  sort: 'opSort',
  split: 'opSplit',
  merge: 'opMerge',
  join: 'opJoin',
  append: 'opAppend',
  rename: 'opRename',
  delete_columns: 'opDeleteCols',
  move_column: 'opMove',
  header_row: 'opHeader',
};

function defaults(op: StepOp, t0: Table, col: number | null, other?: OtherTable, hereName = ''): Record<string, unknown> {
  const name = col !== null ? t0.columns[col]?.name : undefined;
  const one = name ? [name] : [];
  switch (op) {
    case 'trim':
      return { columns: one, collapse: true };
    case 'case':
      return { columns: one, mode: 'title' };
    case 'replace':
      return { columns: one, find: '', replace: '', regex: false, matchCase: true, wholeCell: false };
    case 'missing':
      return { columns: one, tokens: DEFAULT_TOKENS };
    case 'to_number':
      return { columns: one, decimal: 'auto', percent: 'number', stripUnits: true, invalid: 'keep' };
    case 'to_date':
      return { columns: one, order: 'auto', time: true, excelSerial: false, invalid: 'keep' };
    case 'to_text':
      return { columns: one };
    case 'fill':
      return { columns: one, mode: 'down', value: '' };
    case 'filter':
      return { column: name ?? t0.columns[0]?.name, test: 'empty', value: '', action: 'remove' };
    case 'sort':
      return { column: name ?? t0.columns[0]?.name, descending: false };
    case 'split':
      return { column: name ?? t0.columns[0]?.name, separator: ',', regex: false, maxParts: 10, names: [], keepOriginal: false };
    case 'merge': {
      const i = col ?? 0;
      const two = t0.columns.slice(i, i + 2).map((c) => c.name);
      return { columns: two, separator: ' ', name: two.join(' '), keepOriginal: false, skipEmpty: true };
    }
    case 'join':
      return { other, on: [(other && guessKey(t0, other)) ?? { here: name ?? t0.columns[0]?.name, there: other?.columns[0] }], kind: 'left', match: 'loose', many: 'first', take: [] };
    case 'append':
      return { other, newColumns: true, sourceColumn: '', hereName };
    case 'rename':
      return { column: name ?? t0.columns[0]?.name, to: name ?? '' };
    case 'delete_columns':
      return { columns: one };
    case 'move_column':
      return { column: name ?? t0.columns[0]?.name, to: 0 };
    case 'dedupe':
      return { columns: [], keep: 'first', ignoreCase: false };
    case 'header_row':
      return { row: 0 };
    default:
      return {};
  }
}

export interface Preview {
  table: Table;
  report: StepReport;
}

export function StepForm({
  op,
  other,
  hereName,
  table,
  column,
  onPreview,
  onApply,
  onCancel,
}: {
  op: StepOp;
  other?: OtherTable;
  hereName?: string;
  table: Table;
  column: number | null;
  onPreview: (p: Preview | null) => void;
  onApply: (s: Step) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Record<string, any>>(() => defaults(op, table, column, other, hereName));
  // Messages about missing input wait until the user has started filling the form
  const [touched, setTouched] = useState(false);
  const set = (k: string, v: unknown) => {
    setTouched(true);
    setD((x) => ({ ...x, [k]: v }));
  };
  useEffect(() => {
    setD(defaults(op, table, column, other, hereName));
    setTouched(false);
  }, [op, column]);

  const built = useMemo((): { step: Step | null; error: string | null; preview: Preview | null } => {
    try {
      const step = completeStep(table, makeStep({ op, ...d }));
      const r = applyStep(table, step);
      return { step, error: null, preview: { table: r.table, report: r.report } };
    } catch (e) {
      return { step: null, error: errText(e), preview: null };
    }
  }, [op, d, table]);
  useEffect(() => {
    onPreview(built.preview);
  }, [built.preview]);
  useEffect(() => () => onPreview(null), []);

  const colName = column !== null ? table.columns[column]?.name : null;
  const scope = COLUMN_OPS.includes(op) && colName && (
    <Row label={t('applyTo')}>
      <Segmented
        value={(d.columns as string[]).length ? 'one' : 'all'}
        options={[
          { value: 'one', label: t('thisColumn') },
          { value: 'all', label: t('allColumns') },
        ]}
        onChange={(v) => set('columns', v === 'one' ? [colName] : [])}
      />
    </Row>
  );
  const colSelect = (key: string) => (
    <Row label={t('column')}>
      <Select value={d[key] as string} options={table.columns.map((c) => ({ value: c.name, label: c.name }))} onChange={(v) => set(key, v)} />
    </Row>
  );
  const pickColumns = (key: string, min: number) => (
    <div className="col-picks">
      {table.columns.map((c) => {
        const on = (d[key] as string[]).includes(c.name);
        return (
          <Check
            key={c.name}
            label={c.name}
            checked={on}
            onChange={(v) => {
              const cur = d[key] as string[];
              const next = v ? [...cur, c.name] : cur.filter((x) => x !== c.name);
              // Keep the order of the table
              set(key, table.columns.map((x) => x.name).filter((n) => next.includes(n)));
              if (key === 'columns' && op === 'merge' && (d.name === cur.join(' ') || !d.name)) set('name', table.columns.map((x) => x.name).filter((n) => next.includes(n)).join(' '));
            }}
          />
        );
      })}
      {(d[key] as string[]).length < min && <span className="muted small">≥ {min}</span>}
    </div>
  );

  let body: React.ReactNode = null;
  switch (op) {
    case 'trim':
      body = (
        <>
          {scope}
          <Check label={t('collapse')} checked={d.collapse} onChange={(v) => set('collapse', v)} />
        </>
      );
      break;
    case 'case':
      body = (
        <>
          {scope}
          <Row label={t('mode')}>
            <Segmented
              value={d.mode}
              options={[
                { value: 'lower', label: t('lower') },
                { value: 'upper', label: t('upper') },
                { value: 'title', label: t('titleCase') },
                { value: 'sentence', label: t('sentence') },
              ]}
              onChange={(v) => set('mode', v)}
            />
          </Row>
        </>
      );
      break;
    case 'replace':
      body = (
        <>
          {scope}
          <Row label={t('find')}>
            <TextInput live value={d.find} onChange={(v) => set('find', v)} autoFocus />
          </Row>
          <Row label={t('replaceWith')}>
            <TextInput live value={d.replace} onChange={(v) => set('replace', v)} />
          </Row>
          <div className="checks col">
            <Check label={t('matchCase')} checked={d.matchCase} onChange={(v) => set('matchCase', v)} />
            <Check label={t('wholeCell')} checked={d.wholeCell} onChange={(v) => set('wholeCell', v)} />
            <Check label={t('regex')} checked={d.regex} onChange={(v) => set('regex', v)} />
          </div>
        </>
      );
      break;
    case 'missing':
      body = (
        <>
          {scope}
          <Row label={t('tokens')} wide>
            <textarea className="input tokens" rows={5} value={(d.tokens as string[]).join('\n')} placeholder={t('tokensHint')} onChange={(e) => set('tokens', e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} />
          </Row>
        </>
      );
      break;
    case 'to_number':
      body = (
        <>
          {scope}
          <Row label={t('decimal')}>
            <Segmented
              value={d.decimal}
              options={[
                { value: 'auto', label: t('auto') },
                { value: '.', label: '1,234.5' },
                { value: ',', label: '1.234,5' },
              ]}
              onChange={(v) => set('decimal', v)}
            />
          </Row>
          <Row label={t('percent')}>
            <Segmented
              value={d.percent}
              options={[
                { value: 'number', label: t('percentNumber') },
                { value: 'fraction', label: t('percentFraction') },
              ]}
              onChange={(v) => set('percent', v)}
            />
          </Row>
          <Check label={t('stripUnits')} checked={d.stripUnits} onChange={(v) => set('stripUnits', v)} />
          <Row label={t('invalid')}>
            <Segmented
              value={d.invalid}
              options={[
                { value: 'keep', label: t('keepText') },
                { value: 'empty', label: t('makeEmpty') },
              ]}
              onChange={(v) => set('invalid', v)}
            />
          </Row>
        </>
      );
      break;
    case 'to_date':
      body = (
        <>
          {scope}
          <Row label={t('dateOrder')}>
            <Segmented
              value={d.order}
              options={[
                { value: 'auto', label: t('auto') },
                { value: 'DMY', label: t('dmy') },
                { value: 'MDY', label: t('mdy') },
              ]}
              onChange={(v) => set('order', v)}
            />
          </Row>
          <div className="checks col">
            <Check label={t('keepTime')} checked={d.time} onChange={(v) => set('time', v)} />
            <Check label={t('excelSerial')} checked={d.excelSerial} onChange={(v) => set('excelSerial', v)} />
          </div>
          <Row label={t('invalid')}>
            <Segmented
              value={d.invalid}
              options={[
                { value: 'keep', label: t('keepText') },
                { value: 'empty', label: t('makeEmpty') },
              ]}
              onChange={(v) => set('invalid', v)}
            />
          </Row>
        </>
      );
      break;
    case 'to_text':
      body = scope;
      break;
    case 'fill':
      body = (
        <>
          {scope}
          <Row label={t('fillMode')}>
            <Segmented
              value={d.mode}
              options={[
                { value: 'down', label: t('fillDown') },
                { value: 'up', label: t('fillUp') },
                { value: 'value', label: t('fillValue') },
              ]}
              onChange={(v) => set('mode', v)}
            />
          </Row>
          {d.mode === 'value' && (
            <Row label={t('value')}>
              <TextInput live value={d.value} onChange={(v) => set('value', v)} autoFocus />
            </Row>
          )}
        </>
      );
      break;
    case 'filter': {
      const needs = !['empty', 'not_empty', 'is_number', 'not_number'].includes(d.test);
      body = (
        <>
          {colSelect('column')}
          <Row label={t('condition')}>
            <Select value={d.test} options={FILTER_TESTS.map((x) => ({ value: x, label: t(`t_${x}` as Key) }))} onChange={(v) => set('test', v)} />
          </Row>
          {needs && (
            <Row label={t('value')}>
              <TextInput live value={d.value} onChange={(v) => set('value', v)} autoFocus />
            </Row>
          )}
          <Row label={t('action')}>
            <Segmented
              value={d.action}
              options={[
                { value: 'remove', label: t('removeRows') },
                { value: 'keep', label: t('keepRows') },
              ]}
              onChange={(v) => set('action', v)}
            />
          </Row>
        </>
      );
      break;
    }
    case 'sort':
      body = (
        <>
          {colSelect('column')}
          <Row label={t('order')}>
            <Segmented
              value={d.descending ? 'desc' : 'asc'}
              options={[
                { value: 'asc', label: t('ascending') },
                { value: 'desc', label: t('descending') },
              ]}
              onChange={(v) => set('descending', v === 'desc')}
            />
          </Row>
        </>
      );
      break;
    case 'split':
      body = (
        <>
          {colSelect('column')}
          <Row label={t('separator')}>
            <div className="sep-row">
              <TextInput live value={d.separator} onChange={(v) => set('separator', v)} />
              {[',', ';', ' ', '/', '-', '|'].map((s) => (
                <button type="button" key={s} className={`btn small${d.separator === s ? ' primary' : ''}`} onClick={() => set('separator', s)}>
                  {s === ' ' ? '␣' : s}
                </button>
              ))}
            </div>
          </Row>
          <Row label={t('maxParts')}>
            <NumberInput value={d.maxParts} min={2} max={50} step={1} suffix={t('parts')} onChange={(v) => v !== null && set('maxParts', Math.round(v))} />
          </Row>
          <Row label={t('newNames')}>
            <TextInput live value={(d.names as string[]).join(', ')} placeholder={t('newNamesHint')} onChange={(v) => set('names', v.split(',').map((x) => x.trim()).filter(Boolean))} />
          </Row>
          <div className="checks col">
            <Check label={t('regex')} checked={d.regex} onChange={(v) => set('regex', v)} />
            <Check label={t('keepOriginal')} checked={d.keepOriginal} onChange={(v) => set('keepOriginal', v)} />
          </div>
        </>
      );
      break;
    case 'join': {
      const on = d.on as { here: string; there: string }[];
      const o = d.other as OtherTable;
      const setOn = (i: number, k: 'here' | 'there', v: string) => set('on', on.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
      const rest = o.columns.filter((c) => !on.some((k) => k.there === c));
      const picked = (d.take as string[]).length ? (d.take as string[]) : rest;
      body = (
        <>
          <p className="muted small">{t('joinWith', { name: o.name, rows: o.rows.length.toLocaleString() })}</p>
          <div className="join-keys">
            <span className="muted small">{t('joinHere')}</span>
            <span className="muted small">{t('joinThere')}</span>
            {on.map((k, i) => (
              <Fragment key={i}>
                <Select value={k.here} options={table.columns.map((c) => ({ value: c.name, label: c.name }))} onChange={(v) => setOn(i, 'here', v)} />
                <Select value={k.there} options={o.columns.map((c) => ({ value: c, label: c }))} onChange={(v) => setOn(i, 'there', v)} />
              </Fragment>
            ))}
          </div>
          <div className="join-more">
            {on.length < Math.min(8, table.columns.length, o.columns.length) && (
              <button type="button" className="btn small" onClick={() => set('on', [...on, { here: table.columns.find((c) => !on.some((k) => k.here === c.name))!.name, there: rest[0] }])}>
                {t('joinAddKey')}
              </button>
            )}
            {on.length > 1 && (
              <button type="button" className="btn small" onClick={() => set('on', on.slice(0, -1))}>
                {t('joinDropKey')}
              </button>
            )}
          </div>
          <Row label={t('joinRows')}>
            <Select value={d.kind} options={[{ value: 'left', label: t('joinLeft') }, { value: 'both', label: t('joinBoth') }, { value: 'all', label: t('joinAll') }]} onChange={(v) => set('kind', v)} />
          </Row>
          <Row label={t('joinMany')}>
            <Select value={d.many} options={[{ value: 'first', label: t('joinFirst') }, { value: 'all', label: t('joinEach') }]} onChange={(v) => set('many', v)} />
          </Row>
          <span className="muted small">{t('joinTake')}</span>
          <div className="col-picks">
            {rest.map((c) => (
              <Check
                key={c}
                label={c}
                checked={picked.includes(c)}
                onChange={(v) => {
                  const next = rest.filter((x) => (x === c ? v : picked.includes(x)));
                  if (next.length) set('take', next.length === rest.length ? [] : next);
                }}
              />
            ))}
          </div>
          <Check label={t('joinLoose')} checked={d.match === 'loose'} onChange={(v) => set('match', v ? 'loose' : 'exact')} />
        </>
      );
      break;
    }
    case 'append': {
      const o = d.other as OtherTable;
      body = (
        <>
          <p className="muted small">{t('joinWith', { name: o.name, rows: o.rows.length.toLocaleString() })}</p>
          <p className="muted small">{t('appendHint')}</p>
          <div className="checks col">
            <Check label={t('appendNew')} checked={d.newColumns} onChange={(v) => set('newColumns', v)} />
            <Check label={t('appendSource')} checked={!!d.sourceColumn} onChange={(v) => set('sourceColumn', v ? t('appendSourceName') : '')} />
          </div>
        </>
      );
      break;
    }
    case 'merge':
      body = (
        <>
          {pickColumns('columns', 2)}
          <Row label={t('separator')}>
            <div className="sep-row">
              <TextInput live value={d.separator} onChange={(v) => set('separator', v)} />
              {[' ', ', ', '-', '/', ''].map((s0) => (
                <button type="button" key={s0 || 'none'} className={`btn small${d.separator === s0 ? ' primary' : ''}`} onClick={() => set('separator', s0)}>
                  {s0 === ' ' ? '␣' : s0 === '' ? '∅' : s0.trim() || s0}
                </button>
              ))}
            </div>
          </Row>
          <Row label={t('newName')}>
            <TextInput live value={d.name} onChange={(v) => set('name', v)} />
          </Row>
          <div className="checks col">
            <Check label={t('skipEmpty')} checked={d.skipEmpty} onChange={(v) => set('skipEmpty', v)} />
            <Check label={t('keepOriginal')} checked={d.keepOriginal} onChange={(v) => set('keepOriginal', v)} />
          </div>
        </>
      );
      break;
    case 'rename':
      body = (
        <Row label={t('newName')}>
          <TextInput live value={d.to} onChange={(v) => set('to', v)} autoFocus />
        </Row>
      );
      break;
    case 'move_column':
      body = (
        <Row label={t('position')}>
          <NumberInput value={d.to + 1} min={1} max={table.columns.length} step={1} onChange={(v) => v !== null && set('to', Math.max(0, Math.round(v) - 1))} />
        </Row>
      );
      break;
    case 'dedupe':
      body = (
        <>
          <Row label={t('keyColumns')}>
            <Segmented
              value={(d.columns as string[]).length ? 'some' : 'row'}
              options={[
                { value: 'row', label: t('wholeRow') },
                { value: 'some', label: t('chosenColumns') },
              ]}
              onChange={(v) => set('columns', v === 'row' ? [] : colName ? [colName] : [table.columns[0]?.name])}
            />
          </Row>
          {(d.columns as string[]).length > 0 && pickColumns('columns', 1)}
          <Row label={t('keepWhich')}>
            <Segmented
              value={d.keep}
              options={[
                { value: 'first', label: t('keepFirst') },
                { value: 'last', label: t('keepLast') },
              ]}
              onChange={(v) => set('keep', v)}
            />
          </Row>
          <Check label={t('ignoreCase')} checked={d.ignoreCase} onChange={(v) => set('ignoreCase', v)} />
        </>
      );
      break;
    case 'header_row':
      body = (
        <Row label={t('headerRowN')}>
          <NumberInput value={d.row + 1} min={1} max={Math.max(1, table.src.length)} step={1} onChange={(v) => v !== null && set('row', Math.max(0, Math.round(v) - 1))} />
        </Row>
      );
      break;
  }

  const rep = built.preview?.report;
  return (
    <div className="step-form">
      <h3>{t(OP_LABEL[op])}</h3>
      {body}
      <div className={`preview-box${built.error && touched ? ' error' : ''}`}>
        {built.error ? (
          touched ? <span>{built.error}</span> : <span className="muted">{t('fillForm')}</span>
        ) : rep ? (
          <>
            <strong>
              {rep.added ? t('previewAdded', { n: rep.added }) : op === 'join' && rep.changed ? t('previewMatched', { n: rep.changed, all: table.src.length }) : rep.removed ? t('previewRemoved', { n: rep.removed }) : rep.changed ? t('previewChanges', { n: rep.changed }) : rep.columnsDelta ? t('previewCols', { n: built.preview!.table.columns.length }) : t('previewNone')}
            </strong>
            {(op === 'join' ? [] : rep.samples).slice(0, 4).map((s, i) => (
              <div key={i} className="sample">
                <span className="before">{s.before === null ? '∅' : JSON.stringify(s.before)}</span>
                <span className="arrow">→</span>
                <span className="after">{s.after === null ? '∅' : JSON.stringify(s.after)}</span>
              </div>
            ))}
            {rep.warnings.map((w, i) => (
              <div key={i} className="warn small">
                {loc(w)}
              </div>
            ))}
          </>
        ) : null}
      </div>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          {t('cancel')}
        </button>
        <button type="button" className="btn primary" disabled={!built.step} onClick={() => built.step && onApply(built.step)}>
          {t('apply')}
        </button>
      </div>
    </div>
  );
}

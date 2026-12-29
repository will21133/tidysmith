// Dialogs: import a file, merge similar values, connect an AI assistant.
import { useEffect, useMemo, useState } from 'react';
import { Copy, FileUp } from 'lucide-react';
import { cellText, type Cell, type Table } from '../../core/model.ts';
import { findClusters, type ClusterMethod } from '../../core/cluster.ts';
import { api, fileBase64, type FileOpts, type Info, type Inspected, type Saved } from './api.ts';
import { errText, t } from './i18n.ts';
import { Check, Modal, NumberInput, Row, Segmented, Select, toast } from './ui.tsx';

export function savedToast(s: Saved) {
  toast(t('savedTo', { path: s.name }), 'info', { label: t('showInFolder'), run: () => api.reveal(s.path).catch(() => {}) });
}

const DELIMS = [',', '\t', ';', '|'] as const;

/** Choose a data file, look at its first rows and how it is read, then import. */
export function ImportDialog({ title, initial, replacing, onImport, onClose }: { title?: string; initial?: File; replacing?: boolean; onImport: (f: FileOpts, keepSteps: boolean) => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [info, setInfo] = useState<Inspected | null>(null);
  const [sheet, setSheet] = useState('');
  const [delimiter, setDelimiter] = useState('');
  const [header, setHeader] = useState(true);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  const choose = async (f: File) => {
    try {
      setFile({ name: f.name, data: await fileBase64(f) });
      setSheet('');
      setDelimiter('');
    } catch (e) {
      toast(errText(e), 'error');
    }
  };
  useEffect(() => {
    if (initial) choose(initial);
  }, [initial]);
  useEffect(() => {
    if (!file) return;
    let live = true;
    api.inspect({ fileName: file.name, data: file.data, sheet: sheet || undefined, delimiter: delimiter || undefined }).then(
      (r) => {
        if (!live) return;
        setInfo(r);
        if (!sheet && r.sheets.length) setSheet(r.sheets[0]);
        if (!delimiter && r.delimiter) setDelimiter(r.delimiter);
      },
      (e) => {
        if (live) {
          setInfo(null);
          toast(errText(e), 'error');
        }
      },
    );
    return () => {
      live = false;
    };
  }, [file, sheet, delimiter]);

  const run = async () => {
    if (!file || !info) return;
    setBusy(true);
    try {
      await onImport({ fileName: file.name, data: file.data, sheet: info.kind === 'excel' ? sheet : undefined, delimiter: info.kind === 'text' ? delimiter : undefined, header }, keep);
      onClose();
    } catch (e) {
      toast(errText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const width = info ? Math.max(0, ...info.preview.map((r) => r.length)) : 0;
  return (
    <Modal
      title={title ?? t('importTitle')}
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!info || busy} onClick={run}>
            {title ? t('next') : t('import')}
          </button>
        </>
      }
    >
      <label
        className={`dropzone small${over ? ' over' : ''}`}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) choose(f);
        }}
      >
        <FileUp size={18} />
        <span>{file ? file.name : t('dropFile')}</span>
        <span className="btn small">{t('chooseFile')}</span>
        <input type="file" hidden accept=".csv,.tsv,.txt,.tab,.dat,.xlsx,.xlsm" onChange={(e) => (e.target.files?.[0] && choose(e.target.files[0]), (e.target.value = ''))} />
      </label>
      <p className="muted small">{t('fileHint')}</p>
      {info && (
        <>
          {info.kind === 'excel' ? (
            info.sheets.length > 1 && (
              <Row label={t('sheet')}>
                <Select value={sheet} options={info.sheets.map((s) => ({ value: s, label: s }))} onChange={setSheet} />
              </Row>
            )
          ) : (
            <Row label={t('delimiter')}>
              <Segmented
                value={delimiter as (typeof DELIMS)[number]}
                options={DELIMS.map((d) => ({ value: d, label: t(d === ',' ? 'comma' : d === '\t' ? 'tab' : d === ';' ? 'semicolon' : 'pipe') }))}
                onChange={setDelimiter}
              />
            </Row>
          )}
          <div className="checks">
            <Check label={t('headerRow')} checked={header} onChange={setHeader} />
            {replacing && <Check label={t('keepSteps')} checked={keep} onChange={setKeep} />}
          </div>
          <div className="preview-wrap">
            <table className="preview">
              <tbody>
                {info.preview.slice(0, 8).map((r, i) => (
                  <tr key={i} className={i === 0 && header ? 'head' : ''}>
                    {Array.from({ length: width }, (_, c) => (
                      <td key={c}>{cellText((r[c] ?? null) as Cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            {t('rowsCols', { rows: (info.rows - (header ? 1 : 0)).toLocaleString(), cols: width })}
            {info.kind === 'text' ? ` · ${t('encoding')}: ${info.encoding.toUpperCase()}` : ''}
          </p>
        </>
      )}
    </Modal>
  );
}

/** Groups of similar values in one column; the chosen groups become one "change values" step. */
export function ClusterDialog({ table, column, onApply, onClose }: { table: Table; column: number; onApply: (mapping: { from: string[]; to: string }[]) => void; onClose: () => void }) {
  const [method, setMethod] = useState<ClusterMethod>('fingerprint');
  const [radius, setRadius] = useState(2);
  const clusters = useMemo(() => findClusters(table, column, method, radius, 300), [table, column, method, radius]);
  const [chosen, setChosen] = useState<Record<number, { on: boolean; to: string }>>({});
  useEffect(() => setChosen(Object.fromEntries(clusters.map((c, i) => [i, { on: true, to: c.suggestion }]))), [clusters]);
  const picked = clusters.map((c, i) => ({ c, s: chosen[i] })).filter((x) => x.s?.on && x.s.to.trim() !== '');
  return (
    <Modal
      title={t('clusterTitle', { name: table.columns[column].name })}
      onClose={onClose}
      width={760}
      footer={
        <>
          <span className="muted small">{t('groups', { n: clusters.length })}</span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!picked.length}
            onClick={() => {
              onApply(picked.map(({ c, s }) => ({ from: c.values.map((v) => v.value).filter((v) => v !== s!.to), to: s!.to })).filter((m) => m.from.length));
              onClose();
            }}
          >
            {t('mergeSelected')}
          </button>
        </>
      }
    >
      <div className="cluster-controls">
        <Row label={t('method')}>
          <Segmented
            value={method}
            options={[
              { value: 'fingerprint', label: t('mFingerprint') },
              { value: 'ngram', label: t('mNgram') },
              { value: 'distance', label: t('mDistance') },
            ]}
            onChange={setMethod}
          />
        </Row>
        {method === 'distance' && (
          <Row label={t('radius')}>
            <NumberInput value={radius} min={1} max={5} step={1} onChange={(v) => v !== null && setRadius(Math.round(v))} />
          </Row>
        )}
      </div>
      {!clusters.length ? (
        <p className="muted">{t('noGroups')}</p>
      ) : (
        <div className="clusters">
          <table>
            <thead>
              <tr>
                <th>
                  <input type="checkbox" aria-label={t('selectAll')} checked={clusters.every((_, i) => chosen[i]?.on)} onChange={(e) => setChosen((s) => Object.fromEntries(clusters.map((_, i) => [i, { ...s[i], on: e.target.checked }])))} />
                </th>
                <th>{t('topValues')}</th>
                <th>{t('mergeTo')}</th>
              </tr>
            </thead>
            <tbody>
              {clusters.map((c, i) => (
                <tr key={i}>
                  <td>
                    <input type="checkbox" checked={!!chosen[i]?.on} onChange={(e) => setChosen((s) => ({ ...s, [i]: { ...s[i], on: e.target.checked } }))} />
                  </td>
                  <td>
                    {c.values.map((v) => (
                      <div key={v.value} className="cluster-value">
                        <button type="button" className="cluster-pick" title={t('mergeTo')} onClick={() => setChosen((s) => ({ ...s, [i]: { on: true, to: v.value.trim() } }))}>
                          {v.value === v.value.trim() ? v.value : `“${v.value}”`}
                        </button>
                        <span className="muted small">{v.count}</span>
                      </div>
                    ))}
                  </td>
                  <td>
                    <input className="input" value={chosen[i]?.to ?? ''} onChange={(e) => setChosen((s) => ({ ...s, [i]: { on: true, to: e.target.value } }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

function CopyBlock({ text }: { text: string }) {
  return (
    <div className="code">
      <pre>{text}</pre>
      <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={() => navigator.clipboard?.writeText(text).then(() => toast(t('copied')), () => {})}>
        <Copy size={13} />
      </button>
    </div>
  );
}

export function AIDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    api.info().then(setInfo, (e) => toast(errText(e), 'error'));
  }, []);
  const json = info ? JSON.stringify({ mcpServers: { tidysmith: { command: info.mcp.command, args: info.mcp.args, env: info.mcp.env } } }, null, 2) : '';
  const q = (s: string) => (/[\s"'\\]/.test(s) ? `"${s.replace(/(["\\])/g, '\\$1')}"` : s);
  const cli = info ? `claude mcp add tidysmith ${Object.entries(info.mcp.env).map(([k, v]) => `-e ${k}=${q(v)}`).join(' ')} -- ${[info.mcp.command, ...info.mcp.args].map(q).join(' ')}` : '';
  return (
    <Modal title={t('aiTitle')} onClose={onClose} width={640}>
      <p>{t('aiIntro')}</p>
      {info && (
        <>
          <h3>{t('claudeDesktop')}</h3>
          <p className="muted small">{t('claudeDesktopHint')}</p>
          <CopyBlock text={json} />
          <h3>{t('claudeCode')}</h3>
          <CopyBlock text={cli} />
          <h3>{t('tryAsking')}</h3>
          <p className="quote">{t('aiExample')}</p>
        </>
      )}
    </Modal>
  );
}

// Project editor: the step list on the left, the table in the middle, the column panel on the right.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Download, FileUp, Redo2, Undo2, MoreHorizontal, AlertTriangle, X, ScrollText, Database, Plug } from 'lucide-react';
import { cellText, makeStep, sourceTable, type Cell, type Project, type Step, type OtherTable, type StepOp, type Table } from '../../core/model.ts';
import { applyStep, completeStep, type StepReport } from '../../core/steps.ts';
import { stepTitle } from '../../core/describe.ts';
import { api, ApiError, fileBase64, type FileOpts } from './api.ts';
import { errText, getLang, loc, setLang, t, useLang } from './i18n.ts';
import { Confirm, Menu, toast } from './ui.tsx';
import { DataGrid, diffMarks, type Marks } from './DataGrid.tsx';
import { StepForm, type Preview } from './StepForm.tsx';
import { ColumnPanel } from './ColumnPanel.tsx';
import { AIDialog, ClusterDialog, ImportDialog, savedToast } from './dialogs.tsx';
import { Logo } from './Home.tsx';
import { DesktopLink, ONLINE } from './online.tsx';

interface Snapshot {
  name: string;
  steps: Step[];
}

interface Computed {
  /** tables[k] = after k steps (tables[0] = original) */
  tables: Table[];
  reports: StepReport[];
  failed: { index: number; en: string; zh: string } | null;
}

/** Replay the steps, reusing results for an unchanged prefix (keyed by the steps' content). */
function useRecipe(source: Project['source'], steps: Step[]): Computed {
  const cache = useRef<{ source: unknown; keys: string[]; tables: Table[]; reports: StepReport[] }>({ source: null, keys: [], tables: [], reports: [] });
  return useMemo(() => {
    const c = cache.current;
    if (c.source !== source) {
      c.source = source;
      c.keys = [];
      c.tables = [sourceTable(source)];
      c.reports = [];
    }
    const keys: string[] = [];
    let prefix = '';
    let failed: Computed['failed'] = null;
    let k = 0;
    for (; k < steps.length; k++) {
      prefix += JSON.stringify({ ...steps[k], id: '', note: '' }) + '\n';
      keys.push(prefix);
      if (c.keys[k] === prefix && c.tables[k + 1]) continue;
      try {
        const r = applyStep(c.tables[k], steps[k]);
        c.tables[k + 1] = r.table;
        c.reports[k] = r.report;
        c.keys[k] = prefix;
      } catch (e) {
        failed = { index: k, en: (e as Error).message, zh: (e as any).zh ?? (e as Error).message };
        break;
      }
    }
    c.keys.length = k;
    c.tables.length = k + 1;
    c.reports.length = k;
    return { tables: c.tables.slice(), reports: c.reports.slice(), failed };
  }, [source, steps]);
}

export function Editor({ id, onBack }: { id: string; onBack: () => void }) {
  const lang = useLang();
  const [project, setProject] = useState<Project | null>(null);
  const [snap, setSnap] = useState<Snapshot>({ name: '', steps: [] });
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [col, setCol] = useState<number | null>(null);
  const [viewAt, setViewAt] = useState<number | null>(null);
  const [form, setForm] = useState<{ op: StepOp; other?: OtherTable } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [dialog, setDialog] = useState<null | 'ai' | 'import' | 'cluster' | 'join' | 'append' | { confirm: string; body?: string; run: () => void }>(null);
  const recipeInput = useRef<HTMLInputElement>(null);
  const ref = useRef({ rev: 0, dirty: false, saving: null as Promise<void> | null, past: [] as Snapshot[], future: [] as Snapshot[], snap: { name: '', steps: [] } as Snapshot });

  // ---------- Load, save, sync ----------
  const load = useCallback(async () => {
    const r = await api.get(id);
    ref.current = { ...ref.current, rev: r.rev, dirty: false, snap: { name: r.project.name, steps: r.project.steps } };
    setProject(r.project);
    setSnap(ref.current.snap);
    return r;
  }, [id]);
  useEffect(() => {
    load().catch((e) => {
      toast(errText(e), 'error');
      onBack();
    });
  }, [load, onBack]);

  const save = useCallback(async () => {
    const st = ref.current;
    if (!st.dirty) return;
    if (st.saving) {
      await st.saving;
      return save();
    }
    const s = st.snap;
    st.dirty = false;
    setStatus('saving');
    st.saving = (async () => {
      try {
        st.rev = (await api.patch(id, { name: s.name, steps: s.steps, baseRev: st.rev })).rev;
        if (!st.dirty) setStatus('saved');
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          await load();
          setStatus('saved');
          toast(t('conflict'));
        } else {
          st.dirty = true;
          setStatus('error');
          toast(errText(e), 'error');
        }
      } finally {
        st.saving = null;
      }
    })();
    await st.saving;
  }, [id, load]);
  const flush = useCallback(async () => {
    await save();
    if (ref.current.saving) await ref.current.saving;
  }, [save]);
  useEffect(() => {
    if (!ref.current.dirty) return;
    const h = setTimeout(save, 300);
    return () => clearTimeout(h);
  }, [snap, save]);
  // Changes made elsewhere (an AI assistant through MCP) appear here
  useEffect(() => {
    const h = setInterval(async () => {
      const st = ref.current;
      if (st.dirty || st.saving || document.hidden) return;
      try {
        const { rev } = await api.rev(id);
        if (rev !== st.rev) {
          const before = st.snap;
          const r = await api.get(id);
          if (st.dirty || st.saving) return;
          st.past = [...st.past, before].slice(-200);
          st.future = [];
          st.rev = r.rev;
          st.snap = { name: r.project.name, steps: r.project.steps };
          setProject(r.project);
          setSnap(st.snap);
          setViewAt(null);
          toast(t('changedElsewhere'));
        }
      } catch {
        /* try again */
      }
    }, 1200);
    return () => clearInterval(h);
  }, [id]);

  const change = useCallback((fn: (s: Snapshot) => Snapshot) => {
    const st = ref.current;
    const next = fn(st.snap);
    if (next === st.snap) return;
    st.past = [...st.past, st.snap].slice(-200);
    st.future = [];
    st.snap = next;
    st.dirty = true;
    setSnap(next);
  }, []);
  const undo = useCallback(() => {
    const st = ref.current;
    const prev = st.past.pop();
    if (!prev) return;
    st.future.push(st.snap);
    st.snap = prev;
    st.dirty = true;
    setSnap(prev);
    setViewAt(null);
  }, []);
  const redo = useCallback(() => {
    const st = ref.current;
    const next = st.future.pop();
    if (!next) return;
    st.past.push(st.snap);
    st.snap = next;
    st.dirty = true;
    setSnap(next);
  }, []);

  // ---------- Data ----------
  const computed = useRecipe(project?.source ?? null, snap.steps);
  const latest = computed.tables[computed.tables.length - 1];
  const at = viewAt === null ? computed.tables.length - 1 : Math.min(viewAt, computed.tables.length - 1);
  const shown = at === computed.tables.length - 1 ? latest : computed.tables[at];
  // Steps are added after the one being viewed
  const base = shown;
  const insertAt = at;
  const gridTable = preview?.table ?? shown;
  const marks: Marks | undefined = useMemo(() => {
    if (preview) return diffMarks(base, preview.table);
    if (viewAt !== null && at > 0) return diffMarks(computed.tables[at - 1], computed.tables[at]);
    return undefined;
  }, [preview, base, viewAt, at, computed]);
  // Keep the selected column valid
  useEffect(() => {
    if (col !== null && col >= gridTable.columns.length) setCol(null);
  }, [gridTable, col]);

  const addStep = useCallback(
    (s0: Step) => {
      const s = completeStep(base, s0);
      change((x) => ({ ...x, steps: [...x.steps.slice(0, insertAt), s, ...x.steps.slice(insertAt)] }));
      setForm(null);
      setPreview(null);
      setViewAt((v) => (v === null || insertAt >= snap.steps.length ? null : insertAt + 1));
    },
    [change, insertAt, snap.steps.length, base],
  );

  const action = (op: StepOp, quick?: Record<string, unknown>) => {
    if (quick) {
      try {
        addStep(makeStep({ op, ...quick }));
      } catch (e) {
        toast(errText(e), 'error');
      }
      return;
    }
    if (op === 'join' || op === 'append') return setDialog(op);
    setForm({ op });
  };

  const editCell = (r: number, c: number, value: string) => {
    const before = shown.columns[c].values[r] as Cell;
    const v: Cell = value.trim() === '' ? null : typeof before === 'number' && /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value.trim()) ? Number(value) : value;
    try {
      addStep(makeStep({ op: 'set_cell', column: shown.columns[c].name, row: shown.src[r], value: v }));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const importData = async (f: FileOpts, keepSteps: boolean) => {
    await flush();
    await api.setSource(id, { ...f, keepSteps });
    await load();
    setViewAt(null);
    setCol(null);
  };

  const doExport = async (format: string) => {
    try {
      await flush();
      const r = await api.export(id, { format, lang: getLang(), upTo: viewAt ?? undefined });
      savedToast(r);
      if (r.warning) toast(loc(r.warning), 'error');
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const loadRecipe = async (f: File) => {
    try {
      const text = await f.text();
      await flush();
      const mode = snap.steps.length ? 'append' : 'replace';
      const r = await api.recipe(id, text, mode);
      await load();
      setViewAt(null);
      toast(t('recipeLoaded', { n: r.steps }));
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  // ---------- Keyboard and native menu ----------
  const commands = useRef<Record<string, () => void>>({});
  commands.current = {
    undo,
    redo,
    home: onBack,
    importData: () => setDialog('import'),
    exportCsv: () => doExport('csv'),
    exportXlsx: () => doExport('xlsx'),
    saveProject: () => api.saveFile(id).then(savedToast, (e) => toast(errText(e), 'error')),
    connectAI: () => setDialog('ai'),
  };
  useEffect(() => {
    (window as any).__tidysmithEditor = (cmd: string) => commands.current[cmd]?.();
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        (e.shiftKey ? redo : undo)();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Escape' && !dialog) {
        if (form) (setForm(null), setPreview(null));
        else if (viewAt !== null) setViewAt(null);
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      delete (window as any).__tidysmithEditor;
    };
  }, [undo, redo, form, viewAt, dialog]);
  useEffect(() => {
    const before = () => {
      if (ref.current.dirty) flush();
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, [flush]);

  if (!project) return <div className="loading" />;

  const st = ref.current;
  const stepStat = (rep: StepReport | undefined) => {
    if (!rep) return '';
    const parts: string[] = [];
    if (rep.added) parts.push(t('rowsAdded', { n: rep.added.toLocaleString() }));
    if (rep.removed) parts.push(t('rowsRemoved', { n: rep.removed }));
    if (rep.columnsDelta > 0) parts.push(t('colsAdded', { n: rep.columnsDelta }));
    if (rep.columnsDelta < 0) parts.push(t('colsRemoved', { n: -rep.columnsDelta }));
    if (rep.changed && !rep.removed) parts.push(rep.changed === 1 ? t('cellChanged1') : t('cellsChanged', { n: rep.changed.toLocaleString() }));
    return parts.join(' · ');
  };

  return (
    <div className="editor">
      <header className="toolbar">
        <button type="button" className="tb-btn" onClick={() => flush().then(onBack)} title={t('back')}>
          <ArrowLeft size={15} />
        </button>
        <Logo />
        <input className="project-name" value={snap.name} onChange={(e) => change((s) => ({ ...s, name: e.target.value }))} aria-label="Project name" />
        <span className="tb-sep" />
        <button type="button" className="tb-btn" onClick={undo} disabled={!st.past.length} title={`${t('undo')} (⌘Z)`}>
          <Undo2 size={15} />
        </button>
        <button type="button" className="tb-btn" onClick={redo} disabled={!st.future.length} title={`${t('redo')} (⇧⌘Z)`}>
          <Redo2 size={15} />
        </button>
        <span className="tb-sep" />
        <button type="button" className="tb-btn" onClick={() => setDialog('import')}>
          <FileUp size={15} />
          {project.source ? t('replaceData') : t('importData')}
        </button>
        <Menu
          trigger={(open) => (
            <button type="button" className="tb-btn" onClick={open} disabled={!project.source}>
              <Download size={15} />
              {t('export')}
            </button>
          )}
          items={[
            { label: t('exportCsv'), run: () => doExport('csv') },
            { label: t('exportXlsx'), run: () => doExport('xlsx') },
            { label: t('exportTsv'), run: () => doExport('tsv') },
            { label: t('exportRecipe'), run: () => doExport('recipe') },
            { label: t('exportMethods'), run: () => doExport('md') },
          ]}
        />
        <span className="spacer" />
        <span className={`save-status ${status}`}>{status === 'saving' ? t('saving') : status === 'error' ? t('saveFailed') : t('saved')}</span>
        {ONLINE ? <DesktopLink app="tidysmith" className="tb-btn" size={15} /> : (<button type="button" className="tb-btn" onClick={() => setDialog('ai')}>
          <Plug size={15} />
          {t('connectAI')}
        </button>)}
        <button type="button" className="tb-btn lang" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
      </header>

      <div className="workspace">
        <nav className="sidebar steps">
          <div className="side-head">
            <span>{t('stepsTitle')}</span>
            <Menu
              align="right"
              trigger={(open) => (
                <button type="button" className="icon-btn" onClick={open} aria-label={t('recipe')}>
                  <ScrollText size={14} />
                </button>
              )}
              items={[
                { label: t('saveRecipe'), run: () => doExport('recipe') },
                { label: t('loadRecipe'), run: () => recipeInput.current?.click() },
                { label: t('exportMethods'), run: () => doExport('md') },
              ]}
            />
            <input ref={recipeInput} type="file" hidden accept=".json" onChange={(e) => (e.target.files?.[0] && loadRecipe(e.target.files[0]), (e.target.value = ''))} />
          </div>
          <button type="button" className={`step-item origin${at === 0 && viewAt !== null ? ' active' : ''}`} onClick={() => setViewAt(viewAt === 0 ? null : 0)}>
            <Database size={14} />
            <span className="step-text">
              <span className="step-title">{t('original')}</span>
              <span className="muted small ellipsis">
                {project.source ? `${project.source.sheet ? `${project.source.name} · ${project.source.sheet}` : project.source.name} · ${t('rowsCols', { rows: project.source.rows.length.toLocaleString(), cols: project.source.columns.length })}` : t('noData')}
              </span>
            </span>
          </button>
          {snap.steps.length === 0 && project.source && <p className="muted small pad">{t('noSteps')}</p>}
          {snap.steps.map((s, i) => {
            const rep = computed.reports[i];
            const failed = computed.failed?.index === i;
            const skipped = computed.failed !== null && i > computed.failed.index;
            const active = viewAt !== null && at === i + 1;
            return (
              <div key={s.id} className={`step-item${active ? ' active' : ''}${failed ? ' failed' : ''}${skipped ? ' skipped' : ''}`} role="button" tabIndex={0} onClick={() => !failed && !skipped && setViewAt(active ? null : i + 1)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget === e.target && setViewAt(active ? null : i + 1)}>
                <span className="step-no">{i + 1}</span>
                <span className="step-text">
                  <span className="step-title">{stepTitle(s, lang)}</span>
                  {failed ? (
                    <span className="error small">{t('stepFailed', { msg: loc(computed.failed!) })}</span>
                  ) : skipped ? (
                    <span className="muted small">{t('skipped')}</span>
                  ) : (
                    <span className="muted small">{stepStat(rep)}</span>
                  )}
                  {rep?.warnings.length ? (
                    <span className="warn small" title={rep.warnings.map(loc).join('\n')}>
                      <AlertTriangle size={11} /> {loc(rep.warnings[0])}
                    </span>
                  ) : null}
                  {s.note && <span className="note small">{s.note}</span>}
                </span>
                <span className="step-actions" onClick={(e) => e.stopPropagation()}>
                  <Menu
                    align="right"
                    trigger={(open) => (
                      <button type="button" className="icon-btn" onClick={open} aria-label={t('more')}>
                        <MoreHorizontal size={14} />
                      </button>
                    )}
                    items={[
                      {
                        label: t('editNote'),
                        run: () => {
                          const note = window.prompt(t('notePrompt'), s.note);
                          if (note !== null) change((x) => ({ ...x, steps: x.steps.map((y) => (y.id === s.id ? { ...y, note: note.slice(0, 2000) } : y)) }));
                        },
                      },
                      ...(i > 0 ? [{ label: t('moveUp'), run: () => change((x) => ({ ...x, steps: swap(x.steps, i, i - 1) })) }] : []),
                      ...(i < snap.steps.length - 1 ? [{ label: t('moveDown'), run: () => change((x) => ({ ...x, steps: swap(x.steps, i, i + 1) })) }] : []),
                      { label: t('removeStep'), danger: true, run: () => (change((x) => ({ ...x, steps: x.steps.filter((y) => y.id !== s.id) })), setViewAt(null)) },
                    ]}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    title={t('removeStep')}
                    aria-label={t('removeStep')}
                    onClick={() => {
                      change((x) => ({ ...x, steps: x.steps.filter((y) => y.id !== s.id) }));
                      setViewAt(null);
                      toast(t('stepRemoved'), 'info', { label: t('undo'), run: undo });
                    }}
                  >
                    <X size={13} />
                  </button>
                </span>
              </div>
            );
          })}
          <span className="spacer" />
          <p className="muted small pad keys">{t('keys')}</p>
        </nav>

        <main className="main grid-main">
          {!project.source ? (
            <div className="empty">
              <p>{t('noData')}</p>
              <button type="button" className="btn primary" onClick={() => setDialog('import')}>
                <FileUp size={14} />
                {t('importData')}
              </button>
            </div>
          ) : (
            <>
              {viewAt !== null && (
                <div className="banner">
                  {t('showingStep', { n: at, total: snap.steps.length })}
                  <button type="button" className="btn small" onClick={() => setViewAt(null)}>
                    {t('showLatest')}
                  </button>
                </div>
              )}
              <DataGrid table={gridTable} selected={col} onSelect={setCol} marks={marks} onEdit={preview ? undefined : editCell} />
              <div className="gridfoot muted small">{t('rowsCols', { rows: gridTable.src.length.toLocaleString(), cols: gridTable.columns.length })}</div>
            </>
          )}
        </main>

        {project.source && (
          <aside className="panel">
            {form ? (
              <StepForm key={`${form.op}:${col}:${at}`} op={form.op} other={form.other} hereName={project.source.name} table={base} column={col} onPreview={setPreview} onApply={addStep} onCancel={() => (setForm(null), setPreview(null))} />
            ) : (
              <ColumnPanel table={shown} column={col} onAction={action} onCluster={() => setDialog('cluster')} onSelect={setCol} />
            )}
          </aside>
        )}
      </div>

      {dialog === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog replacing={!!project.source} onClose={() => setDialog(null)} onImport={importData} />}
      {(dialog === 'join' || dialog === 'append') && (
        <ImportDialog
          title={t(dialog === 'join' ? 'secondJoin' : 'secondAppend')}
          onClose={() => setDialog(null)}
          onImport={async (f) => {
            const other = await api.readTable(f);
            setForm({ op: dialog, other });
          }}
        />
      )}
      {dialog === 'cluster' && col !== null && (
        <ClusterDialog
          table={base}
          column={col}
          onClose={() => setDialog(null)}
          onApply={(mapping) => {
            if (!mapping.length) return;
            addStep(makeStep({ op: 'map_values', column: base.columns[col].name, mapping }));
          }}
        />
      )}
      {dialog && typeof dialog === 'object' && <Confirm title={dialog.confirm} body={dialog.body} danger onConfirm={dialog.run} onClose={() => setDialog(null)} />}
    </div>
  );
}

function swap<T>(a: T[], i: number, j: number): T[] {
  const b = a.slice();
  [b[i], b[j]] = [b[j], b[i]];
  return b;
}

export { cellText, fileBase64 };

// Start page: project list.
import { UpdateNote } from './UpdateNote.tsx';
import { useEffect, useRef, useState } from 'react';
import { FileUp, FolderOpen, Plus, MoreHorizontal, BookOpen, Plug } from 'lucide-react';
import { api, type ProjectInfo } from './api.ts';
import { errText, getLang, setLang, t, useLang } from './i18n.ts';
import { Confirm, Menu, toast } from './ui.tsx';
import { AIDialog, ImportDialog } from './dialogs.tsx';
import exampleEn from './images/example-en.png';
import exampleZh from './images/example-zh.png';
import { DesktopLink, ONLINE } from './online.tsx';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const lang = useLang();
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [confirm, setConfirm] = useState<ProjectInfo | null>(null);
  const [ai, setAi] = useState(false);
  const [importing, setImporting] = useState<{ file?: File } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = () => api.list().then(setList, (e) => toast(errText(e), 'error'));
  useEffect(() => {
    const ai = () => setAi(true);
    window.addEventListener('tidysmith:ai', ai);
    return () => window.removeEventListener('tidysmith:ai', ai);
  }, []);
  useEffect(() => {
    load();
  }, []);

  const create = async (example: boolean) => {
    try {
      const r = await api.create({ example, lang: getLang(), name: example ? undefined : t('untitled') });
      onOpen(r.id);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const openFile = async (f: File) => {
    try {
      if (/\.(tidysmith|json)$/i.test(f.name)) {
        const r = await api.importProject(await f.text());
        onOpen(r.id);
        return;
      }
      // A data file: look at it first, then make a project from it
      setImporting({ file: f });
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const fmt = (ms: number) => new Date(ms).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="home">
      <header className="home-bar">
        <span className="brand">
          <Logo /> Tidysmith
        </span>
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="tidysmith" className="tb-btn" size={15} /> : (<button type="button" className="tb-btn" onClick={() => setAi(true)}>
          <Plug size={15} />
          {t('connectAI')}
        </button>)}
        {!ONLINE && (<button type="button" className="tb-btn" onClick={() => api.openDataFolder().catch((e) => toast(errText(e), 'error'))}>
          <FolderOpen size={15} />
          {t('dataFolder')}
        </button>)}
        <button type="button" className="tb-btn lang" onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          {lang === 'zh' ? 'EN' : '中文'}
        </button>
      </header>
      <main className="home-main">
        <div className="home-actions">
          <h1>{t('projects')}</h1>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => file.current?.click()}>
            <FileUp size={14} />
            {t('openFile')}
          </button>
          <input ref={file} type="file" hidden accept=".tidysmith,.json,.csv,.tsv,.txt,.tab,.dat,.xlsx,.xlsm" onChange={(e) => (e.target.files?.[0] && openFile(e.target.files[0]), (e.target.value = ''))} />
          <button type="button" className="btn" onClick={() => create(true)}>
            <BookOpen size={14} />
            {t('openExample')}
          </button>
          <button type="button" className="btn primary" onClick={() => create(false)}>
            <Plus size={14} />
            {t('newProject')}
          </button>
        </div>
        {list && list.length === 0 && (
          <div className="home-empty">
            <p>{t('emptyHome')}</p>
            <figure className="home-example">
              <button type="button" onClick={() => void create(true)}>
                <img src={getLang() === 'zh' ? exampleZh : exampleEn} width={1128} height={843} alt="" />
                <span>{getLang() === 'zh' ? '示例：日期、金额、城市写法都不统一的问卷表。点图片打开。' : 'Example: a survey export with mixed dates, currencies and spellings. Click to open it.'}</span>
              </button>
            </figure>
          </div>
        )}
        {list && list.length > 0 && (
          <table className="projects">
            <thead>
              <tr>
                <th>{t('name')}</th>
                <th>{t('file')}</th>
                <th className="num-col">{t('rows')}</th>
                <th className="num-col">{t('columns')}</th>
                <th className="num-col">{t('steps')}</th>
                <th>{t('modified')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id} onClick={() => onOpen(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen(p.id)}>
                  <td className="pname">{p.name}</td>
                  <td className="muted">{p.source ?? '—'}</td>
                  <td className="num-col">{p.rows.toLocaleString()}</td>
                  <td className="num-col">{p.columns}</td>
                  <td className="num-col">{p.steps}</td>
                  <td className="muted">{fmt(p.modified)}</td>
                  <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                    <Menu
                      trigger={(open) => (
                        <button type="button" className="icon-btn" onClick={open} aria-label={t('more')}>
                          <MoreHorizontal size={15} />
                        </button>
                      )}
                      items={[
                        { label: t('open'), run: () => onOpen(p.id) },
                        { label: t('duplicate'), run: () => api.duplicate(p.id, getLang()).then(load, (e) => toast(errText(e), 'error')) },
                        { label: t('delete'), danger: true, run: () => setConfirm(p) },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </main>
      <footer className="home-foot muted small">
        <UpdateNote app="Tidysmith" /> · GPL-3.0 ·{' '}
        <a href="https://github.com/will21133/tidysmith" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </footer>
      {confirm && (
        <Confirm
          title={t('deleteProjectQ', { name: confirm.name })}
          body={t('deleteProjectBody')}
          danger
          onConfirm={() => api.remove(confirm.id).then(load, (e) => toast(errText(e), 'error'))}
          onClose={() => setConfirm(null)}
        />
      )}
      {ai && <AIDialog onClose={() => setAi(false)} />}
      {importing && (
        <ImportDialog
          initial={importing.file}
          onClose={() => setImporting(null)}
          onImport={async (f) => {
            const r = await api.create({ ...f, lang: getLang() });
            onOpen(r.id);
          }}
        />
      )}
    </div>
  );
}

export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="5" fill="#1E5A52" />
      <rect x="5" y="5.5" width="14" height="13" rx="1.6" stroke="#fff" strokeWidth="1.4" fill="none" />
      <path d="M5 9.6h14M10 5.5v13" stroke="#fff" strokeWidth="1.2" />
      <path d="M12.4 14.2l1.7 1.7 3.3-3.6" stroke="#8FE3C9" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Home } from './Home.tsx';
import { Editor } from './Editor.tsx';
import { Toasts } from './ui.tsx';
import { runSelftest } from './selftest.ts';

/** The open project lives in the URL hash so a reload keeps it. */
function readHash() {
  const m = location.hash.match(/^#\/p\/([A-Za-z0-9_-]{1,64})$/);
  return m ? m[1] : null;
}

export function App() {
  const [project, setProject] = useState<string | null>(readHash);
  useEffect(() => {
    const on = () => setProject(readHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const open = useCallback((id: string) => {
    location.hash = `#/p/${id}`;
  }, []);
  const back = useCallback(() => {
    location.hash = '';
    setProject(null);
  }, []);

  // Commands from the native menu of the desktop app
  useEffect(() => {
    (window as any).__tidysmith = {
      command: (id: string) => {
        if (id === 'home') return back();
        // Undo inside a text field undoes the typing, not the project
        const el = document.activeElement as HTMLElement | null;
        const textField = el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !(el.classList.contains('grid-input') && !el.classList.contains('active'))));
        if ((id === 'undo' || id === 'redo') && textField) {
          document.execCommand(id);
          return;
        }
        const ed = (window as any).__tidysmithEditor;
        if (ed) ed(id);
        else if (id === 'connectAI') window.dispatchEvent(new Event('tidysmith:ai'));
      },
    };
    if (new URLSearchParams(location.search).get('selftest') === '1') runSelftest();
  }, [back]);

  return (
    <>
      {project ? <Editor key={project} id={project} onBack={back} /> : <Home onOpen={open} />}
      <Toasts />
    </>
  );
}

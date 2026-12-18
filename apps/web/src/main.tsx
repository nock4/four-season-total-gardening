import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { Start } from './app/Start';
import { Editor } from './app/Editor';
import { StarterScreen } from './app/Starters';
import { Wizard } from './app/Wizard';
import { FirstRun } from './app/FirstRun';
import { Summary } from './app/Summary';
import { openDemo, openSaved } from './app/files';
import { flushSave, getState, openProject, run, setState, useStore } from './app/store';
import './fonts/fonts.css';
import './app/app.css';
import './app/ux4.css';
import './app/catalogue.css';

function App() {
  const st = useStore();
  useEffect(() => {
    const onHide = () => void flushSave();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);
  if (st.screen === 'editor' && st.session) return <Editor />;
  if (st.screen === 'summary' && st.session) return <Summary />;
  if (st.screen === 'firstrun') return <FirstRun />;
  if (st.screen === 'starters') return <StarterScreen />;
  return st.screen === 'wizard' ? <Wizard /> : <Start />;
}

async function boot() {
  const m = location.hash.match(/^#\/p\/([a-z0-9][a-z0-9._-]{0,63})$/);
  if (m) await openSaved(m[1]!).catch(() => false);
  render(<App />, document.getElementById('app')!);
  // #/demo opens the demo yard straight away (a link you can share); after the first paint,
  // so building it doesn't hold up the page
  if (!m && location.hash === '#/demo') setTimeout(() => void openDemo().catch(() => false), 0);
  (window as unknown as { __fstgApp: unknown }).__fstgApp = {
    ready: true,
    getState,
    setState,
    run,
    openProject,
  };
}

void boot();

// Offline: cache the app (and the Michigan plant data bundled in it) so it opens without
// signal. Production builds only; the dev server always serves fresh files.
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

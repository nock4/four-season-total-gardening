import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { Start } from './app/Start';
import { lazy, Suspense } from 'preact/compat';
import { openDemo, openSaved } from './app/files';
import { flushSave, getState, openProject, run, setState, useStore } from './app/store';
import { FirstRun } from './app/FirstRun';
import { Summary } from './app/Summary';
// Keep component styles before the theme overrides regardless of navigation order.
import './app/sunstudy.css';
import './app/backdrop.css';
import './app/measure.css';
import './app/buy.css';
import './app/cardPhoto.css';
import './app/ux3.css';
import './app/care.css';
import './app/addplant.css';
import './app/stakeout.css';
import './fonts/fonts.css';
import './app/app.css';
import './app/ux4.css';
import './app/catalogue.css';

const Editor = lazy(() => import('./app/Editor').then((m) => m.Editor));
const StarterScreen = lazy(() => import('./app/Starters').then((m) => m.StarterScreen));
const Wizard = lazy(() => import('./app/Wizard').then((m) => m.Wizard));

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
  render(
    <Suspense fallback={<p role="status">Loading garden…</p>}>
      <App />
    </Suspense>,
    document.getElementById('app')!,
  );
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

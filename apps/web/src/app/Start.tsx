/** Start screen: new garden, saved gardens, open a file, demo. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { deleteProject, type SavedProjectMeta } from '../core/storage';
import { newProject } from '../core/projectFile';
import { parseLen, toDisplay, type UnitSystem } from '../core/units';
import { importFile, listProjects, openDemo, openSaved } from './files';
import { getState, openProject, setState, toast, useStore } from './store';
import { saveProject } from '../core/storage';
import { AboutSheet, HelpSheet, REPO_URL, WelcomeSheet, welcomeSeen } from './Welcome';

export function Start() {
  const st = useStore();
  const [saved, setSaved] = useState<SavedProjectMeta[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [welcome, setWelcome] = useState(() => !welcomeSeen());
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () =>
    listProjects()
      .then(setSaved)
      .catch(() => setSaved([]));
  useEffect(() => {
    void refresh();
  }, []);

  return (
    <div class="start">
      <div class="start-inner">
        <header class="hero">
          <Sprig />
          <h1>Four Seasons Total Gardening</h1>
          <p class="lede">
            Design a native garden for your own yard. Draw your lot, mark the sun and soil, and
            plant it with Michigan natives that suit each spot.
          </p>
        </header>
        {creating ? (
          <NewForm units={st.units} onCancel={() => setCreating(false)} />
        ) : (
          <div class="start-actions">
            <button class="card-btn primary" onClick={() => setState({ screen: 'wizard' })}>
              <strong>Plan my garden with 6 questions</strong>
              <span>Yard size, sun, soil, look, upkeep and budget; then pick a style.</span>
            </button>
            <button class="card-btn" onClick={() => setState({ screen: 'starters' })}>
              <strong>Start from a plan</strong>
              <span>
                Six ready-made native plans: sunny border, shade, rain garden, curb strip…
              </span>
            </button>
            <button class="card-btn" onClick={() => setCreating(true)}>
              <strong>Start a new garden</strong>
              <span>A blank lot you draw and plant yourself.</span>
            </button>
            <button class="card-btn" onClick={() => void openDemo()}>
              <strong>Explore the demo yard</strong>
              <span>An invented yard with beds, drifts and a shade garden.</span>
            </button>
            <button class="card-btn" onClick={() => fileRef.current?.click()}>
              <strong>Open a project file</strong>
              <span>A garden file you saved earlier.</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              data-testid="start-import-input"
              onChange={(e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                if (f) void importFile(f);
                (e.target as HTMLInputElement).value = '';
              }}
            />
          </div>
        )}
        <section class="saved-list" aria-labelledby="saved-h">
          <h2 id="saved-h">Gardens on this device</h2>
          {saved === null && <p class="muted">Loading…</p>}
          {saved?.length === 0 && (
            <p class="muted">None yet. Gardens save automatically as you work.</p>
          )}
          <ul>
            {saved?.map((p) => (
              <li key={p.id}>
                <button class="link big" onClick={() => void openSaved(p.id)}>
                  {p.name.trim() || 'My garden'}
                </button>
                <span class="muted small">edited {new Date(p.updatedAt).toLocaleString()}</span>
                <button
                  class="ghost small"
                  aria-label={`Delete ${p.name.trim() || 'My garden'}`}
                  onClick={() => {
                    if (confirm(`Delete “${p.name}” from this device? This can't be undone.`))
                      void deleteProject(p.id).then(refresh);
                  }}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
        <footer class="start-foot small">
          <p>
            Free and open source (MIT). No accounts, no ads, no tracking: your gardens stay in this
            browser unless you save a file. Works offline once loaded.
          </p>
          <p>Plant facts marked “estimate” are still being checked.</p>
          <p>
            3D plants by TreeGen (SamG-Coder); grass and vine trial by WeedsJS (Max Liebscher); both
            MIT. Plant data from USDA PLANTS, Kew, NatureServe, herbarium records and more.
          </p>
          <nav class="foot-links" aria-label="About this app">
            <button class="link" onClick={() => setState({ dialog: 'help' })}>
              How it works
            </button>
            <button class="link" onClick={() => setState({ dialog: 'about' })}>
              About, credits and privacy
            </button>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
              Source code
            </a>
          </nav>
        </footer>
      </div>
      {welcome && <WelcomeSheet onClose={() => setWelcome(false)} />}
      {st.dialog === 'help' && <HelpSheet />}
      {st.dialog === 'about' && <AboutSheet />}
    </div>
  );
}

function NewForm({ units, onCancel }: { units: UnitSystem; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [w, setW] = useState(String(toDisplay(15.24, units)));
  const [d, setD] = useState(String(toDisplay(36.576, units)));
  const [err, setErr] = useState('');
  const submit = async (e: Event, fromAddress = false) => {
    e.preventDefault();
    const wm = parseLen(w, units);
    const dm = parseLen(d, units);
    if (!wm || !dm) return setErr('Enter the lot width and depth, like 50 and 120.');
    if (wm > 500 || dm > 500) return setErr('That is bigger than this app handles well (500 m).');
    const p = newProject({ name, width: wm, depth: dm });
    await saveProject(p);
    openProject(p);
    if (fromAddress) {
      // find the yard on an aerial photo first, then trace the lot and house over it
      setState({ mode: 'site', dialog: 'aerial' });
      return;
    }
    setState({ mode: 'site' });
    toast('Lot added. Next: draw your house, then mark sun and soil.');
  };
  return (
    <form class="new-form" onSubmit={(e) => void submit(e)} aria-labelledby="new-h">
      <h2 id="new-h">New garden</h2>
      <label class="field">
        Name
        <input
          value={name}
          placeholder="My garden"
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          autoFocus
        />
      </label>
      <div class="row">
        <label class="field">
          Lot width ({units})
          <input
            inputMode="decimal"
            value={w}
            onInput={(e) => setW((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="field">
          Lot depth ({units})
          <input
            inputMode="decimal"
            value={d}
            onInput={(e) => setD((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
      <div class="seg units" role="radiogroup" aria-label="Units">
        <button
          type="button"
          role="radio"
          aria-checked={units === 'ft'}
          onClick={() => setState({ units: 'ft' })}
        >
          Feet
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={units === 'm'}
          onClick={() => setState({ units: 'm' })}
        >
          Metres
        </button>
      </div>
      <p class="muted small">Not sure? Keep the defaults; you can trace the real shape later.</p>
      {err && <p class="error">{err}</p>}
      <div class="row end">
        <button type="button" class="ghost" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" onClick={(e) => void submit(e, true)}>
          Start from your address
        </button>
        <button type="submit" class="primary">
          Create garden
        </button>
      </div>
    </form>
  );
}

function Sprig() {
  return (
    <svg class="sprig" viewBox="0 0 120 64" aria-hidden="true">
      <path
        d="M20 62C22 40 18 24 12 10M30 62C30 44 34 30 40 18M60 62C58 40 62 22 70 8M90 62C92 46 88 32 80 22M104 62c0-14 4-24 10-30"
        fill="none"
        stroke="#5c7444"
        stroke-width="2"
        stroke-linecap="round"
      />
      <circle cx="12" cy="10" r="5" fill="#c27ba0" />
      <circle cx="40" cy="18" r="4" fill="#e6a23c" />
      <circle cx="70" cy="8" r="5.5" fill="#7d6bb0" />
      <circle cx="80" cy="22" r="4" fill="#d96b3a" />
      <circle cx="114" cy="32" r="3.5" fill="#c27ba0" />
    </svg>
  );
}

export const _g = getState;

/**
 * Start screen: two big ways in ("Design my yard", "Pick a ready-made plan"), small links
 * for a file, the demo yard and how it works, and the gardens on this device (shown first
 * when there are any).
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { deleteProject, type SavedProjectMeta } from '../core/storage';
import { newProject } from '../core/projectFile';
import { parseLen, toDisplay, type UnitSystem } from '../core/units';
import { importFile, listProjects, openDemo, openSaved } from './files';
import { getState, openProject, setState, toast, useStore } from './store';
import { saveProject } from '../core/storage';
import { AboutSheet, HelpSheet } from './Welcome';

export function Start() {
  const st = useStore();
  const [saved, setSaved] = useState<SavedProjectMeta[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [more, setMore] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () =>
    listProjects()
      .then(setSaved)
      .catch(() => setSaved([]));
  useEffect(() => {
    void refresh();
  }, []);
  const returning = !!saved?.length;

  const gardens = returning && (
    <section class="saved-list" aria-labelledby="saved-h">
      <h2 id="saved-h">Gardens on this device</h2>
      <ul>
        {saved!.map((p) => (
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
  );

  return (
    <div class={`start${returning ? ' returning' : ''}`}>
      <div class="start-inner">
        <header class="hero">
          <Sprig />
          <h1>Four Seasons Total Gardening</h1>
          <p class="lede">
            Plan a native garden for your yard, with Michigan plants that suit each spot.
          </p>
        </header>
        {gardens}
        {creating ? (
          <NewForm units={st.units} onCancel={() => setCreating(false)} />
        ) : (
          <>
            <div class="start-actions two">
              <button
                class="card-btn primary go"
                data-testid="design-my-yard"
                onClick={() => setState({ screen: 'firstrun' })}
              >
                <strong>Design my yard</strong>
                <span>Find your house on a photo and plant one flower bed.</span>
                <i class="chev" aria-hidden="true">
                  ›
                </i>
              </button>
              <button class="card-btn go outline" onClick={() => setState({ screen: 'starters' })}>
                <strong>Pick a ready-made plan</strong>
                <span>Sunny border, shade garden, rain garden and more.</span>
                <i class="chev" aria-hidden="true">
                  ›
                </i>
              </button>
            </div>
            <nav class="start-links" aria-label="Other ways to start">
              <button class="link" onClick={() => void openDemo()}>
                Explore the demo yard
              </button>
              <span class="dot" aria-hidden="true">
                ·
              </span>
              <button class="link" onClick={() => setState({ dialog: 'help' })}>
                How it works
              </button>
              <span class="dot" aria-hidden="true">
                ·
              </span>
              <button
                class="link"
                aria-expanded={more}
                aria-controls="start-more"
                onClick={() => setMore(!more)}
              >
                More options {more ? '▴' : '▾'}
              </button>
            </nav>
            {more && (
              <nav id="start-more" class="start-links more" aria-label="More ways to start">
                <button class="link" onClick={() => fileRef.current?.click()}>
                  Open a file
                </button>
                <button class="link" onClick={() => setCreating(true)}>
                  Blank garden
                </button>
                <button class="link" onClick={() => setState({ screen: 'wizard' })}>
                  Advanced setup
                </button>
              </nav>
            )}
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
          </>
        )}
        <footer class="start-foot small">
          <p>Free. No account, no ads. Your gardens are saved on this device.</p>
          <nav class="foot-links" aria-label="About this app">
            <button class="link" onClick={() => setState({ dialog: 'about' })}>
              About and credits
            </button>
          </nav>
        </footer>
      </div>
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

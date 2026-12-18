/** 3D view of the current project: orbit / walk, pick -> plant card + nudge, season/age. */
import { useStudySun } from './SunStudy';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Vec2 } from '@fstg/schemas';
import type { PickInfo } from '@fstg/render3d';
import { autoQuality, type QualityName } from '@fstg/render3d/look';
import { itemPoints, locate } from '../core/edit';
import { moveSelected, rotateSelected } from './actions';
import {
  allSpecies,
  objectTypes,
  setState,
  speciesById,
  useStore,
  type Age3d,
  type Season3d,
} from './store';
import type { CamMode, Viewer } from '../view3d/engine';

const SEASONS: Season3d[] = ['spring', 'summer', 'fall', 'winter'];
const SEASON_LABEL: Record<Season3d, string> = {
  spring: 'Spring (May)',
  summer: 'Summer (July)',
  fall: 'Fall (October)',
  winter: 'Winter (January)',
};
const SEASON_SHORT: Record<Season3d, string> = {
  spring: 'May',
  summer: 'July',
  fall: 'Oct',
  winter: 'Jan',
};
const AGES: Age3d[] = ['year1', 'year3', 'mature'];
const AGE_LABEL: Record<Age3d, string> = {
  year1: 'Year 1',
  year3: 'Year 3',
  mature: 'Mature',
};

function deviceQuality(): QualityName {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return autoQuality({
    width: window.innerWidth,
    height: window.innerHeight,
    touch: matchMedia('(pointer: coarse)').matches,
    cores: nav.hardwareConcurrency,
    memoryGb: nav.deviceMemory,
  });
}

export function View3D() {
  const st = useStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'nogl' | 'error'>('loading');
  const [mode, setMode] = useState<CamMode>('orbit');
  const [busy, setBusy] = useState(true);
  const [hint, setHint] = useState(true);
  // the move pad stays folded while walking so it never reads as walking controls
  const [padOpen, setPadOpen] = useState(true);
  const narrow = window.innerWidth < 821;
  const touch = narrow || matchMedia('(pointer: coarse)').matches;
  const project = st.session!.project;
  const quality: QualityName = st.quality === 'auto' ? deviceQuality() : st.quality;
  const look = { season: st.season, age: st.age, quality, weeds: st.weeds3d };

  useEffect(() => {
    let dead = false;
    void (async () => {
      try {
        const mod = await import('../view3d/engine');
        if (dead) return;
        if (!mod.webglAvailable()) return setStatus('nogl');
        const v = new mod.Viewer(canvasRef.current!, look, {
          species: allSpecies,
          objectTypes,
          onPick,
          onBuilt: () => setBusy(false),
          extras: async () => {
            const w = await import('@fstg/render3d/weeds');
            return w.weedsExtras();
          },
        });
        viewer.current = v;
        v.setProject(project);
        setStatus('ready');
      } catch (e) {
        console.warn('3D view failed to start', e);
        setStatus('nogl');
      }
    })();
    return () => {
      dead = true;
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);

  useEffect(() => {
    viewer.current?.setProject(project);
    setBusy(true);
  }, [project]);
  // the sun study's date and time drive the 3D light (when the study is on)
  const studySun = useStudySun();
  useEffect(() => {
    viewer.current?.setSun(studySun);
  }, [studySun?.azimuth, studySun?.elevation, viewer.current]);
  useEffect(() => {
    viewer.current?.setLook(look);
    setBusy(true);
  }, [look.season, look.age, look.quality, look.weeds]);
  useEffect(() => {
    viewer.current?.setMode(mode);
    setPadOpen(mode !== 'walk');
    if (mode !== 'walk') return;
    setHint(true);
    const t = setTimeout(() => setHint(false), 6000);
    return () => clearTimeout(t);
  }, [mode]);

  // outline the selected item
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    const id = st.selected;
    const loc = id ? locate(project, id) : null;
    if (!loc) return v.setSelection(null);
    if (loc.where === 'lot') return v.setSelection(null);
    const item = (
      loc.where === 'house' ? { footprint: project.site.house?.footprint ?? [] } : loc.item
    ) as Record<string, unknown>;
    const pts = item.at ? [item.at as Vec2] : itemPoints(item);
    v.setSelection(pts.length ? pts : null);
  }, [st.selected, project, status]);

  function onPick(p: PickInfo | null) {
    if (!p || p.kind === 'lot') return setState({ selected: null });
    if (p.kind === 'plant' && p.speciesId) setState({ selected: p.itemId, infoId: p.speciesId });
    else setState({ selected: p.itemId });
  }

  if (status === 'nogl')
    return (
      <div class="view3d nogl" role="status">
        <p>
          <strong>3D isn’t available on this device or browser.</strong> Your plan is safe, and
          everything else works in the plan view.
        </p>
        <button class="primary" onClick={() => setState({ view: 'plan' })}>
          Back to the plan
        </button>
      </div>
    );

  const sel = st.selected ? locate(project, st.selected) : null;
  const selItem = (sel && 'item' in sel ? sel.item : undefined) as
    { speciesId?: string; label?: string; typeId?: string } | undefined;
  const selSpecies = selItem?.speciesId ? speciesById.get(selItem.speciesId) : null;
  const selName =
    st.selected === 'house'
      ? 'House'
      : selSpecies
        ? selSpecies.commonName
        : (selItem?.label ?? selItem?.typeId ?? st.selected ?? '');
  const step = st.units === 'm' ? 0.25 : 0.3048;
  // In Walk the pad moves things relative to where you look (↑ = away from you);
  // in Orbit it keeps plan directions (↑ = north).
  const walkRel = mode === 'walk';
  const nudgeBy = (f: number, r: number): Vec2 => {
    if (!walkRel || !viewer.current) return [r * step, -f * step];
    const h = viewer.current.heading();
    const mm = (v: number) => Math.round(v * 1000) / 1000;
    return [
      mm((h.forward[0] * f + h.right[0] * r) * step),
      mm((h.forward[1] * f + h.right[1] * r) * step),
    ];
  };
  const stepLabel = st.units === 'm' ? '25 cm' : '1 ft';

  return (
    <div class={`view3d mode-${mode}`} data-testid="view3d">
      <canvas ref={canvasRef} class="v3-canvas" aria-label="3D view of your garden" />
      {(status === 'loading' || busy) && (
        <div class="v3-busy" role="status">
          Growing plants…
        </div>
      )}
      <div class="v3-cam seg" role="radiogroup" aria-label="Camera">
        <button role="radio" aria-checked={mode === 'orbit'} onClick={() => setMode('orbit')}>
          Orbit
        </button>
        <button role="radio" aria-checked={mode === 'walk'} onClick={() => setMode('walk')}>
          Walk
        </button>
      </div>
      <details class="v3-look" open={!narrow}>
        <summary class="v3-chip" aria-label="Season, age and quality">
          {SEASON_SHORT[st.season]} · {AGE_LABEL[st.age]} ▾
        </summary>
        <label>
          <span>
            Season: <strong>{SEASON_LABEL[st.season]}</strong>
          </span>
          <input
            type="range"
            min={0}
            max={3}
            step={1}
            value={SEASONS.indexOf(st.season)}
            aria-valuetext={SEASON_LABEL[st.season]}
            aria-label="Season"
            onInput={(e) =>
              setState({ season: SEASONS[+(e.target as HTMLInputElement).value] ?? 'summer' })
            }
          />
        </label>
        <label>
          <span>
            Age: <strong>{AGE_LABEL[st.age]}</strong>
          </span>
          <input
            type="range"
            min={0}
            max={2}
            step={1}
            value={AGES.indexOf(st.age)}
            aria-valuetext={AGE_LABEL[st.age]}
            aria-label="Plant age"
            onInput={(e) =>
              setState({ age: AGES[+(e.target as HTMLInputElement).value] ?? 'year3' })
            }
          />
        </label>
        <details class="v3-more">
          <summary>Quality</summary>
          <label>
            Detail{' '}
            <select
              value={st.quality}
              aria-label="3D quality"
              onChange={(e) =>
                setState({ quality: (e.target as HTMLSelectElement).value as typeof st.quality })
              }
            >
              <option value="auto">Auto ({quality})</option>
              <option value="low">Low (fast)</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </label>
          <label class="v3-check">
            <input
              type="checkbox"
              checked={st.weeds3d}
              onChange={(e) => setState({ weeds3d: (e.target as HTMLInputElement).checked })}
            />{' '}
            Grass blades, flowers and climbing vines (WeedsJS trial)
          </label>
          <p class="v3-credit">
            3D plants by{' '}
            <a
              href="https://github.com/SamG-Coder/ProcThreeTree"
              target="_blank"
              rel="noopener noreferrer"
            >
              TreeGen
            </a>{' '}
            (SamG-Coder); grass and vine trial by{' '}
            <a
              href="https://github.com/maxliebscher/WeedsJS"
              target="_blank"
              rel="noopener noreferrer"
            >
              WeedsJS
            </a>{' '}
            (Max Liebscher). Both MIT.
          </p>
        </details>
      </details>
      {mode === 'walk' && touch && (
        <Joystick
          onMove={(x, y) => {
            viewer.current?.setMove(x, y);
            if (x || y) setPadOpen(false);
          }}
        />
      )}
      {mode === 'walk' && hint && (
        <p class="v3-hint">
          <span class="wide-only">Arrow keys or WASD to walk, drag to look around.</span>
          <span class="narrow-only">Use the stick to walk, drag to look around.</span>
        </p>
      )}
      {st.selected && sel && (
        <div
          class={`v3-nudge${padOpen ? ' open' : ''}`}
          role="group"
          aria-label={`Move ${selName}`}
        >
          <div class="v3-nudge-head">
            <strong>{selName}</strong>
            <button
              class="ghost"
              aria-label="Clear selection"
              onClick={() => setState({ selected: null })}
            >
              ✕
            </button>
          </div>
          <button
            class="ghost v3-move-toggle"
            aria-expanded={padOpen}
            onClick={() => setPadOpen(!padOpen)}
          >
            {selSpecies ? 'Move this plant' : 'Move this'} {padOpen ? '▴' : '▾'}
          </button>
          {padOpen && (
            <div class="v3-pad">
              {PAD.map(([label, f, r, glyph]) => (
                <button
                  key={label}
                  aria-label={`Nudge ${walkRel ? label : PLAN_DIR[glyph]} ${stepLabel}`}
                  onClick={() => moveSelected(nudgeBy(f, r), 'Nudge')}
                >
                  {glyph}
                </button>
              ))}
              <button aria-label="Rotate left 15°" onClick={() => rotateSelected(15)}>
                ⟲
              </button>
              <button aria-label="Rotate right 15°" onClick={() => rotateSelected(-15)}>
                ⟳
              </button>
            </div>
          )}
          {padOpen && (
            <p class="v3-pad-note">
              Moves it on your plan ({stepLabel} a tap;{' '}
              {walkRel ? '↑ is away from you' : 'up is north'}).
            </p>
          )}
          {selSpecies && (
            <button class="ghost v3-info" onClick={() => setState({ infoId: selSpecies.id })}>
              About this plant
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Pad buttons: walk label, forward, right, glyph. */
const PAD: [string, number, number, '↑' | '←' | '→' | '↓'][] = [
  ['away', 1, 0, '↑'],
  ['left', 0, -1, '←'],
  ['right', 0, 1, '→'],
  ['toward you', -1, 0, '↓'],
];
const PLAN_DIR = { '↑': 'north', '←': 'west', '→': 'east', '↓': 'south' } as const;

/** On-screen joystick (touch and mouse). Reports x (right) and y (forward), -1..1. */
function Joystick({ onMove }: { onMove: (x: number, y: number) => void }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const active = useRef<number | null>(null);
  const R = 44;
  const update = (e: PointerEvent) => {
    const r = base.current!.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2);
    let y = e.clientY - (r.top + r.height / 2);
    const l = Math.hypot(x, y);
    if (l > R) {
      x = (x / l) * R;
      y = (y / l) * R;
    }
    setKnob([x, y]);
    onMove(x / R, -y / R);
  };
  const end = () => {
    active.current = null;
    setKnob([0, 0]);
    onMove(0, 0);
  };
  return (
    <div
      ref={base}
      class="v3-stick"
      role="application"
      aria-label="Walk joystick: drag to move"
      data-testid="joystick"
      onPointerDown={(e) => {
        e.stopPropagation();
        active.current = e.pointerId;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        update(e);
      }}
      onPointerMove={(e) => active.current === e.pointerId && update(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <span style={{ transform: `translate(${knob[0]}px, ${knob[1]}px)` }} />
    </div>
  );
}

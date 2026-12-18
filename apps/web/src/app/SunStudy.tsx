/**
 * Sun and shade study (Site ▾ → Sun study, or Cmd+K): shadows from the house, existing
 * trees and tall objects for a month and time of day, a play button that runs the day,
 * and each bed's hours of direct sun. The study never changes the plan by itself: a
 * bed's sun hours change only when the gardener presses "Use this" (one undo step).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Project } from '@fstg/schemas';
import { loadBackdropImage } from '../core/storage';
import {
  castersOf,
  LEAF_OFF_MONTHS,
  shadowsAt,
  type Caster,
  type ShadowPiece,
} from '../core/shadow';
import {
  clockText,
  REGION_DEFAULT_PLACE,
  sunAt,
  sunriseSunset,
  type GardenPlace,
  type SunPos,
} from '../core/sun';
import { bedSunCommand, MONTH_NAMES, sunStudyRows, type SunStudyRow } from '../core/sunstudy';
import { LIGHT_LABEL } from '../core/plants';
import { getState, objectTypeById, run, setState, speciesById, toast, useStore } from './store';
import './sunstudy.css';

export interface SunStudyState {
  month: number;
  /** Local clock minutes after midnight. */
  minute: number;
  heat: boolean;
  allMonths: boolean;
}

export const SUN_STUDY_DEFAULT: SunStudyState = {
  month: 6,
  minute: 9 * 60,
  heat: false,
  allMonths: false,
};

/** Turn the study on or off (Site menu, Cmd+K). */
export function toggleSunStudy(on?: boolean): void {
  const st = getState();
  const next = on ?? !st.sunStudy;
  setState({
    sunStudy: next ? (st.sunStudy ?? { ...SUN_STUDY_DEFAULT }) : null,
    ...(next ? { view: 'plan' as const, measure: false, sheetOpen: false } : {}),
  });
}

const patch = (p: Partial<SunStudyState>) => {
  const s = getState().sunStudy;
  if (s) setState({ sunStudy: { ...s, ...p } });
};

// ---------- where the garden is ----------

let placeCache: { key: string; place: GardenPlace } | null = null;

/**
 * The garden's place: the aerial photo's spot when this device has one (it stays on the
 * device and is never written into the project), else the south-east Michigan default.
 */
function useGardenPlace(p: Project): GardenPlace {
  const bd = p.site.backdrop;
  const key = bd?.kind === 'aerial' ? bd.imageKey : '';
  const [place, setPlace] = useState<GardenPlace>(
    placeCache && placeCache.key === key ? placeCache.place : REGION_DEFAULT_PLACE,
  );
  useEffect(() => {
    if (!key) return setPlace(REGION_DEFAULT_PLACE);
    let live = true;
    loadBackdropImage(key)
      .then((rec) => {
        if (!live) return;
        const pl: GardenPlace = rec?.geo
          ? { lat: rec.geo.lat, lon: rec.geo.lon, from: 'aerial' }
          : REGION_DEFAULT_PLACE;
        placeCache = { key, place: pl };
        setPlace(pl);
      })
      .catch(() => live && setPlace(REGION_DEFAULT_PLACE));
    return () => {
      live = false;
    };
  }, [key]);
  return place;
}

/** Shared per-project work: casters, and the pieces for the current moment. */
function useCasters(p: Project): Caster[] {
  return useMemo(() => castersOf(p, speciesById, objectTypeById), [p]);
}

/** The study's sun for the 3D light: null when the study is off. */
export function useStudySun(): SunPos | null {
  const st = useStore();
  const s = st.sunStudy;
  const place = useGardenPlace(st.session!.project);
  return s ? sunAt(place, s.month, s.minute) : null;
}

// ---------- plan layer (inside the plan's world group, metres) ----------

export function SunLayer({ lot }: { lot: Project['site']['lot'] }) {
  const st = useStore();
  const s = st.sunStudy;
  const p = st.session!.project;
  const casters = useCasters(p);
  const place = useGardenPlace(p);
  const sun = s ? sunAt(place, s.month, s.minute) : null;
  const pieces = useMemo(
    () => (s && sun ? shadowsAt(casters, sun, s.month) : []),
    [casters, s?.month, s?.minute, place],
  );
  const rows = useStudyRows(p, casters, place, !!s?.heat);
  if (!s || !sun) return null;
  const full = pieces.filter((q) => q.block >= 1);
  const light = pieces.filter((q) => q.block < 1);
  // one path per piece: walls of one house wind both ways, and in a single path they
  // would cancel out; the group's opacity keeps overlaps from stacking darker
  const paths = (qs: ShadowPiece[]) =>
    qs.map((q, i) => <path key={i} d={`M${q.poly.map((v) => `${v[0]},${v[1]}`).join('L')}Z`} />);
  const allD = pieces.map((q) => q.poly.map((v) => `${v[0]},${v[1]}`).join(' ')).join('|');
  return (
    <g class="sun-layer" pointer-events="none" data-testid="sun-layer">
      {s.heat && rows && (
        <g class="sun-heat" data-testid="sun-heat">
          {rows.flatMap((r) =>
            r.grid.pts.map((q, i) => (
              <rect
                key={`${r.bedId}-${i}`}
                x={q[0] - r.grid.step / 2}
                y={q[1] - r.grid.step / 2}
                width={r.grid.step}
                height={r.grid.step}
                fill={heatColour(r.grid.perPoint[i]!)}
              />
            )),
          )}
        </g>
      )}
      {sun.elevation <= 0 ? (
        <path class="sun-night" d={`M${lot.map((v) => `${v[0]},${v[1]}`).join('L')}Z`} />
      ) : (
        <>
          {/* one group with opacity, so overlapping pieces don't stack darker */}
          <g opacity={0.16} class="sun-shadow bare" data-testid="sun-shadow-light">
            {paths(light)}
          </g>
          <g
            opacity={0.3}
            class="sun-shadow"
            data-testid="sun-shadow"
            data-pieces={pieces.length}
            data-d={allD}
          >
            {paths(full)}
          </g>
        </>
      )}
    </g>
  );
}

/** 0 h → deep blue-grey, 6+ h → warm yellow. */
function heatColour(h: number): string {
  const t = Math.max(0, Math.min(1, h / 10));
  const a = [52, 73, 112];
  const b = [246, 196, 66];
  const c = a.map((x, i) => Math.round(x + (b[i]! - x) * t));
  return `rgba(${c[0]},${c[1]},${c[2]},0.7)`;
}

// ---------- per-bed rows (April, June, September) ----------

let rowsCache: { p: Project; place: GardenPlace; rows: SunStudyRow[]; ms: number } | null = null;

function useStudyRows(
  p: Project,
  casters: Caster[],
  place: GardenPlace,
  want: boolean,
): SunStudyRow[] | null {
  return useMemo(() => {
    if (!want) return null;
    if (rowsCache && rowsCache.p === p && rowsCache.place === place) return rowsCache.rows;
    const t0 = performance.now();
    const rows = sunStudyRows(p, casters, place);
    rowsCache = { p, place, rows, ms: performance.now() - t0 };
    return rows;
  }, [p, casters, place, want]);
}

// ---------- the panel ----------

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
];
const fromWhere = (az: number) => COMPASS[Math.round(az / 45) % 8]!;
const hoursText = (h: number) => {
  const whole = Math.floor(h);
  const half = h - whole >= 0.5;
  return `${whole}${half ? '½' : ''} ${h === 1 ? 'hour' : 'hours'}`;
};

function SunDial({ sun }: { sun: SunPos }) {
  // arrow points the way the light travels (from the sun across the plan); north is up
  const a = ((sun.azimuth + 180) * Math.PI) / 180;
  const r = 16;
  const x = Math.sin(a) * r;
  const y = -Math.cos(a) * r;
  return (
    <svg class="sun-dial" viewBox="-22 -22 44 44" width="44" height="44" aria-hidden="true">
      <circle r="20" class="dial" />
      <text y="-12" class="dial-n">
        N
      </text>
      {sun.elevation > 0 && (
        <>
          <circle cx={-x} cy={-y} r="4" class="dial-sun" />
          <line x1={-x * 0.6} y1={-y * 0.6} x2={x * 0.8} y2={y * 0.8} class="dial-ray" />
          <circle cx={x * 0.8} cy={y * 0.8} r="1.8" class="dial-ray-end" />
        </>
      )}
    </svg>
  );
}

export function SunStudyPanel() {
  const st = useStore();
  const s = st.sunStudy;
  const p = st.session!.project;
  const casters = useCasters(p);
  const place = useGardenPlace(p);
  const rows = useStudyRows(p, casters, place, !!s);
  const [playing, setPlaying] = useState(false);
  const [small, setSmall] = useState(false);
  const raf = useRef(0);
  const rs = s ? sunriseSunset(place, s.month) : null;
  const lo = rs ? Math.ceil(rs.rise / 15) * 15 : 0;
  const hi = rs ? Math.floor(rs.set / 15) * 15 : 1440;

  // keep the time inside the day when the month changes
  useEffect(() => {
    if (s && rs && (s.minute < lo || s.minute > hi))
      patch({ minute: Math.min(hi, Math.max(lo, s.minute)) });
  }, [s?.month, place]);

  // play: run the day in about 8 seconds
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const tick = (now: number) => {
      const cur = getState().sunStudy;
      if (!cur) return setPlaying(false);
      const dt = now - last;
      last = now;
      let m = cur.minute + ((hi - lo) * dt) / 8000;
      if (m >= hi) {
        m = hi;
        setPlaying(false);
      }
      patch({ minute: m });
      if (m < hi) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, lo, hi]);

  if (!s) return null;
  const sun = sunAt(place, s.month, s.minute);
  const close = () => {
    setPlaying(false);
    toggleSunStudy(false);
  };
  const months = s.allMonths ? [1, 12] : [3, 10];
  return (
    <section
      class="sun-panel"
      role="region"
      aria-label="Sun and shade study"
      data-testid="sun-panel"
      data-ms={rowsCache ? Math.round(rowsCache.ms) : ''}
    >
      <header>
        <h2>Sun and shade study</h2>
        <span>
          <button
            class="ghost small sun-less"
            aria-expanded={!small}
            aria-label={small ? 'Show the beds' : 'Hide the beds'}
            onClick={() => setSmall(!small)}
          >
            {small ? 'Beds ▾' : 'Less ▴'}
          </button>
          <button class="ghost close" aria-label="Close the sun study" onClick={close}>
            ✕
          </button>
        </span>
      </header>
      <div class="sun-now">
        <SunDial sun={sun} />
        <p data-testid="sun-now">
          {sun.elevation > 0 ? (
            <>
              Sun <strong>{Math.round(sun.elevation)}°</strong> up, from the{' '}
              {fromWhere(sun.azimuth)}
              {LEAF_OFF_MONTHS.includes(s.month) &&
                casters.some((c) => c.kind === 'crown' && c.deciduous) && (
                  <>
                    <br />
                    <span class="small">Leafless trees: light shade (dashed)</span>
                  </>
                )}
            </>
          ) : (
            <>The sun is down</>
          )}
          <br />
          <span class="muted small">
            {MONTH_NAMES[s.month - 1]} 21 · {clockText(s.minute)}
          </span>
        </p>
      </div>
      <label class="sun-row">
        <span>
          Month <strong>{MONTH_NAMES[s.month - 1]}</strong>
        </span>
        <input
          type="range"
          data-testid="sun-month"
          aria-label="Month"
          min={months[0]}
          max={months[1]}
          step={1}
          value={Math.min(months[1]!, Math.max(months[0]!, s.month))}
          onInput={(e) => patch({ month: Number((e.target as HTMLInputElement).value) })}
        />
      </label>
      <label class="sun-check small">
        <input
          type="checkbox"
          checked={s.allMonths}
          onChange={(e) => {
            const all = (e.target as HTMLInputElement).checked;
            patch({
              allMonths: all,
              ...(all ? {} : { month: Math.min(10, Math.max(3, s.month)) }),
            });
          }}
        />{' '}
        All months (winter too)
      </label>
      <div class="sun-row">
        <span>
          Time <strong>{clockText(s.minute)}</strong>
        </span>
        <div class="sun-time">
          <button
            class="ghost play"
            data-testid="sun-play"
            aria-label={playing ? 'Pause' : 'Play the day'}
            onClick={() => {
              if (!playing && s.minute >= hi) patch({ minute: lo });
              setPlaying(!playing);
            }}
          >
            {playing ? '❚❚' : '▶'}
          </button>
          <input
            type="range"
            data-testid="sun-time"
            aria-label="Time of day"
            min={lo}
            max={hi}
            step={15}
            value={Math.round(s.minute / 15) * 15}
            onInput={(e) => {
              setPlaying(false);
              patch({ minute: Number((e.target as HTMLInputElement).value) });
            }}
          />
        </div>
        {rs && (
          <span class="muted small">
            Sunrise {clockText(rs.rise)} · sunset {clockText(rs.set)}
          </span>
        )}
      </div>
      {!small && (
        <>
          <label class="sun-check small">
            <input
              type="checkbox"
              data-testid="sun-heat-toggle"
              checked={s.heat}
              onChange={(e) => patch({ heat: (e.target as HTMLInputElement).checked })}
            />{' '}
            Show June sun hours as a colour map on the beds
          </label>
          <p class="muted small" data-testid="sun-place">
            {place.from === 'aerial'
              ? 'Using your aerial photo’s location (kept on this device only).'
              : 'Using a south-east Michigan location (42.5° N). Add an aerial photo (Site ▾) to use your exact spot.'}
          </p>
          <h3>Direct sun per bed</h3>
          {!p.planting.beds.length && <p class="muted small">Draw a bed to see its sun hours.</p>}
          <ul class="sun-beds" data-testid="sun-beds">
            {(rows ?? []).map((r) => (
              <BedRow key={r.bedId} r={r} p={p} />
            ))}
          </ul>
          <p class="muted small">
            This is a model of the house, trees and fences you drew. Check it against what you see
            in the yard. Nothing changes until you press “Use this”.
          </p>
        </>
      )}
    </section>
  );
}

function BedRow({ r, p }: { r: SunStudyRow; p: Project }) {
  const j = r.june;
  const cur = r.current;
  const same = cur && Math.abs(cur.hours - j.rounded) < 0.25;
  const diff = cur ? j.rounded - cur.hours : 0;
  const other = r.months.filter((m) => m.month !== 6);
  return (
    <li data-testid="sun-bed" data-bed={r.bedId} data-hours={j.rounded}>
      <strong>{r.name}</strong>
      <span>
        about {hoursText(j.rounded)} of direct sun (June) ·{' '}
        <span class={`sun-cls cls-${j.cls}`}>{LIGHT_LABEL[j.cls].toLowerCase()}</span>
      </span>
      <span class="muted small">
        {other
          .map((m) => `${MONTH_NAMES[m.month - 1]!.slice(0, 3)} ${hoursText(m.rounded)}`)
          .join(' · ')}
      </span>
      {cur && (
        <span class="small" data-testid="sun-bed-current">
          {cur.from === 'default'
            ? `Plan now: yard default ${cur.hours} h`
            : cur.from === 'study'
              ? `Plan now: ${cur.hours} h (from this study)`
              : `You marked ${cur.hours} h`}
          {same
            ? '; the study agrees.'
            : `; the study says about ${j.rounded} h (${Math.abs(diff)} h ${diff > 0 ? 'more' : 'less'}).`}
        </span>
      )}
      {!same && (
        <button
          class="small"
          data-testid="sun-use"
          onClick={() => {
            const ok = run(
              [bedSunCommand(p, r.bedId, j.rounded)],
              `Use the sun study for ${r.name} (${j.rounded} h)`,
            );
            if (ok) toast(`${r.name}: ${j.rounded} h of sun. Undo to put it back.`);
          }}
        >
          Use this
        </button>
      )}
    </li>
  );
}

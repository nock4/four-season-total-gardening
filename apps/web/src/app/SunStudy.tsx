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
  bedSunHours,
  castersOf,
  LEAF_OFF_MONTHS,
  roundHalf,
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
import {
  bedSunCommand,
  LISTED_MONTHS,
  MONTH_NAMES,
  STUDY_MONTHS,
  sunStudyRows,
  type SunStudyRow,
} from '../core/sunstudy';
import { LIGHT_LABEL } from '../core/plants';
import { getState, objectTypeById, run, setState, speciesById, toast, useStore } from './store';
import './sunstudy.css';

export interface SunStudyState {
  month: number;
  /** Local clock minutes after midnight. */
  minute: number;
  heat: boolean;
  allMonths: boolean;
  /** Count the plan's new trees and shrubs at mature size. */
  planted: boolean;
  /** The bed whose row the pointer is over: outlined on the plan. */
  hover: string | null;
}

export const SUN_STUDY_DEFAULT: SunStudyState = {
  month: 6,
  minute: 9 * 60,
  heat: false,
  allMonths: false,
  planted: true,
  hover: null,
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
export function useGardenPlace(p: Project): GardenPlace {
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

/** Shared per-project work (one array for the plan layer and the panel, so caches hit). */
let castersCache: { p: Project; planted: boolean; casters: Caster[] } | null = null;
function useCasters(p: Project, planted = true): Caster[] {
  if (castersCache && castersCache.p === p && castersCache.planted === planted)
    return castersCache.casters;
  const casters = castersOf(p, speciesById, objectTypeById, { planted });
  castersCache = { p, planted, casters };
  return casters;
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
  const casters = useCasters(p, s?.planted ?? true);
  const place = useGardenPlace(p);
  const sun = s ? sunAt(place, s.month, s.minute) : null;
  const pieces = useMemo(
    () => (s && sun ? shadowsAt(casters, sun, s.month) : []),
    [casters, s?.month, s?.minute, place],
  );
  const rows = useStudyRows(p, casters, place, !!s?.heat);
  if (!s || !sun) return null;
  // trees in leaf (90%) and buildings draw solid; bare winter crowns light and dashed
  const full = pieces.filter((q) => !q.bare);
  const light = pieces.filter((q) => q.bare);
  const hover = s.hover ? p.planting.beds.find((b) => b.id === s.hover) : undefined;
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
      {s.heat ? null : sun.elevation <= 0 ? (
        <path class="sun-night" d={`M${lot.map((v) => `${v[0]},${v[1]}`).join('L')}Z`} />
      ) : (
        <>
          {/* one group with opacity, so overlapping pieces don't stack darker */}
          {/* bare winter crowns: a pale fill, and a dashed edge drawn on top of it */}
          <g opacity={0.1} class="sun-shadow" data-testid="sun-shadow-light">
            {paths(light)}
          </g>
          <g opacity={0.8} class="sun-shadow-edge" data-testid="sun-shadow-bare-edge">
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
      {hover && (
        <path
          class="sun-hover"
          data-testid="sun-hover"
          data-bed={hover.id}
          d={`M${hover.polygon.map((v) => `${v[0]},${v[1]}`).join('L')}Z`}
        />
      )}
    </g>
  );
}

/** Sun hours as a colour: navy (shade, 0 h) → teal (part, 3–6 h) → yellow (12+ h). */
const HEAT_STOPS: [number, [number, number, number]][] = [
  [0, [32, 44, 96]],
  [3, [40, 120, 150]],
  [6, [120, 190, 120]],
  [12, [250, 214, 60]],
];
export function heatColour(h: number, alpha = 0.88): string {
  let c = HEAT_STOPS[HEAT_STOPS.length - 1]![1];
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const [h1, c1] = HEAT_STOPS[i]!;
    const [h0, c0] = HEAT_STOPS[i - 1]!;
    if (h <= h1) {
      const t = Math.max(0, (h - h0) / (h1 - h0));
      c = c0.map((x, k) => Math.round(x + (c1[k]! - x) * t)) as [number, number, number];
      break;
    }
  }
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

function HeatKey() {
  return (
    <div class="sun-heatkey small" data-testid="sun-heat-key">
      <span>0 h</span>
      <span
        class="bar"
        style={{
          background: `linear-gradient(90deg, ${[0, 3, 6, 9, 12].map((h) => heatColour(h, 1)).join(', ')})`,
        }}
      />
      <span>12+ h</span>
      <span class="muted">shade · part · full (June)</span>
    </div>
  );
}

// ---------- per-bed rows (April, June, September) ----------

let rowsCache: {
  casters: Caster[];
  place: GardenPlace;
  rows: SunStudyRow[];
  ms: number;
} | null = null;

function useStudyRows(
  p: Project,
  casters: Caster[],
  place: GardenPlace,
  want: boolean,
): SunStudyRow[] | null {
  return useMemo(() => {
    if (!want) return null;
    if (rowsCache && rowsCache.casters === casters && rowsCache.place === place)
      return rowsCache.rows;
    const t0 = performance.now();
    const rows = sunStudyRows(p, casters, place);
    rowsCache = { casters, place, rows, ms: performance.now() - t0 };
    return rows;
  }, [p, casters, place, want]);
}

/** Each bed's hours in the slider's month, when it is outside April–September. */
function useMonthHours(
  p: Project,
  casters: Caster[],
  place: GardenPlace,
  month: number,
  rows: SunStudyRow[] | null,
): Map<string, number> {
  return useMemo(() => {
    const m = new Map<string, number>();
    if (!rows) return m;
    if ((STUDY_MONTHS as readonly number[]).includes(month)) {
      for (const r of rows) m.set(r.bedId, r.months.find((q) => q.month === month)!.hours);
      return m;
    }
    for (const b of bedSunHours(p, casters, place, month)) m.set(b.bedId, b.hours);
    return m;
  }, [rows, month, casters, place]);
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
  const casters = useCasters(p, s?.planted ?? true);
  const place = useGardenPlace(p);
  const rows = useStudyRows(p, casters, place, !!s);
  const monthHours = useMonthHours(p, casters, place, s?.month ?? 6, rows);
  const [playing, setPlaying] = useState(false);
  // phones start compact (month, time and the sun) so the plan and its shadows stay in view
  const phone = (globalThis.innerWidth ?? 1440) < 700;
  const [small, setSmall] = useState(phone);
  // folded: just the header, so the whole plan shows
  const [folded, setFolded] = useState(false);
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
      class={`sun-panel${folded ? ' folded' : ''}`}
      role="region"
      aria-label="Sun and shade study"
      data-testid="sun-panel"
      data-ms={rowsCache ? Math.round(rowsCache.ms) : ''}
    >
      <header>
        {folded ? (
          <h2 data-testid="sun-folded-line">
            Sun study{' '}
            <span class="muted small">
              · {MONTH_NAMES[s.month - 1]!.slice(0, 3)} 21 · {clockText(s.minute)}
            </span>
          </h2>
        ) : (
          <h2>Sun and shade study</h2>
        )}
        <span>
          {!folded && (
            <button
              class="ghost small sun-less"
              aria-expanded={!small}
              aria-label={small ? 'Show the beds' : 'Hide the beds'}
              onClick={() => setSmall(!small)}
            >
              {small ? 'Beds ▾' : 'Less ▴'}
            </button>
          )}
          {/* desktop only: fold to the title bar so the whole plan shows */}
          {!phone && (
            <button
              class="ghost small sun-fold"
              data-testid="sun-fold"
              aria-expanded={!folded}
              aria-label={folded ? 'Open the sun study panel' : 'Fold the sun study panel'}
              title={folded ? 'Open the panel' : 'Fold the panel to its title'}
              onClick={() => setFolded(!folded)}
            >
              {folded ? 'Open' : 'Fold'}
            </button>
          )}
          <button class="ghost close" aria-label="Close the sun study" onClick={close}>
            ✕
          </button>
        </span>
      </header>
      {folded ? null : (
        <>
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
          {s.allMonths && (
            <p class="muted small" data-testid="sun-allmonths-note">
              The month slider now runs January to December, so you can see long winter shadows and
              bare trees. Each bed’s average still covers the growing season, April to September.
            </p>
          )}
          <label class="sun-check small">
            <input
              type="checkbox"
              data-testid="sun-planted"
              checked={s.planted}
              onChange={(e) => patch({ planted: (e.target as HTMLInputElement).checked })}
            />{' '}
            Include new trees and shrubs at mature size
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
              {s.heat && <HeatKey />}
              <p class="muted small" data-testid="sun-place">
                {place.from === 'aerial'
                  ? 'Using your aerial photo’s location (kept on this device only).'
                  : 'Using a south-east Michigan location (42.5° N). Add an aerial photo (Site ▾) to use your exact spot.'}
              </p>
              <h3>Direct sun per bed</h3>
              {!p.planting.beds.length && (
                <p class="muted small">Draw a bed to see its sun hours.</p>
              )}
              <ul class="sun-beds" data-testid="sun-beds">
                {(rows ?? []).map((r) => (
                  <BedRow
                    key={r.bedId}
                    r={r}
                    p={p}
                    month={s.month}
                    monthHours={monthHours.get(r.bedId)}
                  />
                ))}
              </ul>
              <p class="muted small">
                This is a model of the house, trees and fences you drew. Trees in leaf let about a
                tenth of the sun through; bare trees (November to April) let most of it through.
                Check it against what you see in the yard. Nothing changes until you press “Set this
                bed”.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function BedRow({
  r,
  p,
  month,
  monthHours,
}: {
  r: SunStudyRow;
  p: Project;
  month: number;
  monthHours: number | undefined;
}) {
  const j = r.june;
  const sea = r.season;
  const cur = r.current;
  const same = cur && Math.abs(cur.hours - sea.rounded) < 0.25;
  const diff = cur ? sea.rounded - cur.hours : 0;
  const listed = r.months.filter((m) => (LISTED_MONTHS as readonly number[]).includes(m.month));
  const hover = (on: boolean) => patch({ hover: on ? r.bedId : null });
  return (
    <li
      data-testid="sun-bed"
      data-bed={r.bedId}
      data-hours={sea.rounded}
      data-season={sea.hours.toFixed(2)}
      data-june={j.rounded}
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
    >
      <strong>{r.name}</strong>
      <span data-testid="sun-bed-season">
        Growing-season average (Apr–Sep): about {hoursText(sea.rounded)} of direct sun a day ·{' '}
        <span class={`sun-cls cls-${sea.cls}`}>{LIGHT_LABEL[sea.cls].toLowerCase()}</span>
      </span>
      <span class="small" data-testid="sun-bed-june">
        June (longest days): {hoursText(j.rounded)}
      </span>
      <span class="muted small">
        {listed
          .map((m) => `${MONTH_NAMES[m.month - 1]!.slice(0, 3)} ${hoursText(m.rounded)}`)
          .join(' · ')}
      </span>
      {month !== 6 && monthHours !== undefined && (
        <span class="small" data-testid="sun-bed-month">
          {MONTH_NAMES[month - 1]} (on the slider): {hoursText(roundHalf(monthHours))}
        </span>
      )}
      {cur && (
        <span class="small" data-testid="sun-bed-current">
          {cur.from === 'default'
            ? `Plan now: yard default ${hoursText(cur.hours)}`
            : cur.from === 'study'
              ? `Plan now: ${hoursText(cur.hours)} (from this study)`
              : `You marked ${hoursText(cur.hours)}`}
          {same
            ? '; the study agrees.'
            : `; the study’s season average is ${hoursText(sea.rounded)} (${hoursText(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}).`}
        </span>
      )}
      {!same && (
        <button
          class="small"
          data-testid="sun-use"
          onClick={() => {
            const ok = run(
              [bedSunCommand(p, r.bedId, sea.rounded)],
              `Set ${r.name} to ${sea.rounded} h of sun (sun study, Apr–Sep average)`,
            );
            if (ok) toast(`${r.name}: ${sea.rounded} h of sun. Undo to put it back.`);
          }}
        >
          Set this bed to {sea.rounded} h of sun
        </button>
      )}
    </li>
  );
}

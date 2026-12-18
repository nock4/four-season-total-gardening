/**
 * First run, as pure functions: one bed placed by a tap on the aerial photo (or on a lot
 * drawing when the photo can't load), a 4-question quiz, and the commands that plant it.
 * Everything the flow makes goes through the command layer as one undoable step.
 */
import type { Command, Moisture, Project, SoilTexture, Species, Vec2 } from '@fstg/schemas';
import type { Level } from '@fstg/engine';
import { LIGHT_DEFAULT_HOURS } from './plants';

const MONTH_NAMES =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
import { rectPoly } from './projectFile';

export const FT = 0.3048;
export const SQFT_PER_M2 = 10.7639;

/** Ground the aerial photo covers in the first-run flow: 140 ft a side (a 15 ft bed is a tenth). */
export const AERIAL_SIDE_M = 140 * FT;

/** An axis-aligned box on the plan, metres. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type LotSize = 'small' | 'medium' | 'large';

/** Lot drawings for when the photo can't load. Street along the bottom (y = depth). */
export const LOT_DRAWINGS: Record<
  LotSize,
  {
    label: string;
    wFt: number;
    dFt: number;
    house: { wFt: number; dFt: number; setbackFt: number };
  }
> = {
  small: { label: 'Small', wFt: 40, dFt: 100, house: { wFt: 26, dFt: 30, setbackFt: 25 } },
  medium: { label: 'Medium', wFt: 60, dFt: 120, house: { wFt: 34, dFt: 30, setbackFt: 30 } },
  large: { label: 'Large', wFt: 80, dFt: 150, house: { wFt: 42, dFt: 34, setbackFt: 35 } },
};

/** The lot and house of a drawing, metres. */
export function drawingSite(size: LotSize): { w: number; d: number; house: Box } {
  const L = LOT_DRAWINGS[size];
  const w = L.wFt * FT;
  const d = L.dFt * FT;
  const hw = L.house.wFt * FT;
  const hd = L.house.dFt * FT;
  const y1 = d - L.house.setbackFt * FT;
  const x0 = (w - hw) / 2;
  return { w, d, house: { x0: r2(x0), y0: r2(y1 - hd), x1: r2(x0 + hw), y1: r2(y1) } };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Default bed: 10 x 15 ft (150 sq ft). */
export const BED_W = 15 * FT;
export const BED_D = 10 * FT;
/** Corner drags keep each side between these (4-30 ft). */
export const BED_MIN = 4 * FT;
export const BED_MAX = 30 * FT;
/** Gap kept to the lot line and the house. */
const GAP = 0.3;

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const grow = (b: Box, g: number): Box => ({
  x0: b.x0 - g,
  y0: b.y0 - g,
  x1: b.x1 + g,
  y1: b.y1 + g,
});

/** Move a box inside the lot (with the gap), keeping its size where it fits. */
function clampInto(b: Box, w: number, d: number): Box {
  const bw = Math.min(b.x1 - b.x0, w - 2 * GAP);
  const bd = Math.min(b.y1 - b.y0, d - 2 * GAP);
  const x0 = Math.max(GAP, Math.min(w - GAP - bw, b.x0));
  const y0 = Math.max(GAP, Math.min(d - GAP - bd, b.y0));
  return { x0, y0, x1: x0 + bw, y1: y0 + bd };
}

/**
 * The bed a tap places: 10 x 15 ft centred on the tap, inside the lot, and pushed off the
 * house (to whichever side moves it least and still fits) when the house is known.
 */
export function placeBed(at: Vec2, lot: { w: number; d: number }, house?: Box | null): Box {
  const box = clampInto(
    { x0: at[0] - BED_W / 2, y0: at[1] - BED_D / 2, x1: at[0] + BED_W / 2, y1: at[1] + BED_D / 2 },
    lot.w,
    lot.d,
  );
  return roundBox(house ? offHouse(box, lot, house) : box);
}

function offHouse(box: Box, lot: { w: number; d: number }, house: Box): Box {
  const h = grow(house, GAP);
  if (!overlaps(box, h)) return box;
  const bw = box.x1 - box.x0;
  const bd = box.y1 - box.y0;
  const tries: Box[] = [
    { x0: box.x0, y0: h.y1, x1: box.x1, y1: h.y1 + bd }, // in front (street side)
    { x0: box.x0, y0: h.y0 - bd, x1: box.x1, y1: h.y0 }, // behind
    { x0: h.x0 - bw, y0: box.y0, x1: h.x0, y1: box.y1 }, // left
    { x0: h.x1, y0: box.y0, x1: h.x1 + bw, y1: box.y1 }, // right
  ]
    .map((b) => clampInto(b, lot.w, lot.d))
    .filter((b) => !overlaps(b, h));
  if (!tries.length) return box;
  const dist = (b: Box) => Math.abs(b.x0 - box.x0) + Math.abs(b.y0 - box.y0);
  return tries.sort((a, b) => dist(a) - dist(b))[0]!;
}

export type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Drag one corner to a point; the opposite corner stays. Sides stay 4-30 ft, inside the lot. */
export function dragCorner(b: Box, c: Corner, to: Vec2, lot: { w: number; d: number }): Box {
  const fx = c === 'nw' || c === 'sw' ? b.x1 : b.x0; // fixed x
  const fy = c === 'nw' || c === 'ne' ? b.y1 : b.y0; // fixed y
  const west = c === 'nw' || c === 'sw';
  const north = c === 'nw' || c === 'ne';
  const lim = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const x = west
    ? lim(to[0], Math.max(GAP, fx - BED_MAX), fx - BED_MIN)
    : lim(to[0], fx + BED_MIN, Math.min(lot.w - GAP, fx + BED_MAX));
  const y = north
    ? lim(to[1], Math.max(GAP, fy - BED_MAX), fy - BED_MIN)
    : lim(to[1], fy + BED_MIN, Math.min(lot.d - GAP, fy + BED_MAX));
  return roundBox({
    x0: Math.min(x, fx),
    x1: Math.max(x, fx),
    y0: Math.min(y, fy),
    y1: Math.max(y, fy),
  });
}

/** Move the whole bed by a step, kept inside the lot. */
export function moveBed(b: Box, by: Vec2, lot: { w: number; d: number }): Box {
  return roundBox(
    clampInto(
      { x0: b.x0 + by[0], y0: b.y0 + by[1], x1: b.x1 + by[0], y1: b.y1 + by[1] },
      lot.w,
      lot.d,
    ),
  );
}

const roundBox = (b: Box): Box => ({ x0: r2(b.x0), y0: r2(b.y0), x1: r2(b.x1), y1: r2(b.y1) });

export const boxAreaSqFt = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0) * SQFT_PER_M2;

/** "10 × 15 ft" (short side first), whole feet. */
export function bedDims(b: Box): string {
  const [a, c] = [b.x1 - b.x0, b.y1 - b.y0].map((m) => Math.round(m / FT)).sort((x, y) => x - y);
  return `${a} × ${c} ft`;
}

/** "10 × 15 ft · 150 sq ft" (area to the nearest 10 sq ft). */
export const bedSizeText = (b: Box) =>
  `${bedDims(b)} · ${Math.round(boxAreaSqFt(b) / 10) * 10} sq ft`;

/** A rounded rectangle for the bed outline (corner radius up to 2 ft). */
export function bedPolygon(b: Box): Vec2[] {
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const r = Math.min(2 * FT, w / 4, h / 4);
  if (r < 0.05) return rectPoly(b.x0, b.y0, w, h);
  const out: Vec2[] = [];
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 3; i++) {
      const a = a0 + (i * Math.PI) / 6;
      out.push([r2(cx + r * Math.cos(a)), r2(cy + r * Math.sin(a))]);
    }
  };
  // y runs down the screen; go round clockwise on screen from the top-left corner
  arc(b.x0 + r, b.y0 + r, Math.PI);
  arc(b.x1 - r, b.y0 + r, -Math.PI / 2);
  arc(b.x1 - r, b.y1 - r, 0);
  arc(b.x0 + r, b.y1 - r, Math.PI / 2);
  return out;
}

// ---------- the quiz ----------

export type SunPick = 'full' | 'part' | 'shade' | 'unsure';
export type SoilPick = 'sandy' | 'loam' | 'clay' | 'unknown';
export type StylePick =
  'oudolf-meadow' | 'tidy-neighbour' | 'woodland-edge' | 'edible-bird' | 'rain-wet-prairie';

export interface QuizAnswers {
  sun: SunPick;
  soil: SoilPick;
  style: StylePick;
  work: Level;
}

/** Budget isn't asked: the existing default, changed later in the plan. */
export const DEFAULT_BUDGET: Level = 'medium';

export const sunOf = (s: SunPick): 'full' | 'part' | 'shade' => (s === 'unsure' ? 'part' : s);

export const SOIL_OF: Record<
  SoilPick,
  { texture: SoilTexture; moisture: Moisture; drainage: 'well' | 'moderate' | 'poor' }
> = {
  sandy: { texture: 'sand', moisture: 'dry', drainage: 'well' },
  loam: { texture: 'loam', moisture: 'medium', drainage: 'moderate' },
  clay: { texture: 'clay', moisture: 'medium', drainage: 'poor' },
  unknown: { texture: 'loam', moisture: 'medium', drainage: 'moderate' },
};

/** Style choices: plain names, and a plant whose photo shows the look. */
export const STYLE_CHOICES: {
  id: StylePick;
  label: string;
  blurb: string;
  photo: string;
  /** Which of the plant's photos (0 = first). */
  photoIndex?: number;
  noun: string;
}[] = [
  {
    id: 'oudolf-meadow',
    label: 'Meadow',
    blurb: 'Tall flowers and grasses, a little wild',
    photo: 'new-england-aster',
    photoIndex: 1,
    noun: 'pollinator meadow bed',
  },
  {
    id: 'tidy-neighbour',
    label: 'Neat and tidy',
    blurb: 'Low, tidy clumps with clean edges',
    photo: 'prairie-dropseed',
    photoIndex: 1,
    noun: 'tidy flower bed',
  },
  {
    id: 'woodland-edge',
    label: 'Woodland',
    blurb: 'Ferns and flowers for shade',
    photo: 'cinnamon-fern',
    photoIndex: 1,
    noun: 'woodland bed',
  },
  {
    id: 'edible-bird',
    label: 'Birds and berries',
    blurb: 'Berries and seeds for birds',
    photo: 'american-highbush-cranberry',
    photoIndex: 1,
    noun: 'bird and berry bed',
  },
  {
    id: 'rain-wet-prairie',
    label: 'Rain garden',
    blurb: 'Soaks up rain from a downspout',
    photo: 'blue-flag-iris',
    photoIndex: 1,
    noun: 'rain garden',
  },
];

/**
 * The styles offered for a spot, best fit first: rain garden only on clay, woodland first in
 * shade. "No preference" takes the first one.
 */
export function styleChoicesFor(
  sun: 'full' | 'part' | 'shade',
  soil: SoilPick,
): (typeof STYLE_CHOICES)[number][] {
  const list = STYLE_CHOICES.filter((s) => s.id !== 'rain-wet-prairie' || soil === 'clay');
  return sun === 'shade'
    ? [...list].sort((a, b) => Number(b.id === 'woodland-edge') - Number(a.id === 'woodland-edge'))
    : list;
}

export const WORK_LABEL: Record<Level, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** What each upkeep level means, in a few words. */
export const WORK_HINT: Record<Level, string> = {
  low: 'A spring cut-back and some weeding',
  medium: 'An hour or two a month in summer',
  high: 'Regular tending through the season',
};

/** Site defaults, the bed and the planting: one undoable step. */
export function firstRunCommands(bed: Box, a: QuizAnswers, bedId = 'bed-1'): Command[] {
  const soil = SOIL_OF[a.soil];
  return [
    {
      type: 'setSiteFact',
      fact: 'defaults',
      value: {
        sunHours: LIGHT_DEFAULT_HOURS[sunOf(a.sun)],
        texture: soil.texture,
        drainage: soil.drainage,
        moisture: soil.moisture,
      },
    },
    { type: 'addBed', bed: { id: bedId, label: 'Garden bed', polygon: bedPolygon(bed) } },
    { type: 'applyStyle', styleId: a.style, beds: [bedId], upkeep: a.work, budget: DEFAULT_BUDGET },
  ];
}

/** The drawing's house as a site command (no paving: the owner adds it if they want). */
export function drawingHouseCommand(size: LotSize): Command {
  const h = drawingSite(size).house;
  const doorX = r2((h.x0 + h.x1) / 2);
  return {
    type: 'setSiteFact',
    fact: 'house',
    value: {
      footprint: rectPoly(h.x0, h.y0, r2(h.x1 - h.x0), r2(h.y1 - h.y0)),
      doors: [{ id: 'front-door', at: [doorX, h.y1], width: 0.9 }],
      windows: [],
    },
  };
}

// ---------- the summary ----------

const SUN_WORD = { full: 'sunny', part: 'part-sun', shade: 'shady' } as const;

/** "April to October" from per-month bloom counts (Jan..Dec); null when nothing blooms. */
export function bloomSpan(bloom: readonly number[]): string | null {
  const on = bloom.map((n, i) => (n > 0 ? i : -1)).filter((i) => i >= 0);
  if (!on.length) return null;
  const first = MONTH_NAMES[on[0]!]!;
  const last = MONTH_NAMES[on[on.length - 1]!]!;
  return first === last ? `in ${first}` : `${first} to ${last}`;
}

/** One line about the plan, e.g. "A sunny pollinator meadow bed that blooms April to October". */
export function summaryLine(o: {
  sun: 'full' | 'part' | 'shade';
  styleId: string;
  bloom: readonly number[];
}): string {
  const noun = STYLE_CHOICES.find((s) => s.id === o.styleId)?.noun ?? 'native garden bed';
  const span = bloomSpan(o.bloom);
  const head = `A ${SUN_WORD[o.sun]} ${noun}`;
  return span ? `${head} that blooms ${span}` : head;
}

/** The plants with the most of them, most first. */
export function mainPlants(
  quantities: Record<string, number>,
  byId: ReadonlyMap<string, Species>,
  n = 5,
): { species: Species; count: number }[] {
  return Object.entries(quantities)
    .filter(([id, c]) => c > 0 && byId.has(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([id, count]) => ({ species: byId.get(id)!, count }));
}

/**
 * The most numerous plants, shown flowers first (longest bloom first, so the most
 * colourful leads), then shrubs, ferns and the rest, with grasses and sedges last. Within a
 * group, the most numerous first.
 */
export function showcasePlants(
  quantities: Record<string, number>,
  byId: ReadonlyMap<string, Species>,
  n = 5,
): { species: Species; count: number }[] {
  const rank = (sp: Species) =>
    sp.form.kind === 'flower' || sp.form.kind === 'bulb'
      ? 0
      : sp.form.kind === 'grass' || sp.form.kind === 'sedge'
        ? 2
        : 1;
  const months = (sp: Species) => sp.bloom?.months?.length ?? 0;
  return mainPlants(quantities, byId, n).sort(
    (a, b) =>
      rank(a.species) - rank(b.species) ||
      (rank(a.species) === 0 ? months(b.species) - months(a.species) : 0) ||
      b.count - a.count ||
      a.species.id.localeCompare(b.species.id),
  );
}

/** Area of a polygon, square metres. */
function polyArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]!;
    const [x1, y1] = poly[(i + 1) % poly.length]!;
    s += x0 * y1 - x1 * y0;
  }
  return Math.abs(s) / 2;
}

/** "10 × 15 ft bed · 150 sq ft" for one bed; "3 beds · 420 sq ft" for more. */
export function bedsLine(beds: readonly { polygon: readonly Vec2[] }[]): string | null {
  if (!beds.length) return null;
  const sq =
    Math.round((beds.reduce((a, b) => a + polyArea(b.polygon), 0) * SQFT_PER_M2) / 10) * 10;
  if (beds.length > 1) return `${beds.length} beds · ${sq} sq ft`;
  const xs = beds[0]!.polygon.map((p) => p[0]);
  const ys = beds[0]!.polygon.map((p) => p[1]);
  const box = {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
  return `${bedDims(box)} bed · ${sq} sq ft`;
}

/** "$300–$600" style, to the nearest $10. */
export function costRange(lo: number, hi: number): string {
  const f = (v: number) => `$${(Math.round(v / 10) * 10).toLocaleString('en-US')}`;
  return `${f(lo)}–${f(hi)}`;
}

// ---------- the calm editor ----------

export const BEGINNER_KEY = 'fstg.beginner';
export const TOUR_KEY = 'fstg.tourDone';

/** Tools hidden while the calmer editor is on (still there behind "Show all tools"). */
export const ADVANCED_TOOLS = ['matrix', 'scatter', 'object'] as const;

export function visibleTools<T extends { id: string }>(
  tools: readonly T[],
  beginner: boolean,
): T[] {
  return beginner
    ? tools.filter((t) => !(ADVANCED_TOOLS as readonly string[]).includes(t.id))
    : [...tools];
}

export function isBeginner(): boolean {
  try {
    return globalThis.localStorage?.getItem(BEGINNER_KEY) === '1';
  } catch {
    return false;
  }
}
export function setBeginner(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(BEGINNER_KEY, on ? '1' : '0');
  } catch {
    /* private mode: the editor just shows everything */
  }
}

/** A friendly file name for "Save a copy": "my-garden-2026-12-18.fstg.json". */
export function copyFileName(name: string, now = new Date()): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'my-garden';
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `${slug}-${d}.fstg.json`;
}

export type { Project };

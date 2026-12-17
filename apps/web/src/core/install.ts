/**
 * Install sheet logic: plant list with costs and bloom months, per-bed planting steps
 * (drifts, ground layer, dotted plants) and stake-out offsets. Every bed is measured from
 * one corner (a house corner when the house is near, otherwise a lot corner) so you never
 * switch reference halfway through a bed.
 */
import type { Project, Species, Totals, Vec2 } from '@fstg/schemas';
import {
  area,
  intersection,
  minRotatedRect,
  pointOnSurface,
  shapeOf,
  type Computed,
} from '@fstg/engine';
import { bounds } from './geo';
import type { KeyEntry } from './key';
import { fmtFtIn, type UnitSystem } from './units';

export interface Reference {
  id: string;
  name: string;
  at: Vec2;
  house: boolean;
}

/** Corners you can measure from: the house corners first, then the lot corners. */
export function references(p: Project): Reference[] {
  const out: Reference[] = [];
  const corner = (poly: Vec2[], what: 'house' | 'lot') => {
    const b = bounds(poly);
    const pick = (cx: number, cy: number, name: string) => {
      // the real vertex nearest to that bounding-box corner
      let best = poly[0]!;
      let bd = Infinity;
      for (const v of poly) {
        const d = Math.hypot(v[0] - cx, v[1] - cy);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
      out.push({
        id: `${what}-${name}`,
        name: `${name} ${what} corner`,
        at: best,
        house: what === 'house',
      });
    };
    pick(b.x, b.y, 'NW');
    pick(b.x + b.w, b.y, 'NE');
    pick(b.x + b.w, b.y + b.h, 'SE');
    pick(b.x, b.y + b.h, 'SW');
  };
  if (p.site.house) corner(p.site.house.footprint, 'house');
  corner(p.site.lot, 'lot');
  return out;
}

/** The corner to measure a whole area from: a house corner unless the house is far off. */
export function referenceFor(refs: Reference[], at: Vec2): Reference | undefined {
  let best: Reference | undefined;
  let bd = Infinity;
  for (const r of refs) {
    // the house is the easiest thing to measure from; lot corners need the survey pins
    const d = Math.hypot(at[0] - r.at[0], at[1] - r.at[1]) * (r.house ? 0.6 : 1);
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}

export interface StakeRow {
  item: string;
  /** Key number of the plant, when the row is a planting. */
  n?: number | undefined;
  /** Plants in this drift. */
  plants?: number | undefined;
  /** Rough drift size [length, width] in metres (its smallest enclosing rectangle). */
  size?: [number, number] | undefined;
  point: string;
  ref: string;
  east: number;
  south: number;
  at: Vec2;
}

/** Offsets in plain words: "12 ft 3 in east, 4 ft south". */
export function offsetText(r: Pick<StakeRow, 'east' | 'south'>, units: UnitSystem): string {
  const ew = r.east >= 0 ? 'east' : 'west';
  const ns = r.south >= 0 ? 'south' : 'north';
  return `${fmtFtIn(Math.abs(r.east), units)} ${ew}, ${fmtFtIn(Math.abs(r.south), units)} ${ns}`;
}

export interface BedPlan {
  id: string;
  name: string;
  ref: Reference | undefined;
  stakes: StakeRow[];
  /** Plain steps: ground layer and dotted plants. */
  steps: string[];
}

const centreOf = (poly: Vec2[]): Vec2 => pointOnSurface(shapeOf(poly));

/** Per-bed install plan: stake rows plus the matrix and scatter steps. */
export function installPlan(
  p: Project,
  c: Computed,
  key: KeyEntry[],
  units: UnitSystem,
  objName: (t: string) => string,
): BedPlan[] {
  const refs = references(p);
  const keyOf = new Map(key.map((e) => [e.id, e]));
  const name = (sid: string) => keyOf.get(sid)?.name ?? sid;
  const num = (sid: string) => keyOf.get(sid)?.n;
  const mk = (ref: Reference | undefined, row: Omit<StakeRow, 'ref' | 'east' | 'south'>) =>
    ({
      ...row,
      ref: ref?.name ?? '',
      east: ref ? row.at[0] - ref.at[0] : row.at[0],
      south: ref ? row.at[1] - ref.at[1] : row.at[1],
    }) as StakeRow;
  const inBed = (bedId: string, id: string) => id.startsWith(`${bedId}.`);
  const out: BedPlan[] = [];
  const bedShapes = p.planting.beds.map((b) => ({ b, s: shapeOf(b.polygon) }));
  const bedOfPoint = (at: Vec2) =>
    bedShapes.find(({ s }) => area(intersection(s, shapeOf(square(at, 0.05)))) > 0)?.b.id;
  const claimed = new Set<string>();
  for (const b of p.planting.beds) {
    const label = b.label ?? b.id;
    const ref = referenceFor(refs, centreOf(b.polygon));
    const stakes: StakeRow[] = [];
    b.polygon.forEach((v, i) =>
      stakes.push(mk(ref, { item: label, point: `corner ${i + 1}`, at: v })),
    );
    const mine = <T extends { id: string }>(xs: T[], at: (x: T) => Vec2) =>
      xs.filter((x) => {
        const ok = !claimed.has(x.id) && (inBed(b.id, x.id) || bedOfPoint(at(x)) === b.id);
        if (ok) claimed.add(x.id);
        return ok;
      });
    for (const w of mine(p.planting.woody, (w) => w.at))
      stakes.push(
        mk(ref, { item: name(w.speciesId), n: num(w.speciesId), point: 'trunk', at: w.at }),
      );
    for (const d of mine(p.planting.drifts, (d) => centreOf(d.polygon)))
      stakes.push(
        mk(ref, {
          item: name(d.speciesId),
          n: num(d.speciesId),
          plants: d.count,
          size: minRotatedRect(shapeOf(d.polygon)),
          point: 'drift centre',
          at: centreOf(d.polygon),
        }),
      );
    for (const x of mine(p.planting.plants, (x) => x.at))
      stakes.push(
        mk(ref, { item: name(x.speciesId), n: num(x.speciesId), point: 'plant', at: x.at }),
      );
    const steps: string[] = [];
    if (stakes.some((s) => s.plants))
      steps.push(
        'Mark each drift outline with flour or a hose around its centre (shapes are on the plan), then plant it at the spacing in the plant list.',
      );
    for (const m of c.matrix.filter((m) => inBed(b.id, m.id) || claimOnce(claimed, m.id))) {
      if (m.count <= 0) continue;
      const e = keyOf.get(m.speciesId);
      const sp = Math.sqrt(1 / m.density);
      steps.push(
        `Fill the rest of ${label} with #${e?.n ?? '?'} ${name(m.speciesId)}, plugs ${fmtFtIn(sp, units)} apart (about ${m.count.toLocaleString('en-US')} plants).`,
      );
    }
    for (const s of mine(p.planting.scatter, (s) => s.points[0] ?? [0, 0])) {
      const e = keyOf.get(s.speciesId);
      const gap = typicalGap(s.points);
      const apart = gap ? `, spots about ${fmtFtIn(gap, units)} apart` : '';
      steps.push(
        e?.bulb
          ? `Dot ${s.points.length} clusters of 3 #${e.n} ${name(s.speciesId)} through ${label}${apart}, in the ground layer, never inside a drift. In each cluster set the 3 bulbs about ${fmtFtIn(0.1, units)} apart (${s.points.length * 3} bulbs).`
          : `Dot ${s.points.length} single #${e?.n ?? '?'} ${name(s.speciesId)} through ${label}${apart}, in the ground layer, never inside a drift.`,
      );
    }
    out.push({ id: b.id, name: label, ref, stakes, steps });
  }
  // things outside every bed
  const loose: StakeRow[] = [];
  for (const w of p.planting.woody.filter((x) => !claimed.has(x.id))) {
    loose.push(
      mk(referenceFor(refs, w.at), {
        item: name(w.speciesId),
        n: num(w.speciesId),
        point: 'trunk',
        at: w.at,
      }),
    );
  }
  for (const d of p.planting.drifts.filter((x) => !claimed.has(x.id))) {
    const at = centreOf(d.polygon);
    loose.push(
      mk(referenceFor(refs, at), {
        item: name(d.speciesId),
        n: num(d.speciesId),
        plants: d.count,
        size: minRotatedRect(shapeOf(d.polygon)),
        point: 'drift centre',
        at,
      }),
    );
  }
  for (const o of p.objects)
    loose.push(
      mk(referenceFor(refs, o.at), { item: objName(o.typeId), point: 'centre', at: o.at }),
    );
  if (loose.length)
    out.push({ id: '', name: 'Outside the beds', ref: undefined, stakes: loose, steps: [] });
  return out;
}

/** Median distance from each spot to its nearest neighbour (0 when fewer than 2 spots). */
export function typicalGap(pts: readonly Vec2[]): number {
  if (pts.length < 2) return 0;
  const d = pts
    .map((a, i) =>
      Math.min(...pts.map((b, j) => (i === j ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1])))),
    )
    .sort((x, y) => x - y);
  return d[Math.floor(d.length / 2)]!;
}

/**
 * A standard drawing scale that fits a plan (w × h metres) on a Letter page with 12 mm
 * margins, leaving room for the title: "1 in = 8 ft" or "1:100". w and h are the printed
 * size in inches.
 */
export function printScale(
  wM: number,
  hM: number,
  units: UnitSystem,
): { label: string; w: number; h: number } {
  const maxW = 7.4;
  const maxH = 8.4;
  if (units === 'm') {
    for (const n of [50, 100, 125, 200, 250, 500, 1000, 2000]) {
      const w = (wM * 39.37) / n;
      const h = (hM * 39.37) / n;
      if (w <= maxW && h <= maxH) return { label: `1:${n}`, w: +w.toFixed(3), h: +h.toFixed(3) };
    }
  }
  const wF = wM / 0.3048;
  const hF = hM / 0.3048;
  for (const f of [2, 4, 5, 8, 10, 16, 20, 30, 40, 50, 60, 80, 100, 200]) {
    const w = wF / f;
    const h = hF / f;
    if (units !== 'm' && w <= maxW && h <= maxH)
      return { label: `1 in = ${f} ft`, w: +w.toFixed(3), h: +h.toFixed(3) };
  }
  // enormous lots: fit to the page and say so
  const s = Math.max(wF / maxW, hF / maxH);
  return { label: `about 1 in = ${Math.round(s)} ft`, w: wF / s, h: hF / s };
}

/** "about 9 ft × 3 ft" */
export function sizeText(size: [number, number] | undefined, units: UnitSystem): string {
  if (!size || !size[0]) return '';
  const r = (m: number) => (units === 'm' ? m : Math.max(1, Math.round(m / 0.3048)) * 0.3048);
  return `${fmtFtIn(r(size[0]), units)} × ${fmtFtIn(r(size[1]), units)}`;
}

function claimOnce(claimed: Set<string>, id: string): boolean {
  // matrix fills without a bed prefix are listed once, under the first bed
  if (claimed.has(id) || id.includes('.')) return false;
  claimed.add(id);
  return true;
}

const square = (c: Vec2, r: number): Vec2[] => [
  [c[0] - r, c[1] - r],
  [c[0] + r, c[1] - r],
  [c[0] + r, c[1] + r],
  [c[0] - r, c[1] + r],
];

/** Kept for callers that want a flat list: every stake row, bed by bed. */
export function stakeOut(
  p: Project,
  c: Computed,
  key: KeyEntry[],
  units: UnitSystem,
  objName: (t: string) => string,
): StakeRow[] {
  return installPlan(p, c, key, units, objName).flatMap((b) => b.stakes);
}

export interface ListRow {
  key: number;
  id: string;
  name: string;
  latin: string;
  layer: KeyEntry['layer'];
  /** Plants (or bulb spots) on the plan. */
  count: number;
  /** Plants to buy (bulbs planted in threes count three each). */
  buy: number;
  bulb: boolean;
  per: string;
  low: number;
  high: number;
  months: number[];
  colour: string;
  edge: string;
  /** Flower colour, for the legend. */
  bloomColour: string;
  /** Planting distance in metres (the matrix uses its plug spacing). */
  spacing: number;
  height: number;
  /** True when size facts are still estimates. */
  estimate: boolean;
}

/** Plant list in plan-key order, with a row for every plant, ground layer included. */
export function plantList(
  p: Project,
  t: Totals,
  c: Computed,
  species: Map<string, Species>,
  key: KeyEntry[],
): ListRow[] {
  return key
    .filter((e) => (t.quantities[e.id] ?? 0) > 0)
    .map((e) => {
      const s = species.get(e.id)!;
      const m = c.matrix.find((x) => x.speciesId === e.id);
      const spacing = e.layer === 'matrix' && m ? Math.sqrt(1 / m.density) : s.size.spacing;
      return {
        key: e.n,
        id: e.id,
        name: s.commonName,
        latin: s.scientificName,
        layer: e.layer,
        count: e.count,
        buy: e.buy,
        bulb: e.bulb,
        per: s.cost.per,
        low: e.buy * s.cost.low,
        high: e.buy * s.cost.high,
        months: s.bloom.months,
        colour: e.colour,
        edge: e.edge,
        bloomColour: s.bloom.colour,
        spacing,
        height: s.size.height,
        estimate: s.size.src === 'estimate' || s.bloom.src === 'estimate',
      };
    });
}

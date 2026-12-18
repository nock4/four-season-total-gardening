/**
 * Style generator: turns a region style + the conditions in each bed into ordinary
 * planting commands (placePlant, drawDrift, fillMatrix, scatter). `applyStyle` with `beds`
 * runs these through the executor, so the result is editable and undoes exactly.
 *
 * Layout follows the Oudolf plan idea: a continuous matrix of fine grass or sedge covers
 * the bed, and long, tapered drifts of one species each float in it in small groups. In a
 * group each drift is laid half over its neighbour and trimmed by it, so the two share a
 * curved edge (they interlock) rather than standing as parallel stripes. Emergents and
 * bulbs are dotted through the matrix.
 */
import type { Command, Project, Starter, Style, Vec2 } from '@fstg/schemas';
import {
  area,
  bbox,
  buffer,
  contains,
  difference,
  disk,
  distanceToLine,
  distanceToShape,
  intersection,
  isSimple,
  minRotatedRect,
  outerRings,
  pointOnSurface,
  shapeOf,
  union,
  bufferLine,
  type Shape,
} from './geom';
import { conditionsAt, fitsHere, wireLimit, type SiteConditions } from './check';
import { siteRegion } from './compute';
import { K } from './constants';
import { objectFootprint } from './objects';
import { createRng, hashString, type Rng } from './rng';
import type { EngineContext, SpeciesTraits } from './traits';

export type Level = 'low' | 'medium' | 'high';
export interface StyleOptions {
  /** How much care the gardener wants to give: fewer species and bigger drifts when low. */
  upkeep?: Level | undefined;
  /** Spend: fewer shrubs and scattered extras when low. */
  budget?: Level | undefined;
  /** Tallest plant allowed (metres, tallest in flower). */
  maxHeight?: number | undefined;
  /**
   * Weight salt tolerance (near a salted road). Defaults to the site's `roadSalt`. Plants
   * with a sourced high/medium tolerance rank up, ones known to have low tolerance rank down.
   */
  salt?: boolean | undefined;
  /** Leave out plants whose salt tolerance is sourced as low (curb strips). */
  avoidLowSalt?: boolean | undefined;
  /** Rank drought-tolerant plants up. */
  drought?: boolean | undefined;
  /** Leave out plants the data flags as toxic. */
  avoidToxic?: boolean | undefined;
  /** Soil must fit too (starter plans never borrow off-soil plants). */
  strictSoil?: boolean | undefined;
  /** Let drifts shrink to fit small or narrow beds (down to the minimum drift width). */
  compact?: boolean | undefined;
  /**
   * Prefer plants made for exactly this bed's moisture (a rain garden's wet basin gets the
   * wet-ground plants, its edge the average-ground ones).
   */
  matchMoisture?: boolean | undefined;
  /**
   * Layer the beds by height (starter plans): low plants along the edge, taller toward
   * the middle of an island bed or the wall of a foundation bed, plants repeated in drifts.
   */
  layered?: boolean | undefined;
  /**
   * Plant the matrix at the species' own spacing, but no wider than this (metres) instead
   * of the 12 in plug-meadow density. Starter plans use 18 in.
   */
  matrixSpacingCap?: number | undefined;
  /**
   * Keep drifts this far (metres) back from gravel and stone things placed in the bed
   * (curb-strip step-outs), so the gravel edge reads clean. Starter plans use 8 in.
   */
  pathClear?: number | undefined;
}

/** How far starter drifts stay back from step-out gravel in a bed (8 in). */
export const STARTER_PATH_CLEAR = 0.2032;

/** Widest matrix spacing a starter plan uses (18 in); closer when the species says so. */
export const STARTER_MATRIX_SPACING = 0.4572;

/** Multiplier for salt tolerance when the site is near a salted road. */
export function saltWeight(s: SpeciesTraits): number {
  return s.salt === 'high' ? 1.8 : s.salt === 'medium' ? 1.4 : s.salt === 'low' ? 0.3 : 1;
}

/** Hard filter from the options: height cap, toxic flags, known-low salt tolerance. */
export function allowedBy(opts: StyleOptions, s: SpeciesTraits): boolean {
  if (opts.maxHeight !== undefined && s.maxHeight > opts.maxHeight + 1e-6) return false;
  if (opts.avoidToxic && s.toxic === true) return false;
  if (opts.avoidLowSalt && s.salt === 'low') return false;
  return true;
}

/** Ranking multiplier from the options (salt, drought). */
export function optionWeight(opts: StyleOptions, s: SpeciesTraits): number {
  let w = 1;
  if (opts.salt) w *= saltWeight(s);
  if (opts.drought) w *= s.drought === 'high' ? 1.5 : s.drought === 'low' ? 0.5 : 1;
  return w;
}

/** A starter plan as a style, so the same generator plants it. */
export function styleFromStarter(st: Starter): Style {
  return {
    schema: 'fstg.style',
    version: 1,
    id: `starter.${st.id}`,
    name: st.name,
    promise: st.summary,
    eligible: { light: st.suits.light, moisture: st.suits.moisture, textures: st.suits.textures },
    fractions: { ...st.layout.fractions, basis: 'bed-area' },
    matrixSpecies: st.layout.matrixSpecies,
    pools: st.layout.pools,
    scatterSpecies: st.layout.scatterSpecies,
    drifts: {
      minPlants: 6,
      maxPlants: 30,
      rowSpacing: 1.8,
      rowWidth: 1.2,
      shape: st.layout.shape,
    },
    pathWidth: 0.9,
    maintenance: 'low',
    keyPlants: [],
    exclusions: [],
  };
}

/** Options a starter plan plants with (the site's road-salt toggle still applies). */
export function starterOptions(
  p: Project,
  st: Starter,
  over: {
    maxHeight?: number | undefined;
    upkeep?: Level | undefined;
    budget?: Level | undefined;
  } = {},
): StyleOptions {
  const cap = over.maxHeight ?? st.maxHeight;
  return {
    upkeep: over.upkeep,
    budget: over.budget,
    ...(cap !== undefined ? { maxHeight: cap } : {}),
    salt: !!st.salt || !!p.site.defaults.roadSalt,
    avoidLowSalt: !!st.salt,
    drought: !!st.drought,
    avoidToxic: !!st.avoidToxic,
    strictSoil: true,
    compact: true,
    matchMoisture: true,
    layered: true,
    matrixSpacingCap: STARTER_MATRIX_SPACING,
    pathClear: STARTER_PATH_CLEAR,
  };
}

/**
 * Natives in the list that suit a bed for a starter plan: light, water and soil fit, under
 * the height cap and past the hazard and salt filters. Used for the "too few" check.
 */
export function starterFits(
  p: Project,
  ctx: EngineContext,
  st: Starter,
  bedId: string,
  maxHeight?: number,
): string[] {
  const usable = plantableArea(p, ctx, bedId);
  if (area(usable) < 0.01) return [];
  const cond = conditionsAt(p, pointOnSurface(usable));
  const opts = starterOptions(p, st, { maxHeight });
  return Object.values(ctx.species)
    .filter(
      (s) =>
        s.regionNative &&
        (s.unit === 'plug' || s.unit === 'bulb' || s.unit === 'shrub') &&
        fitsHere(s, cond) &&
        soilOk(s, cond) &&
        allowedBy(opts, s),
    )
    .map((s) => s.id)
    .sort();
}

/** Prefix used for ids of generated items, so restyling a bed can replace them. */
export const genPrefix = (bedId: string) => `${bedId}.`;

/**
 * Plug meadows: the matrix goes in at about one plug per square foot (12 in apart), denser
 * than the plant's mature spacing, so the ground closes over in the second season.
 */
export const PLUG_MEADOW_DENSITY = 1 / (0.3048 * 0.3048);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt3 = (p: Vec2): Vec2 => [r3(p[0]), r3(p[1])];

export const soilOk = (s: SpeciesTraits, c: SiteConditions) =>
  !c.texture || !s.textures || s.textures.includes(c.texture);

interface Pick {
  id: string;
  weight: number;
}

function weightedPick(rng: Rng, items: Pick[], avoid: Set<string>): string | null {
  const pool = items.filter((x) => !avoid.has(x.id));
  const use = pool.length ? pool : items;
  if (!use.length) return null;
  const total = use.reduce((a, b) => a + b.weight, 0);
  let t = rng.next() * total;
  for (const x of use) {
    t -= x.weight;
    if (t <= 0) return x.id;
  }
  return use[use.length - 1]!.id;
}

/** Ground in a bed that can take new plants. */
export function plantableArea(p: Project, ctx: EngineContext, bedId: string): Shape {
  const bed = p.planting.beds.find((b) => b.id === bedId);
  if (!bed) return [];
  const prefix = genPrefix(bedId);
  const hard = union([
    shapeOf(p.site.house?.footprint),
    ...p.site.hardscape.map((h) => shapeOf(h.polygon)),
    ...p.planting.paths.map((path) =>
      bufferLine(path.line, (path.width || K.DEFAULT_PATH_WIDTH) / 2),
    ),
    ...p.objects
      .filter((o) => ctx.objects?.[o.typeId]?.blocksPlanting !== false)
      .map((o) => shapeOf(objectFootprint(o, ctx.objects?.[o.typeId]))),
    ...p.site.existingTrees.filter((t) => !t.remove).map((t) => disk(t.at, K.TRUNK_RADIUS * 2)),
    // hand-drawn drifts and woody plants already in the bed stay; plant around them
    ...p.planting.drifts.filter((d) => !d.id.startsWith(prefix)).map((d) => shapeOf(d.polygon)),
    ...p.planting.woody
      .filter((w) => !w.id.startsWith(prefix))
      .map((w) => disk(w.at, (ctx.species[w.speciesId]?.spread ?? 1) / 2)),
  ]);
  return difference(intersection(shapeOf(bed.polygon), siteRegion(p)), hard);
}

/** Can a drift with this outline pass the engine's width checks? */
function wideEnough(g: Shape): boolean {
  const core = buffer(g, -K.HALF_MIN_WIDTH);
  if (!core.length || area(core) === 0) return false;
  const a = area(g);
  return a > 0 && area(buffer(core, K.HALF_MIN_WIDTH)) / a >= K.THIN_SHARE + 0.05;
}

function sightOk(p: Project, s: SpeciesTraits, g: Shape): boolean {
  return p.site.sightZones.every(
    (z) => s.maxHeight <= z.maxHeight || area(intersection(g, shapeOf(z.polygon))) <= K.SIGHT_TOL,
  );
}

/** Principal axis angle of a polygon (radians), from its vertex spread. */
function axisAngle(poly: readonly Vec2[]): number {
  const n = poly.length || 1;
  const cx = poly.reduce((a, q) => a + q[0], 0) / n;
  const cy = poly.reduce((a, q) => a + q[1], 0) / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const q of poly) {
    sxx += (q[0] - cx) ** 2;
    syy += (q[1] - cy) ** 2;
    sxy += (q[0] - cx) * (q[1] - cy);
  }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy);
}

/**
 * A drift outline: a long leaf with one blunt and one tapered end, gently bowed, with
 * slightly wavy sides. `w` is the widest point; the area is about 0.85 * l * w.
 */
export function leafShape(c: Vec2, ang: number, l: number, w: number, rng: Rng): Vec2[] {
  const skew = 0.65 + rng.next() * 0.7; // where the widest point sits along the length
  const bow = (rng.next() - 0.5) * 0.12 * l;
  const ph1 = rng.next() * 6.28;
  const ph2 = rng.next() * 6.28;
  const f1 = 1.5 + rng.next() * 1.5;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const N = 16;
  const side = (sign: number, ph: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const prof = Math.pow(Math.sin(Math.PI * Math.pow(t, skew)), 0.36);
      const wob = 1 + 0.1 * Math.sin(2 * Math.PI * f1 * t + ph);
      const u = (t - 0.5) * l;
      const v = sign * (w / 2) * prof * wob + bow * (1 - 4 * (t - 0.5) ** 2);
      out.push([c[0] + u * cos - v * sin, c[1] + u * sin + v * cos]);
    }
    return out;
  };
  const a = side(1, ph1);
  const b = side(-1, ph2).reverse();
  // drop the duplicated tips
  return [...a, ...b.slice(1, -1)].map(pt3);
}

/** Hook for layered plans: how deep a spot sits, and each plant's height rank (0-1). */
interface LayerHook {
  depthAt: (q: Vec2) => number;
  rank: Map<string, number>;
  must: Set<string>;
  /** The edging runs already laid, which inner drifts may lean against. */
  edgeRuns: Shape;
}

interface PlannedDrift {
  n: number;
  speciesId: string;
  ring: Vec2[];
}

/** Lay out the drifts of one bed. Deterministic for the rng. */
function planDrifts(
  p: Project,
  ctx: EngineContext,
  style: Style,
  open: Shape,
  bedPoly: Vec2[],
  pool: Pick[],
  rng: Rng,
  upkeep: Level,
  must: string[] = [],
  planCount: Map<string, number> = new Map(),
  compact = false,
  layer?: LayerHook,
): PlannedDrift[] {
  const out: PlannedDrift[] = [];
  if (!pool.length || !open.length) return out;
  const shape = style.drifts.shape;
  const openArea = area(open);
  const share = layer ? 0.55 : shape === 'ribbons' ? 0.42 : Math.min(0.6, style.fractions.drifts);
  const [bedLong, bedShort] = minRotatedRect(shapeOf(bedPoly));
  const narrow = bedShort < 4.5;
  const target = openArea * share;
  // aspect (length : width) and flow relative to the bed's long axis
  const [aMin, aMax] = shape === 'ribbons' ? [2.2, 4.6] : shape === 'bands' ? [2.1, 3] : [1.9, 2.5];
  const bedAng = axisAngle(bedPoly);
  const flowSign = rng.next() < 0.5 ? -1 : 1;
  const flow =
    bedAng +
    flowSign *
      (shape === 'ribbons'
        ? narrow
          ? 0.15 + rng.next() * 0.25
          : 0.45 + rng.next() * 0.35
        : shape === 'bands'
          ? 0.25 + rng.next() * 0.25
          : rng.next() * 1.5);
  // drift size: 13-27 plants (18-29 for low upkeep), smaller in small beds so even a
  // small bed holds three or four interlocking drifts
  const meanSp2 = pool.reduce((a, x) => a + ctx.species[x.id]!.spacing ** 2, 0) / pool.length;
  const fitT = (openArea * share) / (4 * meanSp2);
  const maxT = Math.max(10, Math.min(upkeep === 'low' ? 29 : 27, fitT));
  const minT = Math.max(8, Math.min(upkeep === 'low' ? 18 : 13, maxT - 4));
  // layered plans use smaller drifts, so each plant repeats in two or three drifts
  // (bigger beds get bigger drifts, so a big meadow isn't cut into dozens of scraps)
  const big = Math.max(1, Math.min(1.8, Math.sqrt(openArea / 45)));
  const lMaxT = Math.max(9, Math.min((upkeep === 'low' ? 16 : 13) * big, 27, fitT));
  const lMinT = Math.min(7 * big, lMaxT - 2);
  const [bx0, by0, bx1, by1] = bbox(outerRings(open).flat());
  interface Placed {
    c: Vec2;
    ang: number;
    l: number;
    w: number;
    sid: string;
    g: Shape;
    group: number;
  }
  const placed: Placed[] = [];
  let all: Shape = [];
  let placedArea = 0;
  let group = 0;
  const groupOf = () =>
    shape === 'ribbons' ? 2 + Math.floor(rng.next() * 3) : 3 + Math.floor(rng.next() * 3);
  let groupSize = groupOf();
  let inGroup = 0;
  let fails = 0;
  // small meadow beds read best as one interlocking pair in the matrix, not a crowd
  const maxDrifts = shape === 'ribbons' ? (openArea < 8 ? 1 : openArea < 30 ? 2 : 999) : 999;
  for (
    let tries = 0;
    placedArea < target && out.length < maxDrifts && tries < (layer ? 420 : 260);
    tries++
  ) {
    const newGroup = inGroup === 0 || inGroup >= groupSize || fails > 14;
    if (newGroup && inGroup > 0) {
      group++;
      inGroup = 0;
      fails = 0;
      groupSize = groupOf();
    }
    const mates = placed.filter((d) => d.group === group);
    const anchor = mates.length ? mates[Math.floor(rng.next() * mates.length)]! : undefined;
    const avoid = new Set(mates.map((d) => d.sid));
    // make sure season-fillers appear, and spread the palette across beds
    const fresh = (id: string) => !avoid.has(id) && !placed.some((d) => d.sid === id);
    const pending = [
      ...must.filter((id) => fresh(id) && !planCount.get(id)),
      ...pool
        .map((x) => x.id)
        .filter((id) => fresh(id) && !planCount.get(id))
        .sort((a, b) => a.localeCompare(b)),
    ];
    // layered plans pick the spot first and then the plant that suits its depth
    let sid: string | null = layer
      ? null
      : pending.length && rng.next() < 0.75
        ? pending[0]!
        : weightedPick(rng, pool, avoid);
    if (!layer && !sid) break;
    const T = layer ? lMinT + rng.next() * (lMaxT - lMinT) : minT + rng.next() * (maxT - minT);
    const aspect = aMin + rng.next() * (aMax - aMin);
    // small beds (compact): drifts may narrow to just over the minimum drift width
    const wMin = compact
      ? Math.max(2 * K.HALF_MIN_WIDTH + 0.08, Math.min(1.3, bedShort * 0.6))
      : 1.3;
    const sizeFor = (spacing: number) => {
      const A = T * spacing * spacing;
      const w = Math.max(wMin, Math.min(Math.sqrt(A / (0.85 * aspect)), bedShort * 0.6));
      const lMin = compact ? Math.min(2.1 * w, Math.max(1.9 * w, bedLong * 0.7)) : 2.1 * w;
      const l = Math.max(lMin, Math.min(A / (0.85 * w), bedLong * 0.6));
      return { A, w, l };
    };
    let { A, w, l } = sizeFor(sid ? ctx.species[sid]!.spacing : Math.sqrt(meanSp2));
    let c: Vec2;
    let ang: number;
    if (!anchor) {
      // best of a few random spots: the one furthest from the drifts so far, so groups
      // spread through the bed with a band of matrix between them
      let best: Vec2 | null = null;
      let bestD = -1;
      for (let k = 0; k < 10; k++) {
        const q: Vec2 = [bx0 + rng.next() * (bx1 - bx0), by0 + rng.next() * (by1 - by0)];
        if (!contains(open, q)) continue;
        const dd = all.length ? distanceToShape(all, q) : 99;
        // layered beds fill the middle (or the back) first, then spread outward
        const d = layer ? Math.min(dd, 3) + 0.8 * layer.depthAt(q) : dd;
        if (d > bestD) {
          best = q;
          bestD = d;
        }
      }
      if (!best || (all.length && distanceToShape(all, best) < w / 2 + 0.6)) continue;
      c = best;
      // each group takes its own line: near the main flow, sometimes across it, so a big
      // bed reads as interlocking sweeps rather than a ladder of parallel stripes
      // (in wide meadow beds about half the groups take the other diagonal)
      const cross = !narrow && (shape === 'ribbons' ? group % 2 === 1 : rng.next() < 0.3);
      ang = flow + (cross ? -2 * (flow - bedAng) : 0) + (rng.next() - 0.5) * (narrow ? 0.4 : 1.2);
    } else {
      ang = anchor.ang + (rng.next() - 0.5) * (narrow ? 0.4 : 0.7);
      const side = rng.next() < 0.5 ? -1 : 1;
      // beside the anchor (sweeps side by side) or en echelon (overlapping its tail);
      // either way the new drift is trimmed by the anchor, so they share a curved edge
      const echelon = rng.next() < (narrow ? 0.75 : 0.4);
      const off = echelon
        ? (anchor.w / 2 + w / 2) * (0.15 + rng.next() * 0.3)
        : (anchor.w / 2 + w / 2) * (0.45 + rng.next() * 0.25);
      const along = echelon
        ? (rng.next() < 0.5 ? -1 : 1) * (anchor.l / 2 + l / 2) * (0.55 + rng.next() * 0.25)
        : (rng.next() - 0.5) * anchor.l * 0.8;
      const ca = Math.cos(anchor.ang);
      const sa = Math.sin(anchor.ang);
      c = [anchor.c[0] + along * ca - side * off * sa, anchor.c[1] + along * sa + side * off * ca];
    }
    if (layer) {
      // the plant whose height suits this spot: short toward the edge, tall in the middle
      // band (or at the wall); plants not planted yet, and season fillers, rank up
      const d = Math.max(0, Math.min(1, layer.depthAt(c)));
      const ranked: Pick[] = pool
        .filter((x) => !avoid.has(x.id))
        .map((x) => {
          const r = layer.rank.get(x.id) ?? 0.5;
          const fit = Math.exp(-(((r - d) / 0.24) ** 2));
          const n = planCount.get(x.id) ?? 0;
          const fresh = n === 0 ? (layer.must.has(x.id) ? 3 : 1.8) : n >= 3 ? 0.15 : 1;
          return { id: x.id, weight: x.weight * fit * fresh + 1e-6 };
        });
      sid = weightedPick(rng, ranked.length ? ranked : pool, avoid);
      if (!sid) break;
      ({ A, w, l } = sizeFor(ctx.species[sid]!.spacing));
    }
    const pickId = sid!;
    const s = ctx.species[pickId]!;
    const raw = shapeOf(leafShape(c, ang, l, w, rng));
    const trimmed = difference(intersection(raw, open), all);
    const rings = outerRings(trimmed).sort((a, b) => area(shapeOf(b)) - area(shapeOf(a)));
    const ring = rings[0];
    if (!ring) {
      fails++;
      continue;
    }
    const g = shapeOf(ring.map(pt3));
    const ga = area(g);
    const count = Math.round(ga / (s.spacing * s.spacing));
    const ok =
      count >= Math.max(K.DRIFT_MIN, style.drifts.minPlants) &&
      count <= Math.min(K.DRIFT_MAX, style.drifts.maxPlants) &&
      ga >= A * 0.45 &&
      area(intersection(g, all)) < 0.01 &&
      isSimple(ring.map(pt3)) &&
      wideEnough(g) &&
      sightOk(p, s, g);
    if (!ok) {
      fails++;
      continue;
    }
    const [lg, sh] = minRotatedRect(g);
    if (lg / Math.max(sh, 0.03) < K.BLOB_ASPECT + 0.1) {
      fails++;
      continue;
    }
    // an anchor-less drift must leave room for a neighbour; a mate must touch its group
    placed.push({ c, ang, l, w, sid: pickId, g, group });
    all = union([all, g]);
    placedArea += ga;
    inGroup++;
    fails = 0;
    out.push({ n: out.length + 1, speciesId: pickId, ring: ring.map(pt3) });
    planCount.set(pickId, (planCount.get(pickId) ?? 0) + 1);
  }
  // a group that never found a partner stands on its own: drop it unless the bed is tiny
  const groupCount = new Map<number, number>();
  for (const d of placed) groupCount.set(d.group, (groupCount.get(d.group) ?? 0) + 1);
  if (out.length > 2) {
    // (in a layered bed a drift that meets the edging runs has a neighbour too)
    const touchesEdge = (g: Shape) =>
      !!layer?.edgeRuns.length &&
      area(intersection(buffer(g, K.SHARED_BUFFER), layer.edgeRuns)) > 0.02;
    const keep = out.filter(
      (_, i) => (groupCount.get(placed[i]!.group) ?? 0) > 1 || touchesEdge(placed[i]!.g),
    );
    if (keep.length >= 2) return keep.map((d, i) => ({ ...d, n: i + 1 }));
  }
  return out;
}

/** Plants this short (12 in) only go along a bed's edge, never among tall ones. */
export const LOW_EDGE_HEIGHT = 0.305;
/** Tallest plant used for the edging band (20 in; up to 30 in when nothing shorter fits). */
const EDGE_CAP = [0.51, 0.62, 0.77];

/** How a layered bed is read: front edge band, inner ground and a depth for every spot. */
export interface LayerFrame {
  /** The bed backs onto the house wall (tallest at the wall), else an island bed. */
  wall: boolean;
  /** 0 at the front edge, 1 in the middle band (island) or at the wall. */
  depthAt: (q: Vec2) => number;
  /** Ground along the front edge, for the low edging drifts. */
  band: Shape;
  /** Ground inside the band, for the taller drifts. */
  inner: Shape;
  edgeW: number;
  /** Bed depth from front to wall (wall beds), or the deepest point's distance in. */
  depth: number;
}

/**
 * Layering frame for a bed, or null when the bed is too narrow to have a front and a
 * middle (curb strips, small patches, a rain garden's thin edge ring).
 */
export function layerFrame(p: Project, bedPoly: Vec2[], open: Shape): LayerFrame | null {
  if (bedPoly.length < 3 || !open.length) return null;
  const ring = [...bedPoly, bedPoly[0]!];
  const bedShape = shapeOf(bedPoly);
  const house = shapeOf(p.site.house?.footprint);
  const toWall = (q: Vec2) => (house.length ? distanceToShape(house, q) : Infinity);
  const wallMin = Math.min(...bedPoly.map(toWall));
  const wall = wallMin <= 1;
  if (wall) {
    const wallMax = Math.max(...bedPoly.map(toWall));
    const depth = wallMax - wallMin;
    if (depth < 1.8) return null;
    const edgeW = 1;
    const nearWall = buffer(house, wallMin + depth * 0.55);
    const band = difference(difference(open, buffer(bedShape, -edgeW)), nearWall);
    const inner = difference(open, buffer(band, 0.05));
    return {
      wall,
      depthAt: (q) => 1 - (toWall(q) - wallMin) / depth,
      band,
      inner,
      edgeW,
      depth,
    };
  }
  // island: depth is the distance in from the edge over the deepest point's
  const [x0, y0, x1, y1] = bbox(bedPoly);
  let maxD = 0;
  const N = 24;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const q: Vec2 = [x0 + ((x1 - x0) * i) / N, y0 + ((y1 - y0) * j) / N];
      if (contains(bedShape, q)) maxD = Math.max(maxD, distanceToLine(q, ring));
    }
  if (maxD < 1.4) return null;
  const edgeW = 1;
  const band = difference(open, buffer(bedShape, -edgeW));
  return {
    wall,
    depthAt: (q) => Math.min(1, distanceToLine(q, ring) / (maxD * 0.85)),
    band,
    // a strip of matrix between the edging and the taller drifts, so the height steps down
    inner: difference(open, buffer(band, maxD >= 2.5 ? 0.3 : 0.05)),
    edgeW,
    depth: maxD,
  };
}

/**
 * Edging drifts: the front band cut into short runs along the edge, each one low plant,
 * with a gap of matrix between runs. The plants repeat in order round the bed (rhythm).
 */
function planEdge(
  p: Project,
  ctx: EngineContext,
  frame: LayerFrame,
  bedPoly: Vec2[],
  edge: string[],
  rng: Rng,
  planCount: Map<string, number>,
): PlannedDrift[] {
  const out: PlannedDrift[] = [];
  if (!edge.length || !frame.band.length) return out;
  const ring = [...bedPoly, bedPoly[0]!];
  const cum: number[] = [0];
  for (let i = 1; i < ring.length; i++)
    cum.push(
      cum[i - 1]! + Math.hypot(ring[i]![0] - ring[i - 1]![0], ring[i]![1] - ring[i - 1]![1]),
    );
  const per = cum[cum.length - 1]!;
  // long edges get longer runs (fewer, bigger pieces round a big bed)
  const runScale = Math.max(1, Math.min(1.7, per / 32));
  const at = (t: number): Vec2 => {
    const u = ((t % per) + per) % per;
    let i = 1;
    while (i < cum.length - 1 && cum[i]! < u) i++;
    const a = ring[i - 1]!;
    const b = ring[i]!;
    const f = (u - cum[i - 1]!) / Math.max(1e-9, cum[i]! - cum[i - 1]!);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  let all: Shape = [];
  const start = rng.next() * per;
  let pos = start;
  let k = 0;
  // the edging plants alternate run by run; a very low plant (12 in or less) goes in as
  // a pair of runs every so often, with a gap of matrix either side, since it is more than
  // twice as short as its neighbours (and a pair means each of its runs touches another)
  const isLow = (id: string) => ctx.species[id]!.height <= LOW_EDGE_HEIGHT;
  const main = edge.filter((id) => !isLow(id));
  const low = edge.find(isLow);
  const pattern: string[] = !main.length
    ? [low!]
    : low
      ? [...[0, 1, 2, 3].map((i) => main[i % main.length]!), low, low]
      : main.length === 1
        ? [main[0]!]
        : main;
  const seq = (i: number) => pattern[i % pattern.length]!;
  for (let guard = 0; guard < 80; guard++) {
    const sid = seq(k);
    const s = ctx.species[sid]!;
    // aim for about 16 plants a run; shorten or lengthen the stretch until the count fits
    let L = Math.max(
      2.1,
      Math.min(4.2 * runScale, (16 * runScale * s.spacing * s.spacing) / frame.edgeW),
    );
    if (pos + L > start + per - 0.6) break;
    let placed = false;
    for (let attempt = 0; attempt < 4 && !placed; attempt++) {
      // the stretch is inset by the band width, so the rounded ends of the run stop at
      // pos and pos + L (a gap left between runs stays a gap)
      const r = frame.edgeW + 0.05;
      const t0 = pos + Math.min(r, L / 2);
      const t1 = Math.max(t0, pos + L - r);
      const pts: Vec2[] = [];
      for (let t = t0; t <= t1 + 1e-9; t += 0.2) pts.push(at(t));
      pts.push(at(t1));
      if (pts.length < 2) pts.push(at(t1 + 0.01));
      // the band along this stretch of edge; where it meets the last run the shared edge
      // is a curve, so neighbouring runs interlock
      const piece = difference(intersection(frame.band, bufferLine(pts, frame.edgeW + 0.05)), all);
      const best = outerRings(piece).sort((a, b) => area(shapeOf(b)) - area(shapeOf(a)))[0];
      if (!best || !isSimple(best.map(pt3))) break;
      const g = shapeOf(best.map(pt3));
      const count = Math.round(area(g) / (s.spacing * s.spacing));
      if (count > K.DRIFT_MAX) {
        L *= 0.7;
        continue;
      }
      if (count < Math.max(K.DRIFT_MIN, 8)) {
        if (L > 5.5) break;
        L = Math.min(5.6, L * 1.35);
        continue;
      }
      const [lg, sh] = minRotatedRect(g);
      if (
        wideEnough(g) &&
        lg / Math.max(sh, 0.03) >= K.BLOB_ASPECT + 0.1 &&
        area(intersection(g, all)) < 0.01 &&
        sightOk(p, s, g)
      ) {
        out.push({ n: out.length + 1, speciesId: sid, ring: best.map(pt3) });
        planCount.set(sid, (planCount.get(sid) ?? 0) + 1);
        all = union([all, g]);
        placed = true;
      } else break;
    }
    if (placed) {
      k++;
      const a = s.height;
      const b = ctx.species[seq(k)]!.height;
      const far = Math.max(a, b) > 2 * Math.min(a, b) + 1e-9;
      pos += L + (far ? 0.5 + rng.next() * 0.4 : 0);
    } else pos += 0.5;
  }
  // a run that ended up touching no other run (its partner didn't fit) is dropped
  const shapes = out.map((d) => buffer(shapeOf(d.ring), K.SHARED_BUFFER));
  const kept = out.filter((_, i) =>
    shapes.some((g, j) => j !== i && area(intersection(g, shapes[i]!)) > 0.02),
  );
  for (const d of out)
    if (!kept.includes(d)) planCount.set(d.speciesId, (planCount.get(d.speciesId) ?? 1) - 1);
  return kept.map((d, i) => ({ ...d, n: i + 1 }));
}

/**
 * The edging plants for a layered bed: the shortest drift plants whose heights sit within
 * 2x of each other (so no edging plant towers over its neighbours), at most three.
 * Plants 12 in or shorter that don't make the edging are left out rather than buried.
 */
export function edgePicks(
  ctx: EngineContext,
  ids: string[],
  weight: (id: string) => number,
): string[] {
  const h = (id: string) => ctx.species[id]!.height;
  const byW = (a: string, b: string) => weight(b) - weight(a) || a.localeCompare(b);
  for (const cap of EDGE_CAP) {
    const cands = [...new Set(ids)].filter((id) => h(id) <= cap + 1e-6);
    if (cands.length < 2 && cap !== EDGE_CAP[EDGE_CAP.length - 1]) continue;
    // at most one very low plant (12 in or less), then the best of the rest
    const low = cands
      .filter((id) => h(id) <= LOW_EDGE_HEIGHT)
      .sort(byW)
      .slice(0, 1);
    // the rest: the best-weighted set whose heights sit within 2x of each other
    const rest = cands.filter((id) => h(id) > LOW_EDGE_HEIGHT);
    let best: string[] = [];
    let bestScore = -1;
    for (const lo of rest) {
      const win = rest
        .filter((id) => h(id) >= h(lo) - 1e-9 && h(id) <= 2 * h(lo) + 1e-9)
        .sort(byW)
        .slice(0, 3);
      const score = win.length * 10 + win.reduce((a, id) => a + weight(id), 0);
      if (score > bestScore) {
        best = win;
        bestScore = score;
      }
    }
    return [...low, ...best].sort((a, b) => h(a) - h(b) || a.localeCompare(b));
  }
  return [];
}

export interface StylePlan {
  cmds: Command[];
  /** Plain-English notes (e.g. why a pool was skipped). */
  notes: string[];
}

/** Commands that (re)plant the given beds in a style. Deterministic for a project seed. */
export function planStyle(
  p: Project,
  ctx: EngineContext,
  style: Style,
  bedIds: string[],
  opts: StyleOptions = {},
): StylePlan {
  const cmds: Command[] = [];
  const notes: string[] = [];
  const planCount = new Map<string, number>();
  const upkeep = opts.upkeep ?? 'medium';
  const budget = opts.budget ?? 'medium';
  const o: StyleOptions = { ...opts, salt: opts.salt ?? !!p.site.defaults.roadSalt };
  const ow = (s: SpeciesTraits) => optionWeight(o, s);
  // remove what an earlier run generated in these beds
  const prefixes = bedIds.map(genPrefix);
  const generated = (id: string) => prefixes.some((pre) => id.startsWith(pre));
  for (const list of [
    p.planting.drifts,
    p.planting.matrix,
    p.planting.scatter,
    p.planting.plants,
    p.planting.woody,
  ] as { id: string }[][])
    for (const it of list) if (generated(it.id)) cmds.push({ type: 'removeItem', id: it.id });

  bedIds.forEach((bedId) => {
    const bed = p.planting.beds.find((b) => b.id === bedId);
    if (!bed) {
      notes.push(`no bed "${bedId}"`);
      return;
    }
    const pre = genPrefix(bedId);
    const rng = createRng((p.seed ^ hashString(`${style.id}/${bedId}`)) >>> 0);
    const usable = plantableArea(p, ctx, bedId);
    const usableArea = area(usable);
    if (usableArea < 1) {
      notes.push(`${bed.label ?? bedId}: too little open ground to plant`);
      return;
    }
    const cond = conditionsAt(p, pointOnSurface(usable));
    // option filters; with strictSoil the soil must fit as well as light and water
    const ok = (s: SpeciesTraits) => allowedBy(o, s) && (!o.strictSoil || soilOk(s, cond));
    // plants made for exactly this moisture rank up (starter plans)
    const mw = (s: SpeciesTraits) =>
      o.matchMoisture && cond.moisture && s.waterLevels?.length
        ? s.waterLevels.length === 1 && s.waterLevels[0] === cond.moisture
          ? 2
          : cond.moisture === 'wet' && s.waterLevels.includes('dry')
            ? 0.5
            : cond.moisture !== 'wet' &&
                s.waterLevels.includes('wet') &&
                !s.waterLevels.includes('dry')
              ? 0.6
              : 1
        : 1;
    const fits = (id: string) => {
      const s = ctx.species[id];
      return !!s && fitsHere(s, cond) && ok(s);
    };
    const isWoody = (id: string) => {
      const u = ctx.species[id]?.unit;
      return u === 'shrub' || u === 'tree';
    };
    const used = new Set<string>();
    const meadow = style.drifts.shape === 'ribbons';

    // ---- species that suit this bed. Light and water must fit; soil ranks (a plant
    // listed for other soils is only used to fill a season nothing else covers).
    const maxKinds = (upkeep === 'low' ? 4 : upkeep === 'high' ? 9 : 6) + (meadow ? 2 : 0);
    // a per-style preference, the same in every bed, so beds repeat the same plants
    const pref = (id: string) =>
      0.6 + 0.8 * (hashString(`${style.id}/${id}/${p.seed}`) / 0xffffffff);
    const cands = new Map<string, Pick>();
    let woodyPool: Pick[] = [];
    for (const pool of style.pools) {
      for (const id of pool.species.filter(fits)) {
        const s = ctx.species[id]!;
        const pick = {
          id,
          weight: pool.weight * pref(id) * (soilOk(s, cond) ? 1 : 0.12) * ow(s) * mw(s),
        };
        if (isWoody(id)) woodyPool.push(pick);
        else if (s.unit === 'plug' && !cands.has(id)) cands.set(id, pick);
      }
    }
    const want = Math.min(maxKinds, 5);
    const soilFit = [...cands.values()].filter((x) => soilOk(ctx.species[x.id]!, cond));
    if (soilFit.length < want) {
      // the style's own list doesn't suit this spot: borrow fitting natives from the pack
      const extra = Object.values(ctx.species)
        .filter(
          (s) =>
            s.unit === 'plug' &&
            s.regionNative &&
            s.role !== 'matrix' &&
            fitsHere(s, cond) &&
            soilOk(s, cond) &&
            ok(s) &&
            !cands.has(s.id),
        )
        .sort((a, b) => pref(b.id) * ow(b) - pref(a.id) * ow(a) || a.id.localeCompare(b.id))
        .slice(0, want - soilFit.length);
      for (const s of extra) cands.set(s.id, { id: s.id, weight: 0.8 * pref(s.id) * ow(s) });
      if (extra.length)
        notes.push(`${bed.label ?? bedId}: added fitting natives from the plant list`);
    }
    const ranked = [...cands.values()].sort(
      (a, b) => b.weight - a.weight || a.id.localeCompare(b.id),
    );
    let driftPool: Pick[] = ranked
      .filter((x) => soilOk(ctx.species[x.id]!, cond))
      .slice(0, maxKinds);
    if (driftPool.length < 3) driftPool = ranked.slice(0, Math.max(3, driftPool.length));
    // fill bloom gaps (April to October): soil-fitting plants first, at most two that aren't
    const months = new Set<number>();
    for (const x of driftPool) for (const m of ctx.species[x.id]!.bloomMonths) months.add(m);
    const must: string[] = [];
    let offSoil = driftPool.filter((x) => !soilOk(ctx.species[x.id]!, cond)).length;
    for (const m of K.BLOOM_SEASON) {
      if (months.has(m)) continue;
      const add = Object.values(ctx.species)
        .filter(
          (s) =>
            s.unit === 'plug' &&
            s.regionNative &&
            s.role !== 'matrix' &&
            s.bloomMonths.includes(m) &&
            fitsHere(s, cond) &&
            ok(s) &&
            (soilOk(s, cond) || (cands.has(s.id) && offSoil < (m <= 6 ? 3 : 1))) &&
            !driftPool.some((x) => x.id === s.id),
        )
        .sort(
          (a, b) =>
            Number(soilOk(b, cond)) - Number(soilOk(a, cond)) ||
            (o.layered
              ? Number(b.height > LOW_EDGE_HEIGHT) - Number(a.height > LOW_EDGE_HEIGHT)
              : 0) ||
            Number(cands.has(b.id)) - Number(cands.has(a.id)) ||
            ow(b) - ow(a) ||
            b.bloomMonths.length - a.bloomMonths.length ||
            a.id.localeCompare(b.id),
        )[0];
      if (!add) continue;
      if (!soilOk(add, cond)) offSoil++;
      driftPool.push({ id: add.id, weight: 1.2 });
      must.push(add.id);
      for (const mm of add.bloomMonths) months.add(mm);
    }
    // meadows want a real spring and early-summer layer, not one token plant
    if (meadow) {
      const early = (id: string) => ctx.species[id]!.bloomMonths.some((m) => m <= 5);
      const extra = ranked
        .filter((x) => early(x.id) && !driftPool.some((y) => y.id === x.id))
        .filter((x) => soilOk(ctx.species[x.id]!, cond) || offSoil < 3);
      for (const x of extra) {
        if (driftPool.filter((y) => early(y.id)).length >= 2) break;
        if (!soilOk(ctx.species[x.id]!, cond)) offSoil++;
        driftPool.push({ id: x.id, weight: 1.2 });
        must.push(x.id);
      }
    }
    if (woodyPool.length > 3) {
      woodyPool.sort(
        (a, b) =>
          Number(soilOk(ctx.species[b.id]!, cond)) - Number(soilOk(ctx.species[a.id]!, cond)) ||
          b.weight - a.weight ||
          a.id.localeCompare(b.id),
      );
      const fitSoil = woodyPool.filter((x) => soilOk(ctx.species[x.id]!, cond));
      if (fitSoil.length >= 2) woodyPool = fitSoil;
      woodyPool = woodyPool.slice(0, 3 + (upkeep === 'high' ? 1 : 0));
    }

    // layered beds: where the front edge is and how deep each spot sits
    const frame = o.layered ? layerFrame(p, bed.polygon, usable) : null;
    // ---- shrubs / small trees first (they shape the bed), kept off walls and wires
    const woodyShare =
      style.fractions.woody * (budget === 'low' ? 0.5 : budget === 'high' ? 1.3 : 1);
    const house = shapeOf(p.site.house?.footprint);
    const woodyDisks: Shape[] = [];
    const woodyAt: { at: Vec2; r: number }[] = [];
    if (woodyPool.length && woodyShare > 0) {
      const avgSpread =
        woodyPool.reduce((a, b) => a + ctx.species[b.id]!.spread, 0) / woodyPool.length;
      const target = Math.min(12, Math.round((woodyShare * usableArea) / (avgSpread * avgSpread)));
      const [x0, y0, x1, y1] = bbox(outerRings(usable)[0] ?? []);
      let tries = 0;
      let n = 0;
      while (n < target && tries < target * 60) {
        tries++;
        const sid = weightedPick(rng, woodyPool, new Set());
        if (!sid) break;
        const s = ctx.species[sid]!;
        const r = s.spread / 2;
        const at: Vec2 = pt3([x0 + rng.next() * (x1 - x0), y0 + rng.next() * (y1 - y0)]);
        const inner = buffer(usable, -Math.min(r * 0.6, 1.2));
        if (!contains(inner, at)) continue;
        // layered: shrubs stand toward the back or the middle, behind the flowers
        if (frame && frame.depthAt(at) < 0.5) continue;
        if (woodyAt.some((o) => Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) < (o.r + r) * 0.9))
          continue;
        const { limit } = wireLimit(p, ctx, at);
        if (limit !== null && s.height > limit) continue;
        if (s.unit === 'tree' && house.length && distanceToShape(house, at) < r) continue;
        if (!sightOk(p, s, disk(at, r))) continue;
        n++;
        woodyAt.push({ at, r });
        woodyDisks.push(disk(at, r * 0.9));
        used.add(sid);
        cmds.push({ type: 'placePlant', id: `${pre}w${n}`, speciesId: sid, at });
      }
    }
    const open = woodyDisks.length ? difference(usable, union(woodyDisks)) : usable;
    // keep a strip at the top middle of a named bed free of drifts, so the bed's name sits
    // on the ground layer where it can be read
    const [tx0, ty0, tx1, ty1] = bbox(bed.polygon);
    const titleBand =
      meadow && !o.layered && bed.label && tx1 - tx0 > 3 && ty1 - ty0 > 5
        ? shapeOf([
            [tx0 + (tx1 - tx0) * 0.2, ty0 - 0.1],
            [tx1 - (tx1 - tx0) * 0.2, ty0 - 0.1],
            [tx1 - (tx1 - tx0) * 0.2, ty0 + 1.2],
            [tx0 + (tx1 - tx0) * 0.2, ty0 + 1.2],
          ])
        : [];
    const driftOpen = titleBand.length ? difference(open, titleBand) : open;

    // ---- the matrix species first, so no drift repeats the ground layer it floats in
    const matrixOk = style.matrixSpecies
      .filter(fits)
      .sort(
        (a, b) =>
          Number(soilOk(ctx.species[b]!, cond)) - Number(soilOk(ctx.species[a]!, cond)) ||
          ow(ctx.species[b]!) - ow(ctx.species[a]!) ||
          style.matrixSpecies.indexOf(a) - style.matrixSpecies.indexOf(b),
      );
    let matrixId = matrixOk[0];
    if (!matrixId) {
      // no matrix grass suits the spot: use a fitting sedge/fern/groundcover instead
      const ground = Object.values(ctx.species)
        .filter(
          (s) =>
            s.unit === 'plug' && s.regionNative && fitsHere(s, cond) && ok(s) && s.spacing <= 0.65,
        )
        .sort(
          (a, b) =>
            Number(b.role === 'matrix') - Number(a.role === 'matrix') ||
            ow(b) - ow(a) ||
            Number(soilOk(b, cond)) - Number(soilOk(a, cond)) ||
            Number(!used.has(b.id)) - Number(!used.has(a.id)) ||
            a.height - b.height ||
            a.id.localeCompare(b.id),
        );
      matrixId = ground[0]?.id;
      if (matrixId) notes.push(`${bed.label ?? bedId}: ground layer swapped to suit the spot`);
    }
    const notMatrix = driftPool.filter((x) => x.id !== matrixId);
    if (notMatrix.length < 3) {
      // the style's own list leaves too few drift plants here: borrow fitting natives
      const more = Object.values(ctx.species)
        .filter(
          (s) =>
            s.unit === 'plug' &&
            s.regionNative &&
            s.role !== 'matrix' &&
            s.id !== matrixId &&
            fitsHere(s, cond) &&
            soilOk(s, cond) &&
            ok(s) &&
            !notMatrix.some((x) => x.id === s.id),
        )
        .sort((a, b) => pref(b.id) * ow(b) - pref(a.id) * ow(a) || a.id.localeCompare(b.id))
        .slice(0, 3 - notMatrix.length);
      for (const s of more) notMatrix.push({ id: s.id, weight: 0.8 * pref(s.id) });
    }

    // ---- drifts floating in the matrix, in small interlocking groups
    let driftPlants = notMatrix.length ? notMatrix : driftPool;
    const driftMust = notMatrix.length ? must.filter((id) => id !== matrixId) : must;
    let drifts: PlannedDrift[];
    if (frame) {
      // layered: a run of low edging plants round the front, then taller drifts inside,
      // chosen by depth; plants 12 in or shorter never go inside
      // edging candidates: any fitting plant from the plan's own lists, plus season fillers
      const edgeCands = [...ranked.map((x) => x.id), ...driftMust].filter((id) => {
        const sp = ctx.species[id]!;
        return sp.unit === 'plug' && id !== matrixId && sp.role !== 'matrix' && soilOk(sp, cond);
      });
      const wOf = (id: string) =>
        (cands.get(id)?.weight ?? driftPlants.find((x) => x.id === id)?.weight ?? 0.5) *
        (driftMust.includes(id) ? 2 : 1);
      const edge = edgePicks(ctx, edgeCands, wOf);
      const edgeSet = new Set(edge);
      const band = intersection(frame.band, driftOpen);
      const innerOpen = intersection(frame.inner, driftOpen);
      const edgeDrifts = planEdge(p, ctx, { ...frame, band }, bed.polygon, edge, rng, planCount);
      let inner = driftPlants.filter(
        (x) => !edgeSet.has(x.id) && ctx.species[x.id]!.height > LOW_EDGE_HEIGHT,
      );
      if (!inner.length) inner = driftPlants.filter((x) => !edgeSet.has(x.id));
      // few enough kinds inside that each repeats in two or three drifts
      const meanSp2 =
        inner.reduce((a, x) => a + ctx.species[x.id]!.spacing ** 2, 0) / Math.max(1, inner.length);
      const est = (area(innerOpen) * 0.55) / (10 * Math.max(meanSp2, 0.05));
      const kinds = Math.max(4, Math.min(inner.length, Math.round(est / 3)));
      const h = (id: string) => ctx.species[id]!.height;
      const byWeight = [...inner].sort(
        (a, b) =>
          Number(driftMust.includes(b.id)) - Number(driftMust.includes(a.id)) ||
          b.weight - a.weight ||
          a.id.localeCompare(b.id),
      );
      const chosen = byWeight.slice(0, kinds);
      // the plan's tallest fitting plant anchors the middle (or the back) when the drift
      // list has nothing as tall
      const tallOne = ranked
        .filter((x) => {
          const sp = ctx.species[x.id]!;
          return (
            sp.unit === 'plug' &&
            x.id !== matrixId &&
            sp.role !== 'matrix' &&
            soilOk(sp, cond) &&
            !edgeSet.has(x.id) &&
            !inner.some((y) => y.id === x.id)
          );
        })
        .sort((a, b) => h(b.id) - h(a.id) || a.id.localeCompare(b.id))[0];
      const innerTop = Math.max(0, ...chosen.map((x) => h(x.id)));
      if (tallOne && h(tallOne.id) > innerTop * 1.2 && chosen.length >= 3) chosen.push(tallOne);
      // keep the tallest plant in the mix so the middle (or back) has height
      const tallest = [...inner].sort((a, b) => h(b.id) - h(a.id) || a.id.localeCompare(b.id))[0];
      if (tallest && chosen.length && !chosen.some((x) => h(x.id) >= h(tallest.id) - 1e-9)) {
        // swap out the last pick, unless it fills a gap in the flowering season
        const i = chosen.map((x) => driftMust.includes(x.id)).lastIndexOf(false);
        if (i >= 0) chosen[i] = tallest;
      }
      const order = [...chosen].sort((a, b) => h(a.id) - h(b.id) || a.id.localeCompare(b.id));
      const rank = new Map(
        order.map((x, i) => [x.id, order.length > 1 ? i / (order.length - 1) : 0.5]),
      );
      // a foundation bed is too shallow for drifts behind the edging: the taller plants go
      // in as a second row of runs along the wall, tallest at the back
      const backRuns =
        frame.wall && chosen.length
          ? planEdge(
              p,
              ctx,
              { ...frame, band: innerOpen, edgeW: Math.max(1, frame.depth - frame.edgeW) },
              bed.polygon,
              [...order]
                .reverse()
                .slice(0, 3)
                .map((x) => x.id),
              rng,
              planCount,
            )
          : [];
      const innerDrifts =
        backRuns.length >= 2
          ? backRuns
          : planDrifts(
              p,
              ctx,
              style,
              innerOpen,
              bed.polygon,
              chosen,
              rng,
              upkeep,
              driftMust.filter((id) => chosen.some((x) => x.id === id)),
              planCount,
              !!o.compact,
              {
                depthAt: (q) => {
                  // rescale so the inner ground runs the full 0-1 range of heights
                  const d = frame.depthAt(q);
                  return frame.wall ? d : Math.max(0, (d - 0.25) / 0.75);
                },
                rank,
                must: new Set(driftMust),
                edgeRuns: union(edgeDrifts.map((d) => shapeOf(d.ring))),
              },
            );
      drifts = [...edgeDrifts, ...innerDrifts].map((d, i) => ({ ...d, n: i + 1 }));
      driftPlants = [
        ...chosen,
        ...edge.map((id) => driftPlants.find((x) => x.id === id) ?? { id, weight: wOf(id) }),
      ];
    } else
      drifts = planDrifts(
        p,
        ctx,
        style,
        driftOpen,
        bed.polygon,
        driftPlants,
        rng,
        upkeep,
        driftMust,
        planCount,
        !!o.compact,
      );
    // starters: drifts are trimmed back from step-out gravel and stones in the bed (a
    // trim that leaves too thin or too small a drift drops it; the matrix fills in)
    if (o.pathClear) {
      const clear = o.pathClear;
      const gravel = p.objects
        .filter((ob) => /path|gravel|stone/.test(ob.typeId))
        .map((ob) => buffer(shapeOf(objectFootprint(ob, ctx.objects?.[ob.typeId])), clear));
      if (gravel.length) {
        const zone = union(gravel);
        drifts = drifts.flatMap((d) => {
          const before = shapeOf(d.ring);
          if (!area(intersection(before, zone))) return [d];
          const ring = outerRings(difference(before, zone)).sort(
            (a, b) => area(shapeOf(b)) - area(shapeOf(a)),
          )[0];
          if (!ring) return [];
          const g = shapeOf(ring.map(pt3));
          return area(g) >= area(before) * 0.5 && wideEnough(g) && isSimple(ring.map(pt3))
            ? [{ ...d, ring: ring.map(pt3) }]
            : [];
        });
      }
    }
    for (const d of drifts) {
      used.add(d.speciesId);
      cmds.push({
        type: 'drawDrift',
        id: `${pre}d${d.n}`,
        speciesId: d.speciesId,
        polygon: d.ring,
      });
    }
    const driftShapes = union(drifts.map((d) => shapeOf(d.ring)));

    // ---- matrix: the fine grass or sedge everything sits in (chosen above)
    if (matrixId && sightOk(p, ctx.species[matrixId]!, open)) {
      used.add(matrixId);
      const ms = ctx.species[matrixId]!;
      const own = 1 / (ms.spacing * ms.spacing);
      const fill: { id: string; speciesId: string; polygon: Vec2[]; density?: number } = {
        id: `${pre}m`,
        speciesId: matrixId,
        polygon: bed.polygon,
      };
      if (o.matrixSpacingCap !== undefined) {
        // the species' own spacing, but no wider than the cap (18 in for starter plans)
        const sp = Math.min(ms.spacing, o.matrixSpacingCap);
        if (1 / (sp * sp) > own + 1e-9) fill.density = r3(1 / (sp * sp));
      } else if (PLUG_MEADOW_DENSITY > own + 1e-9) fill.density = r3(PLUG_MEADOW_DENSITY);
      cmds.push({ type: 'fillMatrix', fill });
    }

    // ---- emergents and bulbs dotted through the matrix (never inside a drift)
    const scatterOk = style.scatterSpecies
      .filter((id) => fits(id) && !used.has(id))
      .sort(
        (a, b) =>
          Number(soilOk(ctx.species[b]!, cond)) - Number(soilOk(ctx.species[a]!, cond)) ||
          style.scatterSpecies.indexOf(a) - style.scatterSpecies.indexOf(b),
      )
      .filter(
        (id, i, all) =>
          soilOk(ctx.species[id]!, cond) ||
          all.slice(0, i).filter((x) => !soilOk(ctx.species[x]!, cond)).length === 0,
      )
      .slice(0, budget === 'low' ? 1 : meadow ? 3 : 2);
    const inner = difference(buffer(open, -0.15), buffer(driftShapes, 0.15));
    const innerRings = outerRings(inner);
    const taken: Vec2[] = [];

    // ---- small beds (compact): too little room for drifts, so the other plants go in as
    // clumps of three, the way a small patch is planted by hand
    if (o.compact && drifts.length < 3 && innerRings.length) {
      const pool = driftPlants
        .filter((x) => !used.has(x.id))
        .sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))
        .slice(0, Math.max(0, maxKinds - used.size));
      const [x0, y0, x1, y1] = bbox(innerRings.flat());
      let n = 0;
      for (const x of pool) {
        const sp = ctx.species[x.id]!;
        const r = sp.spacing / Math.sqrt(3);
        let placed = false;
        for (let t = 0; t < 120 && !placed; t++) {
          const c: Vec2 = [x0 + rng.next() * (x1 - x0), y0 + rng.next() * (y1 - y0)];
          const a0 = rng.next() * Math.PI * 2;
          const pts = [0, 1, 2].map((k) =>
            pt3([
              c[0] + r * Math.cos(a0 + (k * 2 * Math.PI) / 3),
              c[1] + r * Math.sin(a0 + (k * 2 * Math.PI) / 3),
            ]),
          );
          if (!pts.every((q) => contains(inner, q))) continue;
          if (frame && sp.height <= LOW_EDGE_HEIGHT && frame.depthAt(c) > 0.35) continue;
          if (
            taken.some((o2) => pts.some((q) => Math.hypot(o2[0] - q[0], o2[1] - q[1]) < sp.spacing))
          )
            continue;
          if (!sightOk(p, sp, disk(c, r + sp.spacing / 2))) continue;
          for (const q of pts) {
            n++;
            cmds.push({ type: 'placePlant', id: `${pre}p${n}`, speciesId: x.id, at: q });
          }
          taken.push(...pts);
          used.add(x.id);
          placed = true;
        }
      }
    }
    scatterOk.forEach((sid, k) => {
      if (!innerRings.length) return;
      const s = ctx.species[sid]!;
      const per = (upkeep === 'low' ? 12 : 8) * (k === 0 ? 1 : 1.6);
      const wantN = Math.round(
        Math.max(3, Math.min(40, usableArea / per)) *
          (budget === 'low' ? 0.6 : budget === 'high' ? 1.3 : 1),
      );
      const [x0, y0, x1, y1] = bbox(innerRings.flat());
      const pts: Vec2[] = [];
      const gap = Math.max(0.9, s.spacing * 2);
      for (let t = 0; pts.length < wantN && t < wantN * 80; t++) {
        const q = pt3([x0 + rng.next() * (x1 - x0), y0 + rng.next() * (y1 - y0)]);
        if (!contains(inner, q)) continue;
        // layered: very low bulbs stay near the front, where they can be seen
        if (frame && s.maxHeight <= LOW_EDGE_HEIGHT && frame.depthAt(q) > 0.35) continue;
        // denser along drift edges (where they meet the matrix), sparser in open matrix
        if (
          driftShapes.length &&
          distanceToShape(driftShapes, q) > 1.2 &&
          rng.next() < 0.6 &&
          t < wantN * 60
        )
          continue;
        if (pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < gap)) continue;
        if (taken.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 0.6)) continue;
        pts.push(q);
      }
      if (
        pts.length &&
        p.site.sightZones.every(
          (z) => s.maxHeight <= z.maxHeight || pts.every((q) => !contains(shapeOf(z.polygon), q)),
        )
      ) {
        used.add(sid);
        taken.push(...pts);
        cmds.push({
          type: 'scatter',
          id: k === 0 ? `${pre}s` : `${pre}s${k + 1}`,
          speciesId: sid,
          points: pts,
        });
      }
    });
    if (!used.size) notes.push(`${bed.label ?? bedId}: nothing in this style suits the spot`);
  });
  return { cmds, notes };
}

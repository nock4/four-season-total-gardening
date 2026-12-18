/**
 * Sun and shade study: what casts shade in the yard (the house, existing trees, fences
 * and other tall objects), the 2D shadow each one throws for a sun position, and how
 * many hours of direct sun each bed gets on a day. Pure and offline: the plan view, the
 * panel and the tests all call these.
 *
 * Shadows are projected extrusions: a prism (house, fence) throws its footprint moved by
 * height × shadowVector plus the side walls swept between. A tree or shrub crown is a
 * volume, a cylinder of the canopy radius from the crown base (about a third of the height
 * for a tree, the ground for a shrub) to the top: it throws the hull of its projected base
 * and top discs. The ground inside the drip line also counts as shaded at every sun angle,
 * because low limbs and the leaves themselves shade it (a cylinder alone would let a low
 * morning sun in under a tall crown, which is not what anyone sees under a maple).
 *
 * How much sun a crown stops: in leaf it blocks 90% (a dense canopy blocks 85–90%; the
 * 10% that gets through is dappled light, which is why a bed under a big tree still reads
 * as about 1–2 hours). A bare deciduous crown (November to April) blocks 40%: those hours
 * count at 0.6 and the plan draws them as light, dashed shade. Evergreens stay in leaf.
 * Shadows are never clipped to the lot: a long shadow runs on past the lot line.
 */
import type { ObjectType, Project, Species, Vec2 } from '@fstg/schemas';
import { objectFootprint } from '@fstg/engine';
import { bounds, pointInPoly } from './geo';
import {
  lightClassOf,
  shadowVector,
  sunAt,
  sunriseSunset,
  type GardenPlace,
  type SunPos,
} from './sun';

/** 25 ft: a two-storey house to the ridge, when the house has no height yet. */
export const DEFAULT_HOUSE_HEIGHT = 7.62;
/** Months a deciduous tree is bare in SE Michigan (leaf-off). */
export const LEAF_OFF_MONTHS = [11, 12, 1, 2, 3, 4];
/** Share of direct sun a crown blocks: in leaf, and a bare deciduous crown. */
export const BLOCK_LEAF_ON = 0.9;
export const BLOCK_LEAF_OFF = 0.4;
/** A tree's crown starts about a third of the way up; a shrub's at the ground. */
export const CROWN_BASE_SHARE = 1 / 3;
/** Objects lower than this don't shade a bed in any useful sense. */
const MIN_OBJECT_HEIGHT = 0.5;

export type Caster =
  | { id: string; kind: 'prism'; label: string; footprint: Vec2[]; height: number }
  | {
      id: string;
      kind: 'crown';
      label: string;
      at: Vec2;
      radius: number;
      /** Bottom and top of the crown, metres above the ground. */
      base: number;
      top: number;
      deciduous: boolean;
      /** A tree or shrub in the plan, shown at mature size (not one already in the yard). */
      planted?: boolean;
    };

export interface CasterOptions {
  /** Count new trees and shrubs from the plan at their mature size (default on). */
  planted?: boolean;
}

export interface ShadowPiece {
  casterId: string;
  poly: Vec2[];
  /** Share of direct sun blocked inside this piece (1 = full shade). */
  block: number;
  /** A bare deciduous crown: drawn as light, dashed shade. */
  bare?: boolean;
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** Everything in the yard that casts shade. */
export function castersOf(
  p: Project,
  species: ReadonlyMap<string, Species>,
  objectTypes: ReadonlyMap<string, ObjectType>,
  opts: CasterOptions = {},
): Caster[] {
  const out: Caster[] = [];
  const h = p.site.house;
  if (h && h.footprint.length >= 3)
    out.push({
      id: 'house',
      kind: 'prism',
      label: 'House',
      footprint: h.footprint,
      height: h.height && h.height > 0 ? h.height : DEFAULT_HOUSE_HEIGHT,
    });
  for (const t of p.site.existingTrees) {
    const s = t.speciesId ? species.get(t.speciesId) : undefined;
    const radius = Math.max(0.3, t.crownDiameter / 2);
    const top = t.height && t.height > 0 ? t.height : (s?.size.height ?? radius * 2.8);
    out.push(crownOf(t.id, s ? s.commonName : 'Tree', t.at, radius, top, s, true));
  }
  if (opts.planted !== false)
    for (const w of p.planting.woody) {
      const s = species.get(w.speciesId);
      if (!s) continue;
      const radius = (w.crownDiameter ?? s.size.spread) / 2;
      if (s.size.height < MIN_OBJECT_HEIGHT || radius < 0.15) continue;
      const tree = s.form.kind === 'tree';
      out.push({
        ...crownOf(w.id, s.commonName, w.at, radius, s.size.height, s, tree),
        planted: true,
      });
    }
  for (const o of p.objects) {
    const t = objectTypes.get(o.typeId);
    const ph = o.params?.height;
    const height = typeof ph === 'number' && ph > 0 ? ph : (t?.footprint.height ?? 0);
    if (height < MIN_OBJECT_HEIGHT) continue;
    out.push({
      id: o.id,
      kind: 'prism',
      label: o.label ?? t?.name ?? 'Object',
      footprint: objectFootprint(o, t),
      height,
    });
  }
  return out;
}

function crownOf(
  id: string,
  label: string,
  at: Vec2,
  radius: number,
  top: number,
  s: Species | undefined,
  tree: boolean,
): Extract<Caster, { kind: 'crown' }> {
  return {
    id,
    kind: 'crown',
    label,
    at,
    radius,
    base: tree ? top * CROWN_BASE_SHARE : 0,
    top,
    deciduous: !s?.form.evergreen,
  };
}

const boxOf = (poly: Vec2[]) => {
  const b = bounds(poly);
  return { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
};

/** Convex hull (monotone chain), counter-clockwise. */
export function hull(pts: Vec2[]): Vec2[] {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Vec2[] = [];
  for (const q of s) {
    while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop();
    lo.push(q);
  }
  const up: Vec2[] = [];
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i]!;
    while (up.length >= 2 && cross(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** The 2D shadow pieces one caster throws for a sun position in a month. */
export function shadowOf(c: Caster, sun: SunPos, month: number): ShadowPiece[] {
  const v = shadowVector(sun);
  if (!v) return [];
  const mv = (q: Vec2, h: number): Vec2 => [q[0] + v[0] * h, q[1] + v[1] * h];
  const piece = (poly: Vec2[], block: number): ShadowPiece => ({
    casterId: c.id,
    poly,
    block,
    box: boxOf(poly),
  });
  if (c.kind === 'prism') {
    const f = c.footprint;
    const top = f.map((q) => mv(q, c.height));
    const out = [piece(top, 1)];
    // each wall sweeps a quad from its foot to its shadowed top edge
    for (let i = 0; i < f.length; i++) {
      const a = f[i]!;
      const b = f[(i + 1) % f.length]!;
      out.push(piece([a, b, top[(i + 1) % f.length]!, top[i]!], 1));
    }
    return out;
  }
  const ring: Vec2[] = [];
  const drip: Vec2[] = [];
  const n = 24;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const q: Vec2 = [c.at[0] + c.radius * Math.cos(a), c.at[1] + c.radius * Math.sin(a)];
    drip.push(q);
    ring.push(mv(q, c.base), mv(q, c.top));
  }
  const bare = c.deciduous && LEAF_OFF_MONTHS.includes(month);
  const block = bare ? BLOCK_LEAF_OFF : BLOCK_LEAF_ON;
  // the swept crown volume, and the ground inside the drip line
  const out = [piece(hull(ring), block), piece(drip, block)];
  if (bare) for (const q of out) q.bare = true;
  return out;
}

/** All shadow pieces in the yard at one moment. */
export function shadowsAt(casters: readonly Caster[], sun: SunPos, month: number): ShadowPiece[] {
  return casters.flatMap((c) => shadowOf(c, sun, month));
}

/** Share of direct sun reaching a point (0 = full shade, 1 = full sun). */
export function sunShareAt(pt: Vec2, pieces: readonly ShadowPiece[]): number {
  let block = 0;
  for (const s of pieces) {
    if (pt[0] < s.box.x0 || pt[0] > s.box.x1 || pt[1] < s.box.y0 || pt[1] > s.box.y1) continue;
    if (s.block <= block) continue;
    if (pointInPoly(pt, s.poly)) {
      block = s.block;
      if (block >= 1) return 0;
    }
  }
  return 1 - block;
}

/** Sample points inside a polygon on a square grid (~2 ft), capped in number. */
export function samplePoints(
  poly: readonly Vec2[],
  step = 0.6,
  max = 300,
): { pts: Vec2[]; step: number } {
  const b = bounds(poly);
  let s = step;
  while ((b.w / s) * (b.h / s) > max * 1.6) s *= 1.25;
  const pts: Vec2[] = [];
  for (let y = b.y + s / 2; y < b.y + b.h; y += s)
    for (let x = b.x + s / 2; x < b.x + b.w; x += s)
      if (pointInPoly([x, y], poly)) pts.push([x, y]);
  if (!pts.length) {
    // a sliver: use its vertex average
    pts.push([
      poly.reduce((a, q) => a + q[0], 0) / poly.length,
      poly.reduce((a, q) => a + q[1], 0) / poly.length,
    ]);
  }
  return { pts, step: s };
}

export interface BedSun {
  bedId: string;
  /** Mean direct-sun hours over the bed on the study day. */
  hours: number;
  /** Hours at each sample point (same order as `pts`). */
  perPoint: number[];
  pts: Vec2[];
  step: number;
}

/**
 * Direct-sun hours for each bed on the study day of a month: the day is walked in
 * `stepMin` steps from sunrise to sunset; each step adds its length times the share of
 * sun reaching each sample point. The bed's figure is the mean over its points.
 */
export function bedSunHours(
  p: Project,
  casters: readonly Caster[],
  place: GardenPlace,
  month: number,
  stepMin = 15,
): BedSun[] {
  const beds = p.planting.beds.map((b) => ({ id: b.id, ...samplePoints(b.polygon) }));
  const acc = beds.map((b) => new Array<number>(b.pts.length).fill(0));
  const rs = sunriseSunset(place, month);
  if (rs) {
    for (let t0 = rs.rise; t0 < rs.set; t0 += stepMin) {
      const dt = Math.min(stepMin, rs.set - t0);
      const sun = sunAt(place, month, t0 + dt / 2);
      if (sun.elevation <= -0.833) continue;
      const pieces = shadowsAt(casters, sun, month);
      for (let i = 0; i < beds.length; i++) {
        const b = beds[i]!;
        const a = acc[i]!;
        for (let j = 0; j < b.pts.length; j++) a[j]! += (dt / 60) * sunShareAt(b.pts[j]!, pieces);
      }
    }
  }
  return beds.map((b, i) => {
    const per = acc[i]!.map((h) => Math.round(h * 100) / 100);
    return {
      bedId: b.id,
      hours: per.reduce((s, h) => s + h, 0) / per.length,
      perPoint: per,
      pts: b.pts,
      step: b.step,
    };
  });
}

/** Sun hours rounded to the half hour, as people read them. */
export const roundHalf = (h: number) => Math.round(h * 2) / 2;

/** "about 5½ hours of direct sun (June)" style figure and its light class. */
export function sunSummary(hours: number) {
  const r = roundHalf(hours);
  return { rounded: r, cls: lightClassOf(r) };
}

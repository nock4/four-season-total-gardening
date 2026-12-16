/**
 * Style generator: turns a region style + the conditions in each bed into ordinary
 * planting commands (placePlant, drawDrift, fillMatrix, scatter). `applyStyle` with `beds`
 * runs these through the executor, so the result is editable and undoes exactly.
 *
 * Layout follows the Oudolf plan idea: long, slightly wavy ribbons laid across the bed at
 * an angle, cut into drifts of one species each so neighbouring ribbons interlock, with a
 * matrix grass/sedge filling the gaps between ribbons and a few plants scattered through.
 */
import type { Command, Project, Style, Vec2 } from '@fstg/schemas';
import {
  area,
  bbox,
  buffer,
  contains,
  difference,
  disk,
  distanceToShape,
  intersection,
  minRotatedRect,
  outerRings,
  pointOnSurface,
  shapeOf,
  union,
  bufferLine,
  type Shape,
} from './geom';
import { conditionsAt, wireLimit, type SiteConditions } from './check';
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
}

/** Prefix used for ids of generated items, so restyling a bed can replace them. */
export const genPrefix = (bedId: string) => `${bedId}.`;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt3 = (p: Vec2): Vec2 => [r3(p[0]), r3(p[1])];

/** Hard fit: would this species trigger a light or water warning here? */
export function fitsHere(s: SpeciesTraits, c: SiteConditions): boolean {
  if (c.sunHours !== undefined) {
    if (s.minSunHours !== undefined && c.sunHours < s.minSunHours) return false;
    if (s.lightLevels && !s.lightLevels.includes('full') && c.sunHours >= 6) return false;
  }
  if (c.moisture && s.waterLevels && !s.waterLevels.includes(c.moisture)) return false;
  return true;
}
const soilOk = (s: SpeciesTraits, c: SiteConditions) =>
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
  const upkeep = opts.upkeep ?? 'medium';
  const budget = opts.budget ?? 'medium';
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

  bedIds.forEach((bedId, bedIndex) => {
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
    const fits = (id: string) => {
      const s = ctx.species[id];
      return !!s && fitsHere(s, cond);
    };
    const isWoody = (id: string) => {
      const u = ctx.species[id]?.unit;
      return u === 'shrub' || u === 'tree';
    };
    const used = new Set<string>();

    // ---- species pools that suit this bed
    const maxKinds = upkeep === 'low' ? 4 : upkeep === 'high' ? 9 : 6;
    let driftPool: Pick[] = [];
    let woodyPool: Pick[] = [];
    for (const pool of style.pools) {
      const ok = pool.species.filter(fits);
      const w = pool.weight / Math.max(1, ok.length);
      for (const id of ok) {
        const s = ctx.species[id]!;
        const pick = { id, weight: w * (soilOk(s, cond) ? 1 : 0.4) };
        if (isWoody(id)) woodyPool.push(pick);
        else if (s.unit === 'plug') driftPool.push(pick);
      }
    }
    if (driftPool.length < 3) {
      // the style's own list doesn't suit this spot: borrow fitting natives from the pack
      const extra = Object.values(ctx.species)
        .filter(
          (s) =>
            s.unit === 'plug' &&
            s.regionNative &&
            s.role !== 'matrix' &&
            fitsHere(s, cond) &&
            soilOk(s, cond) &&
            !driftPool.some((x) => x.id === s.id),
        )
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const s of extra) {
        if (driftPool.length >= 6) break;
        if (rng.next() < 0.5) continue;
        driftPool.push({ id: s.id, weight: 0.5 });
      }
      if (extra.length)
        notes.push(`${bed.label ?? bedId}: added fitting natives from the plant list`);
    }
    // keep the bed readable: a limited number of drift species
    if (driftPool.length > maxKinds) {
      const shuffled = [...driftPool].sort(() => rng.next() - 0.5);
      driftPool = shuffled.slice(0, maxKinds).sort((a, b) => a.id.localeCompare(b.id));
    }
    // fill bloom gaps (April to October) with a fitting native that flowers then
    const months = new Set<number>();
    for (const x of driftPool) for (const m of ctx.species[x.id]!.bloomMonths) months.add(m);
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
            !driftPool.some((x) => x.id === s.id),
        )
        .sort(
          (a, b) =>
            Number(soilOk(b, cond)) - Number(soilOk(a, cond)) ||
            b.bloomMonths.length - a.bloomMonths.length ||
            a.id.localeCompare(b.id),
        )[0];
      if (!add) continue;
      driftPool.push({ id: add.id, weight: 0.6 });
      for (const mm of add.bloomMonths) months.add(mm);
    }
    if (woodyPool.length > 3) woodyPool = woodyPool.slice(0, 3 + (upkeep === 'high' ? 1 : 0));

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

    // ---- ribbons of drifts
    const sh = style.drifts;
    const spacingMul = upkeep === 'low' ? 1.15 : upkeep === 'high' ? 0.95 : 1;
    const rowSpacing = sh.rowSpacing * spacingMul;
    const rowWidth = Math.min(sh.rowWidth, rowSpacing - 0.3);
    const [bx0, by0, bx1, by1] = bbox(bed.polygon);
    const longIsX = bx1 - bx0 >= by1 - by0;
    const slant =
      (sh.shape === 'ribbons' ? 0.95 : sh.shape === 'bands' ? 0.6 : 0.8) *
      (rng.next() < 0.5 ? -1 : 1) *
      (0.85 + rng.next() * 0.3);
    // ribbons cross the bed's short side on a slant, stepping along its length, so a
    // border reads as a run of long diagonal sweeps rather than a stack of patches
    const deep = Math.min(bx1 - bx0, by1 - by0) > 7;
    const theta = (longIsX === deep ? 0 : Math.PI / 2) + slant;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const toUV = (q: Vec2): Vec2 => [q[0] * cos + q[1] * sin, -q[0] * sin + q[1] * cos];
    const toXY = (u: number, v: number): Vec2 => pt3([u * cos - v * sin, u * sin + v * cos]);
    const ringsUV = outerRings(open).flat().map(toUV);
    if (!ringsUV.length) return;
    const [u0, v0, u1, v1] = bbox(ringsUV);
    const amp = Math.min(0.14, (rowSpacing - rowWidth) / 4);
    const minT = upkeep === 'low' ? 14 : 10;
    const maxT = upkeep === 'low' ? 26 : 22;
    let prevBand: { a: number; b: number; sid: string }[] = [];
    let n = 0;
    // ribbons come in touching pairs (so neighbours interlock), with a matrix gap between pairs
    const gap = Math.max(0.5, rowSpacing - rowWidth);
    const edge = () => {
      const f = 0.6 + rng.next() * 0.5;
      const ph = rng.next() * 6.28;
      return (u: number) => amp * Math.sin(u * f + ph);
    };
    let lower = edge();
    let bandNo = 0;
    for (let v = v0 - rowWidth * 0.35 + rng.next() * 0.3; driftPool.length && v < v1; bandNo++) {
      const upper = edge();
      const bw = rowWidth * (0.8 + rng.next() * 0.45); // ribbons vary in width
      const bottom: Vec2[] = [];
      const top: Vec2[] = [];
      for (let u = u0 - 2; u <= u1 + 2.01; u += 0.4) {
        bottom.push(toXY(u, v + lower(u)));
        top.push(toXY(u, v + bw + upper(u)));
      }
      const paired = bandNo % 2 === 0;
      const vNext = paired ? v + bw : v + bw + gap;
      lower = paired ? upper : edge();
      const vHere = v;
      v = vNext;
      const band = intersection(shapeOf([...bottom, ...top.reverse()]), open);
      if (area(band) < 0.5) continue;
      const shear = rowWidth * 0.35 * (rng.next() < 0.5 ? -1 : 1);
      const cur: { a: number; b: number; sid: string }[] = [];
      let last = '';
      for (const ringXY of outerRings(band)) {
        const [ru0, , ru1] = bbox(ringXY.map(toUV));
        const ringShape = shapeOf(ringXY);
        const ringArea = area(ringShape);
        // how many drifts this crossing holds: about 10-22 plants each (14-26 for low upkeep)
        const meanSp2 =
          driftPool.reduce((acc, x) => acc + ctx.species[x.id]!.spacing ** 2, 0) /
          Math.max(1, driftPool.length);
        let parts = Math.min(40, Math.max(1, Math.round(ringArea / meanSp2 / ((minT + maxT) / 2))));
        if (ringArea / meanSp2 / parts > maxT + 4) parts++;
        const step = (ru1 - ru0 + Math.abs(shear)) / parts;
        for (let i = 0; i < parts; i++) {
          const ua = ru0 - Math.abs(shear) + i * step - (i === 0 ? 0.05 : 0);
          const ub = ua + step + (i === parts - 1 ? 0.1 : 0);
          const overlapping = prevBand.filter((x) => x.b > ua && x.a < ub).map((x) => x.sid);
          const cut = shapeOf([
            toXY(i === 0 ? ua - 5 : ua, vHere - 2),
            toXY(i === parts - 1 ? ub + 5 : ub, vHere - 2),
            toXY((i === parts - 1 ? ub + 5 : ub) + shear, vHere + bw + 2),
            toXY((i === 0 ? ua - 5 : ua) + shear, vHere + bw + 2),
          ]);
          const piece = intersection(ringShape, cut);
          const pa = area(piece);
          // pick a species whose spacing gives a sensible count for this piece
          let sid: string | null = null;
          const avoid = new Set([last, ...overlapping]);
          for (let tries = 0; tries < 4 && !sid; tries++) {
            const cand = weightedPick(rng, driftPool, avoid);
            if (!cand) break;
            const c = Math.round(pa / ctx.species[cand]!.spacing ** 2);
            if (c >= K.DRIFT_MIN && c <= K.DRIFT_MAX) sid = cand;
            else avoid.add(cand);
          }
          if (!sid) continue;
          const s = ctx.species[sid]!;
          for (const ring of outerRings(piece)) {
            const g = shapeOf(ring);
            const c = Math.round(area(g) / (s.spacing * s.spacing));
            if (c < K.DRIFT_MIN || c > K.DRIFT_MAX) continue;
            if (!wideEnough(g) || !sightOk(p, s, g)) continue;
            const [long, short] = minRotatedRect(g);
            if (long / Math.max(short, 0.03) < 1.25) continue; // round blobs read badly
            n++;
            used.add(sid);
            cmds.push({
              type: 'drawDrift',
              id: `${pre}d${n}`,
              speciesId: sid,
              polygon: ring.map(pt3),
            });
            cur.push({ a: ua, b: ub, sid });
            last = sid;
          }
        }
      }
      prevBand = cur;
    }

    // ---- matrix: the fine grass or sedge everything sits in
    const matrixOk = style.matrixSpecies.filter(fits);
    let matrixId =
      matrixOk.find((id) => soilOk(ctx.species[id]!, cond)) ??
      matrixOk[bedIndex % Math.max(1, matrixOk.length)];
    if (!matrixId) {
      // no matrix grass suits the spot: use a fitting sedge/fern/groundcover instead
      const ground = Object.values(ctx.species)
        .filter(
          (s) => s.unit === 'plug' && s.regionNative && fitsHere(s, cond) && s.spacing <= 0.65,
        )
        .sort(
          (a, b) =>
            Number(b.role === 'matrix') - Number(a.role === 'matrix') ||
            Number(!used.has(b.id)) - Number(!used.has(a.id)) ||
            a.height - b.height ||
            a.id.localeCompare(b.id),
        );
      matrixId = ground[0]?.id;
      if (matrixId) notes.push(`${bed.label ?? bedId}: ground layer swapped to suit the spot`);
    }
    if (matrixId && sightOk(p, ctx.species[matrixId]!, open)) {
      used.add(matrixId);
      cmds.push({
        type: 'fillMatrix',
        fill: { id: `${pre}m`, speciesId: matrixId, polygon: bed.polygon },
      });
    }

    // ---- a few plants scattered through
    const scatterOk = style.scatterSpecies.filter(fits);
    if (scatterOk.length) {
      const sid = scatterOk[0]!;
      const s = ctx.species[sid]!;
      const per = upkeep === 'low' ? 12 : 8;
      const want = Math.round(
        Math.max(3, Math.min(60, usableArea / per)) *
          (budget === 'low' ? 0.6 : budget === 'high' ? 1.3 : 1),
      );
      const inner = buffer(open, -0.15);
      const [x0, y0, x1, y1] = bbox(outerRings(inner)[0] ?? []);
      const pts: Vec2[] = [];
      for (let t = 0; pts.length < want && t < want * 80; t++) {
        const q = pt3([x0 + rng.next() * (x1 - x0), y0 + rng.next() * (y1 - y0)]);
        if (!contains(inner, q)) continue;
        if (pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < Math.max(0.6, s.spacing * 2)))
          continue;
        pts.push(q);
      }
      if (
        pts.length &&
        p.site.sightZones.every(
          (z) => s.maxHeight <= z.maxHeight || pts.every((q) => !contains(shapeOf(z.polygon), q)),
        )
      ) {
        used.add(sid);
        cmds.push({ type: 'scatter', id: `${pre}s`, speciesId: sid, points: pts });
      }
    }
    if (!used.size) notes.push(`${bed.label ?? bedId}: nothing in this style suits the spot`);
  });
  return { cmds, notes };
}

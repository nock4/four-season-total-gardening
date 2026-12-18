/**
 * Exclusive footprints and quantities (port of the prototype kit's compute/totals).
 * Lengths in metres. Matrix fills are ordered masks: the first fill wins, and every
 * fill excludes hardscape, drifts, paths, shrub canopies and tree trunks.
 */
import type { Project, Totals, Vec2 } from '@fstg/schemas';
import {
  area,
  bufferLine,
  buffer,
  contains,
  difference,
  disk,
  intersection,
  lineLength,
  shapeOf,
  union,
  type Shape,
} from './geom';
import { roundHalfEven } from './rng';
import { withUserPlants, type EngineContext, type SpeciesTraits } from './traits';
import { K } from './constants';
import { objectFootprint } from './objects';

export interface DriftGeom {
  index: number;
  id: string;
  speciesId: string;
  count: number;
  shape: Shape;
  area: number;
}
export interface MatrixGeom {
  index: number;
  id: string;
  speciesId: string;
  shape: Shape;
  area: number;
  density: number;
  count: number;
  scatter: number;
}
export interface TreeGeom {
  id: string;
  speciesId: string | undefined;
  at: Vec2;
  crown: number;
  existing: boolean;
  height: number | undefined;
}
export interface PointItem {
  kind: 'woody' | 'scatter' | 'plant';
  id: string;
  speciesId: string;
  at: Vec2;
}

export interface Computed {
  house: Shape;
  hard: Shape;
  region: Shape;
  drifts: DriftGeom[];
  driftUnion: Shape;
  pathUnion: Shape;
  matrix: MatrixGeom[];
  trees: TreeGeom[];
  shrubs: PointItem[];
  points: PointItem[];
  lawn: Shape;
  rain: Shape;
  beds: Shape;
  yard: Shape;
  remainder: Shape;
  /** Footprints of placed objects that keep plants out (bench, patio, raised bed...). */
  blocked: Shape;
  /** Footprints of every placed object. */
  objects: { id: string; typeId: string; shape: Shape; blocks: boolean }[];
}

export function speciesOf(ctx: EngineContext, id: string): SpeciesTraits {
  const s = ctx.species[id];
  if (!s) throw new Error(`unknown species id ${id}`);
  return s;
}

export function isTree(ctx: EngineContext, speciesId: string): boolean {
  return ctx.species[speciesId]?.unit === 'tree';
}

export function pathStones(line: Vec2[], step: number): Vec2[] {
  const L = lineLength(line);
  const n = Math.floor(L / step + 1e-9) + 1;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) out.push(interpolate(line, i * step));
  return out;
}

function interpolate(line: Vec2[], d: number): Vec2 {
  let acc = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= d) {
      const t = l ? (d - acc) / l : 0;
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
    }
    acc += l;
  }
  return line[line.length - 1]!;
}

export function siteRegion(p: Project): Shape {
  return union([shapeOf(p.site.lot), shapeOf(p.site.rightOfWay)]);
}

export function compute(p: Project, packCtx: EngineContext): Computed {
  const ctx = withUserPlants(packCtx, p);
  const pl = p.planting;
  const house = shapeOf(p.site.house?.footprint);
  const hard = union([house, ...p.site.hardscape.map((h) => shapeOf(h.polygon))]);
  const drifts: DriftGeom[] = pl.drifts.map((d, index) => {
    const shape = shapeOf(d.polygon);
    return { index, id: d.id, speciesId: d.speciesId, count: d.count, shape, area: area(shape) };
  });
  const driftUnion = union(drifts.map((d) => d.shape));
  const pathUnion = union(
    pl.paths.map((path) => bufferLine(path.line, (path.width || K.DEFAULT_PATH_WIDTH) / 2)),
  );

  const trees: TreeGeom[] = [];
  for (const t of p.site.existingTrees) {
    if (t.remove) continue;
    trees.push({
      id: t.id,
      speciesId: t.speciesId,
      at: t.at,
      crown: t.crownDiameter,
      existing: true,
      height: t.height,
    });
  }
  const shrubs: PointItem[] = [];
  for (const w of pl.woody) {
    if (isTree(ctx, w.speciesId)) {
      const s = speciesOf(ctx, w.speciesId);
      trees.push({
        id: w.id,
        speciesId: w.speciesId,
        at: w.at,
        crown: w.crownDiameter ?? s.spread,
        existing: false,
        height: undefined,
      });
    } else {
      shrubs.push({ kind: 'woody', id: w.id, speciesId: w.speciesId, at: w.at });
    }
  }
  const shrubDisks = union(
    shrubs.map((w) => disk(w.at, (speciesOf(ctx, w.speciesId).spread / 2) * K.SHRUB_DISK_FACTOR)),
  );
  const trunkDisks = union(trees.map((t) => disk(t.at, K.TRUNK_RADIUS)));

  const points: PointItem[] = [];
  for (const s of pl.scatter)
    for (const at of s.points)
      points.push({ kind: 'scatter', id: s.id, speciesId: s.speciesId, at });
  for (const pt of pl.plants)
    points.push({ kind: 'plant', id: pt.id, speciesId: pt.speciesId, at: pt.at });

  const objects = p.objects.map((o) => {
    const t = ctx.objects?.[o.typeId];
    return {
      id: o.id,
      typeId: o.typeId,
      shape: shapeOf(objectFootprint(o, t)),
      blocks: t ? t.blocksPlanting : true,
    };
  });
  const blocked = union(objects.filter((o) => o.blocks).map((o) => o.shape));
  let taken = union([hard, driftUnion, pathUnion, shrubDisks, trunkDisks, blocked]);
  const region = siteRegion(p);
  const matrix: MatrixGeom[] = [];
  pl.matrix.forEach((m, index) => {
    const shape = difference(intersection(shapeOf(m.polygon), region), taken);
    const s = speciesOf(ctx, m.speciesId);
    const density = m.density ?? 1 / (s.spacing * s.spacing);
    const a = area(shape);
    const grown = buffer(shape, K.SCATTER_TOL);
    const nScatter = points.filter((q) => contains(grown, q.at)).length;
    const count = Math.max(0, roundHalfEven(a * density) - nScatter);
    matrix.push({
      index,
      id: m.id,
      speciesId: m.speciesId,
      shape,
      area: a,
      density,
      count,
      scatter: nScatter,
    });
    taken = union([taken, shape]);
  });

  const lawn = union(pl.lawn.map((l) => shapeOf(l.polygon)));
  const rain = union(pl.rainGardens.map((r) => shapeOf(r.polygon)));
  const beds = pl.beds.length
    ? union(pl.beds.map((b) => shapeOf(b.polygon)))
    : union([...matrix.map((m) => m.shape), driftUnion, rain]);
  const yard = difference(region, house);
  const remainder = difference(yard, union([hard, beds, lawn, pathUnion, blocked]));
  return {
    house,
    hard,
    region,
    drifts,
    driftUnion,
    pathUnion,
    matrix,
    trees,
    shrubs,
    points,
    lawn,
    rain,
    beds,
    yard,
    remainder,
    blocked,
    objects,
  };
}

export function totals(p: Project, ctx: EngineContext, c: Computed = compute(p, ctx)): Totals {
  const q: Record<string, number> = {};
  const add = (k: string, n: number) => {
    q[k] = (q[k] ?? 0) + n;
  };
  for (const d of c.drifts) add(d.speciesId, d.count);
  for (const m of c.matrix) add(m.speciesId, m.count);
  for (const pt of c.points) add(pt.speciesId, 1);
  for (const w of p.planting.woody) add(w.speciesId, 1);
  const units = { plug: 0, bulb: 0, shrub: 0, tree: 0 };
  let lo = 0;
  let hi = 0;
  const bloom = new Array<number>(12).fill(0);
  for (const [k, n] of Object.entries(q)) {
    const s = speciesOf(ctx, k);
    const mult = s.unit === 'bulb' && p.options.bulbTrios ? 3 : 1;
    units[s.unit] += n * mult;
    lo += n * mult * s.costLow;
    hi += n * mult * s.costHigh;
    if (n > 0) for (const m of s.bloomMonths) bloom[m - 1] = (bloom[m - 1] ?? 0) + 1;
  }
  let rowShare: number | null = null;
  if (p.site.rightOfWay) {
    const bedArea = area(c.beds);
    rowShare = bedArea ? area(intersection(c.beds, shapeOf(p.site.rightOfWay))) / bedArea : 0;
  }
  const stones = p.planting.paths
    .filter((path) => path.kind === 'stones')
    .reduce(
      (acc, path) => acc + pathStones(path.line, path.step ?? K.DEFAULT_STONE_STEP).length,
      0,
    );
  return {
    quantities: q,
    units,
    cost: { low: lo, high: hi, currency: 'USD' },
    areas: {
      beds: area(c.beds),
      lawn: area(c.lawn),
      remainder: area(c.remainder),
      rightOfWayShare: rowShare,
    },
    stones,
    bloomMonths: bloom,
  };
}

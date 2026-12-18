/**
 * Stake-out grid for the install sheet: string lines every 5 ft (or 1 m) from one named
 * corner, columns lettered west to east and rows numbered north to south, and in each cell
 * how many of each plant go there. Drift and ground-layer counts are shared out by how much
 * of the drift lies in each cell (largest remainder, so the cells add up to the drift);
 * single plants, shrubs and trees count in the cell they stand in.
 */
import type { Project, Vec2 } from '@fstg/schemas';
import {
  area,
  contains,
  intersection,
  outerRings,
  shapeOf,
  type Computed,
  type Shape,
} from '@fstg/engine';
import { bounds } from './geo';
import { references, referenceFor, type Reference } from './install';
import type { KeyEntry } from './key';
import type { UnitSystem } from './units';

export const STEP_M: Record<UnitSystem, number> = { ft: 5 * 0.3048, m: 1 };

/** A, B, … Z, AA, AB … */
export function colLabel(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export interface CellCount {
  sid: string;
  /** Plan key number. */
  n: number;
  name: string;
  count: number;
}

export interface StakeCell {
  col: number;
  row: number;
  /** "C4" */
  label: string;
  counts: CellCount[];
}

export interface StakeGrid {
  step: number;
  /** Top-left (north-west) corner of the grid, plan metres. */
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  anchor: Reference;
  /** The cell whose north-west corner is the anchor. */
  anchorCell: string;
  /** Cells with plants, west to east then north to south. */
  cells: StakeCell[];
  /** Outlines to draw (clipped to the scope). */
  shapes: { sid: string; n: number; layer: 'drift' | 'matrix'; rings: Vec2[][] }[];
  points: { sid: string; n: number; at: Vec2 }[];
  /** The area being staked out (lot or bed outline). */
  outline: Vec2[];
  total: number;
}

export type LegendSymbol = 'drift' | 'ground' | 'dots' | 'single' | 'woody';
export interface LegendEntry {
  sid: string;
  n: number;
  name: string;
  colour: string;
  edge: string;
  /** How it is drawn on the grid: filled patch, dashed ground layer, dots, one dot, ring. */
  symbols: LegendSymbol[];
  count: number;
  /** Ground-layer plants only: which of GROUND_STYLES draws it, so each one looks different. */
  ground?: number;
}

/**
 * Ground-layer (matrix) plants share pale colours, so each gets its own outline dash and
 * fill texture: plain, stipple, hatch, cross-hatch, then the dashes repeat with new fills.
 */
export const GROUND_STYLES: { dash: number[]; fill: 'plain' | 'stipple' | 'hatch' | 'cross' }[] = [
  { dash: [3, 2], fill: 'plain' },
  { dash: [1, 1.5], fill: 'stipple' },
  { dash: [6, 2, 1, 2], fill: 'hatch' },
  { dash: [4, 1], fill: 'cross' },
];
export const groundStyle = (i: number) => GROUND_STYLES[i % GROUND_STYLES.length]!;

/** "a", "b", … "z", "aa": plant keys on the sheet, unlike the column letters and counts. */
export function plantLetter(i: number): string {
  return colLabel(i).toLowerCase();
}

/**
 * The sheet's plant key: every species counted in any square, with how it is drawn and its
 * total over the squares (so the key adds up to the header and to the squares).
 */
export function stakeLegend(g: StakeGrid, key: KeyEntry[]): LegendEntry[] {
  const keyOf = new Map(key.map((e) => [e.id, e]));
  const out = new Map<string, LegendEntry>();
  for (const c of g.cells)
    for (const x of c.counts) {
      const k = keyOf.get(x.sid);
      const e = out.get(x.sid) ?? {
        sid: x.sid,
        n: x.n,
        name: x.name,
        colour: k?.colour ?? '#c8c8c8',
        edge: k?.edge ?? '#333333',
        symbols: [],
        count: 0,
      };
      e.count += x.count;
      out.set(x.sid, e);
    }
  for (const e of out.values()) {
    const sy = new Set<LegendSymbol>();
    for (const s of g.shapes)
      if (s.sid === e.sid) sy.add(s.layer === 'matrix' ? 'ground' : 'drift');
    if (g.points.some((q) => q.sid === e.sid)) {
      const layer = keyOf.get(e.sid)?.layer;
      sy.add(layer === 'woody' ? 'woody' : layer === 'single' ? 'single' : 'dots');
    }
    e.symbols = [...sy];
  }
  const sorted = [...out.values()].sort((a, b) => a.n - b.n || a.name.localeCompare(b.name));
  let gi = 0;
  for (const e of sorted) if (e.symbols.includes('ground')) e.ground = gi++;
  return sorted;
}

/** Share `total` over weights, rounding so the parts add up exactly (largest remainder). */
export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0) || total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i]!++;
    left--;
  }
  return out;
}

const shapeBox = (s: Shape) => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const ring of outerRings(s))
    for (const [x, y] of ring) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return { x0, y0, x1, y1 };
};

export interface StakeOptions {
  /** 'lot' or a bed id. */
  scope: string;
  /** Reference id (e.g. "house-NW"); default: the nearest, preferring the house. */
  anchorId?: string;
  units: UnitSystem;
}

export function stakeGrid(
  p: Project,
  c: Computed,
  key: KeyEntry[],
  o: StakeOptions,
): StakeGrid | null {
  const bed = o.scope === 'lot' ? null : p.planting.beds.find((b) => b.id === o.scope);
  if (o.scope !== 'lot' && !bed) return null;
  const outline = bed ? bed.polygon : p.site.lot;
  const scope = shapeOf(outline);
  const refs = references(p);
  const b = bounds(outline);
  const anchor =
    refs.find((r) => r.id === o.anchorId) ??
    (bed
      ? referenceFor(refs, [b.x + b.w / 2, b.y + b.h / 2])
      : refs.find((r) => r.id === 'lot-NW'));
  if (!anchor) return null;
  const step = STEP_M[o.units];
  // grid lines run through the anchor; the grid covers the area and the anchor
  const minx = Math.min(b.x, anchor.at[0]);
  const miny = Math.min(b.y, anchor.at[1]);
  const maxx = Math.max(b.x + b.w, anchor.at[0]);
  const maxy = Math.max(b.y + b.h, anchor.at[1]);
  const eps = 1e-6;
  const x0 = anchor.at[0] + Math.floor((minx - anchor.at[0]) / step + eps) * step;
  const y0 = anchor.at[1] + Math.floor((miny - anchor.at[1]) / step + eps) * step;
  const cols = Math.max(1, Math.ceil((maxx - x0) / step - eps));
  const rows = Math.max(1, Math.ceil((maxy - y0) / step - eps));
  const ac = Math.round((anchor.at[0] - x0) / step);
  const ar = Math.round((anchor.at[1] - y0) / step);
  const keyOf = new Map(key.map((e) => [e.id, e]));
  const cellAt = (pt: Vec2): [number, number] => [
    Math.min(cols - 1, Math.max(0, Math.floor((pt[0] - x0) / step))),
    Math.min(rows - 1, Math.max(0, Math.floor((pt[1] - y0) / step))),
  ];
  const tally = new Map<string, Map<string, number>>(); // "col,row" -> sid -> count
  const bump = (col: number, row: number, sid: string, n: number) => {
    if (n <= 0) return;
    const k = `${col},${row}`;
    const m = tally.get(k) ?? new Map<string, number>();
    m.set(sid, (m.get(sid) ?? 0) + n);
    tally.set(k, m);
  };
  const shapes: StakeGrid['shapes'] = [];
  const spread = (sid: string, count: number, shape: Shape, layer: 'drift' | 'matrix') => {
    const inScope = bed ? intersection(shape, scope) : shape;
    const full = area(shape);
    const a = area(inScope);
    if (!(a > 1e-6) || !(full > 0)) return;
    const n = Math.round((count * a) / full);
    const bx = shapeBox(inScope);
    const cand: [number, number, number][] = [];
    for (let col = Math.floor((bx.x0 - x0) / step); col <= Math.floor((bx.x1 - x0) / step); col++)
      for (
        let row = Math.floor((bx.y0 - y0) / step);
        row <= Math.floor((bx.y1 - y0) / step);
        row++
      ) {
        if (col < 0 || row < 0 || col >= cols || row >= rows) continue;
        const cx = x0 + col * step;
        const cy = y0 + row * step;
        const cell = shapeOf([
          [cx, cy],
          [cx + step, cy],
          [cx + step, cy + step],
          [cx, cy + step],
        ]);
        const w = area(intersection(inScope, cell));
        if (w > 1e-6) cand.push([col, row, w]);
      }
    apportion(
      n,
      cand.map((x) => x[2]),
    ).forEach((k, i) => bump(cand[i]![0], cand[i]![1], sid, k));
    shapes.push({ sid, n: keyOf.get(sid)?.n ?? 0, layer, rings: outerRings(inScope) });
  };
  for (const d of c.drifts) spread(d.speciesId, d.count, d.shape, 'drift');
  for (const m of c.matrix) spread(m.speciesId, m.count, m.shape, 'matrix');
  const points: StakeGrid['points'] = [];
  const pts = [
    ...c.points.map((x) => ({ sid: x.speciesId, at: x.at })),
    ...c.shrubs.map((x) => ({ sid: x.speciesId, at: x.at })),
    ...c.trees
      .filter((t) => !t.existing && t.speciesId)
      .map((t) => ({ sid: t.speciesId!, at: t.at })),
  ];
  for (const x of pts) {
    if (bed && !contains(scope, x.at)) continue;
    const [col, row] = cellAt(x.at);
    bump(col, row, x.sid, 1);
    points.push({ sid: x.sid, n: keyOf.get(x.sid)?.n ?? 0, at: x.at });
  }
  const cells: StakeCell[] = [];
  let total = 0;
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const m = tally.get(`${col},${row}`);
      if (!m) continue;
      const counts = [...m.entries()]
        .map(([sid, count]) => ({
          sid,
          count,
          n: keyOf.get(sid)?.n ?? 0,
          name: keyOf.get(sid)?.name ?? sid,
        }))
        .sort((a, b) => a.n - b.n);
      total += counts.reduce((s, x) => s + x.count, 0);
      cells.push({ col, row, label: `${colLabel(col)}${row + 1}`, counts });
    }
  return {
    step,
    x0,
    y0,
    cols,
    rows,
    anchor,
    // on the east or south edge this names the grid line past the last square
    anchorCell: `${colLabel(ac)}${ar + 1}`,
    cells,
    shapes,
    points,
    outline,
    total,
  };
}

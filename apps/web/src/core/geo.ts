/** Small plan-geometry helpers (metres; x east, y south). */
import type { Vec2 } from '@fstg/schemas';

export const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function polyArea(poly: readonly Vec2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

export function polyCentroid(poly: readonly Vec2[]): Vec2 {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const f = p[0] * q[1] - q[0] * p[1];
    a += f;
    cx += (p[0] + q[0]) * f;
    cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = poly.length || 1;
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPoly(pt: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

export function bounds(pts: readonly Vec2[]): { x: number; y: number; w: number; h: number } {
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const round3 = (v: number) => Math.round(v * 1000) / 1000;
export const roundPt = (p: Vec2): Vec2 => [round3(p[0]), round3(p[1])];

/** Snap to a grid step, or to a nearby existing vertex first (within `reach` metres). */
export function snapPoint(
  p: Vec2,
  opts: { step: number; enabled: boolean; vertices?: readonly Vec2[]; reach?: number },
): Vec2 {
  if (!opts.enabled) return roundPt(p);
  if (opts.vertices && opts.reach) {
    let best: Vec2 | null = null;
    let bd = opts.reach;
    for (const v of opts.vertices) {
      const d = dist(v, p);
      if (d <= bd) {
        bd = d;
        best = v;
      }
    }
    if (best) return [best[0], best[1]];
  }
  const s = opts.step;
  return roundPt([Math.round(p[0] / s) * s, Math.round(p[1] / s) * s]);
}

/** Ramer-Douglas-Peucker line simplification (for freehand drifts). */
export function simplify(pts: readonly Vec2[], tolerance: number): Vec2[] {
  if (pts.length <= 3) return pts.map((p) => [p[0], p[1]] as Vec2);
  const keep = new Array<boolean>(pts.length).fill(false);
  keep[0] = keep[pts.length - 1] = true;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const A = pts[a]!;
    const B = pts[b]!;
    const len = dist(A, B) || 1e-9;
    let worst = -1;
    let wd = tolerance;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i]!;
      const d = Math.abs((B[0] - A[0]) * (A[1] - P[1]) - (A[0] - P[0]) * (B[1] - A[1])) / len;
      if (d > wd) {
        wd = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = true;
      stack.push([a, worst], [worst, b]);
    }
  }
  return pts.filter((_, i) => keep[i]).map((p) => [p[0], p[1]] as Vec2);
}

/** Rotate a point about a centre, counter-clockwise on the plan (same sense as the engine). */
export function rotatePt(v: Vec2, c: Vec2, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = v[0] - c[0];
  const dy = v[1] - c[1];
  return [c[0] + dx * cos + dy * sin, c[1] - dx * sin + dy * cos];
}

export const translatePt = (v: Vec2, by: Vec2): Vec2 => [v[0] + by[0], v[1] + by[1]];

/** True when a ring crosses itself (ignores adjacent edges). */
export function selfIntersects(poly: readonly Vec2[]): boolean {
  const n = poly.length;
  const cross = (a: Vec2, b: Vec2, c: Vec2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j]!;
      const d = poly[(j + 1) % n]!;
      if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
    }
  }
  return false;
}

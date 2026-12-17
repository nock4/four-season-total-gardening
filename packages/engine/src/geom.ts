/**
 * Planar geometry on top of clipper-lib (integer coordinates, scaled).
 * A Shape is a set of rings with consistent orientation (outer CCW-positive, holes opposite),
 * which is what Clipper returns from every boolean/offset operation.
 */
import ClipperLib from 'clipper-lib';
import type { Vec2 } from '@fstg/schemas';

export interface IntPoint {
  X: number;
  Y: number;
}
export type Ring = IntPoint[];
export type Shape = Ring[];

const SCALE = 1e4; // 0.1 mm resolution
const CIRCLE_SEGMENTS = 64;
// arc tolerance as a fraction of radius giving ~64 segments per full circle
const ARC_FRACTION = 1 - Math.cos(Math.PI / CIRCLE_SEGMENTS);

const toInt = (p: Vec2): IntPoint => ({ X: Math.round(p[0] * SCALE), Y: Math.round(p[1] * SCALE) });
const toVec = (p: IntPoint): Vec2 => [p.X / SCALE, p.Y / SCALE];

export const EMPTY: Shape = [];

function run(clipType: number, subject: Shape[], clip: Shape[] = []): Shape {
  const c = new ClipperLib.Clipper();
  for (const s of subject) if (s.length) c.AddPaths(s, ClipperLib.PolyType.ptSubject, true);
  for (const s of clip) if (s.length) c.AddPaths(s, ClipperLib.PolyType.ptClip, true);
  const out: Shape = [];
  c.Execute(clipType, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
}

/** Normalise a raw polygon (any orientation, possibly self-intersecting) into a Shape. */
export function shapeOf(poly: readonly Vec2[] | undefined | null): Shape {
  if (!poly || poly.length < 3) return [];
  return run(ClipperLib.ClipType.ctUnion, [[poly.map(toInt)]]);
}

export function union(shapes: Shape[]): Shape {
  const nonEmpty = shapes.filter((s) => s.length);
  if (!nonEmpty.length) return [];
  return run(ClipperLib.ClipType.ctUnion, nonEmpty);
}
export const intersection = (a: Shape, b: Shape): Shape =>
  a.length && b.length ? run(ClipperLib.ClipType.ctIntersection, [a], [b]) : [];
export const difference = (a: Shape, b: Shape): Shape =>
  !a.length ? [] : !b.length ? a : run(ClipperLib.ClipType.ctDifference, [a], [b]);

export function area(s: Shape): number {
  let a = 0;
  for (const r of s) a += ClipperLib.Clipper.Area(r);
  return Math.abs(a) / (SCALE * SCALE);
}

/** Round-join offset. Negative distance erodes. */
export function buffer(s: Shape, d: number): Shape {
  if (!s.length) return [];
  if (d === 0) return s;
  const co = new ClipperLib.ClipperOffset(2, Math.max(1, Math.abs(d) * SCALE * ARC_FRACTION));
  co.AddPaths(s, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out: Shape = [];
  co.Execute(out, d * SCALE);
  return out;
}

/** Buffer an open polyline with round caps (a path footprint). */
export function bufferLine(line: readonly Vec2[], halfWidth: number): Shape {
  if (line.length < 2 || halfWidth <= 0) return [];
  const co = new ClipperLib.ClipperOffset(2, Math.max(1, halfWidth * SCALE * ARC_FRACTION));
  co.AddPath(line.map(toInt), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etOpenRound);
  const out: Shape = [];
  co.Execute(out, halfWidth * SCALE);
  return union([out]);
}

export function disk(c: Vec2, r: number): Shape {
  if (r <= 0) return [];
  const ring: Vec2[] = [];
  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const t = (2 * Math.PI * i) / CIRCLE_SEGMENTS;
    ring.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
  }
  return shapeOf(ring);
}

/** Inside or on the boundary. */
export function contains(s: Shape, p: Vec2): boolean {
  const ip = toInt(p);
  let n = 0;
  for (const r of s) {
    const res = ClipperLib.Clipper.PointInPolygon(ip, r);
    if (res === -1) return true;
    if (res === 1) n++;
  }
  return n % 2 === 1;
}

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distanceToLine(p: Vec2, line: readonly Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < line.length; i++) d = Math.min(d, segDist(p, line[i]!, line[i + 1]!));
  return d;
}

/** 0 inside, else distance to the nearest boundary. */
export function distanceToShape(s: Shape, p: Vec2): number {
  if (!s.length) return Infinity;
  if (contains(s, p)) return 0;
  let d = Infinity;
  for (const r of s) {
    const v = r.map(toVec);
    for (let i = 0; i < v.length; i++) d = Math.min(d, segDist(p, v[i]!, v[(i + 1) % v.length]!));
  }
  return d;
}

export const ringToVecs = (r: Ring): Vec2[] => r.map(toVec);

/** Each outer ring as its own polygon (holes dropped), largest first. */
export function outerRings(s: Shape): Vec2[][] {
  const sign = outerSign(s);
  return s
    .map((r) => ({ r, a: ClipperLib.Clipper.Area(r) }))
    .filter((x) => Math.sign(x.a) === sign)
    .sort((a, b) => Math.abs(b.a) - Math.abs(a.a))
    .map((x) => x.r.map(toVec));
}

/** Signed-area sign of outer rings (the largest ring is always an outer ring). */
function outerSign(s: Shape): number {
  let best = 0;
  for (const r of s) {
    const a = ClipperLib.Clipper.Area(r);
    if (Math.abs(a) > Math.abs(best)) best = a;
  }
  return Math.sign(best);
}

/** True when the shape has a hole. */
export function hasHoles(s: Shape): boolean {
  const sign = outerSign(s);
  return s.some((r) => Math.sign(ClipperLib.Clipper.Area(r)) === -sign);
}

/** Outer ring with the largest area. */
export function exterior(s: Shape): Vec2[] {
  let best: Ring | null = null;
  let ba = -1;
  for (const r of s) {
    const a = Math.abs(ClipperLib.Clipper.Area(r));
    if (a > ba) {
      ba = a;
      best = r;
    }
  }
  return best ? best.map(toVec) : [];
}

export function ringLength(ring: readonly Vec2[]): number {
  let l = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    l += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return l;
}

export function lineLength(line: readonly Vec2[]): number {
  let l = 0;
  for (let i = 0; i + 1 < line.length; i++)
    l += Math.hypot(line[i + 1]![0] - line[i]![0], line[i + 1]![1] - line[i]![1]);
  return l;
}

/** Length of a closed ring that lies inside a shape (exact, via open-path clipping). */
export function ringLengthInside(ring: readonly Vec2[], s: Shape): number {
  if (!s.length || ring.length < 2) return 0;
  const c = new ClipperLib.Clipper();
  const closed = [...ring, ring[0]!].map(toInt);
  c.AddPath(closed, ClipperLib.PolyType.ptSubject, false);
  c.AddPaths(s, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(
    ClipperLib.ClipType.ctIntersection,
    tree,
    ClipperLib.PolyFillType.pftNonZero,
    ClipperLib.PolyFillType.pftNonZero,
  );
  const open = ClipperLib.Clipper.OpenPathsFromPolyTree(tree) as Ring[];
  return open.reduce((acc, r) => acc + lineLength(r.map(toVec)), 0);
}

export function centroid(s: Shape): Vec2 {
  const r = exterior(s);
  if (!r.length) return [0, 0];
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i]!;
    const [x1, y1] = r[(i + 1) % r.length]!;
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-12) return r[0]!;
  return [cx / (3 * a), cy / (3 * a)];
}

/** A point guaranteed inside (centroid when it is inside, else a vertex-nudged fallback). */
export function pointOnSurface(s: Shape): Vec2 {
  const c = centroid(s);
  if (contains(s, c)) return c;
  const e = exterior(s);
  for (let i = 0; i < e.length; i++) {
    const a = e[i]!;
    const b = e[(i + 2) % e.length]!;
    const m: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (contains(s, m)) return m;
  }
  return c;
}

function convexHull(pts: Vec2[]): Vec2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0)
      upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Side lengths [long, short] of the minimum-area rotated bounding rectangle. */
export function minRotatedRect(s: Shape): [number, number] {
  const pts = s.flatMap((r) => r.map(toVec));
  const h = convexHull(pts);
  if (h.length < 3) return [0, 0];
  let best: [number, number] = [0, 0];
  let bestArea = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i]!;
    const b = h[(i + 1) % h.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const q of h) {
      const u = q[0] * ux + q[1] * uy;
      const v = -q[0] * uy + q[1] * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const d = maxV - minV;
    if (w * d < bestArea) {
      bestArea = w * d;
      best = [Math.max(w, d), Math.min(w, d)];
    }
  }
  return best;
}

/** True when a simple polygon ring has no self-intersections. */
export function isSimple(poly: readonly Vec2[]): boolean {
  const n = poly.length;
  const orient = (a: Vec2, b: Vec2, c: Vec2) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || j === (i + 1) % n) continue;
      const c = poly[j]!;
      const d = poly[(j + 1) % n]!;
      if (orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0)
        return false;
    }
  }
  return true;
}

export function bbox(poly: readonly Vec2[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of poly) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

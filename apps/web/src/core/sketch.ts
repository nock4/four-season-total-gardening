/**
 * Hand-drawn plan shapes (SVG path strings, metres). Deterministic per id so the drawing
 * doesn't shimmer between renders.
 */
import type { Vec2 } from '@fstg/schemas';
import { hashString, createRng } from '@fstg/engine';

// Round the paint only. Limit the inset on short edges and at high zoom.
export function driftPath(pts: readonly Vec2[], radius: number): string {
  if (pts.length < 3) return polyPath(pts);
  return (
    pts
      .map(([x, y], i) => {
        const toward = ([a, b]: Vec2) => {
          const t = Math.min(0.43, radius / (Math.hypot(a - x, b - y) || 1));
          return `${f(x + (a - x) * t)} ${f(y + (b - y) * t)}`;
        };
        return `${i ? 'L' : 'M'}${toward(pts[(i + pts.length - 1) % pts.length]!)}Q${f(x)} ${f(y)} ${toward(pts[(i + 1) % pts.length]!)}`;
      })
      .join('') + 'Z'
  );
}

const f = (n: number) => (Math.round(n * 1000) / 1000).toString();

/** Straight polygon path. */
export function polyPath(pts: readonly Vec2[], closed = true): string {
  if (!pts.length) return '';
  return pts.map((p, i) => `${i ? 'L' : 'M'}${f(p[0])} ${f(p[1])}`).join('') + (closed ? 'Z' : '');
}

/** Closed Catmull-Rom curve through the points: soft, drift-like outlines. */
export function blobPath(pts: readonly Vec2[], tension = 0.5): string {
  const n = pts.length;
  if (n < 3) return polyPath(pts);
  const at = (i: number) => pts[((i % n) + n) % n]!;
  let d = `M${f(at(0)[0])} ${f(at(0)[1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const t = tension / 3;
    const c1: Vec2 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];
    const c2: Vec2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + 'Z';
}

/** A slightly wobbly, pencil-like outline (edges subdivided and nudged sideways). */
export function sketchPath(
  pts: readonly Vec2[],
  seedKey: string,
  amp = 0.05,
  closed = true,
): string {
  const rng = createRng(hashString(seedKey) >>> 0);
  const out: Vec2[] = [];
  const n = pts.length;
  const edges = closed ? n : n - 1;
  for (let i = 0; i < edges; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.min(24, Math.round(len / 0.8)));
    const nx = -(b[1] - a[1]) / (len || 1);
    const ny = (b[0] - a[0]) / (len || 1);
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const j = k === 0 ? 0 : (rng.next() - 0.5) * 2 * amp;
      out.push([a[0] + (b[0] - a[0]) * t + nx * j, a[1] + (b[1] - a[1]) * t + ny * j]);
    }
  }
  if (!closed && n) out.push(pts[n - 1]!);
  return polyPath(out, closed);
}

/** A scalloped tree/shrub crown, as drawn on landscape plans. */
export function crownPath(c: Vec2, r: number, seedKey: string): string {
  const rng = createRng(hashString(seedKey) >>> 0);
  const lobes = Math.max(7, Math.min(16, Math.round(r * 3 + 6)));
  const pts: Vec2[] = [];
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rng.next() * 0.15;
    const rr = r * (0.94 + rng.next() * 0.08);
    pts.push([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr]);
  }
  // arcs bulging outward between lobe points
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 0; i < lobes; i++) {
    const q = pts[(i + 1) % lobes]!;
    const lobeR = (Math.PI * r) / lobes;
    d += `A${f(lobeR)} ${f(lobeR)} 0 0 1 ${f(q[0])} ${f(q[1])}`;
  }
  return d + 'Z';
}

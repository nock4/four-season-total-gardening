/**
 * Measure tool maths: a line's length, a shape's area, and how much mulch or gravel covers
 * an area at a chosen depth (cubic yards or cubic metres, and 2 cu ft bags).
 */
import type { Vec2 } from '@fstg/schemas';
import { fmtArea, fmtFtIn, type UnitSystem } from './units';

export const M_PER_FT = 0.3048;
export const M_PER_IN = 0.0254;
/** One cubic yard in cubic metres. */
export const M3_PER_CU_YD = 0.764554857984;
/** One cubic foot in cubic metres. */
export const M3_PER_CU_FT = 0.028316846592;
/** Bagged mulch and gravel at garden centres: 2 cu ft a bag. */
export const BAG_CU_FT = 2;

/** Total length along the points, metres. */
export function pathLength(pts: readonly Vec2[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++)
    d += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  return d;
}

/** Area inside the points (closed shape), square metres. */
export function polygonArea(pts: readonly Vec2[]): number {
  if (pts.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

export interface Materials {
  /** Volume, cubic metres. */
  m3: number;
  cuYd: number;
  cuFt: number;
  /** 2 cu ft bags, rounded up. */
  bags: number;
}

/** Mulch or gravel for an area (m²) at a depth (m). */
export function materials(areaM2: number, depthM: number): Materials {
  const m3 = Math.max(0, areaM2) * Math.max(0, depthM);
  const cuFt = m3 / M3_PER_CU_FT;
  // a hair under a whole bag still needs that bag, but float noise shouldn't add one
  const bags = m3 > 0 ? Math.ceil(cuFt / BAG_CU_FT - 1e-9) : 0;
  return { m3, cuYd: m3 / M3_PER_CU_YD, cuFt, bags };
}

/** Depth choices: inches (ft) or centimetres (m), with the usual 2-3 in for mulch. */
export const DEPTHS: Record<UnitSystem, { label: string; m: number }[]> = {
  ft: [1, 2, 3, 4].map((n) => ({ label: `${n} in`, m: n * M_PER_IN })),
  m: [2.5, 5, 7.5, 10].map((n) => ({ label: `${n} cm`, m: n / 100 })),
};
export const DEFAULT_DEPTH: Record<UnitSystem, number> = { ft: 2 * M_PER_IN, m: 0.05 };

const round1 = (n: number) =>
  n >= 10 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString();

/** "1.5 cu yd (21 bags of 2 cu ft)" or "1.2 m³ (21 bags of 2 cu ft)". */
export function volumeText(v: Materials, u: UnitSystem): string {
  const bags = `${v.bags} bag${v.bags === 1 ? '' : 's'} of 2 cu ft, rounded up`;
  return u === 'ft' ? `${round1(v.cuYd)} cu yd (${bags})` : `${round1(v.m3)} m³ (${bags})`;
}

/** The text that goes on the clipboard (or into a pinned note). */
export function measureText(
  pts: readonly Vec2[],
  closed: boolean,
  u: UnitSystem,
  stuff?: { what: 'mulch' | 'gravel'; depthLabel: string; depthM: number },
): string {
  const parts: string[] = [];
  if (closed && pts.length >= 3) {
    const a = polygonArea(pts);
    parts.push(`Area ${fmtArea(a, u)}`, `perimeter ${fmtFtIn(pathLength([...pts, pts[0]!]), u)}`);
    if (stuff)
      parts.push(
        `${stuff.what} at ${stuff.depthLabel}: ${volumeText(materials(a, stuff.depthM), u)}`,
      );
  } else parts.push(`Length ${fmtFtIn(pathLength(pts), u)}`);
  return parts.join(' · ');
}

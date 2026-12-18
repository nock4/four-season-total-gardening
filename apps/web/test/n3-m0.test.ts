/** N3 M0: NAIP in four pieces, the backup map's honest size, cost text, typed lengths. */
import { describe, expect, it } from 'vitest';
import { M_PER_FT, imageRequest, quadrants, toMercator, usgsImageryUrl } from '../src/core/aerial';
import { costRange, parseLen } from '../src/core/units';

const CAPITOL = { lat: 42.7336, lon: -84.5555 };

describe('NAIP in four pieces', () => {
  it('splits the square into four half-size squares that tile it exactly', () => {
    const r = imageRequest(CAPITOL.lat, CAPITOL.lon, 200 * M_PER_FT, 0.2, 1024);
    const q = quadrants(r);
    expect(q).toHaveLength(4);
    const [x0, y0, x1, y1] = r.bbox;
    const [xm, ym] = [(x0 + x1) / 2, (y0 + y1) / 2];
    // top left is the north-west piece: mercator y grows north
    expect(q[0]!.bbox).toEqual([x0, ym, xm, y1]);
    expect(q[1]!.bbox).toEqual([xm, ym, x1, y1]);
    expect(q[2]!.bbox).toEqual([x0, y0, xm, ym]);
    expect(q[3]!.bbox).toEqual([xm, y0, x1, ym]);
    for (const p of q) {
      expect(p.px).toBe(Math.ceil(r.px / 2));
      expect(p.sideM).toBeCloseTo(r.sideM / 2, 9);
      expect(p.mPerPx * p.px).toBeCloseTo(p.sideM, 9);
    }
    // the centre of the square is the shared corner
    const [cx, cy] = toMercator(CAPITOL.lat, CAPITOL.lon);
    expect(xm).toBeCloseTo(cx, 6);
    expect(ym).toBeCloseTo(cy, 6);
  });

  it('asks the backup map for no more pixels than it really has', () => {
    const r = imageRequest(CAPITOL.lat, CAPITOL.lon, 200 * M_PER_FT, 0.2, 1024);
    expect(r.px).toBe(305);
    // 61 m at 0.6 m a pixel
    expect(usgsImageryUrl(r)).toContain('size=102%2C102');
  });
});

describe('copy', () => {
  it('shows one price when the range is a single number', () => {
    expect(costRange(0, 0)).toBe('$0');
    expect(costRange(40.2, 39.8)).toBe('$40');
    expect(costRange(120, 1180)).toBe('$120–$1,180');
  });

  it('reads lengths typed with or without a unit', () => {
    expect(parseLen('50', 'ft')).toBeCloseTo(50 * M_PER_FT, 9);
    expect(parseLen('50 ft', 'm')).toBeCloseTo(50 * M_PER_FT, 9);
    expect(parseLen('15m', 'ft')).toBeCloseTo(15, 9);
    expect(parseLen('12 ft 6 in', 'm')).toBeCloseTo(12.5 * M_PER_FT, 9);
    expect(parseLen(`12' 6"`, 'm')).toBeCloseTo(12.5 * M_PER_FT, 9);
    expect(parseLen('3.6', 'm')).toBeCloseTo(3.6, 9);
  });
});

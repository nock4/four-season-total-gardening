/**
 * N5: sun position (NOAA algorithm), shadow casting and sun hours per bed.
 *
 * Reference positions are for the Michigan State Capitol in Lansing (42.73 N, 84.55 W), a
 * public landmark, on 2026-06-21 (EDT, UTC−4) and 2026-12-21 (EST, UTC−5). They come from
 * an independent ephemeris (PyEphem, refraction at 1010 mbar), which agrees with NOAA's
 * solar calculator to a few hundredths of a degree; the test allows 0.5°.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Project, Vec2 } from '@fstg/schemas';
import { buildDemo } from '../src/core/demo';
import {
  clockText,
  localToUtc,
  REGION_DEFAULT_PLACE,
  shadowVector,
  solarPosition,
  sunAt,
  sunriseSunset,
  utcOffsetHours,
  type GardenPlace,
} from '../src/core/sun';
import {
  BLOCK_LEAF_OFF,
  BLOCK_LEAF_ON,
  bedSunHours,
  castersOf,
  DEFAULT_HOUSE_HEIGHT,
  shadowOf,
  sunShareAt,
  type Caster,
} from '../src/core/shadow';
import { bedSunCommand, sunStudyRows } from '../src/core/sunstudy';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));
const objById = new Map(objects.map((o) => [o.id, o]));
const LANSING: GardenPlace = { lat: 42.73, lon: -84.55, from: 'region' };

const REF: [string, number, number, number, number][] = [
  // date, local hour, utc offset, azimuth, elevation
  ['2026-06-21', 9, -4, 84.74, 30.05],
  ['2026-06-21', 12, -4, 125.04, 61.73],
  ['2026-06-21', 15, -4, 226.94, 64.6],
  ['2026-12-21', 9, -5, 131.5, 7.33],
  ['2026-12-21', 12, -5, 170.92, 23.34],
  ['2026-12-21', 15, -5, 214.03, 16.08],
];

describe('solar position (NOAA)', () => {
  it.each(REF)('%s %d:00 local at Lansing', (date, h, off, az, el) => {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    expect(utcOffsetHours(y, m, d, LANSING.lon)).toBe(off);
    const at = localToUtc(y, m, d, h * 60, LANSING.lon);
    expect(at.toISOString()).toBe(`${date}T${String(h - off).padStart(2, '0')}:00:00.000Z`);
    const s = solarPosition(at, LANSING.lat, LANSING.lon);
    expect(Math.abs(s.azimuth - az)).toBeLessThan(0.5);
    expect(Math.abs(s.elevation - el)).toBeLessThan(0.5);
  });

  it('sunrise and sunset on the solstices (local clock)', () => {
    const jun = sunriseSunset(LANSING, 6)!;
    const dec = sunriseSunset(LANSING, 12)!;
    // reference: 6:00 am / 9:20 pm EDT and 8:05 am / 5:08 pm EST
    expect(Math.abs(jun.rise - (6 * 60 + 0))).toBeLessThanOrEqual(3);
    expect(Math.abs(jun.set - (21 * 60 + 20))).toBeLessThanOrEqual(3);
    expect(Math.abs(dec.rise - (8 * 60 + 5))).toBeLessThanOrEqual(3);
    expect(Math.abs(dec.set - (17 * 60 + 8))).toBeLessThanOrEqual(3);
    expect(clockText(jun.rise)).toMatch(/^(5:5\d|6:0\d) am$/);
  });

  it('daylight time follows the US rule', () => {
    expect(utcOffsetHours(2026, 3, 7, -83.2)).toBe(-5);
    expect(utcOffsetHours(2026, 3, 8, -83.2)).toBe(-4);
    expect(utcOffsetHours(2026, 10, 31, -83.2)).toBe(-4);
    expect(utcOffsetHours(2026, 11, 1, -83.2)).toBe(-5);
  });

  it('the region default is SE Michigan, not from any file', () => {
    expect(REGION_DEFAULT_PLACE).toEqual({ lat: 42.5, lon: -83.2, from: 'region' });
  });
});

describe('shadow casting', () => {
  const box: Caster = {
    id: 'box',
    kind: 'prism',
    label: 'Box',
    footprint: [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
    height: 3,
  };

  it('a box at a 45° sun due south throws a shadow 3 m to the north', () => {
    const sun = { azimuth: 180, elevation: 45 };
    const v = shadowVector(sun)!;
    expect(v[0]).toBeCloseTo(0, 6);
    expect(v[1]).toBeCloseTo(-1, 6); // north is −y
    const pieces = shadowOf(box, sun, 6);
    const top = pieces[0]!.poly;
    expect(top).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(-3, 6)],
      [expect.closeTo(2, 6), expect.closeTo(-3, 6)],
      [expect.closeTo(2, 6), expect.closeTo(-1, 6)],
      [expect.closeTo(0, 6), expect.closeTo(-1, 6)],
    ]);
    // inside the shadow (between the wall and the moved top) and just outside it
    expect(sunShareAt([1, -0.5], pieces)).toBe(0);
    expect(sunShareAt([1, -2.9], pieces)).toBe(0);
    expect(sunShareAt([1, -3.1], pieces)).toBe(1);
    expect(sunShareAt([1, 2.5], pieces)).toBe(1); // the sunny side
  });

  it('a west sun at 30° throws an east shadow of height / tan 30°', () => {
    const pieces = shadowOf(box, { azimuth: 270, elevation: 30 }, 6);
    const xs = pieces[0]!.poly.map((q) => q[0]);
    expect(Math.max(...xs)).toBeCloseTo(2 + 3 / Math.tan(Math.PI / 6), 4);
  });

  it('no shadow pieces when the sun is down', () => {
    expect(shadowOf(box, { azimuth: 0, elevation: -5 }, 6)).toEqual([]);
  });

  const maple: Caster = {
    id: 't',
    kind: 'crown',
    label: 'Maple',
    at: [0, 0],
    radius: 3,
    base: 4,
    top: 10,
    deciduous: true,
  };
  it('a deciduous crown is a light shadow in leaf-off months, full in leaf', () => {
    const sun = { azimuth: 180, elevation: 45 };
    const pt: Vec2 = [0, -7]; // under the crown's shadow (4–10 m north)
    expect(sunShareAt(pt, shadowOf(maple, sun, 6))).toBeCloseTo(1 - BLOCK_LEAF_ON, 6);
    for (const m of [11, 12, 1, 2, 3, 4])
      expect(sunShareAt(pt, shadowOf(maple, sun, m))).toBeCloseTo(1 - BLOCK_LEAF_OFF, 6);
    // N6: the ground inside the drip line is shaded too (it was lit under the old disc model)
    expect(sunShareAt([0, 0], shadowOf(maple, sun, 6))).toBeCloseTo(1 - BLOCK_LEAF_ON, 6);
    expect(sunShareAt(pt, shadowOf({ ...maple, deciduous: false }, sun, 1))).toBeCloseTo(
      1 - BLOCK_LEAF_ON,
      6,
    );
  });
});

/** An empty lot with one bed (synthetic). */
function openYard(extra?: Partial<Project['site']>): Project {
  const p = buildDemo(ctx);
  return {
    ...p,
    site: {
      ...p.site,
      house: undefined as never,
      existingTrees: [],
      ...extra,
    },
    objects: [],
    planting: {
      ...p.planting,
      beds: [
        {
          id: 'open',
          polygon: [
            [20, 20],
            [24, 20],
            [24, 23],
            [20, 23],
          ],
        },
      ],
    },
  };
}

describe('sun hours per bed', () => {
  it('an open bed gets the whole day length', () => {
    const p = openYard();
    delete (p.site as { house?: unknown }).house;
    for (const m of [4, 6, 9, 12]) {
      const rs = sunriseSunset(LANSING, m)!;
      const [b] = bedSunHours(p, castersOf(p, byId, objById), LANSING, m);
      expect(Math.abs(b!.hours - (rs.set - rs.rise) / 60)).toBeLessThan(0.05);
    }
  });

  it('a wall just south of the bed takes its obstruction off the day length', () => {
    const p = openYard();
    delete (p.site as { house?: unknown }).house;
    p.site.house = {
      footprint: [
        [18, 23.2],
        [26, 23.2],
        [26, 30],
        [18, 30],
      ],
      height: 6,
      doors: [],
      windows: [],
    };
    const open = bedSunHours(openYard(), [], LANSING, 6)[0]!.hours;
    const [b] = bedSunHours(p, castersOf(p, byId, objById), LANSING, 6);
    expect(b!.hours).toBeLessThan(open - 1);
    // a December sun is low: the same bed is in shade nearly all day
    const [d] = bedSunHours(p, castersOf(p, byId, objById), LANSING, 12);
    expect(d!.hours).toBeLessThan(1);
  });

  it('a house without a height uses 25 ft', () => {
    const p = buildDemo(ctx);
    const noH = { ...p, site: { ...p.site, house: { ...p.site.house!, height: undefined } } };
    delete (noH.site.house as { height?: number }).height;
    const h = castersOf(noH, byId, objById).find((c) => c.id === 'house')!;
    expect(h.kind === 'prism' && h.height).toBe(DEFAULT_HOUSE_HEIGHT);
  });

  it('the demo yard: all beds for three months well under 300 ms', () => {
    const p = buildDemo(ctx);
    const casters = castersOf(p, byId, objById);
    expect(casters.some((c) => c.kind === 'crown')).toBe(true);
    const t0 = performance.now();
    const res = [4, 6, 9].map((m) => bedSunHours(p, casters, REGION_DEFAULT_PLACE, m));
    const ms = performance.now() - t0;
    expect(res[1]!.length).toBe(p.planting.beds.length);
    for (const b of res[1]!) expect(b.hours).toBeGreaterThanOrEqual(0);
    expect(ms).toBeLessThan(300);
  });
});

describe('Use this: one command, only on request', () => {
  it('rows show the study, the current value and the difference; nothing is applied', () => {
    const p = buildDemo(ctx);
    const before = JSON.stringify(p.site.sun);
    const rows = sunStudyRows(p, castersOf(p, byId, objById), REGION_DEFAULT_PLACE);
    expect(rows.length).toBe(p.planting.beds.length);
    for (const r of rows) {
      expect(r.months.map((m) => m.month)).toEqual([4, 5, 6, 7, 8, 9]);
      expect(r.june.cls).toMatch(/full|part|shade/);
    }
    expect(JSON.stringify(p.site.sun)).toBe(before);
  });

  it('adds a zone over the bed first (so it wins), or updates the one it added before', () => {
    const p = buildDemo(ctx);
    const bed = p.planting.beds[0]!;
    const c1 = bedSunCommand(p, bed.id, 4.5);
    expect(c1.type).toBe('setSiteFact');
    const zones1 = (c1 as { value: { id: string; sunHours: number; polygon: Vec2[] }[] }).value;
    expect(zones1[0]!.sunHours).toBe(4.5);
    expect(zones1[0]!.polygon).toEqual(bed.polygon);
    expect(zones1.length).toBe(p.site.sun.length + 1);
    const p2 = { ...p, site: { ...p.site, sun: zones1 } } as Project;
    const zones2 = (bedSunCommand(p2, bed.id, 6) as { value: { sunHours: number }[] }).value;
    expect(zones2.length).toBe(zones1.length);
    expect(zones2[0]!.sunHours).toBe(6);
  });

  it('a June noon sun at the region default is high, a December noon sun is low', () => {
    expect(sunAt(REGION_DEFAULT_PLACE, 6, 13 * 60 + 30).elevation).toBeGreaterThan(65);
    expect(sunAt(REGION_DEFAULT_PLACE, 12, 12 * 60).elevation).toBeLessThan(25);
  });
});

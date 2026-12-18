/**
 * N6: the sun study's shade model. A crown is a volume (base about a third of the height,
 * top at the height, canopy radius) and the ground inside its drip line counts as shade
 * at every sun angle; planted trees and shrubs cast shade at mature size; house and tree
 * shadows have the length height / tan(altitude); "Use this" takes the April–September
 * average to the nearest hour.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Project, Vec2 } from '@fstg/schemas';
import { buildDemo } from '../src/core/demo';
import { REGION_DEFAULT_PLACE, sunAt, sunriseSunset, type SunPos } from '../src/core/sun';
import {
  BLOCK_LEAF_OFF,
  bedSunHours,
  castersOf,
  DEFAULT_HOUSE_HEIGHT,
  shadowOf,
  sunShareAt,
  type Caster,
} from '../src/core/shadow';
import { bedSunCommand, seasonHours, sunStudyRows } from '../src/core/sunstudy';
import { rectPoly } from '../src/core/projectFile';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));
const objById = new Map(objects.map((o) => [o.id, o]));
const FT = 0.3048;
const place = REGION_DEFAULT_PLACE;

/** A 40 ft deciduous tree with a 15 ft canopy radius at the origin. */
const tree: Caster = {
  id: 't',
  kind: 'crown',
  label: 'Tree',
  at: [0, 0],
  radius: 15 * FT,
  base: (40 * FT) / 3,
  top: 40 * FT,
  deciduous: true,
};

/** Direct-sun hours at one point over the study day of a month. */
function pointHours(pt: Vec2, casters: Caster[], month: number): number {
  const rs = sunriseSunset(place, month)!;
  let h = 0;
  for (let t = rs.rise; t < rs.set; t += 5) {
    const dt = Math.min(5, rs.set - t);
    const sun = sunAt(place, month, t + dt / 2);
    if (sun.elevation <= -0.833) continue;
    const pieces = casters.flatMap((c) => shadowOf(c, sun, month));
    h += (dt / 60) * sunShareAt(pt, pieces);
  }
  return h;
}

describe('tree crowns are volumes', () => {
  it('the ground under the centre of a 40 ft tree gets under 3 h of June sun', () => {
    const h = pointHours([0, 0], [tree], 6);
    expect(h).toBeLessThan(3);
  });

  it('a spot 60 ft south of it gets about the full day', () => {
    const rs = sunriseSunset(place, 6)!;
    const h = pointHours([0, 60 * FT], [tree], 6);
    expect(h).toBeGreaterThan((rs.set - rs.rise) / 60 - 0.5);
  });

  it('under the canopy is shaded at every sun angle in leaf', () => {
    for (const elevation of [5, 15, 30, 45, 70])
      for (const azimuth of [60, 90, 135, 180, 225, 270, 300]) {
        const pieces = shadowOf(tree, { azimuth, elevation }, 6);
        expect(sunShareAt([0, 0], pieces)).toBeLessThan(0.15);
        expect(sunShareAt([tree.radius * 0.9, 0], pieces)).toBeLessThan(0.15);
      }
  });

  it('a bare crown in leaf-off months lets 60% through and is marked bare', () => {
    const pieces = shadowOf(tree, { azimuth: 180, elevation: 24 }, 12);
    expect(pieces.every((q) => q.bare)).toBe(true);
    expect(sunShareAt([0, 0], pieces)).toBeCloseTo(1 - BLOCK_LEAF_OFF, 6);
    expect(1 - BLOCK_LEAF_OFF).toBeCloseTo(0.6, 6);
    expect(shadowOf(tree, { azimuth: 180, elevation: 60 }, 6).some((q) => q.bare)).toBe(false);
  });

  it('a December noon tree shadow reaches about 2.25 × height north (24° sun)', () => {
    const sun: SunPos = { azimuth: 180, elevation: 24 };
    const pieces = shadowOf(tree, sun, 12);
    const tipY = Math.min(...pieces.flatMap((q) => q.poly.map((v) => v[1])));
    // the top disc's centre lands 2.25 × height north; its far edge one radius beyond
    const ratio = 1 / Math.tan((24 * Math.PI) / 180);
    expect(ratio).toBeCloseTo(2.25, 1);
    expect(-tipY).toBeCloseTo(tree.top * ratio + tree.radius, 1);
    // and with the real December 21 noon sun in SE Michigan
    const dec = sunAt(place, 12, 12 * 60);
    expect(dec.elevation).toBeGreaterThan(22);
    expect(dec.elevation).toBeLessThan(25);
    const far = Math.max(
      ...shadowOf(tree, dec, 12).flatMap((q) => q.poly.map((v) => Math.hypot(v[0], v[1]))),
    );
    expect(far).toBeGreaterThan(tree.top * 2.1);
  });
});

describe('house shadow length', () => {
  it('a 25 ft house at a 31° east sun throws about 1.66 × 25 ft (41.6 ft) to the west', () => {
    const d = buildDemo(ctx);
    const house = { ...d.site.house!, footprint: rectPoly(20, 10, 10, 9) };
    delete (house as { height?: number }).height;
    const p: Project = { ...d, site: { ...d.site, house } };
    const h = castersOf(p, byId, objById).find((c) => c.id === 'house')!;
    expect(h.kind === 'prism' && h.height).toBe(DEFAULT_HOUSE_HEIGHT);
    const pieces = shadowOf(h, { azimuth: 90, elevation: 31 }, 6);
    const west = 20 - Math.min(...pieces.flatMap((q) => q.poly.map((v) => v[0])));
    expect(west / DEFAULT_HOUSE_HEIGHT).toBeCloseTo(1.664, 2);
    expect(west / FT).toBeGreaterThan(41);
    expect(west / FT).toBeLessThan(42.2);
  });

  it('shadows are not clipped to the lot: the demo house shadow at June 9 am runs past it', () => {
    const p = buildDemo(ctx);
    const h = castersOf(p, byId, objById).find((c) => c.id === 'house')!;
    const sun = sunAt(place, 6, 9 * 60);
    const minX = Math.min(...shadowOf(h, sun, 6).flatMap((q) => q.poly.map((v) => v[0])));
    const lotMinX = Math.min(...p.site.lot.map((v) => v[0]));
    expect(minX).toBeLessThan(lotMinX - 5);
  });
});

describe('planted trees and shrubs at mature size', () => {
  it('the plan’s pagoda dogwood and ninebark cast shade; the toggle leaves them out', () => {
    const p = buildDemo(ctx);
    const on = castersOf(p, byId, objById);
    const off = castersOf(p, byId, objById, { planted: false });
    const pagoda = on.find((c) => c.id === 'pagoda-1');
    expect(pagoda && pagoda.kind === 'crown' && pagoda.planted).toBe(true);
    if (pagoda?.kind === 'crown') {
      const sp = byId.get('pagoda-dogwood')!;
      expect(pagoda.top).toBeCloseTo(sp.size.height, 6);
      expect(pagoda.radius).toBeCloseTo(sp.size.spread / 2, 6);
    }
    const nine = on.find((c) => c.id === 'ninebark-1');
    expect(nine?.kind === 'crown' && nine.base).toBe(0); // a shrub's crown reaches the ground
    expect(off.some((c) => c.id === 'pagoda-1' || c.id === 'ninebark-1')).toBe(false);
    expect(on.length).toBeGreaterThan(off.length);
  });
});

describe('the demo yard', () => {
  it('the shade garden under the red maple reads as shade (season average < 3 h)', () => {
    const p = buildDemo(ctx);
    const rows = sunStudyRows(p, castersOf(p, byId, objById), place);
    const shade = rows.find((r) => r.bedId === 'shade-bed')!;
    const front = rows.find((r) => r.bedId === 'front-bed')!;
    if (process.env.PROBE_OUT)
      writeFileSync(
        process.env.PROBE_OUT,
        rows
          .map(
            (r) =>
              `${r.name}: ${r.months.map((m) => `${m.month}=${m.hours.toFixed(2)}`).join(' ')} season=${r.season.hours.toFixed(2)}`,
          )
          .join('\n'),
      );
    expect(shade.season.hours).toBeLessThan(3);
    expect(shade.season.cls).toBe('shade');
    expect(shade.june.hours).toBeLessThan(3);
    expect(front.season.hours).toBeGreaterThan(6);
  });

  it('the season average is April–September, rounded to the nearest hour within its class', () => {
    expect(seasonHours([{ hours: 3.4 }, { hours: 3.6 }])).toBe(4);
    expect(seasonHours([{ hours: 1.2 }, { hours: 1.4 }])).toBe(1);
    expect(seasonHours([{ hours: 7.4 }, { hours: 7.7 }])).toBe(8);
    expect(seasonHours([4, 5, 6, 7, 8, 9].map((h) => ({ hours: h + 0.1 })))).toBe(7);
    // never across a light-class line: 2.9 h is shade (2 h), 5.6 h is part sun (5 h)
    expect(seasonHours([{ hours: 2.8 }, { hours: 3.0 }])).toBe(2);
    expect(seasonHours([{ hours: 5.6 }])).toBe(5);
    expect(seasonHours([{ hours: 6.0 }])).toBe(6);
    const p = buildDemo(ctx);
    const rows = sunStudyRows(p, castersOf(p, byId, objById), place);
    for (const r of rows) {
      expect(r.months.map((m) => m.month)).toEqual([4, 5, 6, 7, 8, 9]);
      expect(Math.abs(r.season.rounded - r.season.hours)).toBeLessThan(1);
      expect(r.season.cls).toBe(
        r.season.rounded >= 6 ? 'full' : r.season.rounded >= 3 ? 'part' : 'shade',
      );
      const cmd = bedSunCommand(p, r.bedId, r.season.rounded);
      const z = (cmd as { value: { sunHours: number }[] }).value[0]!;
      expect(Number.isInteger(z.sunHours)).toBe(true);
    }
  });

  it('six months for every demo bed stay well under 300 ms', () => {
    const p = buildDemo(ctx);
    const casters = castersOf(p, byId, objById);
    const t0 = performance.now();
    for (const m of [4, 5, 6, 7, 8, 9]) bedSunHours(p, casters, place, m);
    expect(performance.now() - t0).toBeLessThan(300);
  });
});

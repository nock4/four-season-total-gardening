import { describe, expect, it } from 'vitest';
import { contains, shapeOf } from '@fstg/engine';
import { species } from '@fstg/region-us-mi-se';
import type { Project, Vec2 } from '@fstg/schemas';
import demo from '../src/demo-yard.json';
import { distToOutline, spawnPoint } from '../src/view3d/engine';

const project = demo as unknown as Project;
const spread = new Map(species.map((s) => [s.id, s.size.spread]));
const spreadOf = (id: string) => spread.get(id) ?? 0.6;
const lot = shapeOf(project.site.lot);
const house = shapeOf(project.site.house!.footprint);
const free = (q: Vec2) => contains(lot, q) && !contains(house, q);

function planted(p: Project): Vec2[][] {
  const pl = p.planting;
  return [
    ...pl.beds.map((b) => b.polygon),
    ...pl.drifts.map((d) => d.polygon),
    ...pl.matrix.map((m) => m.polygon),
  ];
}

describe('walk spawn', () => {
  it('stands on open ground at the edge of the main bed, facing it', () => {
    const s = spawnPoint(project, free, spreadOf);
    for (const poly of planted(project)) expect(contains(shapeOf(poly), s.at)).toBe(false);
    const bed = project.planting.beds[0]!.polygon;
    const edge = distToOutline(s.at, bed);
    expect(edge).toBeGreaterThanOrEqual(2);
    expect(edge).toBeLessThanOrEqual(4);
    // facing the bed: the bed's middle is in front (within 30 degrees of the view)
    const xs = bed.map((q) => q[0]);
    const ys = bed.map((q) => q[1]);
    const mid: Vec2 = [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...ys) + Math.max(...ys)) / 2,
    ];
    const fwd: Vec2 = [-Math.sin(s.yaw), -Math.cos(s.yaw)];
    const to = [mid[0] - s.at[0], mid[1] - s.at[1]];
    const cos = (fwd[0] * to[0]! + fwd[1] * to[1]!) / Math.hypot(to[0]!, to[1]!);
    expect(cos).toBeGreaterThan(Math.cos(Math.PI / 6));
  });

  it('keeps clear of plant crowns, shrubs and objects', () => {
    // put single plants and a bench right where the first choice would be
    const first = spawnPoint(project, free, spreadOf).at;
    const crowded: Project = structuredClone(project);
    crowded.planting.plants = [
      { id: 'p-a', speciesId: 'prairie-dropseed', at: first },
      { id: 'p-b', speciesId: 'prairie-dropseed', at: [first[0] + 0.5, first[1]] },
    ];
    const s = spawnPoint(crowded, free, spreadOf);
    for (const pl of crowded.planting.plants)
      expect(Math.hypot(s.at[0] - pl.at[0], s.at[1] - pl.at[1])).toBeGreaterThanOrEqual(
        spreadOf(pl.speciesId) / 2 + 0.6 - 1e-9,
      );
    for (const w of crowded.planting.woody)
      expect(Math.hypot(s.at[0] - w.at[0], s.at[1] - w.at[1])).toBeGreaterThanOrEqual(
        (w.crownDiameter ?? spreadOf(w.speciesId)) / 2 + 0.6 - 1e-9,
      );
    for (const poly of planted(crowded)) expect(contains(shapeOf(poly), s.at)).toBe(false);
  });

  it('distToOutline measures to the nearest edge', () => {
    const sq: Vec2[] = [
      [0, 0],
      [4, 0],
      [4, 4],
      [0, 4],
    ];
    expect(distToOutline([2, 2], sq)).toBeCloseTo(2);
    expect(distToOutline([6, 2], sq)).toBeCloseTo(2);
    expect(distToOutline([5, 5], sq)).toBeCloseTo(Math.SQRT2);
  });
});

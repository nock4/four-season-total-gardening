import { describe, expect, it, vi } from 'vitest';
import type { Command, Project, Vec2 } from '@fstg/schemas';
import {
  area,
  conditionsAt,
  contextFromPack,
  execute,
  executeAll,
  FEW_KINDS,
  fittingNatives,
  pointOnSurface,
  shapeOf,
  validate,
} from '@fstg/engine';
import { objects, rules, species, styles } from '../index';

const ctx = contextFromPack(species, rules, styles, objects);
// generating a whole plan takes a second or two on slow CI runners
vi.setConfig({ testTimeout: 30_000 });
const rect = (x: number, y: number, w: number, h: number): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

/** Synthetic yards only (invented geometry, no real address). */
function yard(kind: 'sunny-clay' | 'shady-wet'): Project {
  const base: Project = {
    schema: 'fstg.project',
    version: 1,
    id: `synthetic-${kind}`,
    name: `Synthetic ${kind}`,
    units: 'm',
    region: { packId: 'us-mi-se', packVersion: '0.1.0' },
    seed: 7,
    options: { bulbTrios: true },
    site: {
      lot: rect(0, 0, 18, 36),
      house: { footprint: rect(4, 14, 10, 9), doors: [], windows: [] },
      hardscape: [
        { id: 'drive', kind: 'drive', polygon: rect(14.5, 19, 3.5, 17) },
        { id: 'walk', kind: 'walk', polygon: rect(8, 23, 1.2, 13) },
      ],
      existingTrees:
        kind === 'shady-wet' ? [{ id: 'oak', at: [3, 4], crownDiameter: 9, height: 15 }] : [],
      utilities: [],
      sightZones: [],
      ground: [],
      // shady-wet: part shade overall, deep shade under the old oak
      sun:
        kind === 'shady-wet' ? [{ id: 'oak-shade', polygon: rect(0, 0, 13, 8), sunHours: 2 }] : [],
      soil: [],
      moisture: [],
      defaults:
        kind === 'sunny-clay'
          ? { sunHours: 8, texture: 'clay', drainage: 'moderate', moisture: 'medium' }
          : { sunHours: 4, texture: 'loam', drainage: 'poor', moisture: 'wet' },
    },
    planting: {
      beds: [
        { id: 'front', polygon: rect(0.5, 24.5, 7, 9), label: 'Front bed' },
        { id: 'side', polygon: rect(9.7, 25, 4.3, 9), label: 'Walk border' },
        { id: 'back', polygon: rect(0.5, 0.5, 12, 6), label: 'Back bed' },
      ],
      drifts: [],
      matrix: [],
      scatter: [],
      plants: [],
      woody: [],
      lawn: [],
      rainGardens: [],
      paths: [],
    },
    objects: [],
    notes: [],
  };
  return base;
}

const BEDS = ['front', 'side', 'back'];

describe('style generator (applyStyle with beds)', () => {
  for (const kind of ['sunny-clay', 'shady-wet'] as const)
    for (const st of styles)
      it(`${st.id} on a ${kind} yard: valid plan, 0 engine errors`, () => {
        const p = yard(kind);
        const r = execute(p, { type: 'applyStyle', styleId: st.id, beds: BEDS }, ctx);
        expect(r.ok, r.error).toBe(true);
        const errors = r.report.issues.filter((i) => i.severity === 'error');
        expect(errors.map((e) => e.message)).toEqual([]);
        const pl = r.project.planting;
        expect(pl.drifts.length).toBeGreaterThanOrEqual(6);
        // every bed gets a ground layer, even deep wet shade (where few plants fit)
        expect(pl.matrix.length).toBe(3);
        expect(r.project.styleId).toBe(st.id);
        // drift species vary within a bed (interwoven, not one block)
        const frontKinds = new Set(
          pl.drifts.filter((d) => d.id.startsWith('front.')).map((d) => d.speciesId),
        );
        // ...unless the list has almost nothing for the spot (deep shade on wet ground): then
        // the matrix plus what is left, and Checks says why
        const front = r.project.planting.beds.find((b) => b.id === 'front')!;
        const cond = conditionsAt(r.project, pointOnSurface(shapeOf(front.polygon)));
        const scarce = fittingNatives(ctx, cond).length < FEW_KINDS;
        expect(frontKinds.size).toBeGreaterThanOrEqual(scarce ? 1 : 3);
        if (scarce) expect(r.report.issues.some((i) => i.code === 'I_FEW_KINDS')).toBe(true);
        // no light or water mismatches were generated
        const fitWarn = r.report.issues.filter((i) => ['W_LIGHT', 'W_WATER'].includes(i.code));
        expect(fitWarn.map((i) => i.message)).toEqual([]);
      });

  it(
    'undo removes exactly what it added; re-running replaces, not stacks',
    { timeout: 30_000 },
    () => {
      const p = yard('sunny-clay');
      const cmd: Command = { type: 'applyStyle', styleId: 'oudolf-meadow', beds: BEDS };
      const r1 = execute(p, cmd, ctx);
      const back = executeAll(r1.project, r1.inverse, ctx).project;
      expect(JSON.stringify(back.planting)).toBe(JSON.stringify(p.planting));
      expect(back.styleId).toBeUndefined();
      const r2 = execute(r1.project, cmd, ctx);
      expect(r2.project.planting.drifts.length).toBe(r1.project.planting.drifts.length);
      expect(JSON.stringify(r2.project.planting)).toBe(JSON.stringify(r1.project.planting));
      // a different style replaces the generated items; hand-drawn ones stay
      const hand = executeAll(
        r1.project,
        [{ type: 'placePlant', id: 'my-ninebark', speciesId: 'ninebark', at: [2, 26] }],
        ctx,
      ).project;
      const r3 = execute(hand, { ...cmd, styleId: 'tidy-neighbour' }, ctx);
      expect(r3.ok).toBe(true);
      expect(r3.project.planting.woody.some((w) => w.id === 'my-ninebark')).toBe(true);
      expect(r3.report.issues.filter((i) => i.severity === 'error')).toEqual([]);
    },
  );

  it('upkeep and budget change the plan', () => {
    const p = yard('sunny-clay');
    const lo = execute(
      p,
      { type: 'applyStyle', styleId: 'edible-bird', beds: BEDS, upkeep: 'low', budget: 'low' },
      ctx,
    ).project;
    const hi = execute(
      p,
      { type: 'applyStyle', styleId: 'edible-bird', beds: BEDS, upkeep: 'high', budget: 'high' },
      ctx,
    ).project;
    const kinds = (q: Project) => new Set(q.planting.drifts.map((d) => d.speciesId)).size;
    expect(kinds(lo)).toBeLessThanOrEqual(kinds(hi));
    expect(lo.planting.woody.length).toBeLessThanOrEqual(hi.planting.woody.length);
  });

  it('rejects unknown styles and beds', () => {
    const p = yard('sunny-clay');
    expect(execute(p, { type: 'applyStyle', styleId: 'nope', beds: BEDS }, ctx).ok).toBe(false);
    expect(execute(p, { type: 'applyStyle', styleId: 'oudolf-meadow', beds: ['x'] }, ctx).ok).toBe(
      false,
    );
  });

  it('matrix counts follow area x 1/spacing^2 (Pennsylvania sedge is 12 in apart)', () => {
    const p = executeAll(
      yard('shady-wet'),
      [
        {
          type: 'fillMatrix',
          fill: { id: 'm1', speciesId: 'pennsylvania-sedge', polygon: rect(0.5, 0.5, 6, 5) },
        },
        {
          type: 'fillMatrix',
          fill: { id: 'm2', speciesId: 'little-bluestem', polygon: rect(7, 0.5, 5, 5) },
        },
      ],
      ctx,
    ).project;
    const t = validate(p, ctx).totals!;
    const sedge = species.find((s) => s.id === 'pennsylvania-sedge')!.size.spacing;
    const blue = species.find((s) => s.id === 'little-bluestem')!.size.spacing;
    // the trunk keep-clear of the existing oak sits in m1; allow for it
    expect(t.quantities['pennsylvania-sedge']).toBeGreaterThan((29.5 / (sedge * sedge)) * 0.97);
    expect(t.quantities['pennsylvania-sedge']).toBeLessThanOrEqual(
      Math.round(30 / (sedge * sedge)),
    );
    expect(t.quantities['little-bluestem']).toBe(Math.round(25 / (blue * blue)));
    expect(area(shapeOf(rect(0, 0, 1, 1)))).toBe(1);
  });
});

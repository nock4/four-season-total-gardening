/**
 * UX-4 polish and power: plain plant-form wording, Layers names and counts, the floating
 * action bar's placement, plan label layout (collisions, declutter), check pins and the
 * quick-actions palette matching.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack, executeAll } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Command, Project, Species } from '@fstg/schemas';
import { newProject, rectPoly } from '../src/core/projectFile';
import { formText } from '../src/core/card';
import { layerTree, uniqueNames } from '../src/core/layers';
import { barPlace } from '../src/app/ActionBar';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const sp = (id: string) => species.find((s) => s.id === id)!;

function yard(): Project {
  const p = newProject({ id: 'p-ux4', width: 20, depth: 30 });
  const plug = species.find((s) => s.form.unit === 'plug')!.id;
  const cmds: Command[] = [
    {
      type: 'setSiteFact',
      fact: 'sun',
      value: [
        { id: 'sun-1', polygon: rectPoly(0, 0, 5, 5), sunHours: 8 },
        { id: 'sun-2', polygon: rectPoly(5, 0, 5, 5), sunHours: 2 },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'moisture',
      value: [{ id: 'wet-1', polygon: rectPoly(0, 5, 5, 5), moisture: 'wet' }],
    },
    { type: 'addBed', bed: { id: 'bed-1', polygon: rectPoly(5, 15, 8, 6), label: 'Front' } },
    { type: 'addBed', bed: { id: 'bed-2', polygon: rectPoly(5, 23, 4, 4) } },
    { type: 'drawDrift', id: 'drift-1', speciesId: plug, polygon: rectPoly(6, 16, 2, 2) },
    {
      type: 'fillMatrix',
      fill: { id: 'matrix-1', speciesId: plug, polygon: rectPoly(5, 15, 8, 6) },
    },
    { type: 'placePlant', id: 'plant-1', speciesId: plug, at: [12, 19] },
    { type: 'placeObject', object: { id: 'bench-1', typeId: 'bench', at: [3, 26], rotation: 0 } },
    { type: 'placeObject', object: { id: 'bench-2', typeId: 'bench', at: [3, 28], rotation: 0 } },
  ];
  const r = executeAll(p, cmds, ctx);
  if (!r.ok) throw new Error(r.error);
  return r.project;
}

describe('plain plant form (card copy)', () => {
  it('never shows the generator role shorthand', () => {
    for (const s of species) {
      const t = formText(s);
      expect(t).not.toContain('(');
      for (const role of [
        'pollinators',
        'fall blue',
        'dry rim',
        'red spikes',
        'gold block',
        'matrix',
      ])
        expect(t.toLowerCase()).not.toContain(role);
      expect(t).toMatch(/^[A-Z]/);
    }
  });
  it('reads as a gardener would say it', () => {
    const flower = species.find((s) => s.form.kind === 'flower' && !s.form.lifespan)!;
    expect(formText(flower)).toBe('Perennial wildflower');
    const fake = (form: Partial<Species['form']>) =>
      ({ form: { kind: 'shrub', role: 'x', unit: 'shrub', evergreen: false, ...form } }) as never;
    expect(formText(fake({ kind: 'shrub', evergreen: true }))).toBe('Evergreen shrub');
    expect(formText(fake({ kind: 'grass', habit: 'fountain' }))).toBe('Arching clump grass');
    expect(formText(fake({ kind: 'flower', lifespan: 'biennial' }))).toBe('Biennial wildflower');
    expect(formText(fake({ kind: 'tree', role: 'small tree' }))).toBe('Small tree');
    expect(formText(sp(species.find((s) => s.form.kind === 'sedge')!.id))).toMatch(/sedge/i);
  });
});

describe('Layers names and counts', () => {
  const p = yard();
  const t = layerTree(p, {
    species: (id) => id,
    objectType: () => 'Bench',
    matrixCount: (id) => (id === 'matrix-1' ? 42 : undefined),
  });
  it('zones carry their reading, so two sun zones differ', () => {
    expect(t.site.map((r) => r.name)).toEqual(['Sun zone · 8 h', 'Sun zone · 2 h', 'Wet spot']);
  });
  it('repeated names get a number', () => {
    expect(t.things.map((r) => r.name)).toEqual(['Bench', 'Bench (2)']);
    expect(uniqueNames([{ name: 'a' }, { name: 'a' }, { name: 'a' }]).map((r) => r.name)).toEqual([
      'a',
      'a (2)',
      'a (3)',
    ]);
  });
  it('every planting row has a count and a mode; an empty bed shows 0', () => {
    const front = t.beds[0]!;
    const byId = new Map(front.children!.map((r) => [r.id, r]));
    expect(byId.get('drift-1')).toMatchObject({ mode: 'drift' });
    expect(byId.get('drift-1')!.count).toBeGreaterThan(0);
    expect(byId.get('matrix-1')).toMatchObject({ mode: 'matrix', count: 42 });
    expect(byId.get('plant-1')).toMatchObject({ mode: 'plant', count: 1 });
    expect(front.count).toBe(front.children!.length);
    expect(t.beds[1]).toMatchObject({ name: 'Bed 2', count: 0 });
  });
});

describe('floating action bar placement', () => {
  const stage = { x: 300, y: 50, w: 800, h: 700 };
  const bar = { w: 220, h: 36 };
  it('centres on the selection, above it', () => {
    const r = barPlace({ x: 500, y: 400, w: 100, h: 40 }, bar, stage);
    expect(r.below).toBe(false);
    expect(r.x + bar.w / 2).toBeCloseTo(550);
    expect(r.y + bar.h).toBeLessThan(400);
  });
  it('flips below near the top and stays inside the plan', () => {
    const r = barPlace({ x: 305, y: 60, w: 40, h: 40 }, bar, stage);
    expect(r.below).toBe(true);
    expect(r.y).toBeGreaterThan(100);
    expect(r.x).toBeGreaterThanOrEqual(stage.x + 8);
    const right = barPlace({ x: 1080, y: 400, w: 30, h: 30 }, bar, stage);
    expect(right.x + bar.w).toBeLessThanOrEqual(stage.x + stage.w - 8);
  });
});

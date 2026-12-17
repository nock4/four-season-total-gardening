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
import { declutterLabels, LABEL_GAP, layoutLabels, type LabelSpec } from '../src/core/labels';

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

describe('plan label layout', () => {
  const vp: [number, number, number, number] = [0, 0, 800, 600];
  const spec = (o: Partial<LabelSpec> & { key: string }): LabelSpec => ({
    text: 'Label',
    cls: 'lbl-tiny',
    fs: 10,
    at: [200, 200],
    priority: 5,
    ...o,
  });
  const gapBetween = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    Math.max(Math.abs(a.x - b.x) - (a.w + b.w) / 2, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
  it('keeps clear space between labels anchored at the same spot', () => {
    const out = layoutLabels(
      [
        spec({ key: 'a', text: 'Shade garden', cls: 'lbl-bed', priority: 1 }),
        spec({ key: 'b', text: 'Shade · 2 h', cls: 'lbl-zone', priority: 7 }),
        spec({ key: 'c', text: 'existing red maple', cls: 'lbl-woody', priority: 2, leader: true }),
      ],
      { viewport: vp },
    );
    expect(out).toHaveLength(3);
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++)
        expect(gapBetween(out[i]!, out[j]!)).toBeGreaterThanOrEqual(LABEL_GAP - 0.01);
  });
  it('a badge with no room inside its drift sits beside it with a leader', () => {
    const inside: [number, number, number, number] = [195, 195, 205, 205]; // too small
    const strict = layoutLabels(
      [spec({ key: 'n', cls: 'lbl-num', text: '12', inside, strict: true })],
      {
        viewport: vp,
      },
    );
    expect(strict).toHaveLength(0);
    const out = layoutLabels(
      [spec({ key: 'n', cls: 'lbl-num', text: '12', inside, strict: true, leaderFallback: true })],
      { viewport: vp },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.leaderFrom).toEqual([200, 200]);
  });
  it('a badge avoids a bed title box', () => {
    const out = layoutLabels(
      [
        spec({ key: 't', text: 'Front meadow', cls: 'lbl-bed', priority: 1 }),
        spec({ key: 'n', text: '3', cls: 'lbl-num', priority: 3, leader: true }),
      ],
      { viewport: vp },
    );
    expect(out).toHaveLength(2);
    expect(gapBetween(out[0]!, out[1]!)).toBeGreaterThanOrEqual(LABEL_GAP - 0.01);
    expect(out[1]!.leaderFrom).toBeDefined();
  });
  it('declutters by zoom: names of beds and the house always, notes only up close', () => {
    const all = ['lbl-bed', 'lbl-site', 'lbl-num', 'lbl-woody', 'lbl-tiny', 'lbl-zone'].map(
      (cls) => ({ cls }),
    );
    expect(declutterLabels(all, 6).map((x) => x.cls)).toEqual(['lbl-bed', 'lbl-site']);
    expect(declutterLabels(all, 10).map((x) => x.cls)).toEqual([
      'lbl-bed',
      'lbl-site',
      'lbl-num',
      'lbl-woody',
    ]);
    expect(declutterLabels(all, 20)).toHaveLength(6);
  });
});

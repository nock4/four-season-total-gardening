/**
 * UX-3 Inspector and Layers: inspector routing by selection type, the multi-select
 * summary, library drop resolution (swap vs place one), hide/lock filtering and the
 * layer tree, and the new updateItem / reorderItem commands with exact inverses.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack, executeAll } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Command, Project } from '@fstg/schemas';
import { newProject, rectPoly } from '../src/core/projectFile';
import { dimsText } from '../src/core/units';
import { HOUSE_ID, LOT_ID } from '../src/core/edit';
import { orderHits } from '../src/core/selection';
import { dropCommand, inspectorView, multiSummary, resolveDrop } from '../src/core/inspect';
import {
  expandLayerIds,
  idsOfSpecies,
  layerTree,
  pickable,
  toggleId,
  withoutIds,
} from '../src/core/layers';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const plugs = species.filter((s) => s.form.unit === 'plug');
const plug = plugs[0]!.id;
const plug2 = plugs[1]!.id;
const shrub = species.find((s) => s.form.unit === 'shrub')!.id;

function yard(): Project {
  const p = newProject({ id: 'p-ux3', width: 20, depth: 30 });
  const cmds: Command[] = [
    {
      type: 'setSiteFact',
      fact: 'house',
      value: {
        footprint: rectPoly(4, 2, 10, 8),
        doors: [{ id: 'door-1', at: [9, 10] }],
        windows: [],
      },
    },
    {
      type: 'setSiteFact',
      fact: 'hardscape',
      value: [{ id: 'walk-1', kind: 'walk', polygon: rectPoly(1, 12, 1.2, 10) }],
    },
    {
      type: 'setSiteFact',
      fact: 'sun',
      value: [{ id: 'sun-1', polygon: rectPoly(0, 0, 5, 5), sunHours: 8 }],
    },
    { type: 'addBed', bed: { id: 'bed-1', polygon: rectPoly(5, 15, 8, 6), label: 'Front' } },
    { type: 'addBed', bed: { id: 'bed-2', polygon: rectPoly(5, 23, 4, 4) } },
    { type: 'drawDrift', id: 'drift-1', speciesId: plug, polygon: rectPoly(6, 16, 2, 2) },
    { type: 'drawDrift', id: 'drift-2', speciesId: plug2, polygon: rectPoly(9, 16, 2, 2) },
    {
      type: 'fillMatrix',
      fill: { id: 'matrix-1', speciesId: plug, polygon: rectPoly(5, 15, 8, 6) },
    },
    { type: 'placePlant', id: 'plant-1', speciesId: plug, at: [12, 19] },
    { type: 'placePlant', id: 'shrub-1', speciesId: shrub, at: [16, 5] },
    { type: 'placeObject', object: { id: 'bench-1', typeId: 'bench', at: [3, 26], rotation: 0 } },
  ];
  const r = executeAll(p, cmds, ctx);
  if (!r.ok) throw new Error(r.error);
  return r.project;
}
const run = (p: Project, cmds: Command[]) => executeAll(p, cmds, ctx);

describe('inspector routing', () => {
  const p = yard();
  it('nothing selected (or only stale ids) is the Garden view', () => {
    expect(inspectorView(p, []).kind).toBe('garden');
    expect(inspectorView(p, ['gone-1']).kind).toBe('garden');
  });
  it('plants, drifts, matrix and woody go to the plant card with their species', () => {
    expect(inspectorView(p, ['drift-1'])).toEqual({
      kind: 'plant',
      id: 'drift-1',
      speciesId: plug,
      layer: 'drift',
    });
    expect(inspectorView(p, ['matrix-1'])).toMatchObject({ kind: 'plant', layer: 'matrix' });
    expect(inspectorView(p, ['plant-1'])).toMatchObject({ kind: 'plant', layer: 'plant' });
    expect(inspectorView(p, ['shrub-1'])).toMatchObject({
      kind: 'plant',
      layer: 'woody',
      speciesId: shrub,
    });
  });
  it('beds, things and site items have their own views', () => {
    expect(inspectorView(p, ['bed-1']).kind).toBe('bed');
    expect(inspectorView(p, ['bench-1']).kind).toBe('object');
    expect(inspectorView(p, ['walk-1']).kind).toBe('site');
    expect(inspectorView(p, [HOUSE_ID]).kind).toBe('site');
    expect(inspectorView(p, ['sun-1']).kind).toBe('site');
  });
  it('several items give a summary, largest group first', () => {
    const v = inspectorView(p, ['drift-1', 'plant-1', 'drift-2', 'bench-1']);
    expect(v.kind).toBe('multi');
    expect(multiSummary(p, ['drift-1', 'plant-1', 'drift-2', 'shrub-1', 'bed-1'])).toBe(
      '5 items: 2 drifts, 1 plant, 1 shrub or tree, 1 bed',
    );
    expect(multiSummary(p, ['drift-1', 'drift-2', 'plant-1'])).toBe('3 items: 2 drifts, 1 plant');
  });
});

describe('library drop resolution', () => {
  const p = yard();
  it('onto a drift (top of the stack) swaps its species', () => {
    const stack = orderHits(p, ['bed-1', 'drift-2', 'matrix-1']);
    const t = resolveDrop(p, stack, plug, [10, 17]);
    expect(t).toEqual({ kind: 'swap', id: 'drift-2', from: plug2 });
    const c = dropCommand(p, t, plug, 'X')!;
    expect(c.cmds).toEqual([{ type: 'swapSpecies', to: plug, ids: ['drift-2'] }]);
    const r = run(p, c.cmds);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.project.planting.drifts.find((d) => d.id === 'drift-2')!.speciesId).toBe(plug);
      // one command, exact undo
      const back = run(r.project, r.inverse);
      expect(back.ok && back.project.planting.drifts).toEqual(p.planting.drifts);
    }
  });
  it('onto a matrix swaps; the same plant does nothing', () => {
    expect(resolveDrop(p, ['matrix-1', 'bed-1'], plug2, [12, 20])).toMatchObject({
      kind: 'swap',
      id: 'matrix-1',
    });
    expect(resolveDrop(p, ['drift-1'], plug, [7, 17]).kind).toBe('none');
  });
  it('onto a bare bed places one plant at the drop point', () => {
    const t = resolveDrop(p, ['bed-2'], plug2, [6.123, 24.987]);
    expect(t).toEqual({ kind: 'place', bedId: 'bed-2', at: [6.123, 24.987] });
    const c = dropCommand(p, t, plug2, 'Y')!;
    expect(c.cmds[0]).toMatchObject({ type: 'placePlant', speciesId: plug2, at: [6.12, 24.99] });
    expect(run(p, c.cmds).ok).toBe(true);
  });
  it('off any bed, on paving, the house or the lot does nothing', () => {
    expect(resolveDrop(p, [], plug, [1, 1]).kind).toBe('none');
    expect(resolveDrop(p, ['walk-1', LOT_ID], plug, [1.5, 15]).kind).toBe('none');
    expect(resolveDrop(p, [HOUSE_ID], plug, [6, 5]).kind).toBe('none');
    expect(dropCommand(p, { kind: 'none', reason: '' }, plug, 'Z')).toBeNull();
  });
});

describe('layers: hide and lock', () => {
  const p = yard();
  it('hiding or locking a bed takes its planting; the house takes its doors', () => {
    const s = expandLayerIds(p, ['bed-1']);
    for (const id of ['bed-1', 'drift-1', 'drift-2', 'matrix-1', 'plant-1'])
      expect(s.has(id)).toBe(true);
    expect(s.has('bench-1')).toBe(false);
    expect([...expandLayerIds(p, [HOUSE_ID])].sort()).toEqual(['door-1', HOUSE_ID].sort());
    expect(expandLayerIds(p, [LOT_ID]).size).toBe(0);
  });
  it('hidden and locked ids are filtered out of the pick stack and marquee hits', () => {
    const blocked = expandLayerIds(p, ['drift-1']);
    expect(pickable(['drift-1', 'matrix-1', 'bed-1'], blocked)).toEqual(['matrix-1', 'bed-1']);
    expect(pickable(['a', 'b'], new Set())).toEqual(['a', 'b']);
  });
  it('the drawn copy leaves hidden things out and never touches the project', () => {
    const before = JSON.stringify(p);
    const d = withoutIds(p, expandLayerIds(p, ['bed-1', HOUSE_ID, 'walk-1', 'bench-1']));
    expect(d.site.house).toBeUndefined();
    expect(d.site.hardscape).toHaveLength(0);
    expect(d.planting.beds.map((b) => b.id)).toEqual(['bed-2']);
    expect(d.planting.drifts).toHaveLength(0);
    expect(d.objects).toHaveLength(0);
    expect(d.planting.woody).toHaveLength(1);
    expect(JSON.stringify(p)).toBe(before);
    expect(withoutIds(p, new Set())).toBe(p);
  });
  it('toggleId adds and removes', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('layer tree', () => {
  const p = yard();
  const names = { species: (id: string) => `sp:${id}`, objectType: (id: string) => `t:${id}` };
  it('groups Site, Beds (with what they carry) and Things', () => {
    const t = layerTree(p, names);
    expect(t.site.map((r) => r.id)).toEqual([HOUSE_ID, 'walk-1', 'sun-1']);
    expect(t.site[0]!.children!.map((r) => r.id)).toEqual(['door-1']);
    expect(t.beds.map((b) => [b.id, b.name])).toEqual([
      ['bed-1', 'Front'],
      ['bed-2', 'Bed 2'],
    ]);
    expect(t.beds[0]!.children!.map((r) => r.id).sort()).toEqual([
      'drift-1',
      'drift-2',
      'matrix-1',
      'plant-1',
    ]);
    expect(t.loose.map((r) => r.id)).toEqual(['shrub-1']);
    expect(t.things).toEqual([{ id: 'bench-1', name: 't:bench', kind: 'thing' }]);
  });
  it('species rows select every instance', () => {
    expect(idsOfSpecies(p, plug).sort()).toEqual(['drift-1', 'matrix-1', 'plant-1']);
  });
});

describe('updateItem and reorderItem', () => {
  const p = yard();
  it('renames a bed and clears the name, exact undo', () => {
    const r = run(p, [{ type: 'updateItem', id: 'bed-2', set: { label: '  Back bed ' } }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.planting.beds[1]!.label).toBe('Back bed');
    const back = run(r.project, r.inverse);
    expect(back.ok && back.project.planting.beds).toEqual(p.planting.beds);
    const cleared = run(p, [{ type: 'updateItem', id: 'bed-1', set: { label: null } }]);
    expect(cleared.ok && 'label' in cleared.project.planting.beds[0]!).toBe(false);
  });
  it('sets a drift count, matrix density and thing rotation; refuses the wrong field', () => {
    const r = run(p, [
      { type: 'updateItem', id: 'drift-1', set: { count: 9 } },
      { type: 'updateItem', id: 'matrix-1', set: { density: 4 } },
      { type: 'updateItem', id: 'bench-1', set: { rotation: 0.5 } },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.project.planting.drifts[0]!.count).toBe(9);
      expect(r.project.planting.matrix[0]!.density).toBe(4);
      expect(r.project.objects[0]!.rotation).toBe(0.5);
      const back = run(r.project, r.inverse);
      expect(back.ok && JSON.stringify(back.project)).toBe(JSON.stringify(p));
    }
    expect(run(p, [{ type: 'updateItem', id: 'bed-1', set: { count: 3 } }]).ok).toBe(false);
    expect(run(p, [{ type: 'updateItem', id: 'drift-1', set: {} }]).ok).toBe(false);
    expect(run(p, [{ type: 'updateItem', id: 'nope', set: { label: 'x' } }]).ok).toBe(false);
  });
  it('reorders within its own list and undoes exactly', () => {
    const r = run(p, [{ type: 'reorderItem', id: 'drift-1', by: 1 }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.planting.drifts.map((d) => d.id)).toEqual(['drift-2', 'drift-1']);
    const back = run(r.project, r.inverse);
    expect(back.ok && back.project.planting.drifts.map((d) => d.id)).toEqual([
      'drift-1',
      'drift-2',
    ]);
    expect(run(p, [{ type: 'reorderItem', id: 'drift-2', by: 1 }]).ok).toBe(false);
  });
});

describe('selection size readout', () => {
  it('uses feet and inches throughout, with a rectangle area from the shown sizes', () => {
    const ft = 0.3048;
    const t = dimsText(
      { w: 4 * ft + 11 * 0.0254, d: 1 * ft + 8 * 0.0254, area: 0.7, rect: true },
      'ft',
    );
    expect(t).toBe('4 ft 11 in × 1 ft 8 in · 8.2 sq ft');
    expect(dimsText({ w: 1.52, d: 0.48, area: 0.7296, rect: true }, 'm')).toBe(
      '1.5 m × 0.5 m · 0.8 m²',
    );
    expect(dimsText({ w: 3, d: 2, area: null }, 'ft')).toBe('9 ft 10 in × 6 ft 7 in');
    // an outline keeps its true area; one that doesn't fill its box says the sizes are the box
    expect(dimsText({ w: 2, d: 2, area: 2 }, 'm')).toBe('about 2 m × 2 m (box) · 2 m²');
    expect(dimsText({ w: 2, d: 2, area: 3.95 }, 'm')).toBe('2 m × 2 m · 4 m²');
  });
});

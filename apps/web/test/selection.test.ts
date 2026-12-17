/**
 * UX-2 selection and direct manipulation: click priority, deep select and cycling,
 * snapping maths, nudge coalescing, multi move/delete, the bed-carry and stay-in-bed rules,
 * copy/paste/duplicate, shaping helpers, and the new commands with their exact inverses.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack, executeAll, objectFootprint } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Command, Project, Vec2 } from '@fstg/schemas';
import { newProject, rectPoly } from '../src/core/projectFile';
import { applyCommands, COALESCE_MS, openSession, redo, undo } from '../src/core/session';
import { HOUSE_ID, LOT_ID } from '../src/core/edit';
import {
  carriedBy,
  copyItems,
  hitKind,
  insertVertex,
  itemBox,
  leftTheirBed,
  marqueeHits,
  moveManyCommands,
  nudgeStep,
  orderHits,
  parseClip,
  pasteCommands,
  pickFrom,
  plantingIds,
  removeManyCommands,
  removeVertex,
  resizeFromCorner,
  rotateAngle,
  snapMove,
  snapTargets,
  toggleIn,
  type Lookups,
} from '../src/core/selection';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const objById = new Map(objects.map((o) => [o.id, o]));
const LK: Lookups = {
  objectType: (id) => objById.get(id),
  spread: (id) => species.find((s) => s.id === id)?.size.spread,
};
const plug = species.find((s) => s.form.unit === 'plug')!.id;
const shrub = species.find((s) => s.form.unit === 'shrub')!.id;

/** A synthetic yard: a bed with a drift, matrix, scatter and plant; paving, a tree, a bench. */
function yard(): Project {
  const p = newProject({ id: 'p-test', width: 20, depth: 30 });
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
      value: [
        { id: 'walk-1', kind: 'walk', polygon: rectPoly(1, 12, 1.2, 10) },
        { id: 'patio-1', kind: 'patio', polygon: rectPoly(14, 14, 4, 4) },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'existingTrees',
      value: [{ id: 'tree-1', at: [8, 18], crownDiameter: 6 }],
    },
    { type: 'addBed', bed: { id: 'bed-1', polygon: rectPoly(5, 15, 8, 6) } },
    { type: 'drawDrift', id: 'drift-1', speciesId: plug, polygon: rectPoly(6, 16, 2, 2) },
    {
      type: 'fillMatrix',
      fill: { id: 'matrix-1', speciesId: plug, polygon: rectPoly(5, 15, 8, 6) },
    },
    {
      type: 'scatter',
      id: 'scatter-1',
      speciesId: plug,
      points: [
        [10, 17],
        [11, 18],
      ],
    },
    { type: 'placePlant', id: 'plant-1', speciesId: plug, at: [12, 19] },
    { type: 'placePlant', id: 'shrub-1', speciesId: shrub, at: [7, 20] },
    { type: 'placeObject', object: { id: 'bench-1', typeId: 'bench', at: [3, 26], rotation: 0 } },
    {
      type: 'placeObject',
      object: { id: 'birdbath-1', typeId: 'birdbath', at: [16, 26], rotation: 0 },
    },
  ];
  const r = executeAll(p, cmds, ctx);
  if (!r.ok) throw new Error(r.error);
  return r.project;
}

const apply = (p: Project, cmds: Command[]) => {
  const r = executeAll(p, cmds, ctx);
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe('click priority', () => {
  const p = yard();
  it('ranks plant > drift/matrix/scatter > bed > site object > zone > lot', () => {
    expect(hitKind(p, 'plant-1')).toBe('plant');
    expect(hitKind(p, 'shrub-1')).toBe('plant');
    expect(hitKind(p, 'drift-1')).toBe('patch');
    expect(hitKind(p, 'bed-1')).toBe('bed');
    expect(hitKind(p, 'tree-1')).toBe('site');
    expect(hitKind(p, 'bench-1')).toBe('site');
    expect(hitKind(p, HOUSE_ID)).toBe('site');
    expect(hitKind(p, LOT_ID)).toBe('lot');
    // a tree painted on top of a bed and a drift: the drift wins, then the bed, then the tree
    expect(orderHits(p, ['tree-1', 'drift-1', 'matrix-1', 'bed-1', LOT_ID])).toEqual([
      'drift-1',
      'matrix-1',
      'bed-1',
      'tree-1',
      LOT_ID,
    ]);
  });
  it('deep select takes the deepest; repeat clicks cycle through the stack', () => {
    const o = ['drift-1', 'bed-1', 'tree-1'];
    expect(pickFrom(o)).toBe('drift-1');
    expect(pickFrom(o, { deep: true })).toBe('tree-1');
    expect(pickFrom(o, { cycle: true, current: 'drift-1' })).toBe('bed-1');
    expect(pickFrom(o, { cycle: true, current: 'tree-1' })).toBe('drift-1');
    expect(pickFrom([], {})).toBeNull();
  });
  it('shift-click toggles', () => {
    expect(toggleIn(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleIn(['a', 'b'], 'a')).toEqual(['b']);
  });
  it('marquee takes what lies wholly inside, never zones or the lot', () => {
    const ids = marqueeHits(p, { x: 0, y: 24, w: 20, h: 6 }, LK);
    expect(ids.sort()).toEqual(['bench-1', 'birdbath-1']);
    expect(plantingIds(p)).toContain('bed-1');
    expect(plantingIds(p)).not.toContain('tree-1');
  });
});

describe('snapping', () => {
  const t = snapTargets([{ x: 10, y: 10, w: 4, h: 2 }]);
  it('sticks an edge to a nearby target and draws a guide', () => {
    const r = snapMove({ x: 0, y: 0, w: 2, h: 2 }, [7.93, 3.3], t, { grid: 0.5, reach: 0.15 });
    expect(r.by[0]).toBeCloseTo(8); // right edge 2 + 8 = 10
    expect(r.by[1]).toBeCloseTo(3.5); // no target near on y: the grid
    expect(r.guides).toHaveLength(1);
    expect(r.guides[0]).toMatchObject({ axis: 'x', at: 10 });
    expect(r.guides[0]!.from).toBeCloseTo(3.5);
    expect(r.guides[0]!.to).toBeCloseTo(12);
  });
  it('snaps centres to centres', () => {
    const r = snapMove({ x: 0, y: 0, w: 2, h: 2 }, [11.05, 9.9], t, { grid: 0, reach: 0.15 });
    expect(r.by).toEqual([11, 10]); // centre x 1 -> 12, top 0 -> 10
  });
  it('with nothing near and no grid, the offset passes through', () => {
    const r = snapMove(
      { x: 0, y: 0, w: 1, h: 1 },
      [3.33, 4.44],
      { xs: [], ys: [] },
      { grid: 0, reach: 0.2 },
    );
    expect(r.by).toEqual([3.33, 4.44]);
    expect(r.guides).toEqual([]);
  });
  it('nudge steps: 1 in / 1 ft, 2 cm / 20 cm', () => {
    expect(nudgeStep('ft', false)).toBeCloseTo(0.0254);
    expect(nudgeStep('ft', true)).toBeCloseTo(0.3048);
    expect(nudgeStep('m', false)).toBeCloseTo(0.02);
    expect(nudgeStep('m', true)).toBeCloseTo(0.2);
  });
});

describe('nudge coalescing', () => {
  it('quick repeats merge into one undo step; a pause starts a new one', () => {
    const p = yard();
    let s = openSession(p, ctx);
    const step = (now: number) => {
      const r = applyCommands(
        s,
        moveManyCommands(s.project, ['bench-1'], [0.0254, 0]),
        'Nudge',
        ctx,
        {
          coalesce: 'nudge:bench-1',
          now,
        },
      );
      if (!r.ok) throw new Error(r.error);
      s = r.session;
    };
    step(1000);
    step(1200);
    step(1700);
    expect(s.past).toHaveLength(1);
    step(1700 + COALESCE_MS + 1);
    expect(s.past).toHaveLength(2);
    const at = (q: Project) => q.objects.find((o) => o.id === 'bench-1')!.at[0];
    expect(at(s.project)).toBeCloseTo(3 + 4 * 0.0254);
    s = undo(s, ctx);
    expect(at(s.project)).toBeCloseTo(3 + 3 * 0.0254);
    s = undo(s, ctx);
    expect(s.project).toEqual(p);
    s = redo(s, ctx);
    expect(at(s.project)).toBeCloseTo(3 + 3 * 0.0254);
  });
  it('a different selection does not merge', () => {
    let s = openSession(yard(), ctx);
    for (const id of ['bench-1', 'birdbath-1']) {
      const r = applyCommands(s, moveManyCommands(s.project, [id], [0.1, 0]), 'Nudge', ctx, {
        coalesce: `nudge:${id}`,
        now: 10,
      });
      if (!r.ok) throw new Error(r.error);
      s = r.session;
    }
    expect(s.past).toHaveLength(2);
  });
});

describe('moving and deleting many', () => {
  it('a bed carries the planting inside it, one undo restores all', () => {
    const p = yard();
    expect(carriedBy(p, 'bed-1').sort()).toEqual(
      ['drift-1', 'matrix-1', 'plant-1', 'scatter-1', 'shrub-1'].sort(),
    );
    const r = apply(p, moveManyCommands(p, ['bed-1'], [1, 2]));
    expect(r.project.planting.drifts[0]!.polygon[0]).toEqual([7, 18]);
    expect(r.project.planting.plants[0]!.at).toEqual([13, 21]);
    expect(r.project.site.existingTrees[0]!.at).toEqual([8, 18]); // site trees stay
    expect(apply(r.project, r.inverse).project).toEqual(p);
  });
  it('two paving slabs, a tree and the house move together; openings go with the house', () => {
    const p = yard();
    const cmds = moveManyCommands(p, ['walk-1', 'patio-1', 'tree-1', HOUSE_ID, 'door-1'], [0.5, 0]);
    const r = apply(p, cmds);
    expect(r.project.site.hardscape.map((h) => h.polygon[0]![0])).toEqual([1.5, 14.5]);
    expect(r.project.site.existingTrees[0]!.at[0]).toBe(8.5);
    expect(r.project.site.house!.doors[0]!.at[0]).toBe(9.5); // moved once, not twice
    expect(apply(r.project, r.inverse).project).toEqual(p);
  });
  it('deletes several site and planting items as one step, skipping the lot', () => {
    const p = yard();
    const cmds = removeManyCommands(p, ['walk-1', 'patio-1', 'drift-1', LOT_ID]);
    const r = apply(p, cmds);
    expect(r.project.site.hardscape).toHaveLength(0);
    expect(r.project.planting.drifts).toHaveLength(0);
    expect(apply(r.project, r.inverse).project).toEqual(p);
  });
  it('flags a drift moved out of its bed, not one moved within it', () => {
    const p = yard();
    const ok = apply(p, moveManyCommands(p, ['drift-1'], [2, 1])).project;
    expect(leftTheirBed(p, ok, ['drift-1'])).toEqual([]);
    const out = apply(p, moveManyCommands(p, ['drift-1'], [-6, 0])).project;
    expect(leftTheirBed(p, out, ['drift-1'])).toEqual(['drift-1']);
    // moving the bed with it is fine
    const both = apply(p, moveManyCommands(p, ['bed-1'], [-3, 0])).project;
    expect(leftTheirBed(p, both, ['drift-1', 'plant-1'])).toEqual([]);
  });
});

describe('copy, paste and duplicate', () => {
  it('duplicates a bed with its planting under new ids, one undo removes them', () => {
    const p = yard();
    const clip = copyItems(p, ['bed-1'], LK)!;
    expect(clip.items).toHaveLength(6);
    const { cmds, ids } = pasteCommands(p, clip, [0, 4], () => true);
    expect(new Set(ids).size).toBe(6);
    ids.forEach((id) => expect(JSON.stringify(p)).not.toContain(`"id":"${id}"`));
    const r = apply(p, cmds);
    expect(r.project.planting.beds).toHaveLength(2);
    expect(r.project.planting.beds[1]!.polygon[0]).toEqual([5, 19]);
    expect(apply(r.project, r.inverse).project).toEqual(p);
  });
  it('pastes across gardens through the serialised clipboard; site items too', () => {
    const p = yard();
    const clip = copyItems(p, ['patio-1', 'tree-1', 'bench-1'], LK)!;
    const back = parseClip(JSON.stringify(clip))!;
    const other = newProject({ id: 'p-other', width: 30, depth: 30 });
    const { cmds, skipped } = pasteCommands(other, back, [1, 1], () => true);
    expect(skipped).toBe(0);
    const r = apply(other, cmds);
    expect(r.project.site.hardscape).toHaveLength(1);
    expect(r.project.site.existingTrees[0]!.at).toEqual([9, 19]);
    expect(r.project.objects[0]!.typeId).toBe('bench');
    expect(apply(r.project, r.inverse).project).toEqual(other);
  });
  it('skips plants this region does not know, and rejects junk clipboards', () => {
    const p = yard();
    const clip = copyItems(p, ['plant-1', 'bench-1'], LK)!;
    const r = pasteCommands(p, clip, [1, 0], (id) => id !== plug);
    expect(r.skipped).toBe(1);
    expect(r.ids).toHaveLength(1);
    expect(parseClip('{"v":2}')).toBeNull();
    expect(parseClip('nope')).toBeNull();
    expect(
      parseClip(
        JSON.stringify({
          v: 1,
          box: {},
          items: [{ from: 'site', list: 'lot', item: { id: 'x' } }],
        }),
      ),
    ).toBeNull();
    expect(copyItems(p, [LOT_ID, HOUSE_ID], LK)).toBeNull();
  });
});

describe('shaping helpers', () => {
  it('adds and removes vertices (min 3)', () => {
    const sq: Vec2[] = rectPoly(0, 0, 2, 2);
    const five = insertVertex(sq, 0, [1, -0.5]);
    expect(five).toHaveLength(5);
    expect(five[1]).toEqual([1, -0.5]);
    expect(removeVertex(five, 1)).toEqual(sq);
    expect(removeVertex(rectPoly(0, 0, 1, 1).slice(0, 3), 0)).toBeNull();
  });
  it('resizes from a corner keeping the opposite corner, also when rotated', () => {
    const o = { at: [5, 5] as Vec2, rotation: 0 };
    const r = resizeFromCorner(o, { w: 2, d: 1 }, [1, 1], [7, 6]);
    expect(r.w).toBeCloseTo(3);
    expect(r.d).toBeCloseTo(1.5);
    expect(r.at).toEqual([5.5, 5.25]); // top-left (4, 4.5) stayed
    const rot = { at: [0, 0] as Vec2, rotation: Math.PI / 2 };
    const fp0 = objectFootprint(
      { id: 'b', typeId: 'x', at: rot.at, rotation: rot.rotation, params: { length: 2, depth: 1 } },
      undefined,
    );
    const rr = resizeFromCorner(rot, { w: 2, d: 1 }, [1, 1], fp0[2]!); // dragging onto itself
    expect(rr.w).toBeCloseTo(2);
    expect(rr.d).toBeCloseTo(1);
    expect(rr.at[0]).toBeCloseTo(0);
    expect(rr.at[1]).toBeCloseTo(0);
  });
  it('rotate handle angle: up is 0, west is +90°, Shift snaps to 15°', () => {
    expect(rotateAngle([0, 0], [0, -1], false)).toBeCloseTo(0);
    expect(rotateAngle([0, 0], [-1, 0], false)).toBeCloseTo(Math.PI / 2);
    expect(rotateAngle([0, 0], [-1, -0.9], true)).toBeCloseTo(Math.PI / 4);
  });
  it('item boxes include crowns', () => {
    const p = yard();
    expect(itemBox(p, 'tree-1', LK)).toEqual({ x: 5, y: 15, w: 6, h: 6 });
  });
});

describe('new commands', () => {
  it('addItem validates the item and its plant, and undoes exactly', () => {
    const p = yard();
    const ok = executeAll(
      p,
      [
        {
          type: 'addItem',
          collection: 'planting.drifts',
          item: { id: 'd9', speciesId: plug, polygon: rectPoly(6, 19, 1, 1), count: 4 },
        },
      ],
      ctx,
    );
    expect(ok.ok).toBe(true);
    expect(executeAll(ok.project, ok.inverse, ctx).project).toEqual(p);
    const bad = (item: unknown, collection: 'planting.drifts' | 'objects' = 'planting.drifts') =>
      executeAll(p, [{ type: 'addItem', collection, item }], ctx);
    expect(bad({ id: 'd9', speciesId: plug, polygon: rectPoly(0, 0, 1, 1) }).ok).toBe(false); // no count
    expect(bad({ id: 'd9', speciesId: 'nope', polygon: rectPoly(0, 0, 1, 1), count: 1 }).ok).toBe(
      false,
    );
    expect(
      bad({ id: 'drift-1', speciesId: plug, polygon: rectPoly(0, 0, 1, 1), count: 1 }).ok,
    ).toBe(false);
    expect(bad({ id: 'o', typeId: 'bench', at: [1, 1] }, 'objects').ok).toBe(false); // no rotation
  });
  it('reshapeItem replaces an outline, scales a drift count and undoes exactly', () => {
    const p = yard();
    const count0 = p.planting.drifts[0]!.count;
    const r = executeAll(
      p,
      [{ type: 'reshapeItem', id: 'drift-1', polygon: rectPoly(6, 16, 4, 2) }],
      ctx,
    );
    expect(r.ok).toBe(true);
    expect(r.project.planting.drifts[0]!.count).toBe(count0 * 2);
    expect(executeAll(r.project, r.inverse, ctx).project).toEqual(p);
    const cross: Vec2[] = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
    ];
    expect(executeAll(p, [{ type: 'reshapeItem', id: 'bed-1', polygon: cross }], ctx).ok).toBe(
      false,
    );
    expect(
      executeAll(p, [{ type: 'reshapeItem', id: 'bench-1', polygon: rectPoly(0, 0, 1, 1) }], ctx)
        .ok,
    ).toBe(false);
  });
  it('resizeObject sets length/depth (diameter for round things) and undoes exactly', () => {
    const p = yard();
    const r = executeAll(
      p,
      [{ type: 'resizeObject', id: 'bench-1', width: 2.4, depth: 0.7, at: [3.2, 26] }],
      ctx,
    );
    expect(r.ok).toBe(true);
    const b = r.project.objects.find((o) => o.id === 'bench-1')!;
    expect(b.params).toEqual({ length: 2.4, depth: 0.7 });
    expect(b.at).toEqual([3.2, 26]);
    expect(executeAll(r.project, r.inverse, ctx).project).toEqual(p);
    const c = executeAll(p, [{ type: 'resizeObject', id: 'birdbath-1', width: 1, depth: 1 }], ctx);
    expect(c.project.objects.find((o) => o.id === 'birdbath-1')!.params).toEqual({ diameter: 1 });
    expect(executeAll(p, [{ type: 'resizeObject', id: 'bed-1', width: 1, depth: 1 }], ctx).ok).toBe(
      false,
    );
    expect(
      executeAll(p, [{ type: 'resizeObject', id: 'bench-1', width: 0, depth: 1 }], ctx).ok,
    ).toBe(false);
  });
});

import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { rules, species } from '@fstg/region-us-mi-se';
import type { Project, Vec2 } from '@fstg/schemas';
import { fmtArea, fmtLen, parseLen, toDisplay } from '../src/core/units';
import { applyCommands, canRedo, canUndo, openSession, redo, undo } from '../src/core/session';
import {
  exportProjectText,
  fileNameFor,
  newProject,
  parseProjectText,
  rectPoly,
} from '../src/core/projectFile';
import {
  addOpeningCommand,
  addSiteCommand,
  locate,
  moveCommands,
  nextId,
  removeCommands,
  rotateCommands,
  updateSiteCommand,
} from '../src/core/edit';
import { polyArea, polyCentroid, selfIntersects, simplify, snapPoint } from '../src/core/geo';
import {
  EMPTY_FILTERS,
  lightLevelOf,
  matchScore,
  plantFit,
  searchPlants,
  spotConditions,
  wildlifeBadges,
} from '../src/core/plants';
import {
  deleteProject,
  listProjects,
  loadProject,
  resetStorageForTests,
  saveProject,
} from '../src/core/storage';

const ctx = contextFromPack(species, rules);
const known = new Set(species.map((s) => s.id));
const sp = (id: string) => species.find((s) => s.id === id)!;

describe('units', () => {
  it('formats feet and metres', () => {
    expect(fmtLen(3.048, 'ft')).toBe('10 ft');
    expect(fmtLen(0.1524, 'ft')).toBe('6 in');
    expect(fmtLen(2.5, 'm')).toBe('2.5 m');
    expect(fmtArea(9.290304, 'ft')).toBe('100 sq ft');
    expect(fmtArea(115.2, 'm')).toBe('115 m²');
  });
  it('parses typed lengths', () => {
    expect(parseLen('10', 'ft')).toBeCloseTo(3.048);
    expect(parseLen('10', 'm')).toBe(10);
    expect(parseLen(`12'6"`, 'm')).toBeCloseTo(3.81);
    expect(parseLen('12 ft 6 in', 'm')).toBeCloseTo(3.81);
    expect(parseLen('350cm', 'ft')).toBeCloseTo(3.5);
    expect(parseLen('2.5 m', 'ft')).toBe(2.5);
    expect(parseLen('abc', 'ft')).toBeNull();
    expect(parseLen('-3', 'ft')).toBeNull();
    expect(toDisplay(3.048, 'ft')).toBe(10);
  });
});

describe('session undo/redo through the command layer', () => {
  it('applies, undoes and redoes exactly', () => {
    let s = openSession(newProject({ id: 'p-test', name: 'Test' }), ctx);
    const bed = rectPoly(1, 1, 4, 2);
    const r1 = applyCommands(
      s,
      [{ type: 'addBed', bed: { id: 'bed-1', polygon: bed } }],
      'Add bed',
      ctx,
    );
    expect(r1.ok).toBe(true);
    s = (r1 as { session: typeof s }).session;
    const r2 = applyCommands(
      s,
      [
        {
          type: 'drawDrift',
          id: 'drift-1',
          speciesId: 'wild-bergamot',
          polygon: rectPoly(1, 1, 2, 2),
        },
      ],
      'Add drift',
      ctx,
    );
    s = (r2 as { session: typeof s }).session;
    const after = structuredClone(s.project);
    expect(s.project.planting.drifts[0]!.count).toBeGreaterThan(0);
    s = undo(s, ctx);
    expect(s.project.planting.drifts).toHaveLength(0);
    expect(canRedo(s)).toBe(true);
    s = redo(s, ctx);
    expect(s.project).toEqual(after);
    s = undo(undo(s, ctx), ctx);
    expect(s.project.planting.beds).toHaveLength(0);
    expect(canUndo(s)).toBe(false);
  });
  it('rejects bad commands without changing history', () => {
    const s = openSession(newProject({ id: 'p-test' }), ctx);
    const r = applyCommands(
      s,
      [{ type: 'drawDrift', id: 'd-1', speciesId: 'not-a-plant', polygon: rectPoly(0, 0, 1, 1) }],
      'x',
      ctx,
    );
    expect(r.ok).toBe(false);
  });
  it('a new edit clears redo', () => {
    let s = openSession(newProject({ id: 'p-test' }), ctx);
    s = (
      applyCommands(
        s,
        [{ type: 'addBed', bed: { id: 'b-1', polygon: rectPoly(0, 0, 1, 1) } }],
        'a',
        ctx,
      ) as { session: typeof s }
    ).session;
    s = undo(s, ctx);
    s = (
      applyCommands(
        s,
        [{ type: 'addBed', bed: { id: 'b-2', polygon: rectPoly(0, 0, 1, 1) } }],
        'b',
        ctx,
      ) as { session: typeof s }
    ).session;
    expect(canRedo(s)).toBe(false);
  });
});

describe('project file', () => {
  it('round-trips export/import and validates', () => {
    const p = newProject({ id: 'p-file', name: 'Front yard!' });
    const r = parseProjectText(exportProjectText(p), known);
    expect(r).toEqual({ ok: true, project: p });
    expect(fileNameFor(p)).toBe('front-yard.fstg.json');
  });
  it('rejects junk, wrong schema, unknown fields and unknown plants', () => {
    expect(parseProjectText('{', known).ok).toBe(false);
    expect(parseProjectText('{"schema":"other"}', known).ok).toBe(false);
    const extra = { ...newProject({ id: 'p-x' }), surprise: 1 };
    expect(parseProjectText(JSON.stringify(extra), known).ok).toBe(false);
    const p = newProject({ id: 'p-x' });
    p.planting.plants.push({ id: 'x-1', speciesId: 'mystery-plant', at: [1, 1] });
    const r = parseProjectText(JSON.stringify(p), known);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toContain('mystery-plant');
  });
});

describe('edits become commands', () => {
  const base = () => {
    let s = openSession(newProject({ id: 'p-e' }), ctx);
    const p = s.project;
    const cmds = [
      {
        type: 'setSiteFact' as const,
        fact: 'house' as const,
        value: { footprint: rectPoly(5, 5, 8, 6), doors: [], windows: [] },
      },
      addSiteCommand(p, 'hardscape', { id: 'walk-1', kind: 'walk', polygon: rectPoly(1, 1, 1, 4) }),
    ];
    s = (applyCommands(s, cmds, 'site', ctx) as { session: typeof s }).session;
    return s;
  };
  it('moves, rotates, removes site items with exact undo', () => {
    let s = base();
    const before = structuredClone(s.project);
    s = (
      applyCommands(s, moveCommands(s.project, 'walk-1', [2, 0]), 'move', ctx) as {
        session: typeof s;
      }
    ).session;
    expect(s.project.site.hardscape[0]!.polygon[0]).toEqual([3, 1]);
    s = (
      applyCommands(s, rotateCommands(s.project, 'house', Math.PI / 2), 'rot', ctx) as {
        session: typeof s;
      }
    ).session;
    s = (applyCommands(s, removeCommands(s.project, 'walk-1'), 'rm', ctx) as { session: typeof s })
      .session;
    expect(s.project.site.hardscape).toHaveLength(0);
    s = undo(undo(undo(s, ctx), ctx), ctx);
    expect(s.project).toEqual(before);
  });
  it('adds doors, updates zones, finds ids', () => {
    let s = base();
    s = (
      applyCommands(
        s,
        [addOpeningCommand(s.project, 'doors', { id: 'door-1', at: [9, 11] })!],
        'door',
        ctx,
      ) as { session: typeof s }
    ).session;
    expect(locate(s.project, 'door-1')?.where).toBe('opening');
    s = (
      applyCommands(s, moveCommands(s.project, 'house', [1, 1]), 'mv', ctx) as { session: typeof s }
    ).session;
    expect(s.project.site.house!.doors[0]!.at).toEqual([10, 12]);
    s = (
      applyCommands(
        s,
        [
          addSiteCommand(s.project, 'sun', {
            id: 'sun-1',
            polygon: rectPoly(0, 0, 5, 5),
            sunHours: 8,
          }),
        ],
        'sun',
        ctx,
      ) as { session: typeof s }
    ).session;
    s = (
      applyCommands(s, [updateSiteCommand(s.project, 'sun-1', { sunHours: 2 })!], 'hrs', ctx) as {
        session: typeof s;
      }
    ).session;
    expect(s.project.site.sun[0]!.sunHours).toBe(2);
    expect(nextId(s.project, 'sun')).toBe('sun-2');
    expect(removeCommands(s.project, 'lot')).toEqual([]);
  });
  it('moves planting items with moveItem', () => {
    let s = base();
    s = (
      applyCommands(
        s,
        [{ type: 'addBed', bed: { id: 'bed-1', polygon: rectPoly(0, 10, 3, 3) } }],
        'bed',
        ctx,
      ) as { session: typeof s }
    ).session;
    expect(moveCommands(s.project, 'bed-1', [1, 0])).toEqual([
      { type: 'moveItem', id: 'bed-1', by: [1, 0] },
    ]);
  });
});

describe('geometry', () => {
  it('area, centroid, snapping, simplify, self-intersection', () => {
    const sq = rectPoly(0, 0, 2, 2);
    expect(polyArea(sq)).toBe(4);
    expect(polyCentroid(sq)).toEqual([1, 1]);
    expect(snapPoint([1.1, 0.9], { step: 0.5, enabled: true })).toEqual([1, 1]);
    expect(
      snapPoint([1.9, 1.9], { step: 0.5, enabled: true, vertices: [[2.05, 2.05]], reach: 0.3 }),
    ).toEqual([2.05, 2.05]);
    expect(snapPoint([1.11, 0.9], { step: 0.5, enabled: false })).toEqual([1.11, 0.9]);
    const line: Vec2[] = Array.from({ length: 50 }, (_, i) => [i / 10, 0.001 * (i % 2)]);
    expect(simplify(line, 0.05)).toHaveLength(2);
    expect(
      selfIntersects([
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
      ]),
    ).toBe(true);
    expect(selfIntersects(sq)).toBe(false);
  });
});

describe('plant palette', () => {
  it('searches common, Latin and synonym names', () => {
    expect(searchPlants(species, { ...EMPTY_FILTERS, query: 'bergamot' })[0]!.id).toBe(
      'wild-bergamot',
    );
    expect(searchPlants(species, { ...EMPTY_FILTERS, query: 'Monarda fist' })[0]!.id).toBe(
      'wild-bergamot',
    );
    const withSyn = species.find((s) => s.synonyms.length);
    if (withSyn) expect(matchScore(withSyn, withSyn.synonyms[0]!)).toBeGreaterThan(0);
    expect(searchPlants(species, { ...EMPTY_FILTERS, query: 'zzzz' })).toHaveLength(0);
  });
  it('filters by light, water, bloom, native and wildlife', () => {
    const shade = searchPlants(species, { ...EMPTY_FILTERS, light: 'shade' });
    expect(shade.length).toBeGreaterThan(0);
    expect(shade.every((s) => s.light.levels.includes('shade'))).toBe(true);
    const wetSep = searchPlants(species, { ...EMPTY_FILTERS, water: 'wet', bloomMonth: 9 });
    expect(wetSep.every((s) => s.water.levels.includes('wet') && s.bloom.months.includes(9))).toBe(
      true,
    );
    const natives = searchPlants(species, { ...EMPTY_FILTERS, nativeOnly: true });
    expect(natives.find((s) => s.id === 'american-smoketree')).toBeUndefined();
    expect(natives.length).toBe(species.length - 1);
    const hosts = searchPlants(species, {
      ...EMPTY_FILTERS,
      wildlife: { host: true, pollinators: false, birds: false },
    });
    expect(hosts.every((s) => s.wildlife.hostPlant)).toBe(true);
    expect(wildlifeBadges(sp('wild-bergamot')).length).toBeGreaterThan(0);
  });
  it('fits plants to a spot in plain English', () => {
    expect(lightLevelOf(7)).toBe('full');
    expect(lightLevelOf(4)).toBe('part');
    expect(lightLevelOf(1)).toBe('shade');
    const s = sp('butterfly-milkweed');
    expect(
      plantFit(s, { sunHours: 8, moisture: s.water.levels[0]!, texture: s.soil.textures[0]! })
        .level,
    ).toBe('good');
    const poor = plantFit(s, { sunHours: 1, moisture: 'wet' });
    expect(poor.level).toBe('poor');
    expect(poor.reasons.join(' ')).toContain('hours of sun');
    expect(plantFit(s, {}).unknown).toEqual(['sun', 'moisture', 'soil']);
    const p: Project = newProject({ id: 'p-f' });
    p.site.sun.push({ id: 'sun-1', polygon: rectPoly(0, 0, 5, 5), sunHours: 2 });
    p.site.moisture.push({ id: 'wet-1', polygon: rectPoly(0, 0, 5, 5), moisture: 'wet' });
    p.site.defaults.texture = 'clay';
    expect(spotConditions(p, [1, 1])).toEqual({ sunHours: 2, moisture: 'wet', texture: 'clay' });
    expect(spotConditions(p, [9, 9])).toEqual({ texture: 'clay' });
  });
});

describe('local storage (IndexedDB)', () => {
  it('saves, lists, loads and deletes', async () => {
    resetStorageForTests();
    const a = newProject({ id: 'p-a', name: 'A' });
    const b = newProject({ id: 'p-b', name: 'B' });
    await saveProject(a, 1000);
    await saveProject(b, 2000);
    expect((await listProjects()).map((x) => x.id)).toEqual(['p-b', 'p-a']);
    expect(await loadProject('p-a')).toEqual(a);
    await deleteProject('p-a');
    expect(await loadProject('p-a')).toBeNull();
  });
});

describe('demo project', () => {
  it('builds through commands with no errors and validates as a project file', async () => {
    const { buildDemo } = await import('../src/core/demo');
    const p = buildDemo(ctx);
    const r = applyCommands(openSession(p, ctx), [{ type: 'query', what: 'validate' }], 'q', ctx);
    expect(r.ok).toBe(true);
    const errs = openSession(p, ctx).report.issues.filter((i) => i.severity === 'error');
    expect(errs.map((e) => e.message)).toEqual([]);
    expect(parseProjectText(exportProjectText(p), known).ok).toBe(true);
    expect(p.planting.drifts.length).toBeGreaterThan(8);
  });
});

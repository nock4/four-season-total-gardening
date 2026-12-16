import { describe, expect, it } from 'vitest';
import type { Command, Project } from '@fstg/schemas';
import {
  area,
  createRng,
  execute,
  executeAll,
  shapeOf,
  validate,
  type EngineContext,
} from '../src/index';

const ctx: EngineContext = {
  rules: [
    {
      id: 'wires',
      kind: 'overheadWireBands',
      label: 'wires',
      checkYourCity: true,
      note: 'test',
      bands: [
        { within: 6, maxHeight: 6 },
        { within: 15, maxHeight: 14 },
      ],
    },
  ],
  species: {
    grass: {
      id: 'grass',
      commonName: 'Test grass',
      unit: 'plug',
      spacing: 0.5,
      spread: 0.6,
      height: 0.9,
      maxHeight: 0.9,
      costLow: 2,
      costHigh: 5,
      bloomMonths: [8, 9],
      regionNative: true,
      lightLevels: ['full'],
      minSunHours: 6,
      waterLevels: ['dry', 'medium'],
      textures: ['sand', 'loam'],
    },
    tall: {
      id: 'tall',
      commonName: 'Tall flower',
      unit: 'plug',
      spacing: 0.6,
      spread: 0.6,
      height: 1.5,
      maxHeight: 1.8,
      costLow: 3,
      costHigh: 6,
      bloomMonths: [4, 5, 6, 7, 10],
      regionNative: true,
      waterLevels: ['wet'],
    },
    bulb: {
      id: 'bulb',
      commonName: 'Test onion',
      unit: 'bulb',
      spacing: 0.3,
      spread: 0.2,
      height: 0.4,
      maxHeight: 0.5,
      costLow: 1,
      costHigh: 2,
      bloomMonths: [7],
      regionNative: true,
    },
    shrub: {
      id: 'shrub',
      commonName: 'Test shrub',
      unit: 'shrub',
      spacing: 2,
      spread: 2,
      height: 2.5,
      maxHeight: 2.5,
      costLow: 30,
      costHigh: 60,
      bloomMonths: [5],
      regionNative: true,
    },
    tree: {
      id: 'tree',
      commonName: 'Test tree',
      unit: 'tree',
      spacing: 8,
      spread: 8,
      height: 12,
      maxHeight: 12,
      costLow: 100,
      costHigh: 200,
      bloomMonths: [4],
      regionNative: false,
      nativityStatus: 'us-native',
      nativityLabel: 'US native, not region native',
    },
  },
};

export function yard(): Project {
  return {
    schema: 'fstg.project',
    version: 1,
    id: 'test-yard',
    name: 'Test yard',
    units: 'm',
    region: { packId: 'us-mi-se', packVersion: '0.1.0' },
    seed: 3,
    options: { bulbTrios: true },
    site: {
      lot: [
        [0, 0],
        [20, 0],
        [20, 15],
        [0, 15],
      ],
      house: {
        footprint: [
          [12, 2],
          [18, 2],
          [18, 8],
          [12, 8],
        ],
        doors: [],
        windows: [],
      },
      hardscape: [
        {
          id: 'walk',
          kind: 'walk',
          polygon: [
            [10, 4],
            [12, 4],
            [12, 5],
            [10, 5],
          ],
        },
      ],
      existingTrees: [],
      utilities: [
        {
          id: 'wire',
          kind: 'overheadWire',
          line: [
            [0, 15],
            [20, 15],
          ],
        },
      ],
      sightZones: [
        {
          id: 'sight',
          polygon: [
            [0, 0],
            [3, 0],
            [3, 3],
            [0, 3],
          ],
          maxHeight: 0.9,
        },
      ],
      ground: [],
      sun: [],
      soil: [],
      moisture: [],
      defaults: { sunHours: 8, texture: 'loam', moisture: 'medium' },
    },
    planting: {
      beds: [],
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
}

const sq = (x: number, y: number, w: number, h: number): [number, number][] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

describe('command executor', () => {
  it('drawDrift computes count from area and spacing, and undo removes it', () => {
    const p = yard();
    const r = execute(
      p,
      { type: 'drawDrift', id: 'd1', speciesId: 'grass', polygon: sq(4, 8, 4, 1.5) },
      ctx,
    );
    expect(r.ok).toBe(true);
    expect(r.project.planting.drifts[0]!.count).toBe(24); // 6 m² / 0.25
    expect(p.planting.drifts).toHaveLength(0); // input untouched
    const u = executeAll(r.project, r.inverse, ctx);
    expect(u.project).toEqual(p);
  });

  it('matrix fill is first-wins and skips drifts and paving', () => {
    const cmds: Command[] = [
      { type: 'drawDrift', id: 'd1', speciesId: 'tall', polygon: sq(4, 8, 4, 1.5), count: 17 },
      { type: 'fillMatrix', fill: { id: 'm1', speciesId: 'grass', polygon: sq(4, 8, 6, 4) } },
      {
        type: 'fillMatrix',
        fill: { id: 'm2', speciesId: 'bulb', polygon: sq(4, 8, 8, 4), density: 1 },
      },
    ];
    const r = executeAll(yard(), cmds, ctx);
    const q = r.report.totals!.quantities;
    expect(q.grass).toBe(Math.round((24 - 6) / 0.25)); // 72
    expect(q.bulb).toBe(8); // only the 2 x 4 strip east of m1
    expect(r.report.totals!.units.bulb).toBe(24); // bulb trios
  });

  it('scatter is deterministic for the same seed and respects min distance', () => {
    const c: Command = {
      type: 'scatter',
      id: 's1',
      speciesId: 'bulb',
      within: sq(2, 8, 6, 5),
      count: 20,
      minDistance: 0.5,
    };
    const a = execute(yard(), c, ctx);
    const b = execute(yard(), c, ctx);
    const pts = a.project.planting.scatter[0]!.points;
    expect(pts).toHaveLength(20);
    expect(pts).toEqual(b.project.planting.scatter[0]!.points);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i]![0] - pts[j]![0], pts[i]![1] - pts[j]![1])).toBeGreaterThanOrEqual(
          0.5,
        );
  });

  it('flags tall plants in sight zones and trees under wires', () => {
    const r = executeAll(
      yard(),
      [
        { type: 'drawDrift', id: 'd1', speciesId: 'tall', polygon: sq(0.5, 0.5, 4, 1.5) },
        { type: 'placePlant', id: 't1', speciesId: 'tree', at: [5, 12] },
      ],
      ctx,
    );
    const codes = r.report.issues.map((i) => i.code);
    expect(codes).toContain('E_SIGHT');
    expect(codes).toContain('E_WIRE_HEIGHT');
    expect(codes).toContain('I_NOT_REGION_NATIVE');
    expect(r.project.planting.woody[0]!.id).toBe('t1');
  });

  it('light/water/soil fit warnings', () => {
    const p = yard();
    p.site.sun.push({ id: 'shady', polygon: sq(0, 9, 10, 6), sunHours: 3 });
    const r = executeAll(
      p,
      [
        { type: 'drawDrift', id: 'd1', speciesId: 'grass', polygon: sq(4, 10, 4, 1.5) },
        { type: 'drawDrift', id: 'd2', speciesId: 'tall', polygon: sq(4, 5.5, 5, 1.5) },
      ],
      ctx,
    );
    const codes = r.report.issues.filter((i) => i.itemId).map((i) => `${i.itemId}:${i.code}`);
    expect(codes).toContain('d1:W_LIGHT');
    expect(codes).toContain('d2:W_WATER');
  });

  it('move, rotate, swap, remove and site facts all undo exactly', () => {
    let p = executeAll(
      yard(),
      [
        { type: 'drawDrift', id: 'd1', speciesId: 'grass', polygon: sq(4, 8, 4, 1.5) },
        { type: 'placeObject', object: { id: 'bench', typeId: 'bench', at: [6, 12], rotation: 0 } },
      ],
      ctx,
    ).project;
    const steps: Command[] = [
      { type: 'moveItem', id: 'd1', by: [1, 0.5] },
      { type: 'rotateItem', id: 'd1', angle: Math.PI / 6 },
      { type: 'rotateItem', id: 'bench', angle: 0.3 },
      { type: 'swapSpecies', ids: ['d1'], to: 'tall' },
      { type: 'removeItem', id: 'bench' },
      { type: 'setSiteFact', fact: 'defaults', value: { sunHours: 4, texture: 'clay' } },
      { type: 'applyStyle', styleId: 'oudolf-meadow' },
    ];
    for (const s of steps) {
      const r = execute(p, s, ctx);
      expect(r.ok, `${s.type}: ${r.error}`).toBe(true);
      const back = executeAll(r.project, r.inverse, ctx).project;
      for (const k of ['planting', 'objects', 'site', 'styleId'] as const)
        if (k === 'planting' || k === 'objects')
          expect(JSON.stringify(back[k])).toBe(JSON.stringify(p[k]));
        else expect(back[k]).toEqual(p[k]);
      p = r.project;
    }
    expect(p.planting.drifts[0]!.speciesId).toBe('tall');
    expect(area(shapeOf(p.planting.drifts[0]!.polygon))).toBeCloseTo(6, 3);
  });

  it('rejects invalid commands, unknown species and duplicate ids', () => {
    const p = yard();
    expect(execute(p, { type: 'nope' } as unknown as Command, ctx).ok).toBe(false);
    expect(
      execute(p, { type: 'placePlant', id: 'x', speciesId: 'ghost', at: [1, 1] }, ctx).ok,
    ).toBe(false);
    const r = execute(p, { type: 'addBed', bed: { id: 'b', polygon: sq(1, 1, 2, 2) } }, ctx);
    expect(
      execute(r.project, { type: 'addBed', bed: { id: 'b', polygon: sq(1, 1, 2, 2) } }, ctx).ok,
    ).toBe(false);
  });

  it('query returns totals without changing the project', () => {
    const p = yard();
    const r = execute(p, { type: 'query', what: 'totals' }, ctx);
    expect(r.project).toBe(p);
    expect(r.inverse).toEqual([]);
    expect(validate(p, ctx).ok).toBe(true);
  });

  it('seeded rng is reproducible', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
  });
});

/**
 * The demo project: an invented 60 x 120 ft yard (not a real address), built entirely
 * through the command layer so it doubles as a test of the same path the UI uses.
 */
import type { Command, Project } from '@fstg/schemas';
import { executeAll, type EngineContext } from '@fstg/engine';
import { newProject, rectPoly } from './projectFile';

export const DEMO_ID = 'demo-yard';

export function demoCommands(ctx: EngineContext): Command[] {
  const site: Command[] = [
    {
      type: 'setSiteFact',
      fact: 'house',
      value: {
        footprint: rectPoly(4, 14, 10, 9),
        height: 7,
        doors: [
          { id: 'front-door', at: [8.6, 23], width: 0.9 },
          { id: 'back-door', at: [9, 14], width: 0.9 },
        ],
        windows: [
          { id: 'window-1', at: [5.5, 23], width: 1.5 },
          { id: 'window-2', at: [12, 23], width: 1.5 },
        ],
      },
    },
    {
      type: 'setSiteFact',
      fact: 'hardscape',
      value: [
        { id: 'drive', kind: 'drive', polygon: rectPoly(14.5, 19, 3.5, 17) },
        { id: 'front-walk', kind: 'walk', polygon: rectPoly(8, 23, 1.2, 13) },
        { id: 'patio', kind: 'patio', polygon: rectPoly(6, 9, 5, 5) },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'existingTrees',
      value: [
        { id: 'old-maple', speciesId: 'red-maple', at: [4, 4], crownDiameter: 10, height: 14 },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'utilities',
      value: [
        {
          id: 'street-wire',
          kind: 'overheadWire',
          line: [
            [0, 35.4],
            [18, 35.4],
          ],
          height: 8,
        },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'sun',
      value: [
        { id: 'back-shade', polygon: rectPoly(0, 0, 10, 9), sunHours: 2 },
        { id: 'front-sun', polygon: rectPoly(0, 23, 18, 13), sunHours: 8 },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'moisture',
      value: [{ id: 'downspout-wet', polygon: rectPoly(1, 24, 3.5, 3.5), moisture: 'wet' }],
    },
    {
      type: 'setSiteFact',
      fact: 'soil',
      value: [
        {
          id: 'clay-front',
          polygon: rectPoly(0, 23, 18, 13),
          texture: 'clay',
          drainage: 'moderate',
        },
      ],
    },
    {
      type: 'setSiteFact',
      fact: 'defaults',
      value: { sunHours: 5, texture: 'loam', drainage: 'moderate', moisture: 'medium' },
    },
  ];
  const front = [
    [1, 24.5],
    [7.4, 24.5],
    [7.4, 33.5],
    [1, 34.2],
  ] as [number, number][];
  const side = [
    [9.6, 25],
    [14, 25],
    [14, 33.8],
    [9.6, 33.8],
  ] as [number, number][];
  const back = [
    [0.6, 0.6],
    [9.2, 0.6],
    [9.2, 7.6],
    [0.6, 8.6],
  ] as [number, number][];
  /**
   * Oudolf-style ribbons: each drift is a slanted band about four times longer than wide,
   * sized for ~18 plants at the species' spacing, stacked so neighbours share long edges.
   */
  const stack = (x: number, y: number, maxLen: number, ids: string[]): Command[] => {
    let top = y;
    return ids.map((sid) => {
      const sp = ctx.species[sid]!.spacing;
      const area = 18 * sp * sp;
      const len = Math.min(maxLen, area / Math.max(0.95, Math.sqrt(area / 4)));
      const w = Math.max(0.95, Math.round((area / len) * 100) / 100);
      const lean = 0.5;
      const poly: [number, number][] = [
        [x, top],
        [x + len, top],
        [x + len + lean, top + w],
        [x + lean, top + w],
      ];
      top += w;
      return { type: 'drawDrift', id: `${sid}-ribbon`, speciesId: sid, polygon: poly } as Command;
    });
  };
  const plant: Command[] = [
    { type: 'addBed', bed: { id: 'front-bed', polygon: front, label: 'Front meadow' } },
    { type: 'addBed', bed: { id: 'walk-bed', polygon: side, label: 'Walk border' } },
    { type: 'addBed', bed: { id: 'shade-bed', polygon: back, label: 'Shade garden' } },
    ...stack(1.3, 24.8, 3, ['blue-flag-iris', 'swamp-milkweed']),
    ...stack(1.3, 29, 5.2, ['wild-bergamot', 'butterfly-milkweed', 'rough-blazing-star']),
    {
      type: 'fillMatrix',
      fill: { id: 'front-matrix', speciesId: 'little-bluestem', polygon: front },
    },
    {
      type: 'scatter',
      id: 'master-scatter',
      speciesId: 'rattlesnake-master',
      within: front,
      count: 7,
    },
    { type: 'placePlant', id: 'ninebark-1', speciesId: 'ninebark', at: [6.4, 25.6] },
    ...stack(9.9, 25.4, 3.6, [
      'new-england-aster',
      'culvers-root',
      'smooth-aster',
      'golden-alexanders',
    ]),
    {
      type: 'fillMatrix',
      fill: { id: 'walk-matrix', speciesId: 'prairie-dropseed', polygon: side },
    },
    ...stack(1, 1, 7, ['wild-ginger', 'wild-geranium', 'christmas-fern']),
    {
      type: 'fillMatrix',
      fill: { id: 'shade-matrix', speciesId: 'pennsylvania-sedge', polygon: back },
    },
    { type: 'placePlant', id: 'phlox-1', speciesId: 'woodland-phlox', at: [2, 6.4] },
    { type: 'placePlant', id: 'phlox-2', speciesId: 'woodland-phlox', at: [2.8, 7.2] },
    { type: 'placePlant', id: 'phlox-3', speciesId: 'woodland-phlox', at: [3.6, 6.2] },
    { type: 'placePlant', id: 'pagoda-1', speciesId: 'pagoda-dogwood', at: [7.6, 6.2] },
  ];
  return [...site, ...plant];
}

export function buildDemo(ctx: EngineContext): Project {
  const base = newProject({
    id: DEMO_ID,
    name: 'Demo yard (invented)',
    width: 18,
    depth: 36,
    seed: 2026,
  });
  const r = executeAll(base, demoCommands(ctx), ctx);
  if (!r.ok) throw new Error(`demo failed: ${r.error}`);
  return r.project;
}

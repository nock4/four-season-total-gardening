// Builds the synthetic demo yard through the command layer and writes it as a project file.
// Run: pnpm --filter @fstg/web demo:make
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Command, Project, Vec2 } from '@fstg/schemas';
import { contextFromPack, executeAll } from '@fstg/engine';
import { rules, species } from '@fstg/region-us-mi-se';

const ctx = contextFromPack(species, rules);
const rect = (x: number, y: number, w: number, h: number): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];
/** A slanted ribbon: parallelogram `len` long, `w` wide, leaning by `lean`. */
const ribbon = (x: number, y: number, len: number, w: number, lean = 0.6): Vec2[] => [
  [x, y],
  [x + len, y],
  [x + len + lean, y + w],
  [x + lean, y + w],
];

const empty: Project = {
  schema: 'fstg.project',
  version: 1,
  id: 'demo-yard',
  name: 'Demo yard (invented)',
  units: 'm',
  region: { packId: 'us-mi-se', packVersion: '0.1.0' },
  seed: 2026,
  options: { bulbTrios: true },
  site: {
    lot: rect(0, 0, 24, 18),
    house: {
      footprint: rect(14, 2, 8, 7),
      height: 6,
      doors: [{ id: 'front-door', at: [16, 9] }],
      windows: [],
    },
    hardscape: [
      { id: 'drive', kind: 'drive', polygon: rect(19.5, 9, 3.5, 9) },
      { id: 'walk', kind: 'walk', polygon: rect(15.4, 9, 1.2, 9) },
    ],
    existingTrees: [
      { id: 'maple', speciesId: 'red-maple', at: [4, 3.5], crownDiameter: 9, height: 12 },
    ],
    utilities: [],
    sightZones: [{ id: 'drive-sight', polygon: rect(17, 15.5, 2.5, 2.5), maxHeight: 0.9144 }],
    ground: [],
    sun: [{ id: 'maple-shade', polygon: rect(0, 0, 9, 8), sunHours: 4 }],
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

const bed = rect(1, 9.5, 13, 7.5);
const cmds: Command[] = [
  { type: 'addBed', bed: { id: 'front-bed', polygon: bed, label: 'Front meadow' } },
  {
    type: 'drawDrift',
    id: 'drift-bergamot',
    speciesId: 'wild-bergamot',
    polygon: ribbon(1.5, 10, 4.2, 1.3),
  },
  {
    type: 'drawDrift',
    id: 'drift-milkweed',
    speciesId: 'butterfly-milkweed',
    polygon: ribbon(6.4, 10, 3.6, 1.3),
  },
  {
    type: 'drawDrift',
    id: 'drift-aster',
    speciesId: 'sky-blue-aster',
    polygon: ribbon(2.2, 12.2, 4.5, 1.3),
  },
  {
    type: 'drawDrift',
    id: 'drift-culvers',
    speciesId: 'culvers-root',
    polygon: ribbon(7.4, 12.2, 4.6, 1.3),
  },
  {
    type: 'drawDrift',
    id: 'drift-goldenrod',
    speciesId: 'showy-goldenrod',
    polygon: ribbon(1.6, 14.4, 4.4, 1.3),
  },
  {
    type: 'drawDrift',
    id: 'drift-rattlesnake',
    speciesId: 'rattlesnake-master',
    polygon: ribbon(6.8, 14.4, 4.4, 1.3),
  },
  {
    type: 'fillMatrix',
    fill: { id: 'matrix-dropseed', speciesId: 'prairie-dropseed', polygon: bed },
  },
  {
    type: 'scatter',
    id: 'scatter-onion',
    speciesId: 'nodding-onion',
    within: bed,
    count: 12,
    minDistance: 1,
  },
  { type: 'placePlant', id: 'ninebark-1', speciesId: 'ninebark', at: [12.6, 4.5] },
  { type: 'placePlant', id: 'serviceberry-1', speciesId: 'serviceberry', at: [10.5, 6.5] },
  {
    type: 'fillMatrix',
    fill: {
      id: 'lawn-sedge',
      speciesId: 'pennsylvania-sedge',
      polygon: rect(1, 1, 8, 7),
      label: 'sedge lawn under the maple',
    },
  },
  { type: 'placeObject', object: { id: 'bench-1', typeId: 'bench', at: [11, 8.6], rotation: 0 } },
  {
    type: 'placeObject',
    object: { id: 'birdbath-1', typeId: 'birdbath', at: [8.2, 13.2], rotation: 0 },
  },
];

const r = executeAll(empty, cmds, ctx);
if (!r.ok) throw new Error(r.error);
const errors = r.report.issues.filter((i) => i.severity === 'error');
if (errors.length)
  throw new Error('demo yard has errors:\n' + errors.map((e) => e.message).join('\n'));
const out = join(import.meta.dirname, '..', 'src', 'demo-yard.json');
writeFileSync(out, JSON.stringify(r.project, null, 2) + '\n');
console.log('demo yard written;', JSON.stringify(r.report.totals?.units));

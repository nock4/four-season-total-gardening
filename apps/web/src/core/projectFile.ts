/** New projects, and the .fstg.json project file (export / import with schema checks). */
import { Project as ProjectSchema, check, type Project, type Vec2 } from '@fstg/schemas';

export const FILE_EXT = '.fstg.json';
export const PACK_ID = 'us-mi-se';
export const PACK_VERSION = '0.1.0';

export const rectPoly = (x: number, y: number, w: number, h: number): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

export function makeProjectId(now = Date.now(), rand = Math.random()): string {
  return `p-${now.toString(36)}-${Math.floor(rand * 36 ** 4)
    .toString(36)
    .padStart(4, '0')}`;
}

export interface NewProjectOptions {
  name?: string;
  id?: string;
  /** Lot width (east-west) and depth (north-south) in metres. */
  width?: number;
  depth?: number;
  seed?: number;
}

/** A blank project with a rectangular lot (redraw it with the lot tool). */
export function newProject(o: NewProjectOptions = {}): Project {
  const width = o.width && o.width > 0 ? o.width : 15.24; // 50 ft
  const depth = o.depth && o.depth > 0 ? o.depth : 36.576; // 120 ft
  return {
    schema: 'fstg.project',
    version: 1,
    id: o.id ?? makeProjectId(),
    name: (o.name ?? '').trim() || 'My garden',
    units: 'm',
    region: { packId: PACK_ID, packVersion: PACK_VERSION },
    seed: o.seed ?? 1,
    options: { bulbTrios: true },
    site: {
      lot: rectPoly(0, 0, width, depth),
      hardscape: [],
      existingTrees: [],
      utilities: [],
      sightZones: [],
      ground: [],
      sun: [],
      soil: [],
      moisture: [],
      defaults: {},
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

export function exportProjectText(p: Project): string {
  return JSON.stringify(p, null, 2) + '\n';
}

export function fileNameFor(p: Project): string {
  const slug =
    p.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'garden';
  return slug + FILE_EXT;
}

export type ParseOutcome = { ok: true; project: Project } | { ok: false; errors: string[] };

/** Read a project file. Checks JSON, the project schema, the region pack and species ids. */
export function parseProjectText(text: string, knownSpecies: ReadonlySet<string>): ParseOutcome {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['This file is not a garden project (it is not valid JSON).'] };
  }
  if (!data || typeof data !== 'object' || (data as { schema?: unknown }).schema !== 'fstg.project')
    return { ok: false, errors: ['This file is not a Four Seasons Total Gardening project.'] };
  const errs = check(ProjectSchema, data);
  if (errs.length)
    return {
      ok: false,
      errors: ['The project file has problems:', ...errs.map((e) => `${e.path}: ${e.message}`)],
    };
  const p = data as Project;
  if (p.region.packId !== PACK_ID)
    return {
      ok: false,
      errors: [`This project uses the "${p.region.packId}" plant list, which isn't available yet.`],
    };
  const pl = p.planting;
  const used = [
    ...pl.drifts,
    ...pl.matrix,
    ...pl.scatter,
    ...pl.plants,
    ...pl.woody,
    ...p.site.existingTrees.filter((t) => t.speciesId),
  ].map((x) => x.speciesId as string);
  const own = new Set((p.userPlants ?? []).map((u) => u.id));
  if (own.size !== (p.userPlants ?? []).length)
    return { ok: false, errors: ['Two of your own plants in this file share an id.'] };
  const unknown = [...new Set(used.filter((id) => !knownSpecies.has(id) && !own.has(id)))];
  if (unknown.length)
    return { ok: false, errors: [`Unknown plants in this file: ${unknown.join(', ')}`] };
  return { ok: true, project: p };
}

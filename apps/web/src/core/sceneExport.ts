/**
 * "Open in TreeGen Studio": export plant positions as a TreeGen Scene Designer project
 * (kind "treegen-scene", version 1). It is a souvenir for Studio, never our source of
 * truth: a scene knows where plants stand, not the lot, beds, counts, costs or rules.
 *
 * Mapping: every species uses its TreeGen preset (the same one the 3D view draws, so
 * proxies stay proxies). Drifts, matrix and scatter become individual entities at the
 * species spacing; trees and shrubs keep their positions. Plan x -> scene X, plan y ->
 * scene Z, centred on the lot. Limits are listed in `SCENE_LIMITS`.
 */
import type { Project, Species, Vec2 } from '@fstg/schemas';
import { bbox, contains, createRng, hashString, shapeOf } from '@fstg/engine';
import { presetFor } from '@fstg/render3d/presets';

export const SCENE_MAX_ENTITIES = 20_000;
export const SCENE_MAX_PREFABS = 512;
export const SCENE_DESIGNER_URL = 'https://samg-coder.github.io/ProcThreeTree/?view=scene';

export const SCENE_LIMITS = [
  'Only plants are exported. The lot, house, paving, paths, benches and other things are not (Scene Designer has no lot or house type).',
  'Counts, costs, spacing checks and warnings stay in this app; the scene only knows where each plant stands.',
  'Plants without their own TreeGen model use the same stand-in the 3D view shows (marked "shown as a similar plant").',
  'Large matrix plantings are thinned to stay under 20,000 plants in the scene; the plant list here is still the real count.',
  'Vines are placed where they are planted; Scene Designer will not make them climb.',
  'The file follows the published Scene Designer v1 shape. Scene Designer changes quickly; if it will not open, please tell us.',
];

export interface SceneExport {
  scene: {
    kind: 'treegen-scene';
    version: 1;
    name: string;
    terrain: { size: number; resolution: number };
    prefabs: { id: string; recipe: { species: string } }[];
    entities: {
      id: string;
      prefab: string;
      position: [number, number, number];
      rotation: [number, number, number];
      scale: [number, number, number];
      treeSeed: number;
    }[];
  };
  stats: { entities: number; prefabs: number; thinned: number; proxies: string[] };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'plant';

function grid(poly: Vec2[], spacing: number, seed: number): Vec2[] {
  const shape = shapeOf(poly);
  const [x0, y0, x1, y1] = bbox(poly);
  const rng = createRng(seed);
  const out: Vec2[] = [];
  const s = Math.max(0.15, spacing);
  for (let y = y0 + s / 2; y < y1; y += s)
    for (let x = x0 + s / 2; x < x1; x += s) {
      const q: Vec2 = [x + rng.range(-0.3, 0.3) * s, y + rng.range(-0.3, 0.3) * s];
      if (contains(shape, q)) out.push(q);
    }
  return out;
}

export function sceneFromProject(p: Project, species: readonly Species[]): SceneExport {
  const byId = new Map(species.map((s) => [s.id, s]));
  const [lx0, ly0, lx1, ly1] = bbox(p.site.lot);
  const cx = (lx0 + lx1) / 2;
  const cz = (ly0 + ly1) / 2;
  const size = Math.max(16, Math.min(8192, Math.ceil(Math.max(lx1 - lx0, ly1 - ly0) + 10)));
  const prefabs = new Map<string, { id: string; recipe: { species: string } }>();
  const proxies = new Set<string>();
  const placed: { s: Species; at: Vec2; key: string; scale: number }[] = [];
  const add = (sid: string, pts: Vec2[], key: string, scale = 1) => {
    const s = byId.get(sid);
    if (!s) return;
    for (const at of pts) placed.push({ s, at, key, scale });
  };
  const pl = p.planting;
  for (const d of pl.drifts) {
    const s = byId.get(d.speciesId);
    if (s)
      add(
        s.id,
        grid(d.polygon, s.size.spacing, hashString(d.id)).slice(0, Math.max(1, d.count)),
        d.id,
      );
  }
  const driftShapes = pl.drifts.map((d) => shapeOf(d.polygon));
  for (const m of pl.matrix) {
    const s = byId.get(m.speciesId);
    if (!s) continue;
    const spacing = m.density ? 1 / Math.sqrt(m.density) : s.size.spacing;
    add(
      s.id,
      grid(m.polygon, spacing, hashString(m.id)).filter(
        (q) => !driftShapes.some((t) => contains(t, q)),
      ),
      m.id,
    );
  }
  for (const sc of pl.scatter) add(sc.speciesId, sc.points, sc.id);
  for (const x of pl.plants) add(x.speciesId, [x.at], x.id);
  for (const w of pl.woody) add(w.speciesId, [w.at], w.id);
  for (const t of p.site.existingTrees)
    if (t.speciesId && !t.remove) add(t.speciesId, [t.at], t.id);

  // thin evenly (matrix first) if over the Scene Designer entity limit
  let list = placed;
  let thinned = 0;
  if (list.length > SCENE_MAX_ENTITIES) {
    const step = list.length / SCENE_MAX_ENTITIES;
    list = Array.from({ length: SCENE_MAX_ENTITIES }, (_, i) => placed[Math.floor(i * step)]!);
    thinned = placed.length - list.length;
  }
  const entities: SceneExport['scene']['entities'] = [];
  list.forEach((e, i) => {
    const choice = presetFor(e.s);
    if (choice.proxy) proxies.add(e.s.id);
    const pid = slug(choice.preset);
    if (!prefabs.has(pid) && prefabs.size < SCENE_MAX_PREFABS)
      prefabs.set(pid, { id: pid, recipe: { species: choice.preset } });
    if (!prefabs.has(pid)) return;
    const seed = hashString(`${e.key}:${i}`) % 1_000_000;
    const r = ((seed % 628) / 100) % (Math.PI * 2);
    entities.push({
      id: `p${i + 1}`,
      prefab: pid,
      position: [round(e.at[0] - cx), 0, round(e.at[1] - cz)],
      rotation: [0, round(r), 0],
      scale: [e.scale, e.scale, e.scale],
      treeSeed: seed,
    });
  });
  return {
    scene: {
      kind: 'treegen-scene',
      version: 1,
      name: p.name.slice(0, 120),
      terrain: { size, resolution: 257 },
      prefabs: [...prefabs.values()],
      entities,
    },
    stats: {
      entities: entities.length,
      prefabs: prefabs.size,
      thinned,
      proxies: [...proxies].sort(),
    },
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

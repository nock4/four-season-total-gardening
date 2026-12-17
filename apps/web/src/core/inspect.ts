/**
 * What the desktop Inspector shows for the current selection, and the library's drop
 * rules, kept free of the DOM so both can be unit tested. Every edit they lead to is a
 * typed command (swapSpecies, placePlant, updateItem, resizeObject, ...).
 */
import type { Command, Project, Vec2 } from '@fstg/schemas';
import { HOUSE_ID, LOT_ID, locate, nextId } from './edit';
import { pointInPoly } from './geo';

export type InspectorView =
  | { kind: 'garden' }
  | { kind: 'plant'; id: string; speciesId: string; layer: PlantLayer }
  | { kind: 'bed'; id: string }
  | { kind: 'object'; id: string }
  | { kind: 'site'; id: string }
  | { kind: 'multi'; ids: string[]; summary: string };

export type PlantLayer = 'drift' | 'matrix' | 'scatter' | 'plant' | 'woody';

const LAYER_OF: Record<string, PlantLayer> = {
  'planting.drifts': 'drift',
  'planting.matrix': 'matrix',
  'planting.scatter': 'scatter',
  'planting.plants': 'plant',
  'planting.woody': 'woody',
};

/** Route the selection to an Inspector view (the primary item is the last one). */
export function inspectorView(p: Project, ids: readonly string[]): InspectorView {
  const live = ids.filter((id) => !!locate(p, id));
  if (!live.length) return { kind: 'garden' };
  if (live.length > 1) return { kind: 'multi', ids: live, summary: multiSummary(p, live) };
  const id = live[0]!;
  const loc = locate(p, id)!;
  if (loc.where === 'planting') {
    const layer = LAYER_OF[loc.collection];
    const sid = (loc.item as { speciesId?: string }).speciesId;
    if (layer && sid) return { kind: 'plant', id, speciesId: sid, layer };
    if (loc.collection === 'planting.beds' || loc.collection === 'planting.rainGardens')
      return { kind: 'bed', id };
    if (loc.collection === 'objects') return { kind: 'object', id };
  }
  return { kind: 'site', id };
}

const NOUN: Record<string, [string, string]> = {
  'planting.beds': ['bed', 'beds'],
  'planting.drifts': ['drift', 'drifts'],
  'planting.matrix': ['matrix fill', 'matrix fills'],
  'planting.scatter': ['scatter', 'scatters'],
  'planting.plants': ['plant', 'plants'],
  'planting.woody': ['shrub or tree', 'shrubs and trees'],
  'planting.lawn': ['lawn', 'lawns'],
  objects: ['thing', 'things'],
  hardscape: ['paving', 'paving'],
  existingTrees: ['existing tree', 'existing trees'],
  utilities: ['wire', 'wires'],
  sun: ['sun zone', 'sun zones'],
  soil: ['soil zone', 'soil zones'],
  moisture: ['wet/dry spot', 'wet/dry spots'],
  house: ['house', 'houses'],
  opening: ['door or window', 'doors and windows'],
  lot: ['lot', 'lots'],
};

function groupOf(p: Project, id: string): string {
  const loc = locate(p, id);
  if (!loc) return 'item';
  if (loc.where === 'planting') return loc.collection;
  if (loc.where === 'site') return loc.list;
  return loc.where;
}

/** "5 items: 3 drifts, 2 plants" (largest group first; the header matches the "N selected" chip). */
export function multiSummary(p: Project, ids: readonly string[]): string {
  const n = new Map<string, number>();
  for (const id of ids) {
    const g = groupOf(p, id);
    n.set(g, (n.get(g) ?? 0) + 1);
  }
  const parts = [...n.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([g, c]) => {
      const w = NOUN[g] ?? ['item', 'items'];
      return `${c} ${c === 1 ? w[0] : w[1]}`;
    });
  return `${ids.length} items: ${parts.join(', ')}`;
}

/** What dropping a library plant on the plan does, from the ids under the pointer. */
export type DropTarget =
  | { kind: 'swap'; id: string; from: string }
  | { kind: 'place'; bedId: string; at: Vec2 }
  | { kind: 'none'; reason: string };

/**
 * `ordered` is the pick stack under the pointer in click priority (orderHits): a plant,
 * drift, matrix or scatter on top swaps its species (unless it already is that plant); a
 * bed places one plant at the point; anything else does nothing.
 */
export function resolveDrop(
  p: Project,
  ordered: readonly string[],
  speciesId: string,
  at: Vec2,
): DropTarget {
  for (const id of ordered) {
    if (id === LOT_ID || id === HOUSE_ID) continue;
    const loc = locate(p, id);
    if (!loc || loc.where !== 'planting') continue;
    const sid = (loc.item as { speciesId?: string }).speciesId;
    if (LAYER_OF[loc.collection] && sid) {
      if (sid === speciesId) return { kind: 'none', reason: 'already that plant' };
      return { kind: 'swap', id, from: sid };
    }
    if (loc.collection === 'planting.beds' || loc.collection === 'planting.rainGardens') {
      const poly = loc.item.polygon as Vec2[];
      if (pointInPoly(at, poly)) return { kind: 'place', bedId: id, at };
    }
  }
  return { kind: 'none', reason: 'drop it on a bed or a drift' };
}

/**
 * Planting ids under a plan point, top-most painted first (geometry, not the DOM, so a
 * library drop works whatever tool is active): plants and shrubs within their spread,
 * scatter dots within `r`, then drifts, matrix and beds that contain the point.
 */
export function hitsAtPoint(
  p: Project,
  at: Vec2,
  r: number,
  spread: (speciesId: string) => number | undefined,
): string[] {
  const pl = p.planting;
  const near = (q: Vec2, rad: number) => Math.hypot(q[0] - at[0], q[1] - at[1]) <= rad;
  const out: string[] = [];
  for (const w of [...pl.woody].reverse())
    if (near(w.at, Math.max(r, (w.crownDiameter ?? spread(w.speciesId) ?? 1) / 2))) out.push(w.id);
  for (const x of [...pl.plants].reverse())
    if (near(x.at, Math.max(r, (spread(x.speciesId) ?? 0.5) / 2))) out.push(x.id);
  for (const s of [...pl.scatter].reverse()) if (s.points.some((q) => near(q, r))) out.push(s.id);
  for (const d of [...pl.drifts].reverse()) if (pointInPoly(at, d.polygon)) out.push(d.id);
  for (const m of [...pl.matrix].reverse()) if (pointInPoly(at, m.polygon)) out.push(m.id);
  for (const b of [...pl.beds].reverse()) if (pointInPoly(at, b.polygon)) out.push(b.id);
  return out;
}

/**
 * A free spot in a bed for one more plant: on a grid inside the bed, the point farthest
 * from the plants already there (single plants, shrubs, scatter dots, drift centres),
 * preferring spots outside drifts. Deterministic, so tests and undo stay stable.
 */
export function freeSpotInBed(p: Project, bed: readonly Vec2[]): Vec2 | null {
  const xs = bed.map((v) => v[0]);
  const ys = bed.map((v) => v[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  const step = Math.max(0.15, Math.max(w, h) / 16);
  const pl = p.planting;
  const taken: Vec2[] = [
    ...pl.plants.map((x) => x.at),
    ...pl.woody.map((x) => x.at),
    ...pl.scatter.flatMap((s) => s.points),
    ...pl.drifts.map((d) => {
      const b = d.polygon;
      return [
        b.reduce((a, v) => a + v[0], 0) / b.length,
        b.reduce((a, v) => a + v[1], 0) / b.length,
      ] as Vec2;
    }),
  ];
  let best: Vec2 | null = null;
  let bestScore = -Infinity;
  for (let y = y0 + step / 2; y < y0 + h; y += step)
    for (let x = x0 + step / 2; x < x0 + w; x += step) {
      const q: Vec2 = [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
      if (!pointInPoly(q, bed as Vec2[])) continue;
      const free = taken.length
        ? Math.min(...taken.map((t) => Math.hypot(t[0] - q[0], t[1] - q[1])))
        : 1;
      const inDrift = pl.drifts.some((d) => pointInPoly(q, d.polygon));
      const score = Math.min(free, 3) - (inDrift ? 5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = q;
      }
    }
  return best;
}

/** The one command a drop runs, with its undo label; null when nothing happens. */
export function dropCommand(
  p: Project,
  t: DropTarget,
  speciesId: string,
  name: string,
): { cmds: Command[]; label: string; select: string } | null {
  if (t.kind === 'swap')
    return {
      cmds: [{ type: 'swapSpecies', to: speciesId, ids: [t.id] }],
      label: `Swap to ${name}`,
      select: t.id,
    };
  if (t.kind === 'place') {
    const id = nextId(p, speciesId.split('-').slice(-1)[0] || 'plant');
    const at: Vec2 = [Math.round(t.at[0] * 100) / 100, Math.round(t.at[1] * 100) / 100];
    return {
      cmds: [{ type: 'placePlant', id, speciesId, at }],
      label: `Place ${name}`,
      select: id,
    };
  }
  return null;
}

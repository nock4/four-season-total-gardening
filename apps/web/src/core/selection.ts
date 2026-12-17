/**
 * Selection and direct manipulation, kept free of the DOM so it can be unit tested:
 * what a click picks when things overlap, snapping a moved box to the grid and to other
 * objects (with guide lines), arrow-key nudge steps, moving several things at once (a bed
 * carries its planting), keeping planting inside its bed, and the commands behind delete,
 * duplicate, copy and paste. Every edit is built from typed commands; nothing writes the
 * project directly.
 */
import type { Command, ObjectType, PlacedObject, Project, Vec2 } from '@fstg/schemas';
import { ADDABLE } from '@fstg/schemas';
import { objectFootprint, pointOnSurface, shapeOf } from '@fstg/engine';
import {
  HOUSE_ID,
  LOT_ID,
  allIds,
  itemPoints,
  locate,
  mapItemGeometry,
  moveCommands,
  nextId,
  removeCommands,
  SITE_LISTS,
  type SiteList,
} from './edit';
import { bounds, pointInPoly, translatePt } from './geo';
import type { Box } from './shell';
import type { UnitSystem } from './units';

/** What kind of thing an id is, for click priority (lower wins). */
export type HitKind = 'plant' | 'patch' | 'bed' | 'site' | 'zone' | 'lot';
export const HIT_RANK: Record<HitKind, number> = {
  plant: 0,
  patch: 1,
  bed: 2,
  site: 3,
  zone: 4,
  lot: 5,
};

export function hitKind(p: Project, id: string): HitKind | null {
  const loc = locate(p, id);
  if (!loc) return null;
  switch (loc.where) {
    case 'lot':
      return 'lot';
    case 'house':
    case 'opening':
      return 'site';
    case 'site':
      return ['sun', 'soil', 'moisture', 'ground', 'sightZones'].includes(loc.list)
        ? 'zone'
        : 'site';
    case 'planting':
      switch (loc.collection) {
        case 'planting.plants':
        case 'planting.woody':
          return 'plant';
        case 'planting.drifts':
        case 'planting.matrix':
        case 'planting.scatter':
        case 'planting.lawn':
          return 'patch';
        case 'planting.beds':
        case 'planting.rainGardens':
          return 'bed';
        default:
          return 'site';
      }
  }
}

/**
 * Order the ids under the cursor (given top-most painted first) by click priority:
 * single plant > drift/matrix/scatter > bed > site object (paving, tree, thing, house) >
 * zone > lot. Ties keep paint order (top first). Duplicates are dropped.
 */
export function orderHits(p: Project, stack: readonly string[]): string[] {
  const seen = new Set<string>();
  const rows: { id: string; r: number; i: number }[] = [];
  stack.forEach((id, i) => {
    if (seen.has(id)) return;
    seen.add(id);
    const k = hitKind(p, id);
    if (k) rows.push({ id, r: HIT_RANK[k], i });
  });
  rows.sort((a, b) => a.r - b.r || a.i - b.i);
  return rows.map((x) => x.id);
}

/**
 * Which id a click picks. `deep` (Cmd/Ctrl-click) skips the priority and takes the
 * deepest thing under the cursor (the last in priority order: the tree or paving under a
 * bed). `cycle` (a repeat click on the same spot) steps from `current` to the next item
 * in the stack, wrapping round, so stacked things can all be reached by clicking.
 */
export function pickFrom(
  ordered: readonly string[],
  opts: { deep?: boolean; cycle?: boolean; current?: string | null } = {},
): string | null {
  if (!ordered.length) return null;
  if (opts.cycle && opts.current) {
    const i = ordered.indexOf(opts.current);
    if (i >= 0) {
      if (opts.deep) return ordered[(i - 1 + ordered.length) % ordered.length]!;
      return ordered[(i + 1) % ordered.length]!;
    }
  }
  return opts.deep ? ordered[ordered.length - 1]! : ordered[0]!;
}

/** Shift-click: add to the selection, or take out what is already in it. */
export function toggleIn(sel: readonly string[], id: string): string[] {
  return sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
}

/** Arrow-key nudge: 1 in (Shift 1 ft); in metric 2 cm (Shift 20 cm). */
export function nudgeStep(units: UnitSystem, big: boolean): number {
  if (units === 'm') return big ? 0.2 : 0.02;
  return big ? 0.3048 : 0.0254;
}

export interface Lookups {
  objectType: (id: string) => ObjectType | undefined;
  spread: (speciesId: string) => number | undefined;
}

/** Plan points that outline an item (objects use their footprint). */
export function outlineOf(p: Project, id: string, lk: Lookups): Vec2[] {
  const loc = locate(p, id);
  if (!loc) return [];
  if (loc.where === 'house') return p.site.house!.footprint;
  if (loc.where === 'lot') return p.site.lot;
  if (loc.where === 'planting' && loc.collection === 'objects') {
    const o = loc.item as unknown as PlacedObject;
    return objectFootprint(o, lk.objectType(o.typeId));
  }
  return itemPoints(loc.item);
}

/** Bounds of an item in plan metres, including a plant's or tree's crown. */
export function itemBox(p: Project, id: string, lk: Lookups): Box | null {
  const pts = outlineOf(p, id, lk);
  if (!pts.length) return null;
  const b = bounds(pts);
  const loc = locate(p, id);
  const it = (loc && 'item' in loc ? loc.item : {}) as {
    at?: Vec2;
    polygon?: unknown;
    crownDiameter?: number;
    speciesId?: string;
    width?: number;
  };
  let r = 0;
  if (it.at && !it.polygon && !(loc?.where === 'planting' && loc.collection === 'objects')) {
    r =
      it.crownDiameter !== undefined
        ? it.crownDiameter / 2
        : it.speciesId
          ? (lk.spread(it.speciesId) ?? 0.5) / 2
          : loc?.where === 'opening'
            ? (it.width ?? 0.9) / 2
            : 0.3;
  }
  return { x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r };
}

export function unionBox(boxes: readonly (Box | null)[]): Box | null {
  const bs = boxes.filter((b): b is Box => !!b);
  if (!bs.length) return null;
  const x0 = Math.min(...bs.map((b) => b.x));
  const y0 = Math.min(...bs.map((b) => b.y));
  const x1 = Math.max(...bs.map((b) => b.x + b.w));
  const y1 = Math.max(...bs.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const boxInside = (b: Box, r: Box): boolean =>
  b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;

/** Ids a marquee box takes: whatever lies wholly inside it (zones and the lot excepted). */
export function marqueeHits(p: Project, r: Box, lk: Lookups): string[] {
  const out: string[] = [];
  for (const id of selectableIds(p)) {
    const k = hitKind(p, id);
    if (k === 'zone' || k === 'lot') continue;
    const b = itemBox(p, id, lk);
    if (b && boxInside(b, r)) out.push(id);
  }
  return out;
}

/** Every id a click could select, in paint order (bottom first). */
export function selectableIds(p: Project): string[] {
  const ids: string[] = [];
  const add = (arr: readonly { id: string }[]) => arr.forEach((x) => ids.push(x.id));
  add(p.site.sun);
  add(p.site.soil);
  add(p.site.moisture);
  add(p.site.hardscape);
  if (p.site.house) {
    ids.push(HOUSE_ID);
    add(p.site.house.doors);
    add(p.site.house.windows);
  }
  const pl = p.planting;
  add(pl.lawn);
  add(pl.beds);
  add(pl.matrix);
  add(pl.drifts);
  add(pl.scatter);
  add(pl.plants);
  add(p.site.existingTrees);
  add(pl.woody);
  add(p.objects);
  add(p.site.utilities);
  return ids;
}

/** Cmd+A: everything on the planting layer (beds, planting, things). */
export function plantingIds(p: Project): string[] {
  const pl = p.planting;
  return [
    ...pl.beds,
    ...pl.lawn,
    ...pl.matrix,
    ...pl.drifts,
    ...pl.scatter,
    ...pl.plants,
    ...pl.woody,
    ...p.objects,
  ].map((x) => x.id);
}

// ---------------------------------------------------------------- snapping

export interface SnapLine {
  /** 'x' = a vertical guide at x = at; 'y' = a horizontal guide at y = at. */
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export interface SnapTarget {
  at: number;
  lo: number;
  hi: number;
}
export interface SnapTargets {
  xs: SnapTarget[];
  ys: SnapTarget[];
}

/** Edges and centres of the given boxes (other objects, beds, the lot) as snap targets. */
export function snapTargets(boxes: readonly Box[]): SnapTargets {
  const xs: SnapTarget[] = [];
  const ys: SnapTarget[] = [];
  for (const b of boxes) {
    for (const x of [b.x, b.x + b.w / 2, b.x + b.w]) xs.push({ at: x, lo: b.y, hi: b.y + b.h });
    for (const y of [b.y, b.y + b.h / 2, b.y + b.h]) ys.push({ at: y, lo: b.x, hi: b.x + b.w });
  }
  return { xs, ys };
}

/**
 * Snap a drag: the moved box's edges and centre stick to the nearest target within
 * `reach` (metres) on each axis, with a guide line; an axis with no target near rounds
 * the offset to the grid step (0 = no grid). Returns the snapped offset and the guides.
 */
export function snapMove(
  b: Box,
  by: Vec2,
  t: SnapTargets,
  opts: { grid: number; reach: number },
): { by: Vec2; guides: SnapLine[] } {
  const guides: SnapLine[] = [];
  const axis = (lo: number, size: number, d: number, list: SnapTarget[], a: 'x' | 'y'): number => {
    let best: { delta: number; tg: SnapTarget } | null = null;
    for (const e of [lo, lo + size / 2, lo + size]) {
      const moved = e + d;
      for (const tg of list) {
        const delta = tg.at - moved;
        if (Math.abs(delta) <= opts.reach && (!best || Math.abs(delta) < Math.abs(best.delta)))
          best = { delta, tg };
      }
    }
    if (best) {
      // extended to the moved box below, once both axes are known
      guides.push({ axis: a, at: best.tg.at, from: best.tg.lo, to: best.tg.hi });
      return d + best.delta;
    }
    return opts.grid > 0 ? Math.round(d / opts.grid) * opts.grid : d;
  };
  const x = axis(b.x, b.w, by[0], t.xs, 'x');
  const y = axis(b.y, b.h, by[1], t.ys, 'y');
  // the guides were drawn for the raw cross-axis offset; fix their extents now both are known
  for (const g of guides) {
    if (g.axis === 'x') {
      g.from = Math.min(g.from, b.y + y);
      g.to = Math.max(g.to, b.y + y + b.h);
    } else {
      g.from = Math.min(g.from, b.x + x);
      g.to = Math.max(g.to, b.x + x + b.w);
    }
  }
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { by: [r(x), r(y)], guides };
}

// ------------------------------------------------------------ moving many

/** A representative point of a planting item (for "is it in this bed?"). */
export function repPoint(item: Record<string, unknown>): Vec2 | null {
  if (Array.isArray(item.polygon) && item.polygon.length >= 3)
    return pointOnSurface(shapeOf(item.polygon as Vec2[]));
  if (Array.isArray(item.at)) return item.at as Vec2;
  if (Array.isArray(item.points) && item.points.length) {
    const b = bounds(item.points as Vec2[]);
    return [b.x + b.w / 2, b.y + b.h / 2];
  }
  return null;
}

/** Planting that lives in a bed and moves with it: its generated items and anything inside. */
export function carriedBy(p: Project, bedId: string): string[] {
  const bed = p.planting.beds.find((b) => b.id === bedId);
  if (!bed) return [];
  const pl = p.planting;
  const out: string[] = [];
  for (const arr of [pl.matrix, pl.drifts, pl.scatter, pl.plants, pl.woody] as {
    id: string;
  }[][])
    for (const it of arr) {
      if (it.id.startsWith(`${bedId}.`)) {
        out.push(it.id);
        continue;
      }
      const q = repPoint(it as Record<string, unknown>);
      if (q && pointInPoly(q, bed.polygon)) out.push(it.id);
    }
  return out;
}

/** The selection plus everything its beds carry; doors and windows go with the house. */
export function expandMove(p: Project, ids: readonly string[]): string[] {
  const set = new Set<string>(ids);
  for (const id of ids)
    if (p.planting.beds.some((b) => b.id === id)) carriedBy(p, id).forEach((x) => set.add(x));
  if (set.has(HOUSE_ID))
    for (const id of [...set]) if (locate(p, id)?.where === 'opening') set.delete(id);
  return [...set];
}

/**
 * Build commands for several items, one after another, so two edits to the same site
 * list (two paving slabs) build on each other instead of the second undoing the first.
 */
function composeSite(
  p: Project,
  ids: readonly string[],
  f: (cur: Project, id: string) => Command[],
): Command[] {
  let cur = p;
  const out: Command[] = [];
  for (const id of ids) {
    const cmds = f(cur, id);
    for (const c of cmds)
      if (c.type === 'setSiteFact')
        cur = { ...cur, site: { ...cur.site, [c.fact]: c.value } } as Project;
    out.push(...cmds);
  }
  // only the last write to each site fact matters; drop the earlier ones
  const lastFact = new Map<string, number>();
  out.forEach((c, i) => c.type === 'setSiteFact' && lastFact.set(c.fact, i));
  return out.filter((c, i) => c.type !== 'setSiteFact' || lastFact.get(c.fact) === i);
}

/** One step that moves every selected item (and what their beds carry) by `by`. */
export function moveManyCommands(p: Project, ids: readonly string[], by: Vec2): Command[] {
  return composeSite(p, expandMove(p, ids), (cur, id) => moveCommands(cur, id, by));
}

/** One step that deletes every selected item (the lot is skipped). */
export function removeManyCommands(p: Project, ids: readonly string[]): Command[] {
  const list = ids.includes(HOUSE_ID)
    ? ids.filter((id) => locate(p, id)?.where !== 'opening')
    : [...ids];
  return composeSite(
    p,
    list.filter((id) => id !== LOT_ID),
    (cur, id) => removeCommands(cur, id),
  );
}

/**
 * Planting that a move would take out of its bed: drifts, matrix, scatter and single
 * plants that sat in a bed before must still sit in that bed (at its new place) after.
 */
export function leftTheirBed(before: Project, after: Project, ids: readonly string[]): string[] {
  const bad: string[] = [];
  for (const id of ids) {
    const k = hitKind(before, id);
    const loc = locate(before, id);
    if (!loc || loc.where !== 'planting') continue;
    if (k !== 'patch' && loc.collection !== 'planting.plants') continue;
    if (loc.collection === 'planting.lawn') continue;
    const q0 = repPoint(loc.item);
    if (!q0) continue;
    const bed = before.planting.beds.find((b) => pointInPoly(q0, b.polygon));
    if (!bed) continue;
    const bedAfter = after.planting.beds.find((b) => b.id === bed.id);
    const now = locate(after, id);
    const q1 = now && 'item' in now ? repPoint(now.item) : null;
    if (!bedAfter || !q1 || !pointInPoly(q1, bedAfter.polygon)) bad.push(id);
  }
  return bad;
}

// ------------------------------------------------------- copy, paste, dup

type Addable = (typeof ADDABLE)[number];
export type ClipItem =
  | { from: 'planting'; collection: Addable; item: Record<string, unknown> & { id: string } }
  | { from: 'site'; list: SiteList; item: Record<string, unknown> & { id: string } };
export interface Clip {
  v: 1;
  items: ClipItem[];
  /** Bounds of the copied items (plan metres), for pasting at the cursor. */
  box: Box;
}
export const CLIP_KEY = 'fstg.clipboard';

const COPY_SITE: SiteList[] = [
  'hardscape',
  'existingTrees',
  'utilities',
  'sun',
  'soil',
  'moisture',
];

/** Copy the selection (a bed brings its planting). The lot, house and openings stay. */
export function copyItems(p: Project, ids: readonly string[], lk: Lookups): Clip | null {
  const items: ClipItem[] = [];
  for (const id of expandMove(p, ids)) {
    const loc = locate(p, id);
    if (!loc) continue;
    if (loc.where === 'planting' && (ADDABLE as readonly string[]).includes(loc.collection))
      items.push({
        from: 'planting',
        collection: loc.collection as Addable,
        item: structuredClone(loc.item),
      });
    else if (loc.where === 'site' && COPY_SITE.includes(loc.list))
      items.push({ from: 'site', list: loc.list, item: structuredClone(loc.item) });
  }
  if (!items.length) return null;
  const box = unionBox(items.map((c) => itemBox(p, c.item.id, lk)));
  return box ? { v: 1, items, box } : null;
}

const PREFIX: Record<string, string> = {
  'planting.beds': 'bed',
  'planting.drifts': 'drift',
  'planting.matrix': 'matrix',
  'planting.scatter': 'scatter',
  'planting.lawn': 'lawn',
  existingTrees: 'tree',
  utilities: 'wire',
  moisture: 'wet',
};

function prefixFor(c: ClipItem): string {
  const it = c.item as { typeId?: string; speciesId?: string; kind?: string };
  if (c.from === 'planting') {
    if (c.collection === 'objects') return it.typeId ?? 'thing';
    if (c.collection === 'planting.plants' || c.collection === 'planting.woody')
      return (it.speciesId ?? 'plant').split('-').slice(-1)[0] ?? 'plant';
    return PREFIX[c.collection] ?? 'item';
  }
  if (c.list === 'hardscape') return it.kind ?? 'paving';
  return PREFIX[c.list] ?? c.list;
}

/** Check a parsed clipboard value (it comes from localStorage, so trust nothing). */
export function parseClip(raw: string | null | undefined): Clip | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Clip;
    if (c?.v !== 1 || !Array.isArray(c.items) || !c.box) return null;
    const ok = c.items.every(
      (x) =>
        x &&
        typeof x.item?.id === 'string' &&
        ((x.from === 'planting' && (ADDABLE as readonly string[]).includes(x.collection)) ||
          (x.from === 'site' && (SITE_LISTS as readonly string[]).includes(x.list))),
    );
    return ok ? c : null;
  } catch {
    return null;
  }
}

/**
 * Commands that add a copy of every clipboard item, moved by `by`, with fresh ids, as one
 * step. Items whose plant isn't in this region's list are skipped. Returns the new ids.
 */
export function pasteCommands(
  p: Project,
  clip: Clip,
  by: Vec2,
  knownSpecies: (id: string) => boolean,
): { cmds: Command[]; ids: string[]; skipped: number } {
  const taken = allIds(p);
  const cmds: Command[] = [];
  const ids: string[] = [];
  const siteAdds = new Map<SiteList, Record<string, unknown>[]>();
  let skipped = 0;
  for (const c of clip.items) {
    const sid = (c.item as { speciesId?: unknown }).speciesId;
    if (typeof sid === 'string' && !knownSpecies(sid)) {
      skipped++;
      continue;
    }
    const id = nextId(p, prefixFor(c), taken);
    taken.add(id);
    const item = { ...mapItemGeometry(c.item, (v) => translatePt(v, by)), id };
    if (c.from === 'planting') cmds.push({ type: 'addItem', collection: c.collection, item });
    else siteAdds.set(c.list, [...(siteAdds.get(c.list) ?? []), item]);
    ids.push(id);
  }
  for (const [list, add] of siteAdds)
    cmds.push({ type: 'setSiteFact', fact: list, value: [...(p.site[list] as unknown[]), ...add] });
  return { cmds, ids, skipped };
}

/** Duplicate offset: 1 ft (or 0.25 m) down and right, onto the grid. */
export const dupOffset = (units: UnitSystem): Vec2 =>
  units === 'm' ? [0.5, 0.5] : [0.6096, 0.6096];

// ---------------------------------------------------------------- shaping

/** Commands that give an item a new outline (beds/drifts reshape; site facts are replaced). */
export function reshapeCommands(p: Project, id: string, poly: Vec2[]): Command[] {
  const loc = locate(p, id);
  if (!loc) return [];
  const pts = poly.map(
    (v) => [Math.round(v[0] * 1000) / 1000, Math.round(v[1] * 1000) / 1000] as Vec2,
  );
  if (loc.where === 'lot') return [{ type: 'setSiteFact', fact: 'lot', value: pts }];
  if (loc.where === 'house')
    return [{ type: 'setSiteFact', fact: 'house', value: { ...p.site.house!, footprint: pts } }];
  if (loc.where === 'planting') return [{ type: 'reshapeItem', id, polygon: pts }];
  if (loc.where === 'site') {
    const arr = [...(p.site[loc.list] as Record<string, unknown>[])];
    arr[loc.index] = { ...loc.item, polygon: pts };
    return [{ type: 'setSiteFact', fact: loc.list, value: arr }];
  }
  return [];
}

/** Insert a vertex after index i (a midpoint '+' handle being dragged). */
export function insertVertex(poly: readonly Vec2[], i: number, at: Vec2): Vec2[] {
  const out = poly.map((v) => [v[0], v[1]] as Vec2);
  out.splice(i + 1, 0, [at[0], at[1]]);
  return out;
}

/** Remove a vertex (Alt-click); outlines keep at least 3. */
export function removeVertex(poly: readonly Vec2[], i: number): Vec2[] | null {
  if (poly.length <= 3) return null;
  return poly.filter((_, j) => j !== i).map((v) => [v[0], v[1]] as Vec2);
}

/** Midpoints of each edge (where the '+' handles sit). */
export const midpoints = (poly: readonly Vec2[]): Vec2[] =>
  poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  });

/**
 * Resize an object from a corner: the opposite corner stays put. Works in the object's own
 * frame (it may be rotated). `corner` is the dragged corner's sign pair, e.g. [1, -1].
 */
export function resizeFromCorner(
  o: { at: Vec2; rotation: number },
  size: { w: number; d: number },
  corner: [number, number],
  pointer: Vec2,
  min = 0.1,
): { w: number; d: number; at: Vec2 } {
  const cos = Math.cos(o.rotation);
  const sin = Math.sin(o.rotation);
  // object frame -> plan (same sense as objectFootprint)
  const toPlan = (dx: number, dy: number): Vec2 => [
    o.at[0] + dx * cos + dy * sin,
    o.at[1] - dx * sin + dy * cos,
  ];
  // plan -> object frame
  const toLocal = (q: Vec2): Vec2 => {
    const x = q[0] - o.at[0];
    const y = q[1] - o.at[1];
    return [x * cos - y * sin, x * sin + y * cos];
  };
  const fixed: Vec2 = [(-corner[0] * size.w) / 2, (-corner[1] * size.d) / 2];
  const q = toLocal(pointer);
  const w = Math.max(min, Math.abs(q[0] - fixed[0]));
  const d = Math.max(min, Math.abs(q[1] - fixed[1]));
  const cx = fixed[0] + (corner[0] * w) / 2;
  const cy = fixed[1] + (corner[1] * d) / 2;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  const at = toPlan(cx, cy);
  return { w: r(w), d: r(d), at: [r(at[0]), r(at[1])] };
}

/**
 * Rotation for the rotate handle: the angle (radians, counter-clockwise on the plan) of
 * the pointer about the centre, measured from straight up; Shift snaps to 15° steps.
 */
export function rotateAngle(centre: Vec2, pointer: Vec2, steps: boolean): number {
  const dx = pointer[0] - centre[0];
  const dy = pointer[1] - centre[1];
  // y grows south; straight up (north) is angle 0, counter-clockwise positive
  let a = Math.atan2(-dx, -dy);
  if (steps) {
    const s = Math.PI / 12;
    a = Math.round(a / s) * s;
  }
  return a;
}

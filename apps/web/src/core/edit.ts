/**
 * Turn UI edits into commands. Planting items and objects use moveItem / rotateItem /
 * removeItem; site facts (house, hardscape, trees, wires, zones) are edited by replacing
 * the fact with setSiteFact. There is no other write path.
 */
import type { Command, Project, Site, Vec2 } from '@fstg/schemas';
import { COLLECTIONS } from '@fstg/schemas';
import { findItem } from '@fstg/engine';
import { bounds, rotatePt, roundPt, translatePt } from './geo';

export const SITE_LISTS = [
  'hardscape',
  'existingTrees',
  'utilities',
  'sightZones',
  'ground',
  'sun',
  'soil',
  'moisture',
] as const;
export type SiteList = (typeof SITE_LISTS)[number];

type Item = { id: string } & Record<string, unknown>;

export type Located =
  | { where: 'planting'; collection: (typeof COLLECTIONS)[number]; item: Item }
  | { where: 'site'; list: SiteList; index: number; item: Item }
  | { where: 'house' }
  | { where: 'opening'; kind: 'doors' | 'windows'; index: number; item: Item }
  | { where: 'lot' };

export const HOUSE_ID = 'house';
export const LOT_ID = 'lot';

export function locate(p: Project, id: string): Located | null {
  if (id === LOT_ID) return { where: 'lot' };
  if (id === HOUSE_ID) return p.site.house ? { where: 'house' } : null;
  const f = findItem(p, id);
  if (f) return { where: 'planting', collection: f.collection, item: f.item };
  for (const list of SITE_LISTS) {
    const arr = p.site[list] as Item[];
    const index = arr.findIndex((x) => x.id === id);
    if (index >= 0) return { where: 'site', list, index, item: arr[index]! };
  }
  const h = p.site.house;
  if (h)
    for (const kind of ['doors', 'windows'] as const) {
      const index = (h[kind] as Item[]).findIndex((x) => x.id === id);
      if (index >= 0) return { where: 'opening', kind, index, item: h[kind][index] as Item };
    }
  return null;
}

/** Every id in use anywhere in the project. */
export function allIds(p: Project): Set<string> {
  const ids = new Set<string>([LOT_ID, HOUSE_ID]);
  const add = (arr: readonly { id: string }[]) => arr.forEach((x) => ids.add(x.id));
  Object.values(p.planting).forEach((arr) => add(arr as { id: string }[]));
  add(p.objects);
  add(p.notes);
  SITE_LISTS.forEach((l) => add(p.site[l] as { id: string }[]));
  if (p.site.house) {
    add(p.site.house.doors);
    add(p.site.house.windows);
  }
  return ids;
}

/** A free id like "bed-3". */
export function nextId(p: Project, prefix: string, taken: Set<string> = allIds(p)): string {
  for (let n = 1; ; n++) {
    const id = `${prefix}-${n}`;
    if (!taken.has(id)) return id;
  }
}

export function mapItemGeometry(item: Item, f: (v: Vec2) => Vec2): Item {
  const out: Item = { ...item };
  for (const k of ['polygon', 'line', 'points', 'footprint'] as const)
    if (Array.isArray(item[k])) out[k] = (item[k] as Vec2[]).map((v) => roundPt(f(v)));
  if (Array.isArray(item.at)) out.at = roundPt(f(item.at as Vec2));
  return out;
}

export function itemPoints(item: Record<string, unknown>): Vec2[] {
  const pts: Vec2[] = [];
  for (const k of ['polygon', 'line', 'points', 'footprint'] as const)
    if (Array.isArray(item[k])) pts.push(...(item[k] as Vec2[]));
  if (Array.isArray(item.at)) pts.push(item.at as Vec2);
  return pts;
}

export function itemCentre(item: Record<string, unknown>): Vec2 {
  const b = bounds(itemPoints(item));
  return [b.x + b.w / 2, b.y + b.h / 2];
}

const setList = (p: Project, list: SiteList, arr: unknown[]): Command => ({
  type: 'setSiteFact',
  fact: list,
  value: arr,
});

function mapHouse(h: NonNullable<Site['house']>, f: (v: Vec2) => Vec2): NonNullable<Site['house']> {
  return {
    ...h,
    footprint: h.footprint.map((v) => roundPt(f(v))),
    doors: h.doors.map((d) => ({ ...d, at: roundPt(f(d.at)) })),
    windows: h.windows.map((w) => ({ ...w, at: roundPt(f(w.at)) })),
  };
}

/** Commands that move an item by an offset (metres). */
export function moveCommands(p: Project, id: string, by: Vec2): Command[] {
  const loc = locate(p, id);
  if (!loc) return [];
  const f = (v: Vec2) => translatePt(v, by);
  switch (loc.where) {
    case 'planting':
      return [{ type: 'moveItem', id, by: [by[0], by[1]] }];
    case 'site': {
      const arr = [...(p.site[loc.list] as Item[])];
      arr[loc.index] = mapItemGeometry(loc.item, f);
      return [setList(p, loc.list, arr)];
    }
    case 'house':
      return [{ type: 'setSiteFact', fact: 'house', value: mapHouse(p.site.house!, f) }];
    case 'opening': {
      const h = p.site.house!;
      const arr = [...(h[loc.kind] as Item[])];
      arr[loc.index] = mapItemGeometry(loc.item, f);
      return [{ type: 'setSiteFact', fact: 'house', value: { ...h, [loc.kind]: arr } }];
    }
    case 'lot':
      return [{ type: 'setSiteFact', fact: 'lot', value: p.site.lot.map((v) => roundPt(f(v))) }];
  }
}

/** Commands that rotate an item about its centre (radians, counter-clockwise). */
export function rotateCommands(p: Project, id: string, angle: number): Command[] {
  const loc = locate(p, id);
  if (!loc || loc.where === 'opening' || loc.where === 'lot') return [];
  if (loc.where === 'planting') return [{ type: 'rotateItem', id, angle }];
  if (loc.where === 'house') {
    const c = itemCentre({ footprint: p.site.house!.footprint });
    return [
      {
        type: 'setSiteFact',
        fact: 'house',
        value: mapHouse(p.site.house!, (v) => rotatePt(v, c, angle)),
      },
    ];
  }
  const c = itemCentre(loc.item);
  const arr = [...(p.site[loc.list] as Item[])];
  arr[loc.index] = mapItemGeometry(loc.item, (v) => rotatePt(v, c, angle));
  return [setList(p, loc.list, arr)];
}

/** Commands that delete an item. The lot itself can't be deleted (only redrawn). */
export function removeCommands(p: Project, id: string): Command[] {
  const loc = locate(p, id);
  if (!loc || loc.where === 'lot') return [];
  if (loc.where === 'planting') return [{ type: 'removeItem', id }];
  if (loc.where === 'house') return [{ type: 'setSiteFact', fact: 'house', value: null }];
  if (loc.where === 'opening') {
    const h = p.site.house!;
    return [
      {
        type: 'setSiteFact',
        fact: 'house',
        value: { ...h, [loc.kind]: h[loc.kind].filter((x) => x.id !== id) },
      },
    ];
  }
  return [
    setList(
      p,
      loc.list,
      (p.site[loc.list] as Item[]).filter((x) => x.id !== id),
    ),
  ];
}

/** Add one item to a site list. */
export function addSiteCommand(p: Project, list: SiteList, item: Item): Command {
  return setList(p, list, [...(p.site[list] as Item[]), item]);
}

/** Replace fields on a site-list item (e.g. sun hours, crown size). */
export function updateSiteCommand(
  p: Project,
  id: string,
  patch: Record<string, unknown>,
): Command | null {
  const loc = locate(p, id);
  if (!loc) return null;
  if (loc.where === 'site') {
    const arr = [...(p.site[loc.list] as Item[])];
    const next: Item = { ...loc.item, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    arr[loc.index] = next;
    return setList(p, loc.list, arr);
  }
  if (loc.where === 'house') {
    const next = { ...p.site.house!, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    return { type: 'setSiteFact', fact: 'house', value: next };
  }
  return null;
}

/** Add a door or window to the house. */
export function addOpeningCommand(
  p: Project,
  kind: 'doors' | 'windows',
  opening: { id: string; at: Vec2; width?: number },
): Command | null {
  const h = p.site.house;
  if (!h) return null;
  return { type: 'setSiteFact', fact: 'house', value: { ...h, [kind]: [...h[kind], opening] } };
}

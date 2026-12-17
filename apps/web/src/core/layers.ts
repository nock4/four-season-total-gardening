/**
 * The Layers panel, kept free of the DOM: the tree of what is in a garden (Site, Beds with
 * their planting, Things), and the view-only hide and lock sets. Hidden things are not
 * drawn and can't be picked; locked things are drawn but can't be picked or dragged. Hiding
 * or locking a bed takes the planting it carries along. Neither is an edit: they never
 * touch the project, so they are not commands and are not undone.
 */
import type { Project } from '@fstg/schemas';
import { HOUSE_ID, LOT_ID } from './edit';
import { SOIL_LABEL } from './plants';
import { carriedBy } from './selection';

export type LayerKind =
  | 'house'
  | 'opening'
  | 'paving'
  | 'tree'
  | 'wire'
  | 'zone'
  | 'lawn'
  | 'bed'
  | 'drift'
  | 'matrix'
  | 'scatter'
  | 'plant'
  | 'woody'
  | 'thing';

export interface LayerRow {
  id: string;
  name: string;
  kind: LayerKind;
  /** Species shown in the row (planting only). */
  speciesId?: string;
  /** Plants in a planting row, or the rows a bed carries (0 for an empty bed). */
  count?: number;
  /** How a planting row is laid out, shown as a small icon next to the count. */
  mode?: 'drift' | 'matrix' | 'scatter' | 'plant' | 'woody';
  children?: LayerRow[];
}

export interface LayerTree {
  site: LayerRow[];
  beds: LayerRow[];
  /** Planting that isn't inside any bed. */
  loose: LayerRow[];
  things: LayerRow[];
}

export interface LayerNames {
  species: (id: string) => string;
  objectType: (id: string) => string;
  /** Plugs a matrix fill takes once drifts are cut out (from the engine's compute). */
  matrixCount?: (id: string) => number | undefined;
}

/** Plain words for how a planting row is laid out (tooltips and screen readers). */
export const MODE_NAME: Record<NonNullable<LayerRow['mode']>, string> = {
  drift: 'drift',
  matrix: 'ground layer',
  scatter: 'dotted through',
  plant: 'single plant',
  woody: 'shrub or tree',
};

/** Give repeated names a distinguishing number: "Sun zone", "Sun zone (2)". */
export function uniqueNames<T extends { name: string }>(rows: T[]): T[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = (seen.get(r.name) ?? 0) + 1;
    seen.set(r.name, n);
    return n > 1 ? { ...r, name: `${r.name} (${n})` } : r;
  });
}

const PAVING: Record<string, string> = {
  drive: 'Driveway',
  walk: 'Walk',
  patio: 'Patio',
  stoop: 'Stoop',
  gravel: 'Gravel',
  deck: 'Deck',
  street: 'Street',
  other: 'Paving',
};

/** Build the tree shown in the Layers panel. Beds list what they carry, in draw order. */
export function layerTree(p: Project, names: LayerNames): LayerTree {
  const site: LayerRow[] = [];
  const s = p.site;
  if (s.house) {
    site.push({
      id: HOUSE_ID,
      name: 'House',
      kind: 'house',
      children: [
        ...s.house.doors.map((d, i) => ({
          id: d.id,
          name: `Door ${i + 1}`,
          kind: 'opening' as const,
        })),
        ...s.house.windows.map((w, i) => ({
          id: w.id,
          name: `Window ${i + 1}`,
          kind: 'opening' as const,
        })),
      ],
    });
  }
  for (const h of s.hardscape)
    site.push({ id: h.id, name: PAVING[h.kind] ?? h.kind, kind: 'paving' });
  for (const t of s.existingTrees)
    site.push({
      id: t.id,
      name: `Existing ${t.speciesId ? names.species(t.speciesId).toLowerCase() : 'tree'}`,
      kind: 'tree',
    });
  for (const u of s.utilities) site.push({ id: u.id, name: 'Overhead wire', kind: 'wire' });
  for (const z of s.sun) site.push({ id: z.id, name: `Sun zone · ${z.sunHours} h`, kind: 'zone' });
  for (const z of s.soil)
    site.push({ id: z.id, name: `Soil zone · ${SOIL_LABEL[z.texture]}`, kind: 'zone' });
  for (const z of s.moisture)
    site.push({
      id: z.id,
      name: z.moisture === 'wet' ? 'Wet spot' : z.moisture === 'dry' ? 'Dry spot' : 'Average spot',
      kind: 'zone',
    });
  for (const l of p.planting.lawn) site.push({ id: l.id, name: 'Lawn', kind: 'lawn' });

  const pl = p.planting;
  const planted = (id: string): LayerRow | null => {
    const m = pl.matrix.find((x) => x.id === id);
    if (m) {
      const n = names.matrixCount?.(id);
      return {
        id,
        name: names.species(m.speciesId),
        ...(n !== undefined ? { count: n } : {}),
        mode: 'matrix',
        kind: 'matrix',
        speciesId: m.speciesId,
      };
    }
    const d = pl.drifts.find((x) => x.id === id);
    if (d)
      return {
        id,
        name: names.species(d.speciesId),
        count: d.count,
        mode: 'drift',
        kind: 'drift',
        speciesId: d.speciesId,
      };
    const sc = pl.scatter.find((x) => x.id === id);
    if (sc)
      return {
        id,
        name: names.species(sc.speciesId),
        count: sc.points.length,
        mode: 'scatter',
        kind: 'scatter',
        speciesId: sc.speciesId,
      };
    const x = pl.plants.find((q) => q.id === id);
    if (x)
      return {
        id,
        name: names.species(x.speciesId),
        count: 1,
        mode: 'plant',
        kind: 'plant',
        speciesId: x.speciesId,
      };
    const w = pl.woody.find((q) => q.id === id);
    if (w)
      return {
        id,
        name: names.species(w.speciesId),
        count: 1,
        mode: 'woody',
        kind: 'woody',
        speciesId: w.speciesId,
      };
    return null;
  };
  const inBed = new Set<string>();
  const beds: LayerRow[] = pl.beds.map((b, i) => {
    const kids = carriedBy(p, b.id).filter((id) => !inBed.has(id));
    kids.forEach((id) => inBed.add(id));
    const children = kids.map(planted).filter((r): r is LayerRow => !!r);
    return {
      id: b.id,
      name: b.label?.trim() || `Bed ${i + 1}`,
      kind: 'bed',
      count: children.length,
      children,
    };
  });
  const loose = [...pl.matrix, ...pl.drifts, ...pl.scatter, ...pl.plants, ...pl.woody]
    .filter((x) => !inBed.has(x.id))
    .map((x) => planted(x.id))
    .filter((r): r is LayerRow => !!r);
  const things: LayerRow[] = p.objects.map((o) => ({
    id: o.id,
    name: o.label?.trim() || names.objectType(o.typeId),
    kind: 'thing',
  }));
  return { site: uniqueNames(site), beds, loose, things: uniqueNames(things) };
}

/** Ids a hide or lock applies to: a bed takes its planting along, the house its openings. */
export function expandLayerIds(p: Project, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const id of ids) {
    if (id === LOT_ID) continue;
    out.add(id);
    if (p.planting.beds.some((b) => b.id === id)) carriedBy(p, id).forEach((x) => out.add(x));
    if (id === HOUSE_ID && p.site.house)
      [...p.site.house.doors, ...p.site.house.windows].forEach((o) => out.add(o.id));
  }
  return out;
}

/** Drop hidden and locked ids from a pick stack (or marquee hits): they can't be picked. */
export function pickable(ids: readonly string[], blocked: ReadonlySet<string>): string[] {
  return blocked.size ? ids.filter((id) => !blocked.has(id)) : [...ids];
}

/** The project as drawn: hidden things left out (a view copy; never saved or run). */
export function withoutIds(p: Project, hidden: ReadonlySet<string>): Project {
  if (!hidden.size) return p;
  const keep = <T extends { id: string }>(arr: readonly T[]) =>
    arr.filter((x) => !hidden.has(x.id));
  const s = p.site;
  const house = s.house
    ? hidden.has(HOUSE_ID)
      ? undefined
      : { ...s.house, doors: keep(s.house.doors), windows: keep(s.house.windows) }
    : undefined;
  const site = {
    ...s,
    hardscape: keep(s.hardscape),
    existingTrees: keep(s.existingTrees),
    utilities: keep(s.utilities),
    sun: keep(s.sun),
    soil: keep(s.soil),
    moisture: keep(s.moisture),
  };
  if (house) site.house = house;
  else delete site.house;
  const pl = p.planting;
  return {
    ...p,
    site,
    planting: {
      ...pl,
      beds: keep(pl.beds),
      lawn: keep(pl.lawn),
      matrix: keep(pl.matrix),
      drifts: keep(pl.drifts),
      scatter: keep(pl.scatter),
      plants: keep(pl.plants),
      woody: keep(pl.woody),
    },
    objects: keep(p.objects),
  };
}

/** Every planting id of one species (the legend's "select all its instances"). */
export function idsOfSpecies(p: Project, speciesId: string): string[] {
  const pl = p.planting;
  return [...pl.matrix, ...pl.drifts, ...pl.scatter, ...pl.plants, ...pl.woody]
    .filter((x) => x.speciesId === speciesId)
    .map((x) => x.id);
}

/** Toggle one id in a view set (hide or lock), returning a new array. */
export function toggleId(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

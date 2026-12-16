/**
 * Install sheet logic: plant list with costs and bloom months, and stake-out offsets that
 * locate every bed corner, drift, shrub and object from the nearest house or lot corner.
 */
import type { Project, Species, Totals, Vec2 } from '@fstg/schemas';
import { pointOnSurface, shapeOf } from '@fstg/engine';
import { bounds } from './geo';
import { fmtLen, type UnitSystem } from './units';

export interface Reference {
  id: string;
  name: string;
  at: Vec2;
}

/** Corners you can measure from: the house corners first, then the lot corners. */
export function references(p: Project): Reference[] {
  const out: Reference[] = [];
  const corner = (poly: Vec2[], what: string) => {
    const b = bounds(poly);
    const pick = (cx: number, cy: number, name: string) => {
      // the real vertex nearest to that bounding-box corner
      let best = poly[0]!;
      let bd = Infinity;
      for (const v of poly) {
        const d = Math.hypot(v[0] - cx, v[1] - cy);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
      out.push({ id: `${what}-${name}`, name: `${name} ${what} corner`, at: best });
    };
    pick(b.x, b.y, 'NW');
    pick(b.x + b.w, b.y, 'NE');
    pick(b.x + b.w, b.y + b.h, 'SE');
    pick(b.x, b.y + b.h, 'SW');
  };
  if (p.site.house) corner(p.site.house.footprint, 'house');
  corner(p.site.lot, 'lot');
  return out;
}

export interface StakeRow {
  item: string;
  point: string;
  ref: string;
  east: number;
  south: number;
  at: Vec2;
}

/** Offsets in plain words: "12 ft 3 in east, 4 ft south". */
export function offsetText(r: StakeRow, units: UnitSystem): string {
  const ew = r.east >= 0 ? 'east' : 'west';
  const ns = r.south >= 0 ? 'south' : 'north';
  return `${fmtLen(Math.abs(r.east), units)} ${ew}, ${fmtLen(Math.abs(r.south), units)} ${ns}`;
}

export function stakeOut(
  p: Project,
  names: (sid: string) => string,
  objName: (t: string) => string,
): StakeRow[] {
  const refs = references(p);
  if (!refs.length) return [];
  const row = (item: string, point: string, at: Vec2): StakeRow => {
    let best = refs[0]!;
    let bd = Infinity;
    for (const r of refs) {
      // prefer the house: it is the easiest thing to measure from
      const d = Math.hypot(at[0] - r.at[0], at[1] - r.at[1]) * (r.id.startsWith('house') ? 0.8 : 1);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    return { item, point, ref: best.name, east: at[0] - best.at[0], south: at[1] - best.at[1], at };
  };
  const rows: StakeRow[] = [];
  for (const b of p.planting.beds)
    b.polygon.forEach((v, i) => rows.push(row(b.label ?? b.id, `corner ${i + 1}`, v)));
  for (const w of p.planting.woody) rows.push(row(names(w.speciesId), 'trunk', w.at));
  for (const d of p.planting.drifts)
    rows.push(
      row(`${names(d.speciesId)} (${d.count})`, 'drift centre', pointOnSurface(shapeOf(d.polygon))),
    );
  for (const o of p.objects) rows.push(row(objName(o.typeId), 'centre', o.at));
  return rows;
}

export interface ListRow {
  key: number;
  id: string;
  name: string;
  latin: string;
  count: number;
  /** Plants to buy (bulbs planted in threes count three each). */
  buy: number;
  per: string;
  low: number;
  high: number;
  months: number[];
  colour: string;
}

/** Plant list, biggest counts first, with a key number used on the plan drawing. */
export function plantList(t: Totals, species: Map<string, Species>, bulbTrios: boolean): ListRow[] {
  return Object.entries(t.quantities)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, n], i) => {
      const s = species.get(id)!;
      const buy = s.form.unit === 'bulb' && bulbTrios ? n * 3 : n;
      return {
        key: i + 1,
        id,
        name: s.commonName,
        latin: s.scientificName,
        count: n,
        buy,
        per: s.cost.per,
        low: buy * s.cost.low,
        high: buy * s.cost.high,
        months: s.bloom.months,
        colour: s.bloom.colour,
      };
    });
}

/**
 * "Goes well with": companion natives for a plant card, computed (never hand-written) from
 * the plant list. A companion must share light and water; it scores for soil overlap, for
 * blooming just after or before (continuity through the seasons), for filling a different
 * layer (matrix grass + structure + seasonal flowers, the Oudolf/Rainer layering), and for
 * appearing in the same style or starter mix. Deterministic: same list in, same answer out,
 * whatever the input order. No network.
 */
import type { Command, Project, Species, Starter, Style, Vec2 } from '@fstg/schemas';
import { contains, findItem, shapeOf } from '@fstg/engine';
import { itemCentre, nextId } from './edit';

export type Layer = 'matrix' | 'ground' | 'flower' | 'bulb' | 'woody';

const GROUND_ROLES = ['groundcover', 'evergreen mat', 'spring carpet', 'edging'];

export function layerOf(s: Species): Layer {
  if (s.form.unit === 'shrub' || s.form.unit === 'tree') return 'woody';
  if (s.form.unit === 'bulb') return 'bulb';
  if (s.form.role === 'matrix') return 'matrix';
  if (GROUND_ROLES.includes(s.form.role)) return 'ground';
  return 'flower';
}

const MONTH = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export interface Companion {
  id: string;
  name: string;
  reason: string;
  score: number;
}

interface Part {
  score: number;
  text: string;
}

const overlap = <T>(a: readonly T[], b: readonly T[]) => a.some((x) => b.includes(x));

/** Ids of every style and starter mix each species appears in. */
function mixes(
  styles: readonly Style[],
  starters: readonly Starter[],
): Map<string, { name: string }[]> {
  const out = new Map<string, { name: string }[]>();
  const add = (id: string, name: string) => {
    const list = out.get(id) ?? [];
    if (!list.some((x) => x.name === name)) list.push({ name });
    out.set(id, list);
  };
  for (const st of [...styles].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const id of st.matrixSpecies) add(id, st.name);
    for (const pool of st.pools) for (const id of pool.species) add(id, st.name);
    for (const id of st.scatterSpecies) add(id, st.name);
  }
  for (const st of [...starters].sort((a, b) => a.id.localeCompare(b.id))) {
    for (const id of st.layout.matrixSpecies) add(id, st.name);
    for (const pool of st.layout.pools) for (const id of pool.species) add(id, st.name);
    for (const id of st.layout.scatterSpecies) add(id, st.name);
  }
  return out;
}

const shortName = (n: string) => n.replace(/\s*\(.*\)\s*/, '').toLowerCase();

/** Score one candidate against the plant; null when light or water don't match. */
function scorePair(
  s: Species,
  c: Species,
  mix: Map<string, { name: string }[]>,
  strict: number,
): Part[] | null {
  // strict 1: the companion grows in every light the plant does (a sun plant never gets a
  // shade plant); 2: and every water level too. Relaxed only when the list is too short.
  if (strict >= 1 && !s.light.levels.every((l) => c.light.levels.includes(l))) return null;
  if (strict >= 2 && !s.water.levels.every((l) => c.water.levels.includes(l))) return null;
  if (!overlap(s.light.levels, c.light.levels)) return null;
  if (!overlap(s.water.levels, c.water.levels)) return null;
  const parts: Part[] = [];
  const ls = layerOf(s);
  const lc = layerOf(c);
  // soil
  if (overlap(s.soil.textures, c.soil.textures)) parts.push({ score: 1, text: 'same soil' });
  // layers: the ground layer, structure and seasonal theme plants
  if (lc === 'matrix' && ls !== 'matrix')
    parts.push({
      score: 3,
      text:
        c.size.maxHeight < s.size.maxHeight
          ? 'low grass that fills between'
          : 'a grass to weave through it',
    });
  else if (ls === 'matrix' && (lc === 'flower' || lc === 'bulb'))
    parts.push({ score: 2.5, text: 'flowers that float in the grass' });
  else if (lc === 'ground' && ls !== 'ground')
    parts.push({ score: 2, text: 'low cover at its feet' });
  else if (lc === 'woody' && ls !== 'woody' && c.size.maxHeight > s.size.maxHeight)
    parts.push({ score: 1.5, text: 'a shrub to give it a backdrop' });
  else if (ls === 'woody' && (lc === 'flower' || lc === 'matrix'))
    parts.push({ score: 1.5, text: 'flowers for the ground under it' });
  else if (lc === 'bulb' && ls !== 'bulb') parts.push({ score: 1.2, text: 'bulbs to dot between' });
  else if (ls === 'flower' && lc === 'flower' && c.size.maxHeight >= s.size.maxHeight * 1.6)
    parts.push({ score: 1.2, text: 'taller, for behind it' });
  else if (ls === 'flower' && lc === 'flower' && c.size.maxHeight * 1.6 <= s.size.maxHeight)
    parts.push({ score: 1.2, text: 'shorter, for in front of it' });
  // bloom continuity
  const S = s.bloom.months;
  const C = c.bloom.months;
  if (S.length && C.length) {
    const sMax = Math.max(...S);
    const sMin = Math.min(...S);
    const cMin = Math.min(...C);
    const cMax = Math.max(...C);
    if (cMin > sMax && cMin - sMax <= 2)
      parts.push({ score: 3.2, text: `blooms after it in ${MONTH[cMin - 1]}` });
    else if (cMin > sMin && cMax > sMax && cMin <= sMax)
      parts.push({ score: 2.8, text: `carries the flowers on into ${MONTH[cMax - 1]}` });
    else if (cMax < sMin && sMin - cMax <= 2)
      parts.push({ score: 2.6, text: `blooms before it, in ${MONTH[cMax - 1]}` });
    else if (overlap(S, C) && C.some((m) => !S.includes(m))) {
      const together = C.filter((m) => S.includes(m));
      parts.push({ score: 1.4, text: `flowers with it in ${MONTH[together[0]! - 1]}` });
    }
  } else if (!S.length && C.length) {
    parts.push({ score: 1.5, text: `adds flowers in ${MONTH[Math.min(...C) - 1]}` });
  }
  // style membership
  const ms = mix.get(s.id) ?? [];
  const shared = (mix.get(c.id) ?? []).find((x) => ms.some((y) => y.name === x.name));
  if (shared) parts.push({ score: 1.5, text: `both in the ${shortName(shared.name)} mix` });
  return parts;
}

/**
 * 3 to 5 companion natives for a plant, best first, with a one-line reason each. Picks are
 * spread across layers so the list reads like a planting, not five lookalikes.
 */
export function companionsFor(
  s: Species,
  all: readonly Species[],
  styles: readonly Style[] = [],
  starters: readonly Starter[] = [],
  max = 5,
): Companion[] {
  const mix = mixes(styles, starters);
  const sorted = [...all].sort((a, b) => a.id.localeCompare(b.id));
  const score = (strict: number) => {
    const out: Companion[] = [];
    for (const c of sorted) {
      if (c.id === s.id || !c.nativity.regionNative) continue;
      // trees are a different scale of planting: only suggested for other trees
      if (c.form.unit === 'tree' && s.form.unit !== 'tree') continue;
      const parts = scorePair(s, c, mix, strict);
      if (!parts || !parts.length) continue;
      const total = Math.round(parts.reduce((a, b) => a + b.score, 0) * 100) / 100;
      const best = [...parts].sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))[0]!;
      out.push({ id: c.id, name: c.commonName, reason: best.text, score: total });
    }
    return out;
  };
  // strictest first: every light and water level shared, then every light level, then any
  let scored = score(2);
  if (scored.length < 3) scored = score(1);
  if (scored.length < 3) scored = score(0);
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const byId = new Map(all.map((x) => [x.id, x]));
  const out: Companion[] = [];
  const layers = new Map<Layer, number>();
  const pool = [...scored];
  while (out.length < max && pool.length) {
    // re-rank: each repeat of a layer already picked costs 1.5
    let bi = 0;
    let bv = -Infinity;
    pool.forEach((c, i) => {
      const kind = c.reason.split(' ').slice(0, 2).join(' ');
      const v =
        c.score -
        1.5 * (layers.get(layerOf(byId.get(c.id)!)) ?? 0) -
        1 * out.filter((o) => o.reason.split(' ').slice(0, 2).join(' ') === kind).length;
      if (v > bv + 1e-9 || (Math.abs(v - bv) <= 1e-9 && c.id < pool[bi]!.id)) {
        bv = v;
        bi = i;
      }
    });
    const pick = pool.splice(bi, 1)[0]!;
    if (out.length >= 3 && pick.score < 3) break;
    out.push(pick);
    const l = layerOf(byId.get(pick.id)!);
    layers.set(l, (layers.get(l) ?? 0) + 1);
  }
  return out;
}

/**
 * A free spot next to an item for one more plant: inside a bed, outside every drift and
 * paving, and a plant-spacing clear of single plants. Searches rings around the item.
 */
export function spotNextTo(p: Project, itemId: string, spacing: number): Vec2 | null {
  const f = findItem(p, itemId);
  if (!f) return null;
  const c = itemCentre(f.item as Record<string, unknown>);
  const beds = p.planting.beds.map((b) => shapeOf(b.polygon));
  const drifts = p.planting.drifts.map((d) => shapeOf(d.polygon));
  const hard = [
    ...p.site.hardscape.map((h) => shapeOf(h.polygon)),
    ...(p.site.house ? [shapeOf(p.site.house.footprint)] : []),
  ];
  const pts: Vec2[] = [
    ...p.planting.plants.map((x) => x.at),
    ...p.planting.woody.map((x) => x.at),
    ...p.planting.scatter.flatMap((x) => x.points),
  ];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (let ring = 1; ring <= 24; ring++) {
    const r = ring * Math.max(0.25, spacing * 0.6);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const q: Vec2 = [r3(c[0] + r * Math.cos(a)), r3(c[1] + r * Math.sin(a))];
      if (!beds.some((b) => contains(b, q))) continue;
      if (drifts.some((d) => contains(d, q))) continue;
      if (hard.some((h) => contains(h, q))) continue;
      if (pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < spacing)) continue;
      return q;
    }
  }
  return null;
}

/** The command that adds a companion next to an item (null when there's no room). */
export function addCompanionCommand(
  p: Project,
  itemId: string,
  companion: Species,
): Command | null {
  const at = spotNextTo(p, itemId, companion.size.spacing);
  if (!at) return null;
  return { type: 'placePlant', id: nextId(p, 'plant'), speciesId: companion.id, at };
}

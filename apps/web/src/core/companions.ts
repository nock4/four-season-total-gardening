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
  /** Reason parts, best first (dropped from the result). */
  parts?: Part[];
}

export interface CompanionOptions {
  /**
   * Light where the plant is growing (from its bed). Companions that don't list that
   * light, or need more sun hours than it gets, are left out as a marginal fit.
   */
  light?: 'full' | 'part' | 'shade';
  sunHours?: number;
}

interface Part {
  score: number;
  text: string;
  /** What the reason is about, so a row can combine different kinds. */
  kind: 'soil' | 'layer' | 'bloom' | 'mix' | 'colour';
}

const SHORT_MONTH = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** "Jul-Aug" style bloom time; null when the plant has no showy bloom months. */
export function bloomSpan(months: readonly number[]): string | null {
  if (!months.length) return null;
  const a = Math.min(...months);
  const b = Math.max(...months);
  return a === b ? SHORT_MONTH[a - 1]! : `${SHORT_MONTH[a - 1]}-${SHORT_MONTH[b - 1]}`;
}

/** A plain colour word for a flower colour (hex), for "blue next to its yellow". */
export function colourWord(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 'coloured';
  const n = parseInt(m[1]!, 16);
  const r = (n >> 16) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const sat = mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1));
  if (l > 0.86 || (sat < 0.18 && l > 0.6)) return 'white';
  if (sat < 0.2) return 'green';
  const h =
    60 *
    (mx === r
      ? ((g - b) / (mx - mn) + 6) % 6
      : mx === g
        ? (b - r) / (mx - mn) + 2
        : (r - g) / (mx - mn) + 4);
  if (h < 15 || h >= 345) return l > 0.65 ? 'pink' : 'red';
  if (h < 40) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 160) return 'green';
  if (h < 250) return 'blue';
  if (h < 300) return 'purple';
  return 'pink';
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
  if (overlap(s.soil.textures, c.soil.textures))
    parts.push({ score: 1, text: 'same soil', kind: 'soil' });
  // layers: the ground layer, structure and seasonal theme plants
  if (lc === 'matrix' && ls !== 'matrix')
    parts.push({
      score: 3,
      kind: 'layer',
      text:
        c.size.maxHeight < s.size.maxHeight
          ? `${c.form.kind === 'sedge' ? 'a low sedge' : 'low grass'} that fills between`
          : `${c.form.kind === 'sedge' ? 'a sedge' : 'a grass'} to weave through it`,
    });
  else if (ls === 'matrix' && (lc === 'flower' || lc === 'bulb'))
    parts.push({ score: 2.5, text: 'flowers that float in the grass', kind: 'layer' });
  else if (lc === 'ground' && ls !== 'ground')
    parts.push({ score: 2, text: 'low cover at its feet', kind: 'layer' });
  else if (lc === 'woody' && ls !== 'woody' && c.size.maxHeight > s.size.maxHeight)
    parts.push({ score: 1.5, text: 'a shrub to give it a backdrop', kind: 'layer' });
  else if (ls === 'woody' && (lc === 'flower' || lc === 'matrix'))
    parts.push({ score: 1.5, text: 'flowers for the ground under it', kind: 'layer' });
  else if (lc === 'bulb' && ls !== 'bulb')
    parts.push({ score: 1.2, text: 'bulbs to dot between', kind: 'layer' });
  else if (ls === 'flower' && lc === 'flower' && c.size.maxHeight >= s.size.maxHeight * 1.6)
    parts.push({ score: 1.2, text: 'taller, for behind it', kind: 'layer' });
  else if (ls === 'flower' && lc === 'flower' && c.size.maxHeight * 1.6 <= s.size.maxHeight)
    parts.push({ score: 1.2, text: 'shorter, for in front of it', kind: 'layer' });
  // bloom continuity
  const S = s.bloom.months;
  const C = c.bloom.months;
  if (S.length && C.length) {
    const sMax = Math.max(...S);
    const sMin = Math.min(...S);
    const cMin = Math.min(...C);
    const cMax = Math.max(...C);
    if (cMin > sMax && cMin - sMax <= 2)
      parts.push({ score: 3.2, text: `blooms after it in ${MONTH[cMin - 1]}`, kind: 'bloom' });
    else if (cMin > sMin && cMax > sMax && cMin <= sMax)
      parts.push({
        score: 2.8,
        text: `carries the flowers on into ${MONTH[cMax - 1]}`,
        kind: 'bloom',
      });
    else if (cMax < sMin && sMin - cMax <= 2)
      parts.push({ score: 2.6, text: `blooms before it, in ${MONTH[cMax - 1]}`, kind: 'bloom' });
    else if (overlap(S, C) && C.some((m) => !S.includes(m))) {
      const together = C.filter((m) => S.includes(m));
      parts.push({
        score: 1.4,
        text: `flowers with it in ${MONTH[together[0]! - 1]}`,
        kind: 'bloom',
      });
    }
  } else if (!S.length && C.length) {
    parts.push({ score: 1.5, text: `adds flowers in ${MONTH[Math.min(...C) - 1]}`, kind: 'bloom' });
  }
  // style membership
  const ms = mix.get(s.id) ?? [];
  const shared = (mix.get(c.id) ?? []).find((x) => ms.some((y) => y.name === x.name));
  if (shared) {
    // varied wording, so a list never repeats the same stock phrase row after row
    const n = shortName(shared.name);
    const say = [
      `paired in ${n} plantings`,
      `a ${n} partner`,
      `planted together in the ${n} style`,
    ];
    const h = [...c.id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    parts.push({ score: 1.5, text: say[h % say.length]!, kind: 'mix' });
  }
  // colour: a different flower colour that blooms alongside or next
  if (S.length && C.length && lc !== 'matrix') {
    const a = colourWord(c.bloom.colour);
    const b = colourWord(s.bloom.colour);
    if (a !== b && a !== 'green')
      parts.push({ score: 0.6, text: `${a} flowers against its ${b}`, kind: 'colour' });
  }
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
  opts: CompanionOptions = {},
): Companion[] {
  const mix = mixes(styles, starters);
  const lightOk = (c: Species) =>
    (!opts.light || c.light.levels.includes(opts.light)) &&
    (opts.sunHours === undefined ||
      c.light.minSunHours === undefined ||
      c.light.minSunHours === null ||
      c.light.minSunHours <= opts.sunHours + 1e-9);
  const sorted = [...all].filter(lightOk).sort((a, b) => a.id.localeCompare(b.id));
  const score = (strict: number) => {
    const out: Companion[] = [];
    for (const c of sorted) {
      if (c.id === s.id || !c.nativity.regionNative) continue;
      // trees are a different scale of planting: only suggested for other trees
      if (c.form.unit === 'tree' && s.form.unit !== 'tree') continue;
      const parts = scorePair(s, c, mix, strict);
      if (!parts || !parts.length) continue;
      const total = Math.round(parts.reduce((a, b) => a + b.score, 0) * 100) / 100;
      const ranked = [...parts].sort((a, b) => b.score - a.score || a.text.localeCompare(b.text));
      out.push({
        id: c.id,
        name: c.commonName,
        reason: ranked[0]!.text,
        score: total,
        parts: ranked.filter((x) => x.kind !== 'soil'),
      });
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
    if (out.length >= 3 && pick.score < 3) {
      pool.push(pick);
      break;
    }
    out.push(pick);
    const l = layerOf(byId.get(pick.id)!);
    layers.set(l, (layers.get(l) ?? 0) + 1);
  }
  // at least one from another layer (the grass or sedge it sits in, or a shrub behind it)
  // when one fits
  const own = layerOf(s);
  const other = (c: Companion) => {
    const l = layerOf(byId.get(c.id)!);
    return (l === 'matrix' || l === 'woody') && l !== own;
  };
  if (out.length && !out.some(other)) {
    const alt = pool.filter(other).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))[0];
    if (alt) out[out.length - 1] = alt;
  }
  // reasons distinct per row: each row says its best point plus a second, different one
  const used = new Set<string>();
  return out.map(({ parts, ...c }) => {
    // lead with a planting reason; the shared-style note only as a last resort
    const ps = [...(parts ?? [])].sort(
      (a, b) => Number(a.kind === 'mix') - Number(b.kind === 'mix') || b.score - a.score,
    );
    const first = ps[0];
    const second = ps.find((x) => first && x.kind !== first.kind && x.kind !== 'mix');
    let reason = first ? (second ? `${first.text}; ${second.text}` : first.text) : c.reason;
    for (const x of ps) {
      if (!used.has(reason)) break;
      if (!reason.includes(x.text)) reason = `${reason}; ${x.text}`;
    }
    if (used.has(reason)) {
      const h = byId.get(c.id)!.size.maxHeight;
      reason = `${reason}; about ${Math.max(1, Math.round(h / 0.3048))} ft tall`;
    }
    used.add(reason);
    return { ...c, reason };
  });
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

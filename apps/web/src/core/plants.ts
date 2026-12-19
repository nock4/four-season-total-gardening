/** Plant palette logic: search, filters, fit for a spot, wildlife badges, trait sources. */
import type { LightLevel, Moisture, Project, SoilTexture, Species, Vec2 } from '@fstg/schemas';
import { M_PER_FT } from '@fstg/schemas';
import { contains, shapeOf } from '@fstg/engine';

export const MONTHS = [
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

/** Sun hours to a plain light level: 6+ full sun, 3-6 part sun, under 3 shade. */
export function lightLevelOf(hours: number): LightLevel {
  return hours >= 6 ? 'full' : hours >= 3 ? 'part' : 'shade';
}
export const LIGHT_LABEL: Record<LightLevel, string> = {
  full: 'Full sun',
  part: 'Part sun',
  shade: 'Shade',
};
/** Typical hours used when someone picks a level without counting hours. */
export const LIGHT_DEFAULT_HOURS: Record<LightLevel, number> = { full: 8, part: 4.5, shade: 2 };
export const WATER_LABEL: Record<Moisture, string> = { dry: 'Dry', medium: 'Average', wet: 'Wet' };
export const SOIL_LABEL: Record<SoilTexture, string> = {
  sand: 'Sandy',
  loam: 'Loam',
  clay: 'Clay',
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Score how well a query matches a species (0 = no match). Common, Latin and synonyms. */
export function matchScore(s: Species, query: string): number {
  const q = norm(query);
  if (!q) return 1;
  const names = [s.commonName, s.scientificName, ...s.synonyms].map(norm);
  let best = 0;
  names.forEach((n, i) => {
    const w = i === 0 ? 3 : i === 1 ? 2 : 1;
    if (n === q) best = Math.max(best, 100 * w);
    else if (n.startsWith(q)) best = Math.max(best, 60 * w);
    else if (n.split(' ').some((word) => word.startsWith(q))) best = Math.max(best, 40 * w);
    else if (n.includes(q)) best = Math.max(best, 20 * w);
    else if (q.split(' ').every((t) => n.includes(t))) best = Math.max(best, 10 * w);
  });
  return best;
}

export type HeightBand = 'any' | 'short' | 'mid' | 'tall' | 'xtall';
export const HEIGHT_BANDS: Record<Exclude<HeightBand, 'any'>, [number, number, string]> = {
  short: [0, 2 * M_PER_FT, 'Under 2 ft'],
  mid: [2 * M_PER_FT, 4 * M_PER_FT, '2 to 4 ft'],
  tall: [4 * M_PER_FT, 8 * M_PER_FT, '4 to 8 ft'],
  xtall: [8 * M_PER_FT, Infinity, 'Over 8 ft'],
};

export interface PlantFilters {
  query: string;
  light: LightLevel | 'any';
  water: Moisture | 'any';
  soil: SoilTexture | 'any';
  height: HeightBand;
  bloomMonth: number | 0;
  wildlife: { host: boolean; pollinators: boolean; birds: boolean };
  nativeOnly: boolean;
}

export const EMPTY_FILTERS: PlantFilters = {
  query: '',
  light: 'any',
  water: 'any',
  soil: 'any',
  height: 'any',
  bloomMonth: 0,
  wildlife: { host: false, pollinators: false, birds: false },
  nativeOnly: false,
};

export function passesFilters(s: Species, f: PlantFilters): boolean {
  if (f.light !== 'any' && !s.light.levels.includes(f.light)) return false;
  if (f.water !== 'any' && !s.water.levels.includes(f.water)) return false;
  if (f.soil !== 'any' && !s.soil.textures.includes(f.soil)) return false;
  if (f.height !== 'any') {
    const [lo, hi] = HEIGHT_BANDS[f.height];
    if (s.size.height < lo - 1e-6 || s.size.height >= hi - 1e-6) return false;
  }
  if (f.bloomMonth && !s.bloom.months.includes(f.bloomMonth)) return false;
  const b = wildlifeBadges(s);
  if (f.wildlife.host && !b.some((x) => x.key === 'host')) return false;
  if (f.wildlife.pollinators && !b.some((x) => x.key === 'pollinators')) return false;
  if (f.wildlife.birds && !b.some((x) => x.key === 'birds')) return false;
  if (f.nativeOnly && !s.nativity.regionNative) return false;
  return true;
}

/** Filter and sort: best name match first, then alphabetical by common name. */
export function searchPlants(all: readonly Species[], f: PlantFilters): Species[] {
  return all
    .map((s) => ({ s, score: matchScore(s, f.query) }))
    .filter((x) => x.score > 0 && passesFilters(x.s, f))
    .sort((a, b) => b.score - a.score || a.s.commonName.localeCompare(b.s.commonName))
    .map((x) => x.s);
}

export interface Badge {
  key: 'host' | 'pollinators' | 'birds';
  label: string;
  estimate: boolean;
}

/** Wildlife badges (never a summed score). */
export function wildlifeBadges(s: Species): Badge[] {
  const est = s.wildlife.src === 'estimate';
  const out: Badge[] = [];
  if (s.wildlife.hostPlant) out.push({ key: 'host', label: 'Caterpillar host', estimate: est });
  if (s.wildlife.pollinators !== 'low')
    out.push({ key: 'pollinators', label: 'Nectar for pollinators', estimate: est });
  if (s.wildlife.birds !== 'low') out.push({ key: 'birds', label: 'Bird food', estimate: est });
  return out;
}

/** What we know about a spot. Undefined = the gardener hasn't marked it yet. */
export interface SpotConditions {
  sunHours?: number;
  moisture?: Moisture;
  texture?: SoilTexture;
  drainage?: 'well' | 'moderate' | 'poor';
}

/** Conditions at a point, from the hand-drawn zones (first zone that contains it) or defaults. */
export function spotConditions(p: Project, at: Vec2): SpotConditions {
  const s = p.site;
  const inZone = <T extends { polygon: Vec2[] }>(zs: T[]) =>
    zs.find((z) => contains(shapeOf(z.polygon), at));
  const sun = inZone(s.sun);
  const soil = inZone(s.soil);
  const wet = inZone(s.moisture);
  const out: SpotConditions = {};
  const sunHours = sun?.sunHours ?? s.defaults.sunHours;
  if (sunHours !== undefined) out.sunHours = sunHours;
  const moisture = wet?.moisture ?? s.defaults.moisture;
  if (moisture) out.moisture = moisture;
  const texture = soil?.texture ?? s.defaults.texture;
  if (texture) out.texture = texture;
  const drainage = soil?.drainage ?? s.defaults.drainage;
  if (drainage) out.drainage = drainage;
  return out;
}

export type FitLevel = 'good' | 'ok' | 'poor';
export interface Fit {
  level: FitLevel;
  reasons: string[];
  unknown: string[];
}

/**
 * Plain-English fit of a plant for a spot. Poor = a hard mismatch (too little sun,
 * wrong wetness); ok = a soft mismatch (soil texture/drainage, more sun than it likes).
 */
export function plantFit(s: Species, c: SpotConditions): Fit {
  const reasons: string[] = [];
  const unknown: string[] = [];
  let hard = 0;
  let soft = 0;
  const name = s.commonName;
  if (c.sunHours === undefined) unknown.push('sun');
  else {
    const lvl = lightLevelOf(c.sunHours);
    if (c.sunHours < s.light.minSunHours) {
      hard++;
      reasons.push(
        `${name} wants ${s.light.minSunHours}+ hours of sun; this spot gets about ${c.sunHours}.`,
      );
    } else if (!s.light.levels.includes(lvl)) {
      soft++;
      reasons.push(
        `${name} prefers ${s.light.levels.map((l) => LIGHT_LABEL[l].toLowerCase()).join(' or ')}; this spot is ${LIGHT_LABEL[lvl].toLowerCase()}.`,
      );
    } else reasons.push(`Light suits it (${LIGHT_LABEL[lvl].toLowerCase()}).`);
  }
  if (!c.moisture) unknown.push('moisture');
  else if (!s.water.levels.includes(c.moisture)) {
    hard++;
    reasons.push(
      `${name} likes ${s.water.levels.map((w) => WATER_LABEL[w].toLowerCase()).join(' or ')} soil; this spot is ${WATER_LABEL[c.moisture].toLowerCase()}.`,
    );
  } else reasons.push(`Moisture suits it (${WATER_LABEL[c.moisture].toLowerCase()}).`);
  if (!c.texture) unknown.push('soil');
  else if (!s.soil.textures.includes(c.texture)) {
    soft++;
    reasons.push(
      `${name} does best in ${s.soil.textures.map((t) => SOIL_LABEL[t].toLowerCase()).join(' or ')}; this spot is ${SOIL_LABEL[c.texture].toLowerCase()}.`,
    );
  } else reasons.push(`Soil suits it (${SOIL_LABEL[c.texture].toLowerCase()}).`);
  if (c.drainage && !s.soil.drainage.includes(c.drainage)) {
    soft++;
    reasons.push(
      `It wants ${s.soil.drainage.join(' or ')} drainage; this spot drains ${c.drainage === 'well' ? 'fast' : c.drainage === 'poor' ? 'slowly' : 'moderately'}.`,
    );
  }
  const level: FitLevel = hard ? 'poor' : soft ? 'ok' : 'good';
  return { level, reasons, unknown };
}

/**
 * Safety wording. `null` means nobody has checked yet: it must never read as "No" or
 * "Not known to be toxic".
 */
export function toxicText(t: boolean | null): string {
  if (t === null) return 'Not checked yet';
  return t ? 'Yes, keep away from pets and children' : 'Not known to be toxic';
}
export function edibleText(e: boolean | null): string {
  if (e === null) return 'Not checked yet';
  return e ? 'Yes' : 'No';
}
/** The note after a safety answer, in brackets, without repeating "Not checked yet". */
export function safetyNote(note: string | undefined): string {
  const n = (note ?? '').replace(/^Not checked yet\.?\s*/i, '').trim();
  return n ? ` (${n})` : '';
}

/** Is a trait (dotted path like "water.drought") an estimate? */
export function isEstimate(s: Species, group: keyof Species, field?: string): boolean {
  const g = s[group] as { src?: string } | undefined;
  if (g && typeof g === 'object' && 'src' in g && g.src === 'estimate') return true;
  if (field && s.estimated.includes(`${String(group)}.${field}`)) return true;
  return s.estimated.includes(String(group));
}

export function toxicityAnswer(t: boolean | null) {
  return t === null
    ? 'Toxicity not checked yet — check before planting near pets or children'
    : toxicText(t);
}

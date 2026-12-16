/**
 * Garden-side rules for new species: which candidates are worth a gardener's time, and the
 * habit-based estimates used when no cleared source gives a value. Everything here is an
 * estimate or an editorial ranking aid; sourced claims always win, and estimates are built so
 * they never contradict a sourced field.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Species } from '../../../packages/schemas/src/index';
import { REPO_ROOT } from './run';

export type Growth = 'slow' | 'moderate' | 'fast';
export type WildlifeTag = 'host' | 'nectar' | 'bird-fruit' | 'bird-food' | 'shelter';

export interface GardenPick {
  name: string;
  role: string;
  wildlife: WildlifeTag[];
  growth?: Growth;
  bloomMonths: number[];
  north?: boolean;
  nursery: Record<string, boolean>;
}

export interface GardenPicksFile {
  schema: 'fstg.data-loop.garden-picks';
  version: 1;
  note: string;
  nurseryLists: { id: string; title: string; url: string; checked: string; use: string }[];
  picks: GardenPick[];
  deprioritise: { match: string; reason: string }[];
}

export function loadGardenPicks(
  path = join(REPO_ROOT, 'tools', 'data', 'garden-picks.json'),
): GardenPicksFile {
  return JSON.parse(readFileSync(path, 'utf8')) as GardenPicksFile;
}

/** Genus ("Agrostis") or binomial ("Acer negundo") match. */
export function deprioritised(f: GardenPicksFile, name: string): string | null {
  const hit = f.deprioritise.find((d) =>
    d.match.includes(' ') ? name === d.match : name.split(' ')[0] === d.match,
  );
  return hit ? hit.reason : null;
}

/**
 * Ranking score for a candidate: garden picks first (nursery-listed and wildlife-rich higher),
 * weedy pioneers and risky look-alike groups last, annuals down.
 */
export function gardenScore(
  f: GardenPicksFile,
  name: string,
  lifeform: string,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const p = f.picks.find((x) => x.name === name);
  if (p) {
    score += 60;
    reasons.push('garden pick');
    const lists = Object.entries(p.nursery)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (lists.length) {
      score += 15;
      reasons.push(`on a Michigan native nursery list (${lists.join(', ')})`);
    }
    if (p.wildlife.length) {
      score += 4 * p.wildlife.length;
      reasons.push(`wildlife: ${p.wildlife.join(', ')} (editorial estimate)`);
    }
    if (p.north) {
      score += 8;
      reasons.push('grows in the north (editorial)');
    }
  }
  const d = deprioritised(f, name);
  if (d) {
    score -= 60;
    reasons.push(`deprioritised: ${d}`);
  }
  if (/annual/i.test(lifeform) && !/perennial/i.test(lifeform)) {
    score -= 25;
    reasons.push('annual');
  }
  return { score, reasons };
}

/** Families whose flowers are wind-pollinated or absent: the card says "not grown for flowers". */
const NOT_GROWN_FOR_FLOWERS = new Set([
  'Pinaceae',
  'Cupressaceae',
  'Taxaceae',
  'Poaceae',
  'Cyperaceae',
  'Juncaceae',
  'Typhaceae',
  'Betulaceae',
  'Fagaceae',
  'Juglandaceae',
  'Ulmaceae',
  'Cannabaceae',
  'Myricaceae',
  'Platanaceae',
  'Vitaceae',
]);
const NOT_GROWN_FOR_FLOWERS_GENERA = new Set(['Acer', 'Fraxinus', 'Populus', 'Quercus']);

export function grownForFlowers(family: string, name: string, kind: string): boolean {
  if (kind === 'fern') return false;
  if (NOT_GROWN_FOR_FLOWERS.has(family)) return false;
  return !NOT_GROWN_FOR_FLOWERS_GENERA.has(name.split(' ')[0]!);
}

/** Broad habit default bloom window (estimate) when no pick or phenology value exists. */
export const DEFAULT_BLOOM: Record<string, number[]> = {
  tree: [4, 5, 6],
  shrub: [5, 6, 7],
  flower: [6, 7, 8, 9],
  vine: [6, 7, 8],
  grass: [],
  sedge: [],
  fern: [],
};

/**
 * Light from a sourced shade tolerance (tolerance drives levels, never contradicts it):
 * low -> full sun; medium -> full/part; high -> full/part/shade.
 */
export function lightFromShade(level: 'low' | 'medium' | 'high'): {
  levels: Species['light']['levels'];
  minSunHours: number;
} {
  if (level === 'low') return { levels: ['full'], minSunHours: 6 };
  if (level === 'medium') return { levels: ['full', 'part'], minSunHours: 4 };
  return { levels: ['full', 'part', 'shade'], minSunHours: 2 };
}

/** Habit default light (estimate) when no usable shade tolerance exists. */
export function lightFromHabit(kind: string): {
  levels: Species['light']['levels'];
  minSunHours: number;
} {
  if (kind === 'grass') return { levels: ['full'], minSunHours: 6 };
  if (kind === 'fern') return { levels: ['part', 'shade'], minSunHours: 2 };
  return { levels: ['full', 'part'], minSunHours: 4 };
}

type Wet = 'OBL' | 'FACW' | 'FAC' | 'FACU' | 'UPL';
const WET_LEVELS: Record<Wet, Species['water']['levels']> = {
  OBL: ['wet'],
  FACW: ['medium', 'wet'],
  FAC: ['medium', 'wet'],
  FACU: ['dry', 'medium'],
  UPL: ['dry'],
};
const WET_DRAIN: Record<Wet, Species['soil']['drainage']> = {
  OBL: ['poor'],
  FACW: ['moderate', 'poor'],
  FAC: ['moderate', 'poor'],
  FACU: ['well', 'moderate'],
  UPL: ['well'],
};
const ORDER = ['dry', 'medium', 'wet'] as const;
const DORDER = ['well', 'moderate', 'poor'] as const;

/**
 * Water levels, drainage and flood tolerance from NWPL ratings. A split regional rating
 * (e.g. MW FACW / NCNE FAC) uses the union of both, as an estimate.
 */
export function waterFromWetland(ratings: string[]): {
  levels: Species['water']['levels'];
  drainage: Species['soil']['drainage'];
  flood: Species['water']['flood'];
  droughtDefault: Species['water']['drought'];
} | null {
  const rs = ratings.filter((r): r is Wet => r in WET_LEVELS);
  if (!rs.length) return null;
  const lv = new Set(rs.flatMap((r) => WET_LEVELS[r]));
  const dr = new Set(rs.flatMap((r) => WET_DRAIN[r]));
  const wettest =
    rs.includes('OBL') || rs.includes('FACW') ? 'wet' : rs.includes('FAC') ? 'fac' : 'dry';
  return {
    levels: ORDER.filter((l) => lv.has(l)),
    drainage: DORDER.filter((d) => dr.has(d)),
    flood: wettest === 'wet' ? 'high' : wettest === 'fac' ? 'medium' : 'low',
    droughtDefault: rs.every((r) => r === 'OBL') ? 'low' : rs.includes('UPL') ? 'high' : 'medium',
  };
}

/**
 * Year-3 size from nursery planting size plus three seasons at the growth class's rate,
 * capped at the mature size. Perennials, grasses, sedges and ferns are near mature by year 3.
 * Returns null when a woody plant's growth class is unknown (no shared default).
 */
export function yearThree(
  kind: string,
  height: number,
  spread: number,
  growth: Growth | undefined,
): { heightYr3: number; spreadYr3: number; note: string } | null {
  const woody = kind === 'tree' || kind === 'shrub' || kind === 'vine';
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  if (!woody)
    return {
      heightYr3: r3(height * 0.9),
      spreadYr3: r3(spread * 0.9),
      note: 'herbaceous: close to mature by year 3',
    };
  if (!growth) return null;
  const start = kind === 'tree' ? 1.5 : 0.5;
  const rate: Record<Growth, number> =
    kind === 'tree'
      ? { slow: 0.25, moderate: 0.45, fast: 0.7 }
      : kind === 'vine'
        ? { slow: 0.5, moderate: 1, fast: 2 }
        : { slow: 0.15, moderate: 0.3, fast: 0.5 };
  const h = Math.min(height, start + 3 * rate[growth]);
  const ratio = spread / Math.max(height, 0.01);
  return {
    heightYr3: r3(h),
    spreadYr3: r3(Math.min(spread, h * ratio)),
    note: `${growth} grower: planted at about ${start} m, plus ~${rate[growth]} m a year (estimate)`,
  };
}

/** Known spreaders among the picks (editorial estimate; the default is a clump). */
export const SPREAD: Record<
  string,
  { aggressiveness: 'low' | 'medium' | 'high'; mode: Species['spreadHabit']['mode'] }
> = {
  'Asclepias syriaca': { aggressiveness: 'high', mode: 'rhizome' },
  'Anemone canadensis': { aggressiveness: 'high', mode: 'rhizome' },
  'Calamagrostis canadensis': { aggressiveness: 'high', mode: 'rhizome' },
  'Chamaenerion angustifolium': { aggressiveness: 'high', mode: 'rhizome' },
  'Vaccinium angustifolium': { aggressiveness: 'medium', mode: 'rhizome' },
  'Arctostaphylos uva-ursi': { aggressiveness: 'low', mode: 'stolon' },
  'Myrica gale': { aggressiveness: 'medium', mode: 'suckers' },
  'Comptonia peregrina': { aggressiveness: 'medium', mode: 'suckers' },
  'Rhus typhina': { aggressiveness: 'high', mode: 'suckers' },
  'Parthenocissus quinquefolia': { aggressiveness: 'medium', mode: 'self-seed' },
  'Celastrus scandens': { aggressiveness: 'medium', mode: 'self-seed' },
  'Clematis virginiana': { aggressiveness: 'medium', mode: 'self-seed' },
  'Matteuccia struthiopteris': { aggressiveness: 'high', mode: 'rhizome' },
  'Rudbeckia hirta': { aggressiveness: 'medium', mode: 'self-seed' },
  'Elymus canadensis': { aggressiveness: 'medium', mode: 'self-seed' },
};

/**
 * Batch order for add-species: the UP/northern reserve first (a third of the batch), then one
 * of each garden role not yet present (best score first), then the rest by score with at most
 * two plants per role, so one week is not all grasses or all trees.
 */
export function orderForBatch<
  T extends { name: string; role: string; score: number; slot?: string },
>(cands: T[], limit: number): T[] {
  const out: T[] = [];
  const roleCount = (r: string) => out.filter((c) => c.role === r).length;
  const reserve = Math.ceil(limit / 3);
  for (const c of cands.filter((x) => x.slot === 'UP/north reserve'))
    if (out.length < reserve && roleCount(c.role) < 2) out.push(c);
  const byScore = [...cands].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  for (const c of byScore)
    if (!out.includes(c) && roleCount(c.role) === 0 && c.role !== 'other') out.push(c);
  for (const c of byScore) if (!out.includes(c) && roleCount(c.role) < 2) out.push(c);
  for (const c of byScore) if (!out.includes(c)) out.push(c); // spares if some are skipped
  return out;
}

/** Invasive look-alikes and similar buying risks (own wording; editorial). */
const LOOK_ALIKES: Record<string, string> = {
  'Celastrus scandens':
    'Invasive Oriental bittersweet (Celastrus orbiculatus) looks very similar and is sometimes sold by mistake. Buy from a trusted native nursery.',
  'Clematis virginiana':
    'Invasive sweet autumn clematis (Clematis terniflora) looks similar. Buy from a trusted native nursery.',
  'Lonicera dioica':
    'Not the invasive bush honeysuckles (Amur, Morrow’s, Tatarian). This native is a twining vine; buy from a trusted native nursery.',
  'Parthenocissus quinquefolia':
    'Has five leaflets; often confused with poison ivy (three leaflets). Its berries are not for people.',
  'Phragmites americanus':
    'Invasive European common reed looks very similar. Buy only from a trusted native nursery.',
  'Typha latifolia': 'Invasive narrow-leaf and hybrid cattails look similar.',
};

/** Genera (or binomials) whose plants are male or female, so fruit needs both. Editorial. */
const DIOECIOUS = new Set([
  'Acer negundo',
  'Celastrus',
  'Clematis virginiana',
  'Diospyros',
  'Fraxinus',
  'Gymnocladus',
  'Ilex',
  'Juniperus',
  'Lindera',
  'Menispermum',
  'Myrica',
  'Populus',
  'Salix',
  'Shepherdia',
  'Smilax',
  'Thalictrum dioicum',
  'Zanthoxylum',
  'Antennaria',
]);

/**
 * Well-known poisonous groups, as a caution only. The toxic leaf itself stays "not checked"
 * (null) until a cleared source is reviewed; this just stops the card looking reassuring.
 */
const TOXIC_CAUTION: Record<string, string> = {
  Asclepias:
    'Milkweeds contain cardiac glycosides and are poisonous if eaten by people, pets or livestock.',
  Celastrus: 'The berries are reported as poisonous to people and pets.',
  Parthenocissus: 'The berries are poisonous to people and pets; the sap can irritate skin.',
  Actaea: 'The berries are poisonous.',
  Arisaema: 'All parts burn the mouth and are poisonous if eaten.',
  Caltha: 'Poisonous raw; the sap can irritate skin.',
  Podophyllum: 'All parts except the ripe fruit are poisonous.',
  Lobelia: 'Poisonous if eaten.',
  Taxus: 'Leaves and seeds are highly poisonous.',
  Aconitum: 'Highly poisonous.',
  Toxicodendron: 'Causes a severe skin rash.',
};

/** Editorial mature height (m) for picks with no USDA height (estimate only). */
export const PICK_HEIGHT: Record<string, number> = {
  'Carex eburnea': 0.25,
  'Asclepias syriaca': 1.2,
  'Carex grayi': 0.75,
  'Rudbeckia hirta': 0.6,
  // Climbers: how high they climb with support (USDA heights for vines are unsupported sprawl).
  'Parthenocissus quinquefolia': 9,
  'Clematis virginiana': 5,
  'Celastrus scandens': 7,
  'Lonicera dioica': 3,
};

export function cautionsFor(name: string): NonNullable<Species['cautions']> {
  const out: NonNullable<Species['cautions']> = [];
  const la = LOOK_ALIKES[name];
  if (la) out.push({ kind: 'look-alike', text: la, src: 'estimate' });
  const tx = TOXIC_CAUTION[name.split(' ')[0]!];
  if (tx) out.push({ kind: 'toxicity', text: tx, src: 'estimate' });
  if (DIOECIOUS.has(name) || DIOECIOUS.has(name.split(' ')[0]!))
    out.push({
      kind: 'dioecious',
      text: 'Male and female flowers grow on separate plants. Plant both if you want fruit or seed.',
      src: 'estimate',
    });
  return out;
}

/**
 * Remove synonyms that are not unique: any name that is an accepted name elsewhere (a homonym),
 * appears in another pack record, or is claimed by two records in the same batch. Returns the
 * kept names per record and the quarantined ones with the reason.
 */
export function uniqueSynonyms(
  records: { id: string; scientificName: string; synonyms: string[] }[],
  pack: { id: string; scientificName: string; synonyms?: string[] }[],
  acceptedNames: Set<string>,
): Map<string, { kept: string[]; quarantined: { name: string; why: string }[] }> {
  const owners = new Map<string, Set<string>>();
  const add = (n: string, id: string) => owners.set(n, (owners.get(n) ?? new Set()).add(id));
  for (const s of pack) {
    add(s.scientificName, s.id);
    for (const n of s.synonyms ?? []) add(n, s.id);
  }
  for (const r of records) {
    add(r.scientificName, r.id);
    for (const n of r.synonyms) add(n, r.id);
  }
  const out = new Map<string, { kept: string[]; quarantined: { name: string; why: string }[] }>();
  for (const r of records) {
    const kept: string[] = [];
    const quarantined: { name: string; why: string }[] = [];
    for (const n of r.synonyms) {
      const others = [...(owners.get(n) ?? [])].filter((x) => x !== r.id);
      if (n === r.scientificName) continue;
      if (others.length) quarantined.push({ name: n, why: `also used by ${others.join(', ')}` });
      else if (acceptedNames.has(n))
        quarantined.push({ name: n, why: 'also an accepted name in WCVP (homonym)' });
      else kept.push(n);
    }
    out.set(r.id, { kept, quarantined });
  }
  return out;
}

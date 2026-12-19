import { createHash } from 'node:crypto';
import type { PackSpecies } from './claims';
import { parseHeight, parseLight, parseMoisture, type Dossier, type DossierSet } from './dossier';
import { gardenScore, loadGardenPicks, type GardenPicksFile } from './garden';
import type { PoliteClient } from './http';
import { SourceStopped } from './http';
import { joinUsda } from './names';
import { loadPriorities, type Priorities, type WeeklyBoost } from './priorities';
import type { RightsLedger } from './rights';
import { gbifBackboneKey, voucherFacets, type MiRegion } from './sources/occurrence';
import {
  characteristicsA,
  fetchUsdaCharacteristics,
  fetchUsdaProfile,
  type UsdaList,
} from './sources/usda';
import type { WcvpIndex } from './sources/wcvp';

/** Michigan counties by band. UP = 15 counties; northern LP = above ~43.6 N. */
export const UP_COUNTIES = [
  'Alger',
  'Baraga',
  'Chippewa',
  'Delta',
  'Dickinson',
  'Gogebic',
  'Houghton',
  'Iron',
  'Keweenaw',
  'Luce',
  'Mackinac',
  'Marquette',
  'Menominee',
  'Ontonagon',
  'Schoolcraft',
];
export const NORTH_LP_COUNTIES = [
  'Alcona',
  'Alpena',
  'Antrim',
  'Arenac',
  'Benzie',
  'Charlevoix',
  'Cheboygan',
  'Clare',
  'Crawford',
  'Emmet',
  'Gladwin',
  'Grand Traverse',
  'Iosco',
  'Kalkaska',
  'Lake',
  'Leelanau',
  'Manistee',
  'Mason',
  'Missaukee',
  'Montmorency',
  'Ogemaw',
  'Osceola',
  'Oscoda',
  'Otsego',
  'Presque Isle',
  'Roscommon',
  'Wexford',
];

export function countyBand(county: string): MiRegion {
  if (UP_COUNTIES.includes(county)) return 'UP';
  if (NORTH_LP_COUNTIES.includes(county)) return 'north-LP';
  return 'south-LP';
}

export type GardenRole = 'tree' | 'shrub' | 'sedge' | 'grass' | 'fern' | 'forb' | 'vine' | 'other';

const FERN_FAMILIES = new Set([
  'Aspleniaceae',
  'Athyriaceae',
  'Blechnaceae',
  'Cystopteridaceae',
  'Dennstaedtiaceae',
  'Dryopteridaceae',
  'Equisetaceae',
  'Lycopodiaceae',
  'Onocleaceae',
  'Ophioglossaceae',
  'Osmundaceae',
  'Polypodiaceae',
  'Pteridaceae',
  'Selaginellaceae',
  'Thelypteridaceae',
  'Woodsiaceae',
  'Isoetaceae',
]);

export function gardenRole(family: string, lifeform: string): GardenRole {
  if (FERN_FAMILIES.has(family)) return 'fern';
  if (family === 'Cyperaceae' || family === 'Juncaceae') return 'sedge';
  if (family === 'Poaceae') return 'grass';
  if (/tree/i.test(lifeform)) return 'tree';
  if (/shrub/i.test(lifeform)) return 'shrub';
  if (/climber|liana/i.test(lifeform)) return 'vine';
  if (/perennial|annual|geophyte|hemicrypto|biennial|herb/i.test(lifeform)) return 'forb';
  return 'other';
}

export interface Candidate {
  name: string;
  wcvpId: string;
  family: string;
  role: GardenRole;
  usda: { status: string; symbol?: string };
  supplierCount: null;
  vouchers: {
    total: number;
    managed: number;
    byBand: Record<MiRegion, number>;
    datasets: number;
  } | null;
  score: number;
  reasons: string[];
  slot?: 'UP/north reserve' | 'general';
  /** priorities.yaml weekly boosts this candidate earned (e.g. dry-shade, salt-curb). */
  gaps?: string[];
  /** Whether a garden dossier exists (the weekly batch builds only these). */
  dossier?: boolean;
}

/**
 * Site traits used ONLY to rank the queue (never written to the pack). Each comes from a
 * cited garden dossier field or a USDA PLANTS characteristic; absent = unknown.
 */
export interface GapTraits {
  light?: string[];
  water?: string[];
  heightM?: number;
  /** USDA PLANTS Salinity Tolerance, lower-cased (none, low, medium, high). */
  salt?: string;
  from: Record<string, 'dossier' | 'usda'>;
}

/** Ranking traits from a garden dossier's cited fields. */
export function dossierGapTraits(d: Dossier): GapTraits {
  const out: GapTraits = { from: {} };
  const val = (k: string) => {
    const v = d[k]?.value?.trim();
    return v && !/^unknown$|^not applicable$/i.test(v) ? v : undefined;
  };
  const l = val('light') ? parseLight(val('light')!) : null;
  if (l) {
    out.light = l;
    out.from.light = 'dossier';
  }
  const m = val('moisture') ? parseMoisture(val('moisture')!) : null;
  if (m) {
    out.water = m;
    out.from.water = 'dossier';
  }
  const h = val('heightInFlower') ? parseHeight(val('heightInFlower')!) : null;
  if (h) {
    out.heightM = h[1];
    out.from.height = 'dossier';
  }
  return out;
}

/** Ranking traits from a USDA PLANTS characteristics response (species rows only). */
export function usdaGapTraits(raw: string): GapTraits {
  const rows = characteristicsA(raw).filter((r) => r.cultivar === null);
  const one = (k: string) => {
    const v = rows.filter((r) => r.name === k).map((r) => r.value);
    return v.length === 1 ? v[0]!.trim().toLowerCase() : undefined;
  };
  const out: GapTraits = { from: {} };
  const shade = one('Shade Tolerance');
  if (shade) {
    out.light =
      shade === 'high' || shade === 'tolerant'
        ? ['part', 'shade']
        : shade === 'medium' || shade === 'intermediate'
          ? ['full', 'part']
          : ['full'];
    out.from.light = 'usda';
  }
  const drought = one('Drought Tolerance');
  const use = one('Moisture Use');
  const water = new Set<string>();
  if (drought === 'high' || drought === 'medium') water.add('dry');
  if (use === 'low' || use === 'medium' || water.has('dry')) water.add('medium');
  if (use === 'high') water.add('wet');
  if (water.size) {
    out.water = ['dry', 'medium', 'wet'].filter((w) => water.has(w));
    out.from.water = 'usda';
  }
  const h = Number(one('Height, Mature (feet)'));
  if (Number.isFinite(h) && h > 0) {
    out.heightM = Math.round(h * 0.3048 * 1000) / 1000;
    out.from.height = 'usda';
  }
  const salt = one('Salinity Tolerance');
  if (salt) {
    out.salt = salt;
    out.from.salt = 'usda';
  }
  return out;
}

/** Dossier fields win; USDA fills what the dossier leaves unknown. */
export function mergeGapTraits(...parts: (GapTraits | null | undefined)[]): GapTraits {
  const out: GapTraits = { from: {} };
  for (const p of parts) {
    if (!p) continue;
    if (!out.light && p.light) [out.light, out.from.light] = [p.light, p.from.light!];
    if (!out.water && p.water) [out.water, out.from.water] = [p.water, p.from.water!];
    if (out.heightM === undefined && p.heightM !== undefined)
      [out.heightM, out.from.height] = [p.heightM, p.from.height!];
    if (!out.salt && p.salt) [out.salt, out.from.salt] = [p.salt, p.from.salt!];
  }
  return out;
}

/** A boost applies only when every condition it names is met by a KNOWN trait. */
export function gapBoost(
  role: GardenRole,
  t: GapTraits,
  boosts: WeeklyBoost[],
  genus?: string,
): { score: number; ids: string[]; reasons: string[] } {
  let score = 0;
  const ids: string[] = [];
  const reasons: string[] = [];
  const has = (have: string[] | undefined, want: string[] | undefined) =>
    !want || (!!have && have.some((x) => want.includes(x)));
  for (const b of boosts) {
    if (b.genera && (!genus || !b.genera.includes(genus))) continue;
    if (b.roles && !b.roles.includes(role)) continue;
    if (!has(t.light, b.light) || !has(t.water, b.water)) continue;
    if (b.maxHeightInches !== undefined)
      if (t.heightM === undefined || t.heightM > b.maxHeightInches * 0.0254 + 1e-9) continue;
    if (b.salt && !(t.salt && b.salt.includes(t.salt))) continue;
    score += b.score;
    ids.push(b.id);
    const src = [...new Set(Object.values(t.from))].join('+');
    reasons.push(
      `fills a gap: ${b.id} (+${b.score}; ${b.genera ? `WCVP ${genus}` : `${src || 'no'} traits`})`,
    );
  }
  return { score, ids, reasons };
}

/** Roles worth a USDA lookup: those some boost could reward (all non-tree if unrestricted). */
function lookupRoles(boosts: WeeklyBoost[]): Set<GardenRole> {
  const all: GardenRole[] = ['shrub', 'sedge', 'grass', 'fern', 'forb'];
  const out = new Set<GardenRole>();
  for (const b of boosts) {
    if (!b.light && !b.water && !b.maxHeightInches && !b.salt) continue;
    for (const r of (b.roles as GardenRole[] | undefined) ?? all) out.add(r);
  }
  out.delete('other');
  return out;
}

/**
 * Which candidates get a USDA PLANTS lookup this week: those with a dossier first (the weekly
 * batch can only build those), then by score; only roles a boost could reward; only names
 * with a USDA symbol. Pool must already be in ranking order.
 */
export function usdaLookupOrder(pool: Candidate[], boosts: WeeklyBoost[], n: number): Candidate[] {
  if (!boosts.length || n <= 0) return [];
  const roles = lookupRoles(boosts);
  const ok = pool.filter((c) => c.usda.symbol && roles.has(c.role));
  return [...ok.filter((c) => c.dossier), ...ok.filter((c) => !c.dossier)].slice(0, n);
}

/**
 * Voucher-check slice: up to `gapSlots` boosted candidates first (by rank), then a
 * role-balanced fill (the best few of each role) so facets aren't all spent on one group.
 */
export function enrichOrder(pool: Candidate[], enrich: number, gapSlots: number): Candidate[] {
  const out: Candidate[] = pool.filter((c) => c.gaps?.length).slice(0, Math.min(gapSlots, enrich));
  const byRole = new Map<GardenRole, Candidate[]>();
  for (const c of pool)
    if (!out.includes(c)) byRole.set(c.role, [...(byRole.get(c.role) ?? []), c]);
  const roles = [...byRole.keys()].filter((r) => r !== 'other');
  for (let i = 0; out.length < enrich && roles.some((r) => (byRole.get(r)?.length ?? 0) > i); i++) {
    for (const r of roles) {
      const c = byRole.get(r)?.[i];
      if (c && out.length < enrich) out.push(c);
    }
  }
  return out;
}

export interface CandidateFile {
  schema: 'fstg.data-loop.candidates';
  version: 1;
  date: string;
  note: string;
  pool: { michiganNativeAccepted: number; notInPack: number; enriched: number };
  rolesInPack: Record<string, number>;
  selected: Candidate[];
  holds: string[];
  /** Boosted (gap-filling) candidates with no garden dossier yet: next dossier research batch. */
  gapDossiersWanted?: { name: string; gaps: string[]; role: GardenRole }[];
  /** How the priorities.yaml weekly boosts were applied this run. */
  steering?: { boosts: string[]; usdaLookups: number; boosted: number; gapEnrichSlots: number };
}

/** Role weights: the scarcer a role is in the pack relative to target mix, the higher. */
const ROLE_TARGET: Record<GardenRole, number> = {
  tree: 0.12,
  shrub: 0.18,
  sedge: 0.1,
  grass: 0.08,
  fern: 0.07,
  forb: 0.42,
  vine: 0.03,
  other: 0,
};

export function packRole(sp: PackSpecies): GardenRole {
  const kind = (sp.form as { kind?: string } | undefined)?.kind ?? '';
  const name = sp.scientificName;
  if (/^Carex|^Juncus|^Scirpus|^Eleocharis/.test(name)) return 'sedge';
  if (/fern/i.test(kind)) return 'fern';
  if (/grass/i.test(kind)) return 'grass';
  if (/tree/i.test(kind)) return 'tree';
  if (/shrub/i.test(kind)) return 'shrub';
  if (/vine/i.test(kind)) return 'vine';
  return 'forb';
}

/**
 * Build the statewide candidate list. Seeds: WCVP Michigan-native accepted
 * species not already in the pack, joined to USDA PLANTS. The top `enrich`
 * by role-gap score get cleared-voucher facets (GBIF) to see which band they
 * are documented in. At least one in three selected slots go to candidates
 * with UP or northern-LP vouchers. Output only; nothing is added to the pack.
 */
export async function buildCandidates(args: {
  date: string;
  pack: PackSpecies[];
  wcvp: WcvpIndex;
  usda: UsdaList;
  ledger: RightsLedger;
  client: PoliteClient;
  countyNames: Map<string, string>;
  select?: number;
  enrich?: number;
  /** Editorial garden picks + deprioritised groups (default tools/data/garden-picks.json). */
  picks?: GardenPicksFile;
  /** Garden dossiers (regions/<pack>/dossiers/); used for gap traits and dossier-first order. */
  dossiers?: DossierSet | null;
  /** Steering (default tools/data/priorities.yaml). */
  priorities?: Priorities;
  /** Test hook: USDA ranking traits for a symbol (default: PLANTS profile + characteristics). */
  usdaTraits?: (symbol: string) => Promise<GapTraits | null>;
}): Promise<CandidateFile> {
  const select = args.select ?? 30;
  const enrich = args.enrich ?? 20;
  const picks = args.picks ?? loadGardenPicks();
  const steer = (args.priorities ?? loadPriorities()).weekly;
  const usdaTraits =
    args.usdaTraits ??
    (async (symbol: string) => {
      const p = await fetchUsdaProfile(args.client, symbol);
      if (!p.hasCharacteristics) return null;
      return usdaGapTraits((await fetchUsdaCharacteristics(args.client, p.plantId)).raw);
    });
  const inPack = new Set(args.pack.map((s) => s.scientificName));
  const rolesInPack: Record<string, number> = {};
  for (const s of args.pack) rolesInPack[packRole(s)] = (rolesInPack[packRole(s)] ?? 0) + 1;
  const total = args.pack.length || 1;
  const gap = (r: GardenRole) => Math.max(0, ROLE_TARGET[r] - (rolesInPack[r] ?? 0) / total);

  const pool: Candidate[] = [];
  let mi = 0;
  for (const id of args.wcvp.michiganNative) {
    const row = args.wcvp.byId.get(id);
    if (!row || row.status !== 'Accepted' || row.rank !== 'Species') continue;
    if (/×/.test(row.name)) continue;
    mi++;
    if (inPack.has(row.name)) continue;
    const u = joinUsda(
      args.usda,
      row.name,
      (args.wcvp.synonymsOf.get(id) ?? []).map((s) => s.name),
    );
    // A garden pick's role wins over the WCVP life form (e.g. common juniper is a shrub here).
    const role =
      (picks.picks.find((p) => p.name === row.name)?.role as GardenRole | undefined) ??
      gardenRole(row.family, row.lifeform);
    const reasons: string[] = [];
    let score = gap(role) * 100;
    if (gap(role) > 0) reasons.push(`pack is short on ${role} plants`);
    if (u.status === 'exact' || u.status === 'synonym') {
      score += 5;
      reasons.push('USDA PLANTS profile');
    } else reasons.push('no USDA PLANTS join');
    if (role === 'other') score -= 20;
    const g = gardenScore(picks, row.name, row.lifeform);
    score += g.score;
    reasons.push(...g.reasons);
    pool.push({
      name: row.name,
      wcvpId: id,
      family: row.family,
      role,
      usda: { status: u.status, symbol: u.symbol },
      supplierCount: null,
      vouchers: null,
      score,
      reasons,
      dossier: !!args.dossiers?.byName.has(row.name),
    });
  }
  // Deterministic order: score, then a weekly-rotating hash (not the alphabet,
  // which would spend every week's facets on A-names).
  const week = Math.floor(Date.parse(args.date) / (7 * 86_400_000));
  const tie = (n: string) => createHash('sha256').update(`${week}:${n}`).digest('hex');
  const rank = () =>
    pool.sort((a, b) => b.score - a.score || tie(a.name).localeCompare(tie(b.name)));
  rank();
  const holds: string[] = [];
  // Steering (priorities.yaml weekly boosts): rank up candidates that would fill a
  // starter-plan gap. Traits come from cited dossier fields, then a bounded number of USDA
  // PLANTS lookups; they only reorder the queue and are never written to the pack.
  let lookups = 0;
  if (steer.boosts.length) {
    const usda = new Map<string, GapTraits | null>();
    for (const c of usdaLookupOrder(pool, steer.boosts, steer.usdaLookups)) {
      try {
        usda.set(c.name, await usdaTraits(c.usda.symbol!));
        lookups++;
      } catch (err) {
        holds.push(
          `USDA PLANTS lookup for ${c.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
        );
        if (err instanceof SourceStopped) break;
      }
    }
    for (const c of pool) {
      const d = args.dossiers?.byName.get(c.name);
      const t = mergeGapTraits(d ? dossierGapTraits(d) : null, usda.get(c.name));
      const g = gapBoost(c.role, t, steer.boosts, /^([A-Z][a-z-]+)\s+\S/.exec(c.name)?.[1]);
      if (!g.ids.length) continue;
      c.score += g.score;
      c.gaps = g.ids;
      c.reasons.push(...g.reasons);
    }
    rank();
  }
  // Enrich a slice: reserved slots for gap-fillers, then role-balanced so the facets are not
  // all spent on one group.
  const toEnrich = enrichOrder(pool, enrich, steer.gapEnrichSlots);
  for (const c of toEnrich) {
    try {
      const key = await gbifBackboneKey(args.client, c.name);
      if (!key) {
        holds.push(`${c.name}: no exact GBIF backbone match`);
        continue;
      }
      const f = await voucherFacets(args.client, args.ledger, key);
      const byBand: Record<MiRegion, number> = { UP: 0, 'north-LP': 0, 'south-LP': 0 };
      for (const [gid, n] of Object.entries(f.byCounty)) {
        const county = args.countyNames.get(gid);
        if (county) byBand[countyBand(county)] += n;
      }
      c.vouchers = {
        total: f.total,
        managed: f.managed,
        byBand,
        datasets: Object.keys(f.byDataset).length,
      };
      if (f.total > 0) {
        c.score += Math.min(10, Math.log2(1 + f.total) * 2);
        c.reasons.push(`${f.total} cleared Michigan voucher records`);
      } else c.reasons.push('no cleared Michigan vouchers (not proof of absence)');
    } catch (err) {
      holds.push(`${c.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`);
      if (err instanceof SourceStopped) break;
    }
  }
  const enriched = pool.filter((c) => c.vouchers && c.vouchers.total > 0);
  enriched.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const northern = enriched.filter(
    (c) => c.vouchers!.byBand.UP + c.vouchers!.byBand['north-LP'] > 0,
  );
  // Prefer UP-documented plants first inside the reserve.
  northern.sort((a, b) => b.vouchers!.byBand.UP - a.vouchers!.byBand.UP || b.score - a.score);
  const reserve = Math.ceil(select / 3);
  const selected: Candidate[] = [];
  for (const c of northern.slice(0, reserve)) selected.push({ ...c, slot: 'UP/north reserve' });
  for (const c of enriched) {
    if (selected.length >= select) break;
    if (!selected.some((s) => s.name === c.name)) selected.push({ ...c, slot: 'general' });
  }
  if (selected.filter((s) => s.slot === 'UP/north reserve').length < reserve) {
    holds.push(
      `only ${northern.length} candidates with UP/northern vouchers so far; reserve under-filled`,
    );
  }
  return {
    schema: 'fstg.data-loop.candidates',
    version: 1,
    date: args.date,
    note: 'Candidates only. Nothing here is added to species.json. Each needs documented Michigan status (Michigan Flora check by a human), legal and conservation clearance, site guidance and a mature footprint before it can join the pack. Supplier counts are unknown (no permitted supplier feed), so they are neutral, not zero. High C is a specialist review flag, not a bonus.',
    pool: { michiganNativeAccepted: mi, notInPack: pool.length, enriched: toEnrich.length },
    rolesInPack,
    selected,
    holds,
    gapDossiersWanted: pool
      .filter((c) => c.gaps?.length && !c.dossier)
      .slice(0, 15)
      .map((c) => ({ name: c.name, gaps: c.gaps!, role: c.role })),
    steering: {
      boosts: steer.boosts.map((b) => b.id),
      usdaLookups: lookups,
      boosted: pool.filter((c) => c.gaps?.length).length,
      gapEnrichSlots: steer.gapEnrichSlots,
    },
  };
}

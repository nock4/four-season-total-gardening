import { createHash } from 'node:crypto';
import type { PackSpecies } from './claims';
import { gardenScore, loadGardenPicks, type GardenPicksFile } from './garden';
import type { PoliteClient } from './http';
import { SourceStopped } from './http';
import { joinUsda } from './names';
import type { RightsLedger } from './rights';
import { gbifBackboneKey, voucherFacets, type MiRegion } from './sources/occurrence';
import type { UsdaList } from './sources/usda';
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
}): Promise<CandidateFile> {
  const select = args.select ?? 30;
  const enrich = args.enrich ?? 20;
  const picks = args.picks ?? loadGardenPicks();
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
    });
  }
  // Deterministic order: score, then a weekly-rotating hash (not the alphabet,
  // which would spend every week's facets on A-names).
  const week = Math.floor(Date.parse(args.date) / (7 * 86_400_000));
  const tie = (n: string) => createHash('sha256').update(`${week}:${n}`).digest('hex');
  pool.sort((a, b) => b.score - a.score || tie(a.name).localeCompare(tie(b.name)));
  // Enrich a role-balanced slice: take the best few of each role so the facets
  // are not all spent on one group.
  const holds: string[] = [];
  const byRole = new Map<GardenRole, Candidate[]>();
  for (const c of pool) byRole.set(c.role, [...(byRole.get(c.role) ?? []), c]);
  const toEnrich: Candidate[] = [];
  const roles = [...byRole.keys()].filter((r) => r !== 'other');
  for (
    let i = 0;
    toEnrich.length < enrich && roles.some((r) => (byRole.get(r)?.length ?? 0) > i);
    i++
  ) {
    for (const r of roles) {
      const c = byRole.get(r)?.[i];
      if (c && toEnrich.length < enrich) toEnrich.push(c);
    }
  }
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
  };
}

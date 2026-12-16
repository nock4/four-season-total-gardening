/**
 * Build complete new-species records from cleared sources, as proposals only.
 * The pack changes only through `data:apply` (same path as trait proposals).
 *
 * Sources per record: names, ids and Michigan nativity from WCVP (nativity is
 * re-read by a second, raw reader and source-matched again at apply time);
 * site traits from USDA PLANTS characteristics; wetland rating from NWPL; MI
 * rank from NatureServe; county distribution from cleared herbarium voucher
 * facets (per dataset, counts only). Everything else is an explicit estimate.
 */
import type { Species } from '../../../packages/schemas/src/index';
import { Species as SpeciesSchema, check } from '../../../packages/schemas/src/index';
import type { SpeciesProposalFile, SpeciesProposalItem } from './apply';
import { draftClaims, finalizeClaims, type PackSpecies, type SourceMeta } from './claims';
import {
  DEFAULT_BLOOM,
  PICK_HEIGHT,
  SPREAD,
  cautionsFor,
  grownForFlowers,
  lightFromHabit,
  lightFromShade,
  uniqueSynonyms,
  waterFromWetland,
  yearThree,
  type GardenPick,
  type GardenPicksFile,
} from './garden';
import { claimId, type EvidenceClaim } from './evidence';
import type { PoliteClient } from './http';
import { SourceStopped } from './http';
import { joinName } from './names';
import { countyBand, type Candidate, type GardenRole } from './queue';
import { checkRights, type RightsLedger } from './rights';
import { natureServeRanks } from './sources/natureserve';
import type { NwplTable } from './sources/nwpl';
import { countyFacetForDataset, gbifBackboneKey } from './sources/occurrence';
import { fetchUsdaCharacteristics, fetchUsdaProfile, type UsdaList } from './sources/usda';
import { wcvpMichiganStatus, type WcvpIndex } from './sources/wcvp';
import { createHash } from 'node:crypto';

const VOUCHER_DATASETS = ['gbif-cmu-herbarium', 'gbif-nybg-herbarium', 'gbif-prairie-fen'];

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Normalise GADM county names to the manifest's spelling. */
export function normCounty(n: string): string | null {
  if (/^Lake (Hurron|Huron|Michigan|St\. Clair|Superior)$/.test(n)) return null;
  return n.replace(/^Saint /, 'St. ');
}

const KIND: Record<GardenRole, Species['form']['kind']> = {
  tree: 'tree',
  shrub: 'shrub',
  grass: 'grass',
  sedge: 'sedge',
  fern: 'fern',
  forb: 'flower',
  vine: 'vine',
  other: 'flower',
};

const DEFAULT_HEIGHT: Record<string, number> = {
  tree: 12,
  shrub: 2,
  grass: 0.9,
  sedge: 0.6,
  fern: 0.6,
  flower: 0.8,
  vine: 4,
};
const SPREAD_RATIO: Record<string, number> = {
  tree: 0.6,
  shrub: 1,
  grass: 0.6,
  sedge: 0.8,
  fern: 0.8,
  flower: 0.6,
  vine: 0.4,
};

export interface PresetChoice {
  preset: string;
  presetId?: number;
  presetScientificName?: string;
  summerColour: string;
  from: string;
}

/** Nearest existing TreeGen preset by kind (vines borrow shrubs) and height (log ratio). */
export function nearestPreset(
  pack: PackSpecies[],
  kind: string,
  height: number,
): PresetChoice | null {
  const want =
    kind === 'vine' ? ['vine', 'shrub'] : kind === 'flower' ? ['flower', 'bulb'] : [kind];
  const pool = pack
    .map((s) => s as unknown as Species)
    .filter((s) => s.render.treegenPreset && want.includes(s.form.kind));
  const all = pool.length
    ? pool
    : pack.map((s) => s as unknown as Species).filter((s) => s.render.treegenPreset);
  let best: Species | null = null;
  let bestD = Infinity;
  for (const s of all) {
    const d = Math.abs(Math.log(Math.max(0.05, s.size.maxHeight) / Math.max(0.05, height)));
    if (d < bestD || (d === bestD && best && s.id < best.id)) {
      best = s;
      bestD = d;
    }
  }
  if (!best) return null;
  return {
    preset: best.render.treegenPreset!,
    ...(best.render.treegenPresetId !== undefined ? { presetId: best.render.treegenPresetId } : {}),
    presetScientificName: best.render.presetScientificName ?? best.scientificName,
    summerColour: best.render.summerColour,
    from: best.id,
  };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface BuildInputs {
  candidate: Candidate;
  pack: PackSpecies[];
  date: string;
  commonName: string;
  wcvp: { id: string; name: string; ipni: string; family: string; synonyms: string[] };
  claims: EvidenceClaim[];
  usdaSymbol?: string;
  counties: string[];
  voucherTotal: number;
  /** Editorial garden pick (growth class, bloom window, wildlife tags, nursery yes/no). */
  pick?: GardenPick;
  nurseryLists?: GardenPicksFile['nurseryLists'];
}

/** NWPL ratings from the wetland claim, pending or held (a split gives two). */
function wetlandRatings(claims: EvidenceClaim[]): string[] {
  const c = claims.find((x) => x.field === 'water.wetlandIndicator' && x.verifier.agree);
  if (!c) return [];
  const v = c.normalizedValue;
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object')
    return Object.values(v as Record<string, unknown>).filter(
      (x): x is string => typeof x === 'string',
    );
  return [];
}

/** Assemble a schema-valid record from pending claims; every unsourced leaf is flagged. */
export function buildRecord(inp: BuildInputs): {
  record: Species;
  leafClaims: Record<string, string>;
  mapped: Record<string, string>;
  estimates: string[];
  supporting: string[];
} {
  const ok = (field: string) =>
    inp.claims.find((c) => c.field === field && c.state === 'pending') ?? null;
  const leafClaims: Record<string, string> = {};
  const mapped: Record<string, string> = {};
  const estimated = new Set<string>();
  const use = (leaf: string, c: EvidenceClaim, note?: string) => {
    leafClaims[leaf] = c.claimId;
    if (note) mapped[leaf] = note;
  };
  const kind = KIND[inp.candidate.role];
  const unit: Species['form']['unit'] =
    kind === 'tree' ? 'tree' : kind === 'shrub' ? 'shrub' : 'plug';

  // Size
  // A vine's USDA height is its sprawl when unsupported (Virginia creeper "1 ft"), not how high
  // it climbs, so vines keep the claim as evidence only and use the climbing estimate.
  const hC = kind === 'vine' ? null : ok('size.matureHeight');
  const height = hC
    ? Number(hC.normalizedValue)
    : (PICK_HEIGHT[inp.wcvp.name] ?? DEFAULT_HEIGHT[kind]!);
  if (hC) {
    use('size.height', hC, 'USDA wild mature height used as garden height');
    use('size.maxHeight', hC, 'USDA wild mature height');
  }
  const spread = r3(Math.max(0.3, height * SPREAD_RATIO[kind]!));
  // Matrix plants (grasses, sedges) are set close so they knit together: 30-45 cm.
  const spacing = r3(
    kind === 'tree'
      ? Math.max(3, spread)
      : kind === 'grass' || kind === 'sedge'
        ? Math.min(0.45, Math.max(0.3, spread * 0.6))
        : Math.max(0.3, Math.min(spread, 3)),
  );
  estimated.add('size.spread').add('size.spacing');
  // Year three from planting: from the growth class (editorial pick), never a shared default.
  const y3 = yearThree(kind, height, spread, inp.pick?.growth);

  // Light: a sourced shade tolerance drives the levels; otherwise a habit default.
  const shC = ok('light.shadeTolerance');
  const shade = shC ? String(shC.normalizedValue) : null;
  const lvl = shade
    ? /^(low|intolerant)/.test(shade)
      ? 'low'
      : /^(high|tolerant)/.test(shade)
        ? 'high'
        : 'medium'
    : null;
  if (shC && lvl)
    use(
      'light.shadeTolerance',
      shC,
      lvl !== shade ? `source "${shade}" read as ${lvl}` : undefined,
    );
  const lt = lvl ? lightFromShade(lvl) : lightFromHabit(kind);
  const levels = lt.levels;
  const minSun = lt.minSunHours;
  if (lvl) {
    mapped['light.levels'] = `derived from the sourced shade tolerance (${lvl})`;
    mapped['light.minSunHours'] = `derived from the sourced shade tolerance (${lvl})`;
  }
  estimated.add('light.levels').add('light.minSunHours');

  // Water: NWPL rating drives levels, drainage and flood (a split rating uses both).
  const wC = ok('water.wetlandIndicator');
  const wet = typeof wC?.normalizedValue === 'string' ? (wC.normalizedValue as string) : null;
  if (wC && wet) use('water.wetlandIndicator', wC);
  const ratings = wetlandRatings(inp.claims);
  const wf = waterFromWetland(ratings);
  if (wf) {
    const how = `derived from NWPL ${ratings.join(' / ')}`;
    mapped['water.levels'] = how;
    mapped['water.flood'] = how;
    mapped['soil.drainage'] = how;
  }
  estimated.add('water.levels').add('water.flood');
  const dC = ok('water.drought');
  const drought =
    dC && ['low', 'medium', 'high'].includes(String(dC.normalizedValue))
      ? (String(dC.normalizedValue) as Species['water']['drought'])
      : null;
  if (dC && drought) use('water.drought', dC);
  else estimated.add('water.drought');
  let wLevels: Species['water']['levels'] =
    wf?.levels ?? (kind === 'fern' ? ['medium', 'wet'] : ['dry', 'medium']);
  // A sourced low drought tolerance rules out "dry" (estimates never contradict sources).
  if (drought === 'low' && wLevels.length > 1) wLevels = wLevels.filter((l) => l !== 'dry');
  const flood: Species['water']['flood'] = wf?.flood ?? 'low';

  // Soil
  const phC = ok('soil.ph');
  const ph =
    phC && Array.isArray(phC.normalizedValue) ? (phC.normalizedValue as [number, number]) : null;
  if (phC && ph) use('soil.ph', phC);
  const saC = ok('soil.salt');
  let salt: Species['soil']['salt'] = null;
  if (saC) {
    const v = String(saC.normalizedValue);
    salt = (
      ['low', 'medium', 'high'].includes(v) ? v : v === 'none' ? 'low' : null
    ) as Species['soil']['salt'];
    if (salt)
      use(
        'soil.salt',
        saC,
        v === 'none'
          ? 'source says "None"; pack scale low/medium/high has no none, so low'
          : undefined,
      );
  }
  const tcC = ok('soil.textureClasses');
  const classes =
    tcC && Array.isArray(tcC.normalizedValue)
      ? (tcC.normalizedValue as ('coarse' | 'medium' | 'fine')[])
      : null;
  if (tcC && classes?.length) use('soil.textureClasses', tcC);
  const textures: Species['soil']['textures'] = classes?.length
    ? classes.map((c) => (c === 'coarse' ? 'sand' : c === 'medium' ? 'loam' : 'clay'))
    : ['loam'];
  estimated.add('soil.textures').add('soil.drainage');
  const drainage: Species['soil']['drainage'] = wf?.drainage ?? ['well', 'moderate'];

  // Bloom: never promoted from USDA season words (they read a month early and too narrow).
  // Wind-pollinated groups and ferns are "not grown for flowers"; others get the pick's window
  // or a broad habit default, always as an estimate.
  const showy = grownForFlowers(inp.wcvp.family, inp.wcvp.name, kind);
  const months = !showy
    ? []
    : inp.pick?.bloomMonths.length
      ? inp.pick.bloomMonths
      : (DEFAULT_BLOOM[kind] ?? []);
  // Vines have no TreeGen preset yet: use a low shrub as an explicit placeholder.
  const preset = nearestPreset(inp.pack, kind, kind === 'vine' ? Math.min(height, 1.2) : height);
  const presetIsVine =
    preset &&
    (inp.pack.find((s) => s.id === preset.from) as unknown as Species | undefined)?.form.kind ===
      'vine';
  const groupSrc = (leaves: string[]) => {
    const c = leaves.map((l) => leafClaims[l]).find(Boolean);
    return c ? inp.claims.find((x) => x.claimId === c)!.source : 'estimate';
  };

  // Conservation
  const rC = ok('conservation.miStateRank');
  if (rC) use('conservation.miStateRank', rC);

  const native = inp.claims.find((c) => c.field === 'distribution.tdwgL3')!;
  const vouchers = inp.claims.filter(
    (c) => c.field === 'distribution.countyVoucherCount' && c.state === 'pending',
  );
  if (vouchers.length)
    use(
      'distribution.counties',
      vouchers[0]!,
      vouchers.length > 1
        ? `union of ${vouchers.length} cleared voucher datasets: ${vouchers.map((v) => v.source).join(', ')}`
        : undefined,
    );
  const bands = new Set(inp.counties.map(countyBand));
  const evergreen =
    /^(Pinaceae|Cupressaceae|Taxaceae)$/.test(inp.wcvp.family) &&
    inp.wcvp.name.split(' ')[0] !== 'Larix';
  const wl = new Set(inp.pick?.wildlife ?? []);
  const listedOn = (inp.nurseryLists ?? []).filter((l) => inp.pick?.nursery[l.id] === true);
  const cautions = cautionsFor(inp.wcvp.name);

  const record: Species = {
    schema: 'fstg.species',
    version: 1,
    id: slug(inp.commonName),
    scientificName: inp.wcvp.name,
    commonName: inp.commonName,
    synonyms: inp.wcvp.synonyms,
    ids: {
      ...(inp.wcvp.ipni
        ? {
            ipni: `urn:lsid:ipni.org:names:${inp.wcvp.ipni}`,
            powoUrl: `https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${inp.wcvp.ipni}`,
          }
        : {}),
      ...(inp.usdaSymbol ? { usda: inp.usdaSymbol } : {}),
    },
    nativity: {
      status: 'region-native',
      regionNative: true,
      label: 'Michigan native',
      evidence: [
        {
          source: 'wcvp',
          claim:
            'WCVP lists this species as native to Michigan (TDWG area MIC), re-read by two readers.',
          ref: `plant_name_id ${inp.wcvp.id}`,
          ...(inp.wcvp.ipni
            ? { url: `https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${inp.wcvp.ipni}` }
            : {}),
          accessed: inp.date,
        },
        {
          source: 'gbif-vouchers',
          claim: `${inp.voucherTotal} reusable Michigan herbarium vouchers; documented in ${inp.counties.length} counties by georeferenced ones (counts only, not a range map).`,
          url: 'https://www.gbif.org/occurrence/search?state_province=Michigan&basis_of_record=PRESERVED_SPECIMEN',
          accessed: inp.date,
        },
      ],
    },
    form: {
      kind,
      role:
        kind === 'grass' || kind === 'sedge'
          ? 'matrix'
          : kind === 'flower' || kind === 'fern'
            ? 'drift'
            : kind === 'vine'
              ? 'climber'
              : kind,
      unit,
      evergreen,
      src: 'estimate',
    },
    size: {
      height: r3(height),
      spread,
      maxHeight: r3(height),
      // Unknown growth: year 3 shows the planting size and says so (yr3Note).
      heightYr3: y3 ? y3.heightYr3 : r3(Math.min(height, kind === 'tree' ? 1.5 : 0.5)),
      spreadYr3: y3 ? y3.spreadYr3 : r3(Math.min(spread, kind === 'tree' ? 0.6 : 0.4)),
      spacing,
      src: hC ? hC.source : 'estimate',
      yr3Src: 'estimate',
      yr3Note: y3 ? y3.note : 'growth rate not known yet: planting size shown, not a forecast',
    },
    light: {
      levels,
      minSunHours: minSun,
      ...(lvl && shC ? { shadeTolerance: lvl as Species['water']['drought'] } : {}),
      src: groupSrc(['light.shadeTolerance']),
    },
    water: {
      levels: wLevels,
      drought: drought ?? (wet === 'OBL' ? 'low' : 'medium'),
      flood,
      ...(wet && wC ? { wetlandIndicator: wet as 'OBL' } : {}),
      src: groupSrc(['water.drought', 'water.wetlandIndicator']),
    },
    soil: {
      textures,
      drainage,
      ph: ph ? [ph[0], ph[1]] : null,
      salt,
      ...(classes?.length && tcC ? { textureClasses: classes } : {}),
      src: groupSrc(['soil.ph', 'soil.salt', 'soil.textureClasses']),
    },
    bloom: {
      months,
      colour: preset?.summerColour ?? '#8fa86b',
      src: 'estimate',
    },
    appearance: {
      winterColour: evergreen ? '#3f5a3a' : '#8a7a62',
      winterInterest: 'Not checked yet.',
      src: 'estimate',
    },
    wildlife: {
      pollinators: wl.has('nectar')
        ? 'high'
        : showy && (kind === 'flower' || kind === 'shrub')
          ? 'medium'
          : 'low',
      birds:
        wl.has('bird-fruit') || wl.has('bird-food')
          ? 'high'
          : kind === 'tree' || kind === 'shrub'
            ? 'medium'
            : 'low',
      hostPlant: wl.has('host'),
      note: inp.pick?.wildlife.length
        ? `Editorial estimate: ${inp.pick.wildlife.join(', ')}. Not yet checked against a published source (LepTot genus totals are held).`
        : 'Not checked yet (LepTot genus totals are held).',
      src: 'estimate',
    },
    deer: {
      resistance: kind === 'grass' || kind === 'sedge' || kind === 'fern' ? 'high' : 'medium',
      src: 'estimate',
    },
    spreadHabit: {
      aggressiveness: SPREAD[inp.wcvp.name]?.aggressiveness ?? (kind === 'vine' ? 'medium' : 'low'),
      mode: SPREAD[inp.wcvp.name]?.mode ?? (kind === 'vine' ? 'self-seed' : 'clump'),
      src: 'estimate',
    },
    edible: {
      edible: false,
      note: 'Not checked. Do not eat on the basis of this record.',
      src: 'estimate',
    },
    toxic: { toxic: null, note: 'Not checked yet.', src: 'estimate' },
    cost: {
      low: unit === 'tree' ? 60 : unit === 'shrub' ? 25 : 4,
      high: unit === 'tree' ? 150 : unit === 'shrub' ? 45 : 8,
      currency: 'USD',
      per: unit,
      src: 'estimate',
    },
    estimated: [],
    render: {
      ...(preset
        ? {
            treegenPreset: preset.preset,
            ...(preset.presetId !== undefined ? { treegenPresetId: preset.presetId } : {}),
            presetScientificName: preset.presetScientificName,
          }
        : {}),
      proxy: true,
      proxyNote:
        kind === 'vine' && !presetIsVine
          ? `no vine preset yet: ${inp.wcvp.name} is drawn as a low shrub placeholder${preset ? ` (from ${preset.from})` : ''} and will not climb in 3D`
          : preset
            ? `proxy for ${inp.wcvp.name}: nearest existing preset by habit and height (from ${preset.from})`
            : `no preset yet for ${inp.wcvp.name}`,
      summerColour: preset?.summerColour ?? '#6f8f4e',
    },
    seasons: [],
    review: 'unreviewed',
    ...(rC ? { conservation: { miStateRank: String(rC.normalizedValue), src: rC.source } } : {}),
    distribution: {
      counties: [...inp.counties].sort(),
      peninsulas: {
        up: bands.has('UP'),
        northernLP: bands.has('north-LP'),
        southernLP: bands.has('south-LP'),
      },
      src: 'gbif-vouchers',
      note: 'Documented in these counties by georeferenced specimens in the herbaria we may reuse (CMU, NYBG, Prairie Fen via GBIF), under the accepted name and its synonyms. Most Michigan specimens are in herbaria we cannot reuse yet, so this list is short: it is not a range map, and a county not listed is not proof of absence.',
    },
    availability: listedOn.length
      ? {
          nursery: 'listed',
          note: `On a Michigan native nursery list: ${listedOn.map((l) => `${l.title}, checked ${l.checked} (${l.url})`).join('; ')}. Yes/no only; check stock before buying.`,
        }
      : { nursery: 'unknown', note: 'Not on the nursery lists checked so far.' },
    ...(cautions.length ? { cautions } : {}),
  };
  // Groups that are not wholly estimates list their estimated leaves explicitly.
  for (const g of ['size', 'light', 'water', 'soil'] as const)
    if ((record[g] as { src: string }).src === 'estimate')
      for (const e of [...estimated]) if (e.startsWith(`${g}.`)) estimated.delete(e);
  record.estimated = [...estimated, 'seasons'].sort();
  const estimates = [
    ...record.estimated,
    ...(
      [
        'form',
        'bloom',
        'appearance',
        'wildlife',
        'deer',
        'spreadHabit',
        'edible',
        'toxic',
        'cost',
      ] as const
    ).map((g) => `${g} (whole group)`),
    ...(['size', 'light', 'water', 'soil'] as const)
      .filter((g) => (record[g] as { src: string }).src === 'estimate')
      .map((g) => `${g} (whole group)`),
  ];
  return {
    record,
    leafClaims,
    mapped,
    estimates,
    supporting: [native.claimId, ...vouchers.map((v) => v.claimId)],
  };
}

function sha(s: string | Buffer) {
  return createHash('sha256').update(s).digest('hex');
}

/** Nativity claim from WCVP: reader A = index membership, reader B = raw distribution scan. */
export function nativityClaim(args: {
  speciesId: string;
  wcvpId: string;
  name: string;
  ledger: RightsLedger;
  index: WcvpIndex;
  zip: Buffer;
  meta: SourceMeta;
}): EvidenceClaim {
  const a = args.index.michiganNative.has(args.wcvpId) ? 'native' : 'not-native';
  const b = wcvpMichiganStatus(args.zip, args.wcvpId);
  const d = args.ledger.datasets.find((x) => x.id === 'wcvp')!;
  const agree = a === b;
  return {
    claimId: claimId({
      speciesId: args.speciesId,
      field: 'distribution.tdwgL3',
      source: 'wcvp',
      release: args.meta.release,
      normalizedValue: a,
    }),
    taxon: args.name,
    conceptId: `wcvp:${args.wcvpId}`,
    field: 'distribution.tdwgL3',
    source: 'wcvp',
    sourceTitle: d.title,
    release: args.meta.release,
    url: args.meta.url,
    recordId: `plant_name_id=${args.wcvpId};area_code_l3=MIC`,
    accessed: args.meta.accessed,
    license: d.license,
    licenseUrl: d.licenseUrl,
    contentSha256: args.meta.sha256,
    quotedValue: { area_code_l3: 'MIC', status: b },
    normalizedValue: a,
    unit: null,
    scope: 'Michigan (TDWG level-3 area MIC) native status in WCVP',
    method:
      'A: indexed distribution rows (introduced=0, not extinct/doubtful); B: raw scan of the distribution file',
    packValue: null,
    packProvenance: 'unknown',
    related: null,
    verifier: {
      extractorA: 'wcvp-index@1',
      extractorB: 'wcvp-rawscan@1',
      agree,
      valueA: a,
      valueB: b,
    },
    conflicts: [],
    holdReasons: [
      ...(agree ? [] : ['blind second extractor disagrees']),
      ...(a !== 'native' ? ['WCVP does not record this species as native to Michigan'] : []),
    ],
    state: agree && a === 'native' ? 'pending' : 'held',
    confidence: null,
    review: null,
  };
}

export interface AddSpeciesDeps {
  client: PoliteClient;
  ledger: RightsLedger;
  wcvp: WcvpIndex;
  wcvpZip: Buffer;
  wcvpMeta: SourceMeta;
  usda: UsdaList;
  nwpl?: { table: NwplTable; meta: SourceMeta };
  countyNames: Map<string, string>;
  /** Editorial garden picks (growth, bloom window, wildlife tags, nursery yes/no). */
  picks?: GardenPicksFile;
}

/** Build proposals for the first `limit` candidates not already in the pack. */
export async function buildSpeciesProposals(args: {
  date: string;
  pack: PackSpecies[];
  packId: string;
  candidates: Candidate[];
  limit: number;
  deps: AddSpeciesDeps;
}): Promise<SpeciesProposalFile> {
  const { deps, date } = args;
  const inPack = new Set(args.pack.map((s) => s.scientificName));
  const ids = new Set(args.pack.map((s) => s.id));
  const items: SpeciesProposalItem[] = [];
  const failures: string[] = [];
  const picks = deps.picks;
  // Synonyms must be unique across the pack, this batch and WCVP accepted names (no homonyms).
  const accepted = new Set<string>();
  for (const r of deps.wcvp.byId.values()) if (r.status === 'Accepted') accepted.add(r.name);
  const synOf = (c: Candidate) =>
    (deps.wcvp.synonymsOf.get(c.wcvpId) ?? [])
      .map((s) => s.name)
      .filter((n, i, a) => !/×/.test(n) && n !== c.name && a.indexOf(n) === i);
  const synCheck = uniqueSynonyms(
    args.candidates.map((c) => ({ id: c.name, scientificName: c.name, synonyms: synOf(c) })),
    args.pack as unknown as { id: string; scientificName: string; synonyms?: string[] }[],
    accepted,
  );
  for (const cand of args.candidates) {
    if (items.length >= args.limit) break;
    if (inPack.has(cand.name)) continue;
    const holds: string[] = [];
    const row = deps.wcvp.byId.get(cand.wcvpId);
    if (!row || row.status !== 'Accepted' || row.name !== cand.name) {
      failures.push(
        `${cand.name}: WCVP id ${cand.wcvpId} is not the accepted row any more; skipped`,
      );
      continue;
    }
    const join = joinName(deps.wcvp, deps.usda, cand.name, []);
    if (join.wcvp.status === 'ambiguous')
      holds.push(`name quarantined: ${join.quarantine.join('; ')}`);
    const usdaOk = join.status !== 'ambiguous' && join.usda.symbol;
    // Common name from USDA's accepted row only when the concepts agree (a mismatched
    // concept can carry another plant's name, e.g. Sitka alder for green alder).
    const accRow = usdaOk
      ? deps.usda.rows.find((r) => r.symbol === join.usda.symbol && r.synonymSymbol === '')
      : undefined;
    const common = (accRow?.commonName || cand.name).replace(/\b\w/, (c) => c.toUpperCase());
    let id = slug(common);
    if (ids.has(id)) id = slug(cand.name);
    const sp: PackSpecies = { id, scientificName: cand.name };
    const ctx: Parameters<typeof draftClaims>[0] = {
      sp,
      taxon: cand.name,
      conceptId: `wcvp:${cand.wcvpId}`,
      ledger: deps.ledger,
    };
    if (usdaOk) {
      try {
        const prof = await fetchUsdaProfile(deps.client, join.usda.symbol!);
        if (prof.acceptedSymbol === join.usda.symbol && prof.hasCharacteristics) {
          const ch = await fetchUsdaCharacteristics(deps.client, prof.plantId);
          ctx.usda = {
            symbol: prof.symbol,
            plantId: prof.plantId,
            raw: ch.raw,
            meta: {
              release: `PLANTS API ${ch.snap.fetchedAt.slice(0, 10)}`,
              sha256: ch.snap.sha256,
              accessed: date,
              url: `https://plants.usda.gov/plant-profile/${prof.symbol}/characteristics`,
            },
          };
        } else if (!prof.hasCharacteristics)
          holds.push('USDA has no characteristics for this plant (traits stay estimates)');
      } catch (err) {
        failures.push(
          `USDA ${cand.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
        );
      }
    } else holds.push(`no usable USDA join (${join.usda.status})`);
    if (deps.nwpl) ctx.nwpl = { table: deps.nwpl.table, meta: deps.nwpl.meta, name: cand.name };
    try {
      const ranks = await natureServeRanks(deps.client, cand.name);
      ctx.natureserve = {
        ranks,
        meta: {
          release: 'Explorer API',
          sha256: sha(ranks.raw ?? ''),
          accessed: date,
          url: ranks.url ?? '',
        },
      };
    } catch (err) {
      failures.push(
        `NatureServe ${cand.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
      );
    }
    const fin = finalizeClaims(ctx, draftClaims(ctx), { maxClaims: 20 });
    const claims = [...fin.claims];
    for (const h of fin.rightsHolds) holds.push(`rights: ${h}`);
    const nat = nativityClaim({
      speciesId: id,
      wcvpId: cand.wcvpId,
      name: cand.name,
      ledger: deps.ledger,
      index: deps.wcvp,
      zip: deps.wcvpZip,
      meta: deps.wcvpMeta,
    });
    claims.push(nat);
    // Vouchers: one facet request per cleared dataset (rights checked per dataset).
    const counties = new Set<string>();
    let total = 0;
    const syn = synCheck.get(cand.name) ?? { kept: [], quarantined: [] };
    for (const q of syn.quarantined) holds.push(`synonym quarantined: ${q.name} (${q.why})`);
    try {
      const main = await gbifBackboneKey(deps.client, cand.name);
      // Vouchers filed under the accepted name or any unique synonym (incl. infraspecific).
      const keys = main ? [main] : [];
      if (main)
        for (const n of syn.kept.slice(0, 5)) {
          const k = await gbifBackboneKey(deps.client, n);
          if (k && !keys.includes(k)) keys.push(k);
        }
      const key = keys.length ? keys : null;
      if (!key) holds.push('no exact GBIF backbone match (no voucher evidence)');
      else
        for (const ds of VOUCHER_DATASETS) {
          const r = checkRights(deps.ledger, ds, 'distribution.countyVoucherCount', 'api-facet');
          if (!r.allowed || !r.dataset) {
            holds.push(`rights: ${ds}: ${r.reason}`);
            continue;
          }
          const f = await countyFacetForDataset(deps.client, deps.ledger, key, ds);
          if (!f.total) continue;
          const named: Record<string, number> = {};
          for (const [gid, n] of Object.entries(f.byCountyA) as [string, number][]) {
            const nm = deps.countyNames.get(gid);
            const c = nm ? normCounty(nm) : null;
            if (c) named[c] = (named[c] ?? 0) + n;
          }
          const namedB: Record<string, number> = {};
          for (const [gid, n] of Object.entries(f.byCountyB) as [string, number][]) {
            const nm = deps.countyNames.get(gid);
            const c = nm ? normCounty(nm) : null;
            if (c) namedB[c] = (namedB[c] ?? 0) + n;
          }
          const sorted = Object.fromEntries(
            Object.entries(named).sort(([a], [b]) => a.localeCompare(b)),
          );
          const sortedB = Object.fromEntries(
            Object.entries(namedB).sort(([a], [b]) => a.localeCompare(b)),
          );
          const agree = JSON.stringify(sorted) === JSON.stringify(sortedB);
          for (const c of Object.keys(sorted)) counties.add(c);
          total += f.total;
          claims.push({
            claimId: claimId({
              speciesId: id,
              field: 'distribution.countyVoucherCount',
              source: ds,
              release: `GBIF API ${date}`,
              normalizedValue: sorted,
            }),
            taxon: cand.name,
            conceptId: `wcvp:${cand.wcvpId}`,
            field: 'distribution.countyVoucherCount',
            source: ds,
            sourceTitle: r.dataset.title,
            release: `GBIF API ${date}`,
            url: f.url,
            recordId: `gbifTaxonKey=${key.join('|')};datasetKey=${r.dataset.gbifDatasetKey};facet=gadmLevel2Gid`,
            accessed: date,
            license: r.dataset.license,
            licenseUrl: r.dataset.licenseUrl,
            contentSha256: f.sha256,
            quotedValue: { total: f.total, counties: Object.keys(sorted).length },
            normalizedValue: sorted,
            unit: 'voucher records per county',
            scope:
              'Michigan preserved specimens under the accepted name and its unique WCVP synonyms, with a county facet (georeferenced only); documented-in counts, never coordinates or absence',
            method:
              'A: JSON facet parse; B: raw regex over the response; GADM ids mapped to county names',
            packValue: null,
            packProvenance: 'unknown',
            related: null,
            verifier: {
              extractorA: 'gbif-facet-json@1',
              extractorB: 'gbif-facet-regex@1',
              agree,
              valueA: sorted,
              valueB: sortedB,
            },
            conflicts: [],
            holdReasons: agree ? [] : ['blind second extractor disagrees'],
            state: agree ? 'pending' : 'held',
            confidence: null,
            review: null,
          });
        }
    } catch (err) {
      failures.push(
        `GBIF ${cand.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
      );
      holds.push('voucher facets unavailable this run');
    }
    if (nat.state !== 'pending') holds.push(`nativity: ${nat.holdReasons.join('; ')}`);
    if (!total)
      holds.push('no cleared Michigan vouchers found (needs a person to confirm Michigan status)');
    const synonyms = syn.kept.filter((n) => n.split(' ').length === 2).slice(0, 6);
    const pick = picks?.picks.find((p) => p.name === cand.name);
    const built = buildRecord({
      pick,
      nurseryLists: picks?.nurseryLists,
      candidate: cand,
      pack: args.pack,
      date,
      commonName: common,
      wcvp: { id: cand.wcvpId, name: cand.name, ipni: row.ipni, family: row.family, synonyms },
      claims,
      usdaSymbol: usdaOk ? join.usda.symbol : undefined,
      counties: [...counties],
      voucherTotal: total,
    });
    built.record.id = id;
    const errs = check(SpeciesSchema, built.record);
    if (errs.length) holds.push(`schema: ${errs.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    // Ready needs: nativity pending, vouchers > 0, schema valid. Data gaps (no USDA) do not block.
    const blocking = holds.filter((h) =>
      /^nativity|^no cleared|^schema|^name quarantined|voucher facets unavailable/.test(h),
    );
    ids.add(id);
    items.push({
      speciesId: id,
      scientificName: cand.name,
      candidate: `${cand.name} (${cand.role}, ${cand.slot ?? 'general'})`,
      record: built.record as unknown as PackSpecies,
      leafClaims: built.leafClaims,
      mapped: built.mapped,
      estimates: built.estimates,
      supportingClaims: built.supporting,
      claims,
      holds,
      status: blocking.length ? 'held' : 'ready',
    });
  }
  return {
    schema: 'fstg.data-loop.species-proposals',
    version: 1,
    date,
    pack: args.packId,
    note: 'New species proposals. Nothing is added to species.json until data:apply; held items never apply. Every leaf is sourced (see leafClaims) or listed as an estimate.',
    items,
    sourceFailures: failures,
  };
}

export function speciesProposalsMarkdown(p: SpeciesProposalFile): string {
  const L = [
    `# New species proposals, ${p.date} (${p.pack})`,
    '',
    p.note,
    '',
    `${p.items.length} candidates: ${p.items.filter((i) => i.status === 'ready').length} ready, ${p.items.filter((i) => i.status === 'held').length} held.`,
    '',
    '| Plant | Status | Kind | Height m | Documented in N counties (UP/N-LP/S-LP) | Sourced leaves | Estimates | Holds |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const i of p.items) {
    const r = i.record as unknown as Species;
    const pn = r.distribution?.peninsulas;
    L.push(
      `| ${r.commonName} (*${r.scientificName}*) | ${i.status} | ${r.form.kind} | ${r.size.height} | ${r.distribution?.counties.length ?? 0} (${pn?.up ? 'Y' : '-'}/${pn?.northernLP ? 'Y' : '-'}/${pn?.southernLP ? 'Y' : '-'}) | ${Object.keys(i.leafClaims).length} | ${i.estimates.length} | ${i.holds.join('; ').replace(/\|/g, '/') || 'none'} |`,
    );
  }
  if (p.sourceFailures.length)
    L.push('', '## Source failures', '', ...p.sourceFailures.map((f) => `- ${f}`));
  L.push('');
  return L.join('\n');
}

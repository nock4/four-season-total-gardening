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

const SEASON_MONTHS: Record<string, number[]> = {
  'early spring': [3, 4],
  'mid spring': [4, 5],
  'late spring': [5, 6],
  spring: [4, 5],
  'early summer': [6],
  'mid summer': [7],
  'late summer': [8],
  summer: [6, 7, 8],
  'early fall': [9],
  'mid fall': [10],
  'late fall': [10],
  fall: [9, 10],
};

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
  const hC = ok('size.matureHeight');
  const height = hC ? Number(hC.normalizedValue) : DEFAULT_HEIGHT[kind]!;
  if (hC) {
    use('size.height', hC, 'USDA wild mature height used as garden height');
    use('size.maxHeight', hC, 'USDA wild mature height');
  }
  const spread = r3(Math.max(0.3, height * SPREAD_RATIO[kind]!));
  const spacing = r3(kind === 'tree' ? Math.max(3, spread) : Math.max(0.3, Math.min(spread, 3)));
  estimated.add('size.spread').add('size.spacing');
  // Year three from planting: trees and shrubs are nowhere near mature (capped), perennials are.
  const yr3 = kind === 'tree' ? 0.25 : kind === 'shrub' ? 0.6 : kind === 'vine' ? 0.5 : 1;
  const yr3Cap = kind === 'tree' ? 3 : kind === 'shrub' ? 1.8 : Infinity;

  // Light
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
  const levels: Species['light']['levels'] =
    lvl === 'low' ? ['full'] : lvl === 'high' ? ['part', 'shade'] : ['full', 'part'];
  const minSun = lvl === 'low' ? 6 : lvl === 'high' ? 2 : 4;
  estimated.add('light.levels').add('light.minSunHours');

  // Water
  const wC = ok('water.wetlandIndicator');
  const wet = typeof wC?.normalizedValue === 'string' ? (wC.normalizedValue as string) : null;
  if (wC && wet) use('water.wetlandIndicator', wC);
  const wLevels: Species['water']['levels'] =
    wet === 'OBL'
      ? ['wet']
      : wet === 'FACW'
        ? ['medium', 'wet']
        : wet === 'FAC'
          ? ['medium']
          : wet === 'UPL'
            ? ['dry']
            : ['dry', 'medium'];
  estimated.add('water.levels').add('water.flood');
  const dC = ok('water.drought');
  const drought =
    dC && ['low', 'medium', 'high'].includes(String(dC.normalizedValue))
      ? (String(dC.normalizedValue) as Species['water']['drought'])
      : null;
  if (dC && drought) use('water.drought', dC);
  else estimated.add('water.drought');
  const flood: Species['water']['flood'] =
    wet === 'OBL' || wet === 'FACW' ? 'high' : wet === 'FAC' ? 'medium' : 'low';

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
  const drainage: Species['soil']['drainage'] =
    wet === 'OBL' ? ['poor'] : wet === 'FACW' ? ['moderate', 'poor'] : ['well', 'moderate'];

  // Bloom (season word -> months is our mapping, so months stay an estimate)
  const bC = ok('bloom.season');
  const months = bC ? (SEASON_MONTHS[String(bC.normalizedValue)] ?? []) : [];
  const preset = nearestPreset(inp.pack, kind, height);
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
  const evergreen = /^(Pinaceae|Cupressaceae|Taxaceae)$/.test(inp.wcvp.family);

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
          claim: `${inp.voucherTotal} cleared Michigan herbarium vouchers in ${inp.counties.length} counties (counts only).`,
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
            : kind,
      unit,
      evergreen,
      src: 'estimate',
    },
    size: {
      height: r3(height),
      spread,
      maxHeight: r3(height),
      heightYr3: r3(Math.min(height * yr3, yr3Cap)),
      spreadYr3: r3(Math.min(spread * yr3, yr3Cap / 2)),
      spacing,
      src: hC ? hC.source : 'estimate',
      yr3Src: 'estimate',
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
    bloom: { months, colour: preset?.summerColour ?? '#8fa86b', src: 'estimate' },
    appearance: {
      winterColour: evergreen ? '#3f5a3a' : '#8a7a62',
      winterInterest: 'Not checked yet.',
      src: 'estimate',
    },
    wildlife: {
      pollinators: kind === 'flower' || kind === 'shrub' ? 'medium' : 'low',
      birds: kind === 'tree' || kind === 'shrub' ? 'medium' : 'low',
      hostPlant: false,
      note: 'Not checked yet (LepTot genus totals are held).',
      src: 'estimate',
    },
    deer: { resistance: 'medium', src: 'estimate' },
    spreadHabit: {
      aggressiveness: kind === 'vine' ? 'medium' : 'low',
      mode: kind === 'tree' ? 'self-seed' : kind === 'vine' ? 'suckers' : 'clump',
      src: 'estimate',
    },
    edible: {
      edible: false,
      note: 'Not checked. Do not eat on the basis of this record.',
      src: 'estimate',
    },
    toxic: {
      toxic: true,
      note: 'Not checked. Shown as a caution until a source is reviewed.',
      src: 'estimate',
    },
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
      proxyNote: preset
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
      note: 'Counties with cleared, georeferenced herbarium vouchers (CMU, NYBG, Prairie Fen via GBIF). Not a range map; a missing county is not proof of absence.',
    },
    availability: { nursery: 'unknown', note: 'No permitted supplier feed yet.' },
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
    try {
      const key = await gbifBackboneKey(deps.client, cand.name);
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
            recordId: `gbifTaxonKey=${key};datasetKey=${r.dataset.gbifDatasetKey};facet=gadmLevel2Gid`,
            accessed: date,
            license: r.dataset.license,
            licenseUrl: r.dataset.licenseUrl,
            contentSha256: f.sha256,
            quotedValue: { total: f.total, counties: Object.keys(sorted).length },
            normalizedValue: sorted,
            unit: 'voucher records per county',
            scope:
              'Michigan preserved specimens with a county facet (georeferenced only); counts, never coordinates',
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
    const synonyms = (deps.wcvp.synonymsOf.get(cand.wcvpId) ?? [])
      .filter((s) => s.rank === 'Species' && !/×/.test(s.name))
      .map((s) => s.name)
      .filter((n, i, a) => a.indexOf(n) === i)
      .slice(0, 6);
    const built = buildRecord({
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
    '| Plant | Status | Kind | Height m | Counties (UP/N-LP/S-LP) | Sourced leaves | Estimates | Holds |',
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

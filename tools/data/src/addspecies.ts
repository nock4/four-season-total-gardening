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
import {
  DOSSIER_SOURCE,
  dossierClaims,
  fieldCitation,
  minSunFor,
  type DossierSet,
  type DossierValue,
  type DossierValues,
} from './dossier';
import { claimId, type EvidenceClaim } from './evidence';
import type { PoliteClient } from './http';
import { SourceStopped } from './http';
import { joinName } from './names';
import { countyBand, type Candidate, type GardenRole } from './queue';
import { checkRights, type RightsLedger } from './rights';
import { natureServeRanks } from './sources/natureserve';
import type { NwplTable } from './sources/nwpl';
import { countyFacetForDataset, countyRecords, gbifBackboneKey } from './sources/occurrence';
import { fetchSilvicsShade } from './sources/silvics';
import { fetchUsdaCharacteristics, fetchUsdaProfile, type UsdaList } from './sources/usda';
import { synonymProblem, wcvpMichiganStatus, wcvpRowsByName, type WcvpIndex } from './sources/wcvp';
import { validateSafety } from './validate';
import { createHash } from 'node:crypto';

const VOUCHER_DATASETS = [
  'gbif-cmu-herbarium',
  'gbif-nybg-herbarium',
  'gbif-prairie-fen',
  'gbif-harvard-herbaria',
];
/** The facet-only datasets of data loop 3, kept to report county coverage before/after. */
const LOOP3_DATASETS = new Set(['gbif-cmu-herbarium', 'gbif-nybg-herbarium', 'gbif-prairie-fen']);
const SYNONYM_SHAPE = /^\S+ \S+( (var\.|subsp\.|f\.) \S+)?$/;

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
  /** True when the preset is a conifer (needles/scales). */
  conifer: boolean;
}

/** Conifer genera (needles or scales) among the pack's presets and candidates. */
const CONIFER_GENERA = new Set([
  'Abies',
  'Juniperus',
  'Larix',
  'Picea',
  'Pinus',
  'Taxus',
  'Thuja',
  'Tsuga',
]);
export const isConiferName = (name: string) => CONIFER_GENERA.has(name.split(' ')[0]!);

/**
 * Nearest existing TreeGen preset by kind (vines borrow shrubs), form and height (log ratio).
 * Form rule: a conifer gets a conifer preset (any kind if its own kind has none); a broadleaf
 * never gets a conifer (no juniper for a deciduous shrub). Returns null when nothing fits.
 */
export function nearestPreset(
  pack: PackSpecies[],
  kind: string,
  height: number,
  opts: { conifer?: boolean } = {},
): PresetChoice | null {
  const conifer = opts.conifer ?? false;
  const want =
    kind === 'vine' ? ['vine', 'shrub'] : kind === 'flower' ? ['flower', 'bulb'] : [kind];
  const withPreset = pack
    .map((s) => s as unknown as Species)
    .filter(
      (s) =>
        s.render.treegenPreset &&
        isConiferName(s.render.presetScientificName ?? s.scientificName) === conifer,
    );
  const pool = withPreset.filter((s) => want.includes(s.form.kind));
  const all = pool.length
    ? pool
    : conifer
      ? withPreset.filter((s) => s.form.kind === 'tree' || s.form.kind === 'shrub')
      : withPreset;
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
    conifer,
  };
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface BuildInputs {
  candidate: Candidate;
  pack: PackSpecies[];
  date: string;
  commonName: string;
  wcvp: {
    id: string;
    name: string;
    ipni: string;
    family: string;
    synonyms: string[];
    lifeform?: string;
  };
  claims: EvidenceClaim[];
  usdaSymbol?: string;
  counties: string[];
  voucherTotal: number;
  /** Editorial garden pick (growth class, bloom window, wildlife tags, nursery yes/no). */
  pick?: GardenPick;
  nurseryLists?: GardenPicksFile['nurseryLists'];
  /** Parsed garden-dossier values (high/medium only; low is never passed). */
  dossier?: DossierValues;
}

export interface DossierConflict {
  field: string;
  dossier: unknown;
  other: unknown;
  otherSource: string;
  chosen: 'dossier' | 'other';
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

/** Does a published shade-tolerance class agree with a light-level list? */
function shadeConsistent(lvl: string, levels: string[]): boolean {
  if (lvl === 'low') return levels.includes('full') && !levels.includes('shade');
  if (lvl === 'high') return levels.includes('part') || levels.includes('shade');
  return levels.includes('part');
}

const DO_NOT_FORAGE = 'Do not forage or eat wild plants without expert identification.';

/** Assemble a schema-valid record from pending claims; every unsourced leaf is flagged. */
export function buildRecord(inp: BuildInputs): {
  record: Species;
  leafClaims: Record<string, string>;
  mapped: Record<string, string>;
  estimates: string[];
  supporting: string[];
  conflicts: DossierConflict[];
} {
  const ok = (field: string) =>
    inp.claims.find((c) => c.field === field && c.state === 'pending') ?? null;
  const leafClaims: Record<string, string> = {};
  const mapped: Record<string, string> = {};
  const estimated = new Set<string>();
  const conflicts: DossierConflict[] = [];
  const cites: NonNullable<Species['fieldCitations']> = {};
  const dv = inp.dossier ?? {};
  const use = (leaf: string, c: EvidenceClaim, note?: string) => {
    leafClaims[leaf] = c.claimId;
    if (note) mapped[leaf] = note;
  };
  /** A dossier value: high -> sourced leaf; medium -> estimate leaf. Citations kept either way. */
  const useDossier = (leaf: string, v: DossierValue<unknown>) => {
    cites[leaf] = fieldCitation(v);
    if (v.confidence === 'high') leafClaims[leaf] = v.claimId;
    else estimated.add(leaf);
  };
  const kind = KIND[inp.candidate.role];
  const unit: Species['form']['unit'] =
    kind === 'tree' ? 'tree' : kind === 'shrub' ? 'shrub' : 'plug';
  const conifer =
    /^(Pinaceae|Cupressaceae|Taxaceae)$/.test(inp.wcvp.family) ||
    isConiferName(inp.wcvp.name) ||
    dv.look?.value.conifer === true;
  const mid = (r: [number, number]) => r3((r[0] + r[1]) / 2);

  // Size. Dossier garden heights win (in leaf / in flower); USDA wild heights are evidence.
  // A vine's USDA height is its unsupported sprawl, so vines never use it.
  const hUsda = kind === 'vine' ? null : ok('size.matureHeight');
  const dH = dv.heightLeaf ?? dv.heightFlower;
  const dMax = dv.heightFlower ?? dv.heightLeaf;
  let height: number;
  let maxHeight: number;
  let sizeSrc: string = 'estimate';
  if (dH && dMax) {
    height = mid(dH.value);
    maxHeight = r3(Math.max(height, dMax.value[1]));
    useDossier('size.height', dH);
    useDossier('size.maxHeight', dMax);
    if (dH.confidence === 'high' && dMax.confidence === 'high') sizeSrc = DOSSIER_SOURCE;
    if (hUsda) {
      const u = Number(hUsda.normalizedValue);
      if (u < dMax.value[0] * 0.75 || u > dMax.value[1] * 1.25)
        conflicts.push({
          field: 'size.maxHeight',
          dossier: dMax.value,
          other: u,
          otherSource: hUsda.source,
          chosen: 'dossier',
        });
    }
  } else if (hUsda) {
    height = Number(hUsda.normalizedValue);
    maxHeight = height;
    use('size.height', hUsda, 'USDA wild mature height used as garden height');
    use('size.maxHeight', hUsda, 'USDA wild mature height');
    sizeSrc = hUsda.source;
  } else {
    height = PICK_HEIGHT[inp.wcvp.name] ?? DEFAULT_HEIGHT[kind]!;
    maxHeight = height;
  }
  height = r3(height);
  const ratio = conifer && kind === 'tree' ? 0.4 : SPREAD_RATIO[kind]!;
  const spread = dv.width ? mid(dv.width.value) : r3(Math.max(0.3, height * ratio));
  if (dv.width) cites['size.spread'] = fieldCitation(dv.width);
  // Garden planting distance, not crown spread: trees and large shrubs at 0.6x spread
  // (capped); matrix grasses/sedges knit at 30-45 cm.
  const spacing = r3(
    kind === 'tree'
      ? Math.min(9, Math.max(3, spread * 0.6))
      : kind === 'shrub' && spread > 2
        ? Math.min(3, spread * 0.6)
        : kind === 'grass' || kind === 'sedge'
          ? Math.min(0.45, Math.max(0.3, spread * 0.6))
          : kind === 'vine'
            ? Math.min(2.5, Math.max(1, spread * 0.6))
            : Math.max(0.3, Math.min(spread, 3)),
  );
  mapped['size.spacing'] =
    kind === 'tree' || kind === 'vine' || (kind === 'shrub' && spread > 2)
      ? 'garden planting distance: 0.6 x spread, capped (estimate), not the crown width'
      : 'typical on-centre spacing for the habit (estimate)';
  estimated.add('size.spread').add('size.spacing');
  // Year three from planting: from the growth class (editorial pick), never a shared default.
  const y3 = yearThree(kind, height, spread, inp.pick?.growth);

  // Light: dossier garden range > Silvics (trees) > USDA shade tolerance > habit default.
  const shC =
    inp.claims.find(
      (c) =>
        c.field === 'light.shadeTolerance' && c.source === 'usfs-silvics' && c.state === 'pending',
    ) ?? ok('light.shadeTolerance');
  const shade = shC ? String(shC.normalizedValue) : null;
  let lvl = shade
    ? /^(low|intolerant|very intolerant)/.test(shade)
      ? 'low'
      : /^(high|tolerant|very tolerant)/.test(shade)
        ? 'high'
        : 'medium'
    : null;
  let levels: Species['light']['levels'];
  let minSun: number;
  let lightSrc: string = 'estimate';
  if (dv.light) {
    levels = dv.light.value;
    minSun = minSunFor(levels);
    useDossier('light.levels', dv.light);
    cites['light.minSunHours'] = fieldCitation(dv.light);
    if (dv.light.confidence === 'high') {
      lightSrc = DOSSIER_SOURCE;
      leafClaims['light.minSunHours'] = dv.light.claimId;
      mapped['light.minSunHours'] = 'derived from the dossier light range';
    } else estimated.add('light.minSunHours');
    if (shC && lvl && !shadeConsistent(lvl, levels)) {
      conflicts.push({
        field: 'light',
        dossier: levels,
        other: shade,
        otherSource: shC.source,
        chosen: 'dossier',
      });
      lvl = null;
    }
    if (shC && lvl)
      use(
        'light.shadeTolerance',
        shC,
        lvl !== shade ? `source "${shade}" read as ${lvl}` : undefined,
      );
  } else {
    if (shC && lvl)
      use(
        'light.shadeTolerance',
        shC,
        lvl !== shade ? `source "${shade}" read as ${lvl}` : undefined,
      );
    const lt = lvl ? lightFromShade(lvl as 'low' | 'medium' | 'high') : lightFromHabit(kind);
    levels = lt.levels;
    minSun = lt.minSunHours;
    if (lvl) {
      mapped['light.levels'] = `derived from the sourced shade tolerance (${lvl}, ${shC!.source})`;
      mapped['light.minSunHours'] = `derived from the sourced shade tolerance (${lvl})`;
      lightSrc = shC!.source;
    }
    estimated.add('light.levels').add('light.minSunHours');
  }

  // Water: dossier moisture range > NWPL-derived levels; NWPL still drives drainage and flood.
  const wC = ok('water.wetlandIndicator');
  const wet = typeof wC?.normalizedValue === 'string' ? (wC.normalizedValue as string) : null;
  if (wC && wet) use('water.wetlandIndicator', wC);
  const ratings = wetlandRatings(inp.claims);
  const wf = waterFromWetland(ratings);
  if (wf) {
    const how = `derived from NWPL ${ratings.join(' / ')}`;
    mapped['water.flood'] = how;
    mapped['soil.drainage'] = how;
    if (!dv.moisture) mapped['water.levels'] = how;
  }
  estimated.add('water.flood');
  const dC = ok('water.drought');
  const drought =
    dC && ['low', 'medium', 'high'].includes(String(dC.normalizedValue))
      ? (String(dC.normalizedValue) as Species['water']['drought'])
      : null;
  if (dC && drought) use('water.drought', dC);
  else estimated.add('water.drought');
  let wLevels: Species['water']['levels'];
  if (dv.moisture) {
    wLevels = dv.moisture.value;
    useDossier('water.levels', dv.moisture);
    if (wf && JSON.stringify(wf.levels) !== JSON.stringify(wLevels))
      conflicts.push({
        field: 'water.levels',
        dossier: wLevels,
        other: wf.levels,
        otherSource: 'usace-nwpl-2022 (derived)',
        chosen: 'dossier',
      });
  } else {
    wLevels = wf?.levels ?? (kind === 'fern' ? ['medium', 'wet'] : ['dry', 'medium']);
    // A sourced low drought tolerance rules out "dry" (estimates never contradict sources).
    if (drought === 'low' && wLevels.length > 1) wLevels = wLevels.filter((l) => l !== 'dry');
    estimated.add('water.levels');
  }
  const flood: Species['water']['flood'] = wf?.flood ?? 'low';

  // Soil: dossier pH / textures / affinity win over USDA (acid-lovers, calcicoles).
  const phC = ok('soil.ph');
  const phUsda =
    phC && Array.isArray(phC.normalizedValue) ? (phC.normalizedValue as [number, number]) : null;
  let ph: [number, number] | null = null;
  if (dv.ph) {
    ph = dv.ph.value;
    useDossier('soil.ph', dv.ph);
    if (phUsda && JSON.stringify(phUsda) !== JSON.stringify(ph))
      conflicts.push({
        field: 'soil.ph',
        dossier: ph,
        other: phUsda,
        otherSource: phC!.source,
        chosen: 'dossier',
      });
  } else if (phUsda) {
    ph = phUsda;
    use('soil.ph', phC!);
  }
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
  } else if (dv.salt) {
    salt = dv.salt.value;
    useDossier('soil.salt', dv.salt);
  }
  const tcC = ok('soil.textureClasses');
  const classes =
    tcC && Array.isArray(tcC.normalizedValue)
      ? (tcC.normalizedValue as ('coarse' | 'medium' | 'fine')[])
      : null;
  if (tcC && classes?.length) use('soil.textureClasses', tcC);
  const fromClasses: Species['soil']['textures'] = classes?.length
    ? classes.map((c) => (c === 'coarse' ? 'sand' : c === 'medium' ? 'loam' : 'clay'))
    : ['loam'];
  let textures: Species['soil']['textures'] = fromClasses;
  if (dv.textures) {
    const t = dv.textures.value;
    textures = t.partial
      ? (['sand', 'loam', 'clay'] as const).filter(
          (x) => t.textures.includes(x) || fromClasses.includes(x),
        )
      : t.textures;
    useDossier('soil.textures', dv.textures);
    if (classes?.length && JSON.stringify(textures) !== JSON.stringify(fromClasses))
      conflicts.push({
        field: 'soil.textures',
        dossier: textures,
        other: fromClasses,
        otherSource: tcC!.source,
        chosen: 'dossier',
      });
  } else estimated.add('soil.textures');
  estimated.add('soil.drainage');
  const drainage: Species['soil']['drainage'] = wf?.drainage ?? ['well', 'moderate'];
  if (dv.affinity) useDossier('soil.affinity', dv.affinity);

  // Bloom: dossier window (or "none") > pick window > habit default; never USDA season words.
  const showy = grownForFlowers(inp.wcvp.family, inp.wcvp.name, kind);
  let months: number[];
  let bloomSrc: string = 'estimate';
  if (dv.bloom) {
    months = dv.bloom.value;
    useDossier('bloom.months', dv.bloom);
    if (dv.bloom.confidence === 'high') bloomSrc = DOSSIER_SOURCE;
  } else
    months = !showy
      ? []
      : inp.pick?.bloomMonths.length
        ? inp.pick.bloomMonths
        : (DEFAULT_BLOOM[kind] ?? []);

  // 3D: form-aware proxy. Vines have no climbing preset yet: low shrub placeholder.
  const preset = nearestPreset(inp.pack, kind, kind === 'vine' ? Math.min(height, 1.2) : height, {
    conifer,
  });
  const presetIsVine =
    preset &&
    (inp.pack.find((s) => s.id === preset.from) as unknown as Species | undefined)?.form.kind ===
      'vine';
  const deciduousConifer = conifer && inp.wcvp.name.split(' ')[0] === 'Larix';
  const groupSrc = (leaves: string[], fallback = 'estimate') => {
    const c = leaves.map((l) => leafClaims[l]).find(Boolean);
    return c ? (inp.claims.find((x) => x.claimId === c)?.source ?? fallback) : fallback;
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
        ? `union of ${vouchers.length} cleared voucher claims: ${[...new Set(vouchers.map((v) => v.source))].join(', ')}`
        : undefined,
    );
  const bands = new Set(inp.counties.map(countyBand));
  const evergreen = /^(Pinaceae|Cupressaceae|Taxaceae)$/.test(inp.wcvp.family) && !deciduousConifer;
  const wl = new Set(inp.pick?.wildlife ?? []);
  const listedOn = (inp.nurseryLists ?? []).filter((l) => inp.pick?.nursery[l.id] === true);

  // Safety: hazards win at medium; "not toxic" only at high; edible true only at high.
  let toxic: Species['toxic'] = { toxic: null, note: 'Not checked yet.', src: 'estimate' };
  if (dv.toxic) {
    useDossier('toxic.toxic', dv.toxic);
    toxic = {
      toxic: dv.toxic.value,
      note: dv.toxic.value
        ? `${dv.toxic.text}${dv.toxic.confidence === 'high' ? '' : ' (medium-confidence research; treat as poisonous)'}`
        : dv.toxic.text,
      src: dv.toxic.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
    };
    if (dv.toxic.value === false && dv.toxic.confidence !== 'high')
      toxic = { toxic: null, note: 'Not checked yet.', src: 'estimate' };
  }
  let edible: Species['edible'] = { edible: null, note: 'Not checked yet.', src: 'estimate' };
  if (dv.edible) {
    cites['edible.edible'] = fieldCitation(dv.edible);
    if (dv.edible.value === true && dv.edible.confidence === 'high') {
      leafClaims['edible.edible'] = dv.edible.claimId;
      edible = { edible: true, note: `${dv.edible.text}. ${DO_NOT_FORAGE}`, src: DOSSIER_SOURCE };
    } else if (dv.edible.value === false) {
      if (dv.edible.confidence === 'high') leafClaims['edible.edible'] = dv.edible.claimId;
      edible = {
        edible: false,
        note: dv.edible.text,
        src: dv.edible.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
      };
    } else
      edible = {
        edible: null,
        note: `Not checked yet. Research (medium confidence, not enough to say yes): ${dv.edible.text}. ${DO_NOT_FORAGE}`,
        src: 'estimate',
      };
  }
  if (toxic.toxic === true && edible.edible === null)
    edible = {
      ...edible,
      note: `Not checked yet. Poisonous parts are recorded under Toxic. ${DO_NOT_FORAGE}`,
    };

  // Cautions: dossier text + editorial look-alikes / separate sexes; the dossier hazard
  // replaces the editorial toxicity caution.
  const cautions = cautionsFor(inp.wcvp.name).filter(
    (c) => !(dv.toxic?.value && c.kind === 'toxicity'),
  );
  if (dv.toxic?.value)
    cautions.unshift({
      kind: 'toxicity',
      text: dv.toxic.text,
      src: dv.toxic.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
    });
  if (dv.cautions) {
    const t = dv.cautions.value as string;
    cautions.push({
      kind: /confus|look-?alike/i.test(t)
        ? 'look-alike'
        : /aggressive|coloni[sz]|spread/i.test(t)
          ? 'spread'
          : 'other',
      text: t,
      src: dv.cautions.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
    });
    cites['cautions'] = fieldCitation(dv.cautions);
  }

  // Lifespan: dossier > woody kinds > WCVP annual/biennial life form.
  const lifespan: Species['form']['lifespan'] | undefined =
    dv.lifespan?.value ??
    (kind === 'tree' || kind === 'shrub'
      ? 'woody'
      : /\bannual\b/i.test(inp.wcvp.lifeform ?? '') && !/perennial/i.test(inp.wcvp.lifeform ?? '')
        ? 'annual'
        : /biennial/i.test(inp.wcvp.lifeform ?? '')
          ? 'biennial'
          : undefined);
  if (dv.lifespan) useDossier('form.lifespan', dv.lifespan);

  if (dv.deer) useDossier('deer.resistance', dv.deer);
  if (dv.spreadMode) useDossier('spreadHabit.mode', dv.spreadMode);
  if (dv.wildlife) useDossier('wildlife.note', dv.wildlife);
  const spreadMode =
    dv.spreadMode?.value ??
    SPREAD[inp.wcvp.name]?.mode ??
    (kind === 'vine' ? 'self-seed' : 'clump');
  const aggr =
    SPREAD[inp.wcvp.name]?.aggressiveness ??
    (dv.aggressive ? 'high' : kind === 'vine' ? 'medium' : 'low');

  const proxyNote =
    kind === 'vine' && !presetIsVine
      ? `no vine preset yet: ${inp.wcvp.name} is drawn as a low shrub placeholder${preset ? ` (from ${preset.from})` : ''} and will not climb in 3D`
      : conifer && !preset
        ? `no conifer preset yet for ${inp.wcvp.name}`
        : preset
          ? `proxy for ${inp.wcvp.name}: nearest existing ${conifer ? 'conifer' : kind === 'tree' || kind === 'shrub' ? 'broadleaf' : kind} preset by habit and height (from ${preset.from})${deciduousConifer ? '; this conifer drops its needles in autumn, the 3D model stays green' : ''}`
          : `no preset yet for ${inp.wcvp.name}`;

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
          claim: `${inp.voucherTotal} reusable Michigan herbarium vouchers; documented in ${inp.counties.length} counties (county facet or the specimen's county field; counts only, not a range map).`,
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
      ...(dv.look ? { habit: dv.look.value.text } : {}),
      ...(lifespan ? { lifespan } : {}),
      unit,
      evergreen,
      src: 'estimate',
    },
    size: {
      height,
      spread,
      maxHeight,
      // Unknown growth: year 3 shows the planting size and says so (yr3Note).
      heightYr3: y3 ? y3.heightYr3 : r3(Math.min(height, kind === 'tree' ? 1.5 : 0.5)),
      spreadYr3: y3 ? y3.spreadYr3 : r3(Math.min(spread, kind === 'tree' ? 0.6 : 0.4)),
      spacing,
      src: sizeSrc,
      yr3Src: 'estimate',
      yr3Note: y3 ? y3.note : 'growth rate not known yet: planting size shown, not a forecast',
    },
    light: {
      levels,
      minSunHours: minSun,
      ...(lvl && shC && leafClaims['light.shadeTolerance']
        ? { shadeTolerance: lvl as Species['water']['drought'] }
        : {}),
      src: lightSrc !== 'estimate' ? lightSrc : groupSrc(['light.shadeTolerance']),
    },
    water: {
      levels: wLevels,
      drought: drought ?? (wet === 'OBL' ? 'low' : 'medium'),
      flood,
      ...(wet && wC ? { wetlandIndicator: wet as 'OBL' } : {}),
      src: groupSrc(['water.drought', 'water.wetlandIndicator', 'water.levels']),
    },
    soil: {
      textures,
      drainage,
      ph: ph ? [ph[0], ph[1]] : null,
      salt,
      ...(classes?.length && tcC ? { textureClasses: classes } : {}),
      ...(dv.affinity ? { affinity: dv.affinity.value } : {}),
      src: groupSrc(['soil.ph', 'soil.salt', 'soil.textureClasses', 'soil.textures']),
    },
    bloom: {
      months,
      colour: preset?.summerColour ?? '#8fa86b',
      src: bloomSrc,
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
      note: dv.wildlife
        ? `${dv.wildlife.value as string} (research, ${dv.wildlife.confidence} confidence).${inp.pick?.wildlife.length ? ` Editorial tags: ${inp.pick.wildlife.join(', ')}.` : ''}`
        : inp.pick?.wildlife.length
          ? `Editorial estimate: ${inp.pick.wildlife.join(', ')}. Not yet checked against a published source (LepTot genus totals are held).`
          : 'Not checked yet (LepTot genus totals are held).',
      src: 'estimate',
    },
    deer: {
      resistance:
        dv.deer?.value ??
        (kind === 'grass' || kind === 'sedge' || kind === 'fern' ? 'high' : 'medium'),
      src: dv.deer?.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
    },
    spreadHabit: {
      aggressiveness: aggr,
      mode: spreadMode,
      src: dv.spreadMode?.confidence === 'high' ? DOSSIER_SOURCE : 'estimate',
    },
    edible,
    toxic,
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
      proxyNote,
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
      note: 'Documented in these counties by specimens in the herbaria we may reuse (CMU, NYBG, Prairie Fen, Harvard via GBIF): the county facet of georeferenced specimens plus the county written on each specimen label, under the accepted name and its synonyms. Not a range map: a county not listed is not proof of absence.',
    },
    availability: listedOn.length
      ? {
          nursery: 'listed',
          note: `On a Michigan native nursery list: ${listedOn.map((l) => `${l.title}, checked ${l.checked} (${l.url})`).join('; ')}. Yes/no only; check stock before buying.`,
        }
      : { nursery: 'unknown', note: 'Not on the nursery lists checked so far.' },
    ...(cautions.length ? { cautions } : {}),
    ...(Object.keys(cites).length ? { fieldCitations: cites } : {}),
  };
  // Groups that are not wholly estimates list their estimated leaves explicitly.
  for (const g of ['size', 'light', 'water', 'soil'] as const)
    if ((record[g] as { src: string }).src === 'estimate')
      for (const e of [...estimated]) if (e.startsWith(`${g}.`)) estimated.delete(e);
  // Leaves of whole-estimate groups (bloom, deer, ...) are covered by the group src.
  for (const e of [...estimated]) {
    const g = e.split('.')[0] as keyof Species;
    const grp = record[g] as { src?: string } | undefined;
    if (
      grp &&
      typeof grp === 'object' &&
      'src' in grp &&
      grp.src === 'estimate' &&
      !['size', 'light', 'water', 'soil'].includes(g)
    )
      estimated.delete(e);
    if (e === 'cautions') estimated.delete(e);
  }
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
        'size',
        'light',
        'water',
        'soil',
      ] as const
    )
      .filter((g) => (record[g] as { src: string }).src === 'estimate')
      .map((g) => `${g} (whole group)`),
  ];
  return {
    record,
    leafClaims,
    mapped,
    estimates,
    supporting: [native.claimId, ...vouchers.map((v) => v.claimId)],
    conflicts,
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
  /** Garden dossiers (cited research); see dossier.ts. */
  dossiers?: DossierSet;
  /** Dossier-first: skip candidates that have no dossier (the weekly run). */
  requireDossier?: boolean;
  /** Read Silvics of North America shade tolerance for trees (default true). */
  silvics?: boolean;
  /** Client for the Internet Archive (Silvics web edition); defaults to `client`. */
  archiveClient?: PoliteClient;
  /** Read the county field of each specimen record (api-records datasets; default true). */
  countyRecords?: boolean;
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
  // Second check against the WHOLE checklist (the index holds Michigan names only): a name
  // that is accepted elsewhere, points at two accepted taxa, or is only illegitimate/invalid
  // is quarantined (e.g. Carex alba Dewey vs Carex alba Scop.; Asclepias obtusifolia).
  const allSyn = new Set(args.candidates.slice(0, args.limit * 3).flatMap((c) => synOf(c)));
  const fullRows = wcvpRowsByName(deps.wcvpZip, allSyn);
  const countySet = new Set(
    [...deps.countyNames.values()].map((n) => normCounty(n)).filter((n): n is string => !!n),
  );
  for (const cand of args.candidates) {
    if (items.length >= args.limit) break;
    if (inPack.has(cand.name)) continue;
    const holds: string[] = [];
    const notes: string[] = [];
    const hasDossier = deps.dossiers?.byName.has(cand.name) ?? false;
    if (deps.requireDossier && !hasDossier) {
      failures.push(
        `${cand.name}: no garden dossier yet; skipped (dossier-first; see docs/data/DOSSIER-PROMPT.md)`,
      );
      continue;
    }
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
    const kindHere = KIND[cand.role];
    // Garden dossier (cited research): high -> sourced, medium -> estimate, low -> unknown.
    const dres = deps.dossiers
      ? dossierClaims({
          set: deps.dossiers,
          name: cand.name,
          speciesId: id,
          conceptId: `wcvp:${cand.wcvpId}`,
          kind: kindHere,
          ledger: deps.ledger,
        })
      : null;
    if (dres) {
      claims.push(...dres.claims);
      for (const n of dres.notes) notes.push(`dossier: ${n}`);
      if (dres.quarantined) holds.push(`dossier quarantined: ${dres.notes.join('; ')}`);
    } else notes.push('no garden dossier: values are dataset/habit estimates only');
    // Trees: Silvics of North America shade-tolerance class (federal PD).
    if (kindHere === 'tree' && deps.silvics !== false) {
      try {
        const s = await fetchSilvicsShade(deps.archiveClient ?? deps.client, cand.name, row.family);
        const r = checkRights(deps.ledger, 'usfs-silvics', 'light.shadeTolerance');
        if (s && s.level && r.allowed && r.dataset) {
          claims.push({
            claimId: claimId({
              speciesId: id,
              field: 'light.shadeTolerance',
              source: 'usfs-silvics',
              release: 'AH-654 (1990)',
              normalizedValue: s.level,
            }),
            taxon: cand.name,
            conceptId: `wcvp:${cand.wcvpId}`,
            field: 'light.shadeTolerance',
            source: 'usfs-silvics',
            sourceTitle: r.dataset.title,
            release: 'AH-654 (1990)',
            url: s.archived,
            recordId: s.url,
            accessed: date,
            license: r.dataset.license,
            licenseUrl: r.dataset.licenseUrl,
            contentSha256: s.sha256,
            quotedValue: { phraseA: s.phraseA, phraseB: s.phraseB },
            normalizedValue: s.level,
            unit: null,
            scope: 'Shade tolerance class of the species (forest trees), Reaction to Competition',
            method:
              'A: class word next to "shade" in Reaction to Competition; B: first shade sentence in the account',
            packValue: null,
            packProvenance: 'unknown',
            related: null,
            verifier: {
              extractorA: 'silvics-competition@1',
              extractorB: 'silvics-sentence@1',
              agree: s.agree,
              valueA: s.phraseA,
              valueB: s.phraseB,
            },
            conflicts: [],
            holdReasons: s.agree ? [] : ['blind second extractor disagrees'],
            state: s.agree ? 'pending' : 'held',
            confidence: null,
            review: null,
          });
        } else if (!s) notes.push('Silvics: no species account found');
      } catch (err) {
        failures.push(
          `Silvics ${cand.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
        );
      }
    }
    // Vouchers: one facet request per cleared dataset (rights checked per dataset).
    const counties = new Set<string>();
    let total = 0;
    const syn = synCheck.get(cand.name) ?? { kept: [], quarantined: [] };
    for (const q of syn.quarantined) holds.push(`synonym quarantined: ${q.name} (${q.why})`);
    const safeSyn = syn.kept.filter((n) => {
      const p = synonymProblem(n, cand.wcvpId, fullRows.get(n));
      if (p) holds.push(`synonym quarantined: ${n} (${p})`);
      return !p;
    });
    const loop3Counties = new Set<string>();
    try {
      const main = await gbifBackboneKey(deps.client, cand.name);
      // Vouchers filed under the accepted name or any unique synonym (incl. infraspecific).
      const keys = main ? [main] : [];
      if (main)
        for (const n of safeSyn.slice(0, 5)) {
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
          for (const c of Object.keys(sorted)) {
            counties.add(c);
            if (LOOP3_DATASETS.has(ds)) loop3Counties.add(c);
          }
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
    // Record-level county fields (approved 2026-12-16): the county written on each specimen,
    // which most old Michigan specimens have even without coordinates.
    if (deps.countyRecords !== false && total >= 0) {
      try {
        const main = await gbifBackboneKey(deps.client, cand.name);
        const keys: number[] = main ? [main] : [];
        if (main)
          for (const n of safeSyn.slice(0, 5)) {
            const k = await gbifBackboneKey(deps.client, n);
            if (k && !keys.includes(k)) keys.push(k);
          }
        const rr = await countyRecords(deps.client, deps.ledger, keys, VOUCHER_DATASETS, countySet);
        for (const ds of rr.datasets) {
          const a = rr.byDatasetA[ds] ?? {};
          const b = rr.byDatasetB[ds] ?? {};
          if (!Object.keys(a).length && !Object.keys(b).length) continue;
          const sorted = Object.fromEntries(
            Object.entries(a).sort(([x], [y]) => x.localeCompare(y)),
          );
          const sortedB = Object.fromEntries(
            Object.entries(b).sort(([x], [y]) => x.localeCompare(y)),
          );
          const agree = JSON.stringify(sorted) === JSON.stringify(sortedB);
          const r = checkRights(deps.ledger, ds, 'distribution.countyVoucherCount', 'api-records');
          if (!r.allowed || !r.dataset) continue;
          if (agree) for (const c of Object.keys(sorted)) counties.add(c);
          total += Object.values(sorted).reduce((s, n) => s + n, 0);
          claims.push({
            claimId: claimId({
              speciesId: id,
              field: 'distribution.countyVoucherCount',
              source: ds,
              release: `GBIF API records ${date}`,
              normalizedValue: sorted,
            }),
            taxon: cand.name,
            conceptId: `wcvp:${cand.wcvpId}`,
            field: 'distribution.countyVoucherCount',
            source: ds,
            sourceTitle: r.dataset.title,
            release: `GBIF API records ${date}`,
            url: rr.urls[0]!,
            recordId: `gbifTaxonKey=${keys.join('|')};datasetKey=${r.dataset.gbifDatasetKey};records=county-field`,
            accessed: date,
            license: r.dataset.license,
            licenseUrl: r.dataset.licenseUrl,
            contentSha256: rr.sha256.join(','),
            quotedValue: {
              recordsRead: rr.read,
              recordsTotal: rr.total,
              counties: Object.keys(sorted).length,
            },
            normalizedValue: sorted,
            unit: 'specimen records per county (county field)',
            scope:
              'Michigan preserved specimens: the verbatim stateProvince + county fields only (coordinates and all other fields stripped before storage); documented-in counts, never absence',
            method:
              'A: county text tidied and matched to the 83 county names; B: letters-only match',
            packValue: null,
            packProvenance: 'unknown',
            related: null,
            verifier: {
              extractorA: 'gbif-county-field@1',
              extractorB: 'gbif-county-letters@1',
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
        if (rr.total > rr.read)
          notes.push(`county records: read ${rr.read} of ${rr.total} (page cap)`);
      } catch (err) {
        failures.push(
          `GBIF records ${cand.name}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
        );
      }
    }
    notes.push(
      `counties: ${loop3Counties.size} with loop-3 sources (CMU/NYBG/Prairie Fen facets) -> ${counties.size} with Harvard + specimen county fields`,
    );
    if (!total)
      holds.push('no cleared Michigan vouchers found (needs a person to confirm Michigan status)');
    const synonyms = safeSyn.filter((n) => SYNONYM_SHAPE.test(n)).slice(0, 6);
    const pick = picks?.picks.find((p) => p.name === cand.name);
    const built = buildRecord({
      pick,
      nurseryLists: picks?.nurseryLists,
      candidate: cand,
      pack: args.pack,
      date,
      commonName: common,
      wcvp: {
        id: cand.wcvpId,
        name: cand.name,
        ipni: row.ipni,
        family: row.family,
        synonyms,
        lifeform: row.lifeform,
      },
      dossier: dres && !dres.quarantined ? dres.values : undefined,
      claims,
      usdaSymbol: usdaOk ? join.usda.symbol : undefined,
      counties: [...counties],
      voucherTotal: total,
    });
    built.record.id = id;
    const errs = check(SpeciesSchema, built.record);
    if (errs.length) holds.push(`schema: ${errs.map((e) => `${e.path} ${e.message}`).join('; ')}`);
    // Ready needs: nativity pending, vouchers > 0, schema valid. Data gaps (no USDA) do not block.
    for (const s of validateSafety(
      [built.record as unknown as Parameters<typeof validateSafety>[0][number]],
      {
        checkEdible: true,
      },
    ))
      holds.push(`safety: ${s.problem}`);
    const blocking = holds.filter((h) =>
      /^nativity|^no cleared|^schema|^name quarantined|voucher facets unavailable|^safety|^dossier quarantined/.test(
        h,
      ),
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
      ...(built.conflicts.length ? { conflicts: built.conflicts } : {}),
      ...(notes.length ? { notes } : {}),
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
  const withInfo = p.items.filter((i) => i.conflicts?.length || i.notes?.length);
  if (withInfo.length) {
    L.push('', '## Dossier conflicts and notes', '');
    for (const i of withInfo) {
      L.push(`### ${i.scientificName}`, '');
      for (const c of i.conflicts ?? [])
        L.push(
          `- conflict ${c.field}: dossier ${JSON.stringify(c.dossier)} vs ${c.otherSource} ${JSON.stringify(c.other)}; used the ${c.chosen}`,
        );
      for (const n of i.notes ?? []) L.push(`- ${n}`);
      L.push('');
    }
  }
  if (p.sourceFailures.length)
    L.push('', '## Source failures', '', ...p.sourceFailures.map((f) => `- ${f}`));
  L.push('');
  return L.join('\n');
}

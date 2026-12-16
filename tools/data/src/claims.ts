import type { Conflict } from './conflicts';
import {
  TOLERANCE_SCALE,
  WETLAND_SCALE,
  compareBloom,
  compareCategory,
  comparePh,
  compareRanges,
  humanGate,
} from './conflicts';
import { claimId, type EvidenceClaim } from './evidence';
import { checkRights, type RightsLedger } from './rights';
import { characteristicsA, characteristicsB } from './sources/usda';
import { nwplA, nwplB, type NwplTable } from './sources/nwpl';
import { isSensitiveRank, type NatureServeRanks } from './sources/natureserve';

/** Minimal view of a pack species record (regions/<pack>/species.json). */
export interface PackSpecies {
  id: string;
  scientificName: string;
  synonyms?: string[];
  estimated?: string[];
  review?: string;
  traitReview?: Record<string, unknown>;
  [group: string]: unknown;
}

export type Provenance = EvidenceClaim['packProvenance'];

function get(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** Provenance of a pack leaf: explicit estimate list, group src, yr3Src, or unknown. */
export function packProvenance(
  sp: PackSpecies,
  field: string,
): { value: unknown; provenance: Provenance } {
  const value = get(sp, field);
  if (sp.review === 'reviewed') return { value, provenance: 'reviewed' };
  const tr = sp.traitReview as Record<string, unknown> | undefined;
  if (tr?.[field]) return { value, provenance: 'reviewed' };
  if (sp.estimated?.includes(field)) return { value, provenance: 'estimate' };
  const [group, leaf] = field.split('.');
  const g = get(sp, group ?? '') as Record<string, unknown> | undefined;
  if (leaf && /Yr3$/.test(leaf) && g?.yr3Src === 'estimate')
    return { value, provenance: 'estimate' };
  if (value === undefined || value === null) return { value: null, provenance: 'unknown' };
  const src = g?.src;
  if (src === 'estimate') return { value, provenance: 'estimate' };
  if (src === 'fstg-kit' || src === undefined) return { value, provenance: 'fstg-kit' };
  return { value, provenance: 'sourced' };
}

/** Inventory every estimate leaf in a pack record (first-week step 1). */
export function estimateLeaves(sp: PackSpecies): string[] {
  const out = new Set<string>(sp.estimated ?? []);
  for (const [k, v] of Object.entries(sp)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const g = v as Record<string, unknown>;
    if (g.src === 'estimate') {
      for (const leaf of Object.keys(g))
        if (leaf !== 'src' && leaf !== 'yr3Src') out.add(`${k}.${leaf}`);
    }
    if (g.yr3Src === 'estimate') {
      for (const leaf of Object.keys(g)) if (/Yr3$/.test(leaf)) out.add(`${k}.${leaf}`);
    }
  }
  return [...out].sort();
}

export interface SourceMeta {
  release: string;
  sha256: string;
  accessed: string;
  url: string;
}

export interface ClaimContext {
  sp: PackSpecies;
  taxon: string;
  conceptId: string | null;
  ledger: RightsLedger;
  usda?: { symbol: string; plantId: number; raw: string; meta: SourceMeta };
  nwpl?: { table: NwplTable; meta: SourceMeta; name: string };
  natureserve?: { ranks: NatureServeRanks; meta: SourceMeta };
}

export interface ClaimDraft {
  field: string;
  datasetId: string;
  build: () =>
    | (Omit<
        EvidenceClaim,
        | 'claimId'
        | 'taxon'
        | 'conceptId'
        | 'field'
        | 'source'
        | 'sourceTitle'
        | 'license'
        | 'licenseUrl'
        | 'state'
        | 'confidence'
        | 'review'
        | 'holdReasons'
        | 'packValue'
        | 'packProvenance'
        | 'related'
        | 'accessed'
        | 'contentSha256'
        | 'release'
        | 'url'
      > & { holdReasons?: string[]; packField?: string })
    | null;
  meta: SourceMeta;
}

/** Field priority for a night: site fit first, then size, timing, conservation. */
export const FIELD_PRIORITY = [
  'soil.ph',
  'water.drought',
  'soil.salt',
  'soil.textureClasses',
  'water.wetlandIndicator',
  'light.shadeTolerance',
  'size.matureHeight',
  'bloom.season',
  'conservation.miStateRank',
] as const;

const SEASON_MONTHS: Record<string, number[]> = {
  'early spring': [3, 4],
  'mid spring': [4, 5],
  'late spring': [5, 6],
  spring: [3, 4, 5],
  'early summer': [6],
  'mid summer': [7],
  'late summer': [8],
  summer: [6, 7, 8],
  'early fall': [9],
  'mid fall': [10],
  'late fall': [11],
  fall: [9, 10, 11],
  indeterminate: [],
};

const TEXTURE_CLASS: Record<string, string> = {
  sand: 'coarse',
  loam: 'medium',
  silt: 'medium',
  clay: 'fine',
};

function one(map: Map<string, string[]>, key: string): string | undefined {
  const v = map.get(key);
  return v && v.length === 1 ? v[0] : undefined;
}

function aOne(raw: string, key: string): string | undefined {
  const rows = characteristicsA(raw).filter((r) => r.name === key && r.cultivar === null);
  return rows.length === 1 ? rows[0]!.value : undefined;
}

const FT_TO_M_A = (ft: number) => Math.round((ft / 3.28084) * 1000) / 1000;
const FT_TO_M_B = (ft: number) => Math.round(ft * 0.3048 * 1000) / 1000;

/** Build all candidate drafts for a species from the fetched slices. */
export function draftClaims(ctx: ClaimContext): ClaimDraft[] {
  const drafts: ClaimDraft[] = [];
  const { sp } = ctx;
  if (ctx.usda) {
    const { raw, meta, plantId } = ctx.usda;
    const B = characteristicsB(raw);
    const rec = (name: string) => `plantId=${plantId};characteristic=${name}`;
    drafts.push({
      field: 'soil.ph',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = [aOne(raw, 'pH, Minimum'), aOne(raw, 'pH, Maximum')].map(Number);
        const b = [one(B, 'pH, Minimum'), one(B, 'pH, Maximum')].map(Number);
        if (a.some((x) => !Number.isFinite(x))) return null;
        const packPh = get(sp, 'soil.ph') as [number, number] | null;
        return {
          recordId: `${rec('pH, Minimum')}+pH, Maximum`,
          quotedValue: { min: a[0], max: a[1] },
          normalizedValue: [a[0], a[1]],
          unit: 'pH',
          scope: 'US national species profile; tolerance range, not optimum',
          method: 'deterministic read of two characteristic cells',
          verifier: v('usda-json@1', 'usda-regex@1', [a[0], a[1]], [b[0], b[1]]),
          conflicts: Array.isArray(packPh) ? comparePh(packPh, [a[0]!, a[1]!]) : [],
        };
      },
    });
    drafts.push({
      field: 'water.drought',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = aOne(raw, 'Drought Tolerance');
        if (!a) return null;
        const b = one(B, 'Drought Tolerance');
        const pack = get(sp, 'water.drought');
        return {
          recordId: rec('Drought Tolerance'),
          quotedValue: a,
          normalizedValue: a.toLowerCase(),
          unit: null,
          scope: 'US national species profile',
          method: 'deterministic read; lower-cased',
          verifier: v('usda-json@1', 'usda-regex@1', a.toLowerCase(), b?.toLowerCase()),
          conflicts:
            typeof pack === 'string'
              ? compareCategory(pack, a, TOLERANCE_SCALE, 'drought tolerance')
              : [],
        };
      },
    });
    drafts.push({
      field: 'soil.salt',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = aOne(raw, 'Salinity Tolerance');
        if (!a) return null;
        const b = one(B, 'Salinity Tolerance');
        const pack = get(sp, 'soil.salt');
        return {
          recordId: rec('Salinity Tolerance'),
          quotedValue: a,
          normalizedValue: a.toLowerCase(),
          unit: null,
          scope: 'US national species profile; soil salinity, not road spray',
          method: 'deterministic read; lower-cased',
          verifier: v('usda-json@1', 'usda-regex@1', a.toLowerCase(), b?.toLowerCase()),
          conflicts:
            typeof pack === 'string'
              ? compareCategory(pack, a, TOLERANCE_SCALE, 'salt tolerance')
              : [],
        };
      },
    });
    drafts.push({
      field: 'soil.textureClasses',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const keys = [
          ['coarse', 'Adapted to Coarse Textured Soils'],
          ['medium', 'Adapted to Medium Textured Soils'],
          ['fine', 'Adapted to Fine Textured Soils'],
        ] as const;
        const a = keys.map(([, k]) => aOne(raw, k));
        if (a.some((x) => x === undefined)) return null;
        const b = keys.map(([, k]) => one(B, k));
        const toSet = (xs: (string | undefined)[]) =>
          keys.filter((_, i) => xs[i] === 'Yes').map(([c]) => c);
        const aSet: string[] = toSet(a);
        const conflicts: Conflict[] = [];
        const named = (get(sp, 'soil.textures') as string[] | undefined) ?? [];
        for (const t of named) {
          const cls = TEXTURE_CLASS[t];
          if (cls && !aSet.includes(cls)) {
            conflicts.push({
              kind: 'opposing-category',
              detail: `pack estimate lists ${t} (${cls} class) but USDA says not adapted to ${cls}-textured soils`,
            });
          }
        }
        return {
          recordId: rec('Adapted to Coarse/Medium/Fine Textured Soils'),
          quotedValue: Object.fromEntries(keys.map(([c], i) => [c, a[i]])),
          normalizedValue: aSet,
          unit: null,
          scope: 'US national species profile; texture CLASSES, kept separate from named textures',
          method: 'deterministic read of three Yes/No cells',
          verifier: v('usda-json@1', 'usda-regex@1', aSet, toSet(b)),
          conflicts,
          packField: 'soil.textures',
        };
      },
    });
    drafts.push({
      field: 'light.shadeTolerance',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = aOne(raw, 'Shade Tolerance');
        if (!a) return null;
        const b = one(B, 'Shade Tolerance');
        const levels = (get(sp, 'light.levels') as string[] | undefined) ?? [];
        const conflicts: Conflict[] = [];
        // USDA now publishes Low/Medium/High (older rows: Intolerant/Intermediate/Tolerant).
        const level = /^(low|intolerant)/i.test(a)
          ? 'low'
          : /^(high|tolerant)/i.test(a)
            ? 'high'
            : 'medium';
        if (level === 'low' && levels.includes('shade')) {
          conflicts.push({
            kind: 'opposing-category',
            detail: `USDA shade tolerance ${a} but pack light includes full shade`,
          });
        }
        if (level === 'high' && levels.length === 1 && levels[0] === 'full') {
          conflicts.push({
            kind: 'opposing-category',
            detail: `USDA shade tolerance ${a} but pack light is full sun only`,
          });
        }
        // USDA's newer Low/High wording reads opposite to the USDA Forest Service Silvics shade
        // classes for every tree we checked (balsam fir, black maple and boxelder "Low" vs
        // Silvics "very tolerant"/"tolerant"). Hold it until a second source agrees.
        const suspect = /^(low|high)$/i.test(a.trim());
        return {
          ...(suspect
            ? {
                holdReasons: [
                  `USDA shade "${a}" (Low/High wording) disagrees with Silvics shade classes for checked trees; needs a second source`,
                ],
              }
            : {}),
          recordId: rec('Shade Tolerance'),
          quotedValue: a,
          normalizedValue: a.toLowerCase(),
          unit: null,
          scope: 'US national species profile; does not imply minimum sun hours',
          method: 'deterministic read; lower-cased',
          verifier: v('usda-json@1', 'usda-regex@1', a.toLowerCase(), b?.toLowerCase()),
          conflicts,
          packField: 'light.levels',
        };
      },
    });
    drafts.push({
      field: 'size.matureHeight',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = Number(aOne(raw, 'Height, Mature (feet)'));
        if (!Number.isFinite(a) || a <= 0) return null;
        const b = Number(one(B, 'Height, Mature (feet)'));
        const pack = get(sp, 'size.maxHeight');
        const m = FT_TO_M_A(a);
        return {
          recordId: rec('Height, Mature (feet)'),
          quotedValue: `${a} ft`,
          normalizedValue: m,
          unit: 'm',
          scope: 'US national species profile; wild mature height, not garden year-three size',
          method: 'feet to metres (x 0.3048), 3 dp',
          verifier: v(
            'usda-json@1',
            'usda-regex@1',
            m,
            Number.isFinite(b) ? FT_TO_M_B(b) : undefined,
          ),
          conflicts:
            typeof pack === 'number'
              ? compareRanges([pack, pack], [m, m], 'mature height (m)')
              : [],
          packField: 'size.maxHeight',
        };
      },
    });
    drafts.push({
      field: 'bloom.season',
      datasetId: 'usda-plants-characteristics',
      meta,
      build: () => {
        const a = aOne(raw, 'Bloom Period');
        if (!a) return null;
        const b = one(B, 'Bloom Period');
        const months = SEASON_MONTHS[a.toLowerCase()];
        const pack = (get(sp, 'bloom.months') as number[] | undefined) ?? [];
        return {
          recordId: rec('Bloom Period'),
          quotedValue: a,
          normalizedValue: a.toLowerCase(),
          unit: null,
          scope: 'US national species profile; season word only, months stay with the pack',
          method: 'deterministic read; season-to-month map used only for the conflict check',
          verifier: v('usda-json@1', 'usda-regex@1', a.toLowerCase(), b?.toLowerCase()),
          conflicts: months && months.length ? compareBloom(pack, months) : [],
          packField: 'bloom.months',
        };
      },
    });
  }
  if (ctx.nwpl) {
    const { table, meta, name } = ctx.nwpl;
    drafts.push({
      field: 'water.wetlandIndicator',
      datasetId: 'usace-nwpl-2022',
      meta,
      build: () => {
        const a = nwplA(table, name);
        if (!a.found) return null;
        const b = nwplB(table, name);
        const { MW, NCNE } = a.ratings;
        const pack = get(sp, 'water.wetlandIndicator');
        const conflicts: Conflict[] = [];
        if (MW && NCNE && MW !== NCNE) {
          conflicts.push({
            kind: 'regional-ratings-differ',
            detail: `MW ${MW} vs NCNE ${NCNE}; Michigan spans both regions; subregion check needed`,
          });
        }
        const value = MW && NCNE && MW === NCNE ? MW : (MW ?? NCNE ?? null);
        if (!value) return null;
        if (typeof pack === 'string')
          conflicts.push(...compareCategory(pack, value, WETLAND_SCALE, 'wetland indicator'));
        return {
          recordId: `${a.locator};columns=MW,NCNE`,
          quotedValue: a.ratings,
          normalizedValue: MW === NCNE ? value : a.ratings,
          unit: null,
          scope: 'MW and NCNE national ratings before Great Lakes subregion check',
          method: 'exact name and column; no conversion',
          verifier: v('nwpl-header@1', 'nwpl-scan@1', a.ratings, b.ratings),
          conflicts,
        };
      },
    });
  }
  if (ctx.natureserve?.ranks.found) {
    const { ranks, meta } = ctx.natureserve;
    drafts.push({
      field: 'conservation.miStateRank',
      datasetId: 'natureserve-explorer',
      meta: { ...meta, url: ranks.url ?? meta.url },
      build: () => {
        if (!ranks.miRank) return null;
        const reread = ranks.raw
          ? /"subnationCode":"MI","roundedSRank":"([^"]+)"/.exec(ranks.raw)?.[1]
          : undefined;
        return {
          recordId: `elementGlobalId=${ranks.elementGlobalId};nation=US;subnation=MI`,
          quotedValue: { miRank: ranks.miRank, globalRank: ranks.globalRank },
          normalizedValue: ranks.miRank,
          unit: null,
          scope: 'Michigan subnation rank; check assessment date before use',
          method: 'deterministic read of the MI subnation rank',
          verifier: v('natureserve-json@1', 'natureserve-regex@1', ranks.miRank, reread),
          conflicts: isSensitiveRank(ranks.miRank) ? humanGate('conservation.miStateRank') : [],
        };
      },
    });
  }
  return drafts;
}

function v(a: string, b: string, valueA: unknown, valueB: unknown) {
  return {
    extractorA: a,
    extractorB: b,
    agree: JSON.stringify(valueA) === JSON.stringify(valueB),
    valueA,
    valueB,
  };
}

export interface FinalizeResult {
  claims: EvidenceClaim[];
  rightsHolds: string[];
  skipped: string[];
}

/**
 * Turn drafts into claims: rights gate first (fail closed), then verifier, then
 * conflicts, then the state rule. Only unknown/estimate pack leaves can become
 * `pending` (proposed sourced); fstg-kit values get a corroboration claim that
 * is pending only when it agrees; reviewed leaves are never touched.
 */
export function finalizeClaims(
  ctx: ClaimContext,
  drafts: ClaimDraft[],
  opts: { maxClaims?: number; skipFields?: Set<string> } = {},
): FinalizeResult {
  const claims: EvidenceClaim[] = [];
  const rightsHolds: string[] = [];
  const skipped: string[] = [];
  const order = (f: string) => {
    const i = (FIELD_PRIORITY as readonly string[]).indexOf(f);
    return i < 0 ? 99 : i;
  };
  for (const d of [...drafts].sort((a, b) => order(a.field) - order(b.field))) {
    if (opts.skipFields?.has(`${d.field}|${d.datasetId}`)) {
      skipped.push(`${d.field}: already has a claim from ${d.datasetId}`);
      continue;
    }
    if (claims.length >= (opts.maxClaims ?? 5)) {
      skipped.push(`${d.field}: nightly per-taxon cap reached`);
      continue;
    }
    const r = checkRights(ctx.ledger, d.datasetId, d.field);
    if (!r.allowed || !r.dataset) {
      rightsHolds.push(`${ctx.sp.id} ${d.field}: ${r.reason}`);
      continue;
    }
    const built = d.build();
    if (!built) {
      skipped.push(`${d.field}: no value in ${d.datasetId}`);
      continue;
    }
    const ownPack = packProvenance(ctx.sp, d.field);
    const related = built.packField ? packProvenance(ctx.sp, built.packField) : null;
    const holdReasons = [...(built.holdReasons ?? [])];
    if (!built.verifier.agree) holdReasons.push('blind second extractor disagrees');
    if (built.conflicts.length)
      holdReasons.push(...built.conflicts.map((c) => `${c.kind}: ${c.detail}`));
    if (ownPack.provenance === 'reviewed')
      holdReasons.push('pack leaf is human-reviewed; never overwritten');
    const normalizedValue = built.normalizedValue;
    const claim: EvidenceClaim = {
      claimId: claimId({
        speciesId: ctx.sp.id,
        field: d.field,
        source: d.datasetId,
        release: d.meta.release,
        normalizedValue,
      }),
      taxon: ctx.taxon,
      conceptId: ctx.conceptId,
      field: d.field,
      source: d.datasetId,
      sourceTitle: r.dataset.title,
      release: d.meta.release,
      url: d.meta.url,
      recordId: built.recordId,
      accessed: d.meta.accessed,
      license: r.dataset.license,
      licenseUrl: r.dataset.licenseUrl,
      contentSha256: d.meta.sha256,
      quotedValue: built.quotedValue,
      normalizedValue,
      unit: built.unit,
      scope: built.scope,
      method: built.method,
      packValue: ownPack.value ?? null,
      packProvenance: ownPack.provenance,
      related: related
        ? { field: built.packField!, value: related.value ?? null, provenance: related.provenance }
        : null,
      verifier: built.verifier,
      conflicts: built.conflicts,
      holdReasons,
      state: holdReasons.length ? 'held' : 'pending',
      confidence: null,
      review: null,
    };
    claims.push(claim);
  }
  return { claims, rightsHolds, skipped };
}

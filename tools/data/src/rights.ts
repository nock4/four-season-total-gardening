import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IMAGE_LICENSES } from './photos/licence';
import { parseYaml, type YamlValue } from './yaml';

/** Licences the loop may extract from without a human packaging decision. */
export const AUTO_ELIGIBLE = ['US-PD-federal', 'CC0-1.0', 'CC-BY-4.0'] as const;
export type AutoLicense = (typeof AUTO_ELIGIBLE)[number];

const LICENSE_URL_PATTERNS: Record<AutoLicense, RegExp> = {
  'US-PD-federal':
    /^https:\/\/(www\.usda\.gov\/policies-and-links|www\.law\.cornell\.edu\/uscode\/text\/17\/105)$/,
  'CC0-1.0': /^https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/legalcode$/,
  'CC-BY-4.0':
    /^https:\/\/(creativecommons\.org\/licenses\/by\/4\.0\/legalcode|explorer\.natureserve\.org\/AboutTheData\/UseGuidelinesCitations|www\.usanpn\.org\/about\/terms#DataUse)$/,
};

export type DatasetStatus = 'use' | 'link' | 'ref' | 'skip';
/**
 * How the loop may read a dataset. `api-records` = record-level reads limited to the
 * dataset's `recordFields` (e.g. stateProvince + county), never coordinates.
 */
export type AccessMode = 'archive' | 'api' | 'api-facet' | 'api-records' | 'link';
const ACCESS_MODES = ['archive', 'api', 'api-facet', 'api-records', 'link'];
/** Image licences a dataset may list. */
const IMAGE_OK: readonly string[] = IMAGE_LICENSES;

export interface DatasetRights {
  id: string;
  title: string;
  publisher: string;
  version?: string;
  access: AccessMode;
  url: string;
  license: string;
  licenseUrl: string;
  fields: string[];
  status: DatasetStatus;
  credit: string;
  exclude?: string;
  geography?: string;
  gbifDatasetKey?: string;
  /** Further access modes allowed besides `access` (e.g. api-records next to api-facet). */
  alsoAccess?: AccessMode[];
  /** For api-records: the only record fields the loop may request and keep. */
  recordFields?: string[];
  /**
   * Image datasets only (field `image`): the per-file licences accepted from this source.
   * Images carry their own licence per file, so the dataset licence is `per-image` and the
   * photo tool checks each file against this list (tools/data/src/photos/licence.ts).
   */
  imageLicenses?: string[];
}

export interface RightsLedger {
  version: number;
  updated: string;
  datasets: DatasetRights[];
}

export interface RightsDecision {
  allowed: boolean;
  reason: string;
  dataset?: DatasetRights;
}

export const DEFAULT_RIGHTS_PATH = fileURLToPath(new URL('../rights.yaml', import.meta.url));

function str(v: YamlValue | undefined, what: string): string {
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string' || v.trim() === '') throw new Error(`rights.yaml: ${what} missing`);
  return v;
}

export function parseRights(text: string): RightsLedger {
  const doc = parseYaml(text);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc))
    throw new Error('rights.yaml: not a map');
  const ds = doc.datasets;
  if (!Array.isArray(ds)) throw new Error('rights.yaml: datasets missing');
  const seen = new Set<string>();
  const datasets = ds.map((d, i): DatasetRights => {
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error(`dataset ${i} not a map`);
    const id = str(d.id, `datasets[${i}].id`);
    if (seen.has(id)) throw new Error(`rights.yaml: duplicate dataset ${id}`);
    seen.add(id);
    const fields = d.fields;
    if (!Array.isArray(fields) || fields.some((f) => typeof f !== 'string')) {
      throw new Error(`rights.yaml: ${id}.fields must be a list of strings`);
    }
    const status = str(d.status, `${id}.status`);
    if (!['use', 'link', 'ref', 'skip'].includes(status)) throw new Error(`${id}: bad status`);
    const access = str(d.access, `${id}.access`);
    if (!ACCESS_MODES.includes(access)) throw new Error(`${id}: bad access`);
    const out: DatasetRights = {
      id,
      title: str(d.title, `${id}.title`),
      publisher: str(d.publisher, `${id}.publisher`),
      access: access as AccessMode,
      url: str(d.url, `${id}.url`),
      license: str(d.license, `${id}.license`),
      licenseUrl: str(d.licenseUrl, `${id}.licenseUrl`),
      fields: fields as string[],
      status: status as DatasetStatus,
      credit: str(d.credit, `${id}.credit`),
    };
    if (d.version !== undefined) out.version = str(d.version, `${id}.version`);
    if (typeof d.exclude === 'string') out.exclude = d.exclude;
    if (typeof d.geography === 'string') out.geography = d.geography;
    if (typeof d.gbifDatasetKey === 'string') out.gbifDatasetKey = d.gbifDatasetKey;
    if (d.alsoAccess !== undefined) {
      const a = d.alsoAccess;
      if (!Array.isArray(a) || a.some((x) => typeof x !== 'string' || !ACCESS_MODES.includes(x)))
        throw new Error(`rights.yaml: ${id}.alsoAccess must list access modes`);
      out.alsoAccess = a as AccessMode[];
    }
    if (d.recordFields !== undefined) {
      const r = d.recordFields;
      if (!Array.isArray(r) || r.some((x) => typeof x !== 'string'))
        throw new Error(`rights.yaml: ${id}.recordFields must be a list of strings`);
      out.recordFields = r as string[];
    }
    if (d.imageLicenses !== undefined) {
      const l = d.imageLicenses;
      if (!Array.isArray(l) || l.some((x) => typeof x !== 'string' || !IMAGE_OK.includes(x)))
        throw new Error(`rights.yaml: ${id}.imageLicenses must list allowed image licences`);
      if (!out.fields.every((f) => f === 'image'))
        throw new Error(`rights.yaml: ${id} lists imageLicenses but has non-image fields`);
      out.imageLicenses = l as string[];
    }
    if (out.fields.includes('image') && out.status === 'use' && !out.imageLicenses?.length)
      throw new Error(`rights.yaml: ${id} is an image dataset without imageLicenses`);
    if (
      (out.access === 'api-records' || out.alsoAccess?.includes('api-records')) &&
      !out.recordFields?.length
    )
      throw new Error(`rights.yaml: ${id} allows api-records but lists no recordFields`);
    return out;
  });
  return { version: Number(doc.version), updated: String(doc.updated), datasets };
}

export function loadRights(path = DEFAULT_RIGHTS_PATH): RightsLedger {
  return parseRights(readFileSync(path, 'utf8'));
}

/** Words that always deny, whatever the licence id claims. */
const DENY_MARKERS =
  /(^|[-_ ])(NC|ND|SA)([-_ ]|$)|noncommercial|no-?deriv|share-?alike|unknown|custom|permission|mixed/i;

/**
 * The gate. Fails closed: unknown dataset, field not listed, access mode
 * mismatch, non-`use` status, NC/ND/SA or unknown licence, licence URL that
 * does not match the licence id, or missing credit all deny.
 */
export function checkRights(
  ledger: RightsLedger,
  datasetId: string,
  field: string,
  access?: AccessMode,
  observedLicense?: string,
): RightsDecision {
  const dataset = ledger.datasets.find((d) => d.id === datasetId);
  if (!dataset) return { allowed: false, reason: `dataset ${datasetId} not in allowlist` };
  if (dataset.status !== 'use') {
    return { allowed: false, reason: `${datasetId} is ${dataset.status}-only`, dataset };
  }
  if (DENY_MARKERS.test(dataset.license)) {
    return {
      allowed: false,
      reason: `${datasetId} licence ${dataset.license} is not eligible`,
      dataset,
    };
  }
  if (!(AUTO_ELIGIBLE as readonly string[]).includes(dataset.license)) {
    return {
      allowed: false,
      reason: `${datasetId} licence ${dataset.license} not auto-eligible`,
      dataset,
    };
  }
  const pattern = LICENSE_URL_PATTERNS[dataset.license as AutoLicense];
  if (!pattern.test(dataset.licenseUrl)) {
    return {
      allowed: false,
      reason: `${datasetId} licence URL does not match ${dataset.license}`,
      dataset,
    };
  }
  if (!dataset.credit.trim())
    return { allowed: false, reason: `${datasetId} has no credit line`, dataset };
  if (!dataset.fields.includes(field)) {
    return { allowed: false, reason: `${datasetId} field ${field} not allowlisted`, dataset };
  }
  if (access && access !== dataset.access && !dataset.alsoAccess?.includes(access)) {
    return {
      allowed: false,
      reason: `${datasetId} access ${access} != ${dataset.access}`,
      dataset,
    };
  }
  if (observedLicense !== undefined && normalizeLicense(observedLicense) !== dataset.license) {
    return {
      allowed: false,
      reason: `${datasetId} licence drift: observed ${observedLicense}, allowlisted ${dataset.license}`,
      dataset,
    };
  }
  return { allowed: true, reason: 'allowlisted', dataset };
}

/** Record fields a dataset allows for api-records reads (empty = none). */
export function allowedRecordFields(ledger: RightsLedger, datasetId: string): string[] {
  const d = ledger.datasets.find((x) => x.id === datasetId);
  if (!d || !(d.access === 'api-records' || d.alsoAccess?.includes('api-records'))) return [];
  return [...(d.recordFields ?? [])];
}

/** Map licence strings seen in the wild (GBIF enums, CC URLs) to ledger ids. */
export function normalizeLicense(raw: string): string {
  const s = raw.trim();
  if (/publicdomain\/zero\/1\.0|^CC0_1_0$|^CC0[- ]?1\.0$/i.test(s)) return 'CC0-1.0';
  if (/licenses\/by\/4\.0|^CC_BY_4_0$|^CC[- ]BY[- ]4\.0$/i.test(s)) return 'CC-BY-4.0';
  if (/by-nc|CC_BY_NC/i.test(s)) return 'CC-BY-NC-4.0';
  if (/^US-PD-federal$/.test(s)) return s;
  return `unrecognised:${s}`;
}

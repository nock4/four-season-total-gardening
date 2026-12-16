import type { PoliteClient } from '../http';
import type { RightsLedger } from '../rights';
import { checkRights } from '../rights';

/** Michigan coarse regions used by the queue and voucher checks. */
export type MiRegion = 'UP' | 'north-LP' | 'south-LP';

/**
 * Coarse peninsula band from a point, computed in memory and never stored.
 * UP: north of the Straits, or west of Green Bay's shore above 45 N.
 * Northern LP: above roughly the Bay City-Muskegon line (43.6 N).
 */
export function regionBand(lat: number, lon: number): MiRegion {
  if (lat >= 45.85 || (lat >= 45.0 && lon < -86.7)) return 'UP';
  if (lat >= 43.6) return 'north-LP';
  return 'south-LP';
}

/** The three dry-run counties, one per band (GADM level-2 ids, Michigan = USA.23_1). */
export const DRY_RUN_COUNTIES: { name: string; region: MiRegion; gadm: string }[] = [
  { name: 'Marquette', region: 'UP', gadm: 'USA.23.56_1' },
  { name: 'Cheboygan', region: 'north-LP', gadm: '' },
  { name: 'Kalamazoo', region: 'south-LP', gadm: '' },
];

const GBIF = 'https://api.gbif.org/v1';
const DAY = 86_400_000;

export async function gbifBackboneKey(client: PoliteClient, name: string): Promise<number | null> {
  const { body } = await client.get(
    `${GBIF}/species/match?name=${encodeURIComponent(name)}&kingdom=Plantae&strict=true`,
    `gbif-match-${name}.json`,
    { maxAgeMs: 30 * DAY },
  );
  const j = JSON.parse(body.toString('utf8')) as {
    usageKey?: number;
    matchType?: string;
    rank?: string;
  };
  if (!j.usageKey || j.matchType !== 'EXACT') return null;
  return j.usageKey;
}

export async function gadmCountyId(client: PoliteClient, county: string): Promise<string | null> {
  const { body } = await client.get(
    `${GBIF}/geocode/gadm/search?gadmLevel=2&gadmGid=USA.23_1&q=${encodeURIComponent(county)}&limit=5`,
    `gbif-gadm-${county}.json`,
    { maxAgeMs: 365 * DAY },
  );
  const j = JSON.parse(body.toString('utf8')) as { results: { id: string; name: string }[] };
  return j.results.find((r) => r.name === county)?.id ?? null;
}

export interface VoucherFacet {
  taxonKey: number;
  datasets: string[];
  total: number;
  managed: number;
  byCounty: Record<string, number>;
  byDataset: Record<string, number>;
  url: string;
  rightsHeld: string[];
}

/**
 * County counts from cleared voucher datasets only (CC0/CC BY at both dataset
 * and record level). Facets only: no records, no coordinates are fetched.
 */
export async function voucherFacets(
  client: PoliteClient,
  ledger: RightsLedger,
  taxonKey: number,
): Promise<VoucherFacet> {
  const cleared: string[] = [];
  const rightsHeld: string[] = [];
  for (const d of ledger.datasets.filter((x) => x.gbifDatasetKey)) {
    const r = checkRights(ledger, d.id, 'distribution.countyVoucherCount', 'api-facet');
    if (r.allowed) cleared.push(d.gbifDatasetKey!);
    else rightsHeld.push(`${d.id}: ${r.reason}`);
  }
  const base =
    `${GBIF}/occurrence/search?stateProvince=Michigan&taxonKey=${taxonKey}` +
    cleared.map((k) => `&datasetKey=${k}`).join('') +
    '&license=CC0_1_0&license=CC_BY_4_0&basisOfRecord=PRESERVED_SPECIMEN&limit=0';
  const url = `${base}&facet=gadmLevel2Gid&facet=datasetKey&facet=license&facetLimit=120`;
  const { body } = await client.get(url, `gbif-vouchers-${taxonKey}.json`, { maxAgeMs: 30 * DAY });
  const j = JSON.parse(body.toString('utf8')) as {
    count: number;
    facets: { field: string; counts: { name: string; count: number }[] }[];
  };
  const facet = (f: string) =>
    Object.fromEntries(
      (j.facets.find((x) => x.field === f)?.counts ?? []).map((c) => [c.name, c.count]),
    );
  const licenses = Object.keys(facet('LICENSE'));
  for (const l of licenses) {
    if (l !== 'CC0_1_0' && l !== 'CC_BY_4_0')
      throw new Error(`gbif: unexpected licence ${l} in cleared facet`);
  }
  const managedRes = await client.get(
    `${base}&establishmentMeans=MANAGED`,
    `gbif-vouchers-managed-${taxonKey}.json`,
    {
      maxAgeMs: 30 * DAY,
    },
  );
  const managed = (JSON.parse(managedRes.body.toString('utf8')) as { count: number }).count;
  return {
    taxonKey,
    datasets: cleared,
    total: j.count,
    managed,
    byCounty: facet('GADM_LEVEL_2_GID'),
    byDataset: facet('DATASET_KEY'),
    url,
    rightsHeld,
  };
}

// ---------- USA-NPN ----------

const NPN = 'https://services.usanpn.org/npn_portal';
const REQUEST_SRC = 'fstg-data-loop';

export async function npnSpeciesId(client: PoliteClient, name: string): Promise<number | null> {
  const { body } = await client.get(
    `${NPN}/species/getSpecies.json?request_src=${REQUEST_SRC}`,
    'npn-species.json',
    {
      maxAgeMs: 30 * DAY,
    },
  );
  const [genus, species] = name.split(' ');
  const list = JSON.parse(body.toString('utf8')) as {
    species_id: number;
    genus: string;
    species: string;
  }[];
  const hits = list.filter((s) => s.genus === genus && s.species === species);
  return hits.length === 1 ? hits[0]!.species_id : null;
}

export interface NpnSiteYears {
  speciesId: number;
  /** Distinct site-years with any 'yes' observation, by band. Counts only. */
  siteYears: Record<MiRegion, number>;
  /** Distinct site-years with an open-flowers 'yes', by band. */
  flowerSiteYears: Record<MiRegion, number>;
  /** Distinct sites with flowers, by band. */
  flowerSites: Record<MiRegion, number>;
  years: number[];
}

interface NpnRedacted {
  s: number;
  y: number;
  b: MiRegion;
  p: string;
}

/** Strip coordinates before the snapshot is written: keep site id, year, band, phenophase. */
export function redactNpn(raw: Buffer): Buffer {
  const rows = JSON.parse(raw.toString('utf8')) as {
    site_id: number;
    latitude: number;
    longitude: number;
    first_yes_year: number;
    phenophase_description: string;
  }[];
  if (!Array.isArray(rows)) throw new Error('npn: unexpected response');
  const out: NpnRedacted[] = rows.map((r) => ({
    s: r.site_id,
    y: r.first_yes_year,
    b: regionBand(r.latitude, r.longitude),
    p: r.phenophase_description,
  }));
  return Buffer.from(JSON.stringify(out));
}

export async function npnMichiganSiteYears(
  client: PoliteClient,
  speciesId: number,
  startYear = 2015,
  endYear = 2025,
): Promise<NpnSiteYears> {
  const url =
    `${NPN}/observations/getSummarizedData.json?request_src=${REQUEST_SRC}` +
    `&start_date=${startYear}-01-01&end_date=${endYear}-12-31&species_id%5B0%5D=${speciesId}&state%5B0%5D=MI`;
  const { body } = await client.get(url, `npn-mi-${speciesId}-${startYear}-${endYear}.json`, {
    maxAgeMs: 30 * DAY,
    redact: redactNpn,
  });
  const rows = JSON.parse(body.toString('utf8')) as NpnRedacted[];
  const zero = (): Record<MiRegion, number> => ({ UP: 0, 'north-LP': 0, 'south-LP': 0 });
  const sy = new Map<MiRegion, Set<string>>();
  const fsy = new Map<MiRegion, Set<string>>();
  const fs = new Map<MiRegion, Set<number>>();
  const years = new Set<number>();
  for (const r of rows) {
    years.add(r.y);
    sy.set(r.b, (sy.get(r.b) ?? new Set()).add(`${r.s}:${r.y}`));
    if (/open flowers/i.test(r.p)) {
      fsy.set(r.b, (fsy.get(r.b) ?? new Set()).add(`${r.s}:${r.y}`));
      fs.set(r.b, (fs.get(r.b) ?? new Set()).add(r.s));
    }
  }
  const siteYears = zero();
  const flowerSiteYears = zero();
  const flowerSites = zero();
  for (const b of ['UP', 'north-LP', 'south-LP'] as MiRegion[]) {
    siteYears[b] = sy.get(b)?.size ?? 0;
    flowerSiteYears[b] = fsy.get(b)?.size ?? 0;
    flowerSites[b] = fs.get(b)?.size ?? 0;
  }
  return { speciesId, siteYears, flowerSiteYears, flowerSites, years: [...years].sort() };
}

/** Report rule: propose MI flowering months only with >=3 sites across >=2 years in that band. */
export function npnBloomEligible(n: NpnSiteYears, band: MiRegion): boolean {
  return n.flowerSites[band] >= 3 && n.flowerSiteYears[band] >= 6 && n.years.length >= 2;
}

export interface DatasetCountyFacet {
  dataset: string;
  total: number;
  /** Reader A: JSON facet parse. */
  byCountyA: Record<string, number>;
  /** Reader B: raw regex over the response text. */
  byCountyB: Record<string, number>;
  url: string;
  sha256: string;
}

/**
 * County facet for ONE cleared voucher dataset (so each claim carries exactly
 * one dataset's licence). One request; counts only, no records or coordinates.
 */
export async function countyFacetForDataset(
  client: PoliteClient,
  ledger: RightsLedger,
  taxonKey: number | number[],
  datasetId: string,
): Promise<DatasetCountyFacet> {
  const r = checkRights(ledger, datasetId, 'distribution.countyVoucherCount', 'api-facet');
  const key = ledger.datasets.find((d) => d.id === datasetId)?.gbifDatasetKey;
  if (!r.allowed || !key) throw new Error(`${datasetId}: ${r.reason}`);
  // Several taxon keys (accepted name + synonyms) are OR-ed by GBIF in one request.
  const keys = Array.isArray(taxonKey) ? taxonKey : [taxonKey];
  const url =
    `${GBIF}/occurrence/search?stateProvince=Michigan${keys.map((k) => `&taxonKey=${k}`).join('')}&datasetKey=${key}` +
    '&license=CC0_1_0&license=CC_BY_4_0&basisOfRecord=PRESERVED_SPECIMEN&limit=0' +
    '&facet=gadmLevel2Gid&facet=license&facetLimit=120';
  const { snap, body } = await client.get(url, `gbif-county-${datasetId}-${keys.join('-')}.json`, {
    maxAgeMs: 30 * DAY,
  });
  const text = body.toString('utf8');
  const j = JSON.parse(text) as {
    count: number;
    facets: { field: string; counts: { name: string; count: number }[] }[];
  };
  for (const l of j.facets.find((x) => x.field === 'LICENSE')?.counts ?? []) {
    if (l.name !== 'CC0_1_0' && l.name !== 'CC_BY_4_0')
      throw new Error(`gbif: unexpected licence ${l.name} in cleared facet`);
  }
  const byCountyA = Object.fromEntries(
    (j.facets.find((x) => x.field === 'GADM_LEVEL_2_GID')?.counts ?? []).map((c) => [
      c.name,
      c.count,
    ]),
  );
  const byCountyB: Record<string, number> = {};
  for (const m of text.matchAll(/"name"\s*:\s*"(USA\.23\.\d+_1)"\s*,\s*"count"\s*:\s*(\d+)/g))
    byCountyB[m[1]!] = Number(m[2]);
  return {
    dataset: datasetId,
    total: j.count,
    byCountyA,
    byCountyB,
    url: url.replace(/&facet=.*$/, ''),
    sha256: snap.sha256,
  };
}

export interface CountyRecordRead {
  /** Datasets actually queried (rights-cleared for api-records). */
  datasets: string[];
  /** Records read (all pages), and records with a Michigan county field. */
  read: number;
  total: number;
  /** Reader A / B per dataset id: county -> record count. */
  byDatasetA: Record<string, Record<string, number>>;
  byDatasetB: Record<string, Record<string, number>>;
  urls: string[];
  sha256: string[];
}

/** Snapshot redaction: keep only the allowlisted record fields (+ datasetKey); drop the rest. */
export function redactRecords(keep: string[]) {
  return (raw: Buffer): Buffer => {
    const j = JSON.parse(raw.toString('utf8')) as {
      count: number;
      endOfRecords: boolean;
      results: Record<string, unknown>[];
    };
    return Buffer.from(
      JSON.stringify({
        count: j.count,
        endOfRecords: j.endOfRecords,
        results: (j.results ?? []).map((r) =>
          Object.fromEntries(['datasetKey', ...keep].filter((k) => k in r).map((k) => [k, r[k]])),
        ),
      }),
    );
  };
}

/** Reader A: tidy the verbatim county text ("Washtenaw Co.", "SAINT JOSEPH COUNTY"). */
export function countyA(raw: string, names: Set<string>): string | null {
  const t = raw
    .trim()
    .replace(/\s*\(.*\)$/, '')
    .replace(/[.,;:]+$/, '')
    .replace(/\s+(county|co\.?|cty\.?)$/i, '')
    .replace(/^saint\s+/i, 'St. ')
    .replace(/^st\.?\s+/i, 'St. ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/^St\. /, 'St. ');
  const fixed = t === 'Grand Traverse' || t === 'Grand traverse' ? 'Grand Traverse' : t;
  return names.has(fixed) ? fixed : null;
}

/** Reader B: letters-only comparison against the county list (independent of reader A). */
export function countyB(raw: string, names: Set<string>): string | null {
  const key = (s: string) =>
    s
      .toLowerCase()
      .replace(/\bsaint\b/g, 'st')
      .replace(/\b(county|co|cty)\b/g, '')
      .replace(/[^a-z]/g, '');
  const k = key(raw);
  if (!k) return null;
  for (const n of names) if (key(n) === k) return n;
  return null;
}

/**
 * County names from record-level reads (stateProvince + county fields only) for the
 * rights-cleared datasets that allow api-records. Up to `maxPages` pages of 300.
 * Coordinates and every other field are stripped before the snapshot is written.
 */
export async function countyRecords(
  client: PoliteClient,
  ledger: RightsLedger,
  taxonKeys: number[],
  datasetIds: string[],
  countyNames: Set<string>,
  maxPages = 4,
): Promise<CountyRecordRead> {
  const allowed: { id: string; key: string; fields: string[] }[] = [];
  for (const id of datasetIds) {
    const r = checkRights(ledger, id, 'distribution.countyVoucherCount', 'api-records');
    const d = ledger.datasets.find((x) => x.id === id);
    if (r.allowed && d?.gbifDatasetKey && d.recordFields?.length)
      allowed.push({ id, key: d.gbifDatasetKey, fields: d.recordFields });
  }
  const out: CountyRecordRead = {
    datasets: allowed.map((a) => a.id),
    read: 0,
    total: 0,
    byDatasetA: {},
    byDatasetB: {},
    urls: [],
    sha256: [],
  };
  if (!allowed.length || !taxonKeys.length) return out;
  const keep = [...new Set(allowed.flatMap((a) => a.fields))];
  const idByKey = new Map(allowed.map((a) => [a.key, a.id]));
  const base =
    `${GBIF}/occurrence/search?stateProvince=Michigan${taxonKeys.map((k) => `&taxonKey=${k}`).join('')}` +
    allowed.map((a) => `&datasetKey=${a.key}`).join('') +
    '&license=CC0_1_0&license=CC_BY_4_0&basisOfRecord=PRESERVED_SPECIMEN&limit=300';
  for (let page = 0; page < maxPages; page++) {
    const url = `${base}&offset=${page * 300}`;
    const { snap, body } = await client.get(
      url,
      `gbif-county-records-${taxonKeys.join('-')}-${allowed.map((a) => a.id.replace('gbif-', '')).join('-')}-p${page}.json`,
      { maxAgeMs: 30 * DAY, redact: redactRecords(keep) },
    );
    const j = JSON.parse(body.toString('utf8')) as {
      count: number;
      endOfRecords: boolean;
      results: { datasetKey?: string; stateProvince?: string; county?: string; license?: string }[];
    };
    out.total = j.count;
    out.urls.push(url);
    out.sha256.push(snap.sha256);
    for (const r of j.results) {
      out.read++;
      const ds = r.datasetKey ? idByKey.get(r.datasetKey) : undefined;
      if (!ds || !r.county || !/^michigan$/i.test(r.stateProvince ?? '')) continue;
      const lic = (r.license ?? '').toLowerCase();
      if (!/publicdomain\/zero|licenses\/by\/4\.0|cc0_1_0|cc_by_4_0/.test(lic) || /by-nc/.test(lic))
        continue; // record-level licence must also be CC0/CC BY
      const a = countyA(r.county, countyNames);
      const b = countyB(r.county, countyNames);
      if (a) (out.byDatasetA[ds] ??= {})[a] = (out.byDatasetA[ds]?.[a] ?? 0) + 1;
      if (b) (out.byDatasetB[ds] ??= {})[b] = (out.byDatasetB[ds]?.[b] ?? 0) + 1;
    }
    if (j.endOfRecords) break;
  }
  return out;
}

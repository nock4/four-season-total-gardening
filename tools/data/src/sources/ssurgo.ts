import type { PoliteClient } from '../http';

/**
 * SSURGO lookup through Soil Data Access (USDA NRCS, public domain).
 *
 * This describes the mapped SITE, never what a plant tolerates, and never
 * backfills species requirements. The point is sent to the federal SDA service
 * only; it is not stored anywhere (snapshots are keyed by map unit, and the
 * output carries no coordinates). Use synthetic points in tests and docs.
 */
export const SDA_URL = 'https://sdmdataaccess.sc.egov.usda.gov/Tabular/post.rest';
const DAY = 86_400_000;

export const SOIL_CAVEATS = [
  'Soil survey map units describe typical soils over areas of several acres, not your exact spot. A home soil test beats this.',
  'Urban land, fill, construction and old gardens often differ from the survey. Treat this as a starting guess and confirm or override it.',
  'pH is shown as the range across the top 30 cm of the main soils, not a single precise number.',
  'This is not a wetland determination and says nothing about legal wetland status.',
] as const;

type SdaTable = string[][];

async function sda(
  client: PoliteClient,
  key: string,
  query: string,
  maxAgeMs: number | undefined = 365 * DAY,
): Promise<Record<string, string>[]> {
  const { body } = await client.get(SDA_URL, key, {
    method: 'POST',
    body: JSON.stringify({ format: 'JSON+COLUMNNAME', query }),
    contentType: 'application/json',
    maxAgeMs,
  });
  const text = body.toString('utf8').trim();
  if (text === '' || text === '{}') return [];
  const j = JSON.parse(text) as { Table?: SdaTable };
  const t = j.Table ?? [];
  const header = t[0] ?? [];
  return t.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

function assertPoint(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('bad point');
  // Michigan bounding box (both peninsulas).
  if (lat < 41.6 || lat > 48.4 || lon < -90.5 || lon > -82.1)
    throw new Error('point outside Michigan');
}

export interface SoilComponentSummary {
  name: string;
  percent: number;
  majorComponent: boolean;
  drainage: string | null;
  textures: string[];
  phTop30: [number, number] | null;
  flags: string[];
}

export interface SoilPreview {
  mukey: string;
  mapUnitName: string;
  surveyArea: string;
  surveyVintage: string | null;
  dominant: SoilComponentSummary | null;
  alternatives: SoilComponentSummary[];
  flags: string[];
  caveats: readonly string[];
  credit: string;
}

const DISTURBED =
  /urban|made land|fill|pits|dumps|udorthents|water|cut and fill|beaches|gravel pits/i;

export async function soilPreview(
  client: PoliteClient,
  lat: number,
  lon: number,
): Promise<SoilPreview> {
  assertPoint(lat, lon);
  // The mukey lookup is the only query that carries the point. It is never
  // served from cache, and its snapshot (one fixed key, overwritten) holds only
  // the returned mukey, not the point.
  const mk = await sda(
    client,
    `sda-point-lookup.json`,
    `SELECT mukey FROM SDA_Get_Mukey_from_intersection_with_WktWgs84('point(${lon.toFixed(5)} ${lat.toFixed(5)})')`,
    0, // never served from cache
  );
  const mukey = mk[0]?.mukey;
  if (!mukey || !/^\d+$/.test(mukey)) throw new Error('no soil map unit at this point');
  return soilPreviewForMukey(client, mukey);
}

export async function soilPreviewForMukey(
  client: PoliteClient,
  mukey: string,
): Promise<SoilPreview> {
  if (!/^\d+$/.test(mukey)) throw new Error('bad mukey');
  const mu = await sda(
    client,
    `sda-mu-${mukey}.json`,
    `SELECT mu.mukey, mu.muname, l.areasymbol, l.areaname, sa.saverest
     FROM mapunit mu JOIN legend l ON l.lkey = mu.lkey JOIN sacatalog sa ON sa.areasymbol = l.areasymbol
     WHERE mu.mukey = ${mukey}`,
  );
  const comps = await sda(
    client,
    `sda-comp-${mukey}.json`,
    `SELECT c.cokey, c.compname, c.comppct_r, c.majcompflag, c.drainagecl,
            h.hzdept_r, h.hzdepb_r, h.ph1to1h2o_r, tg.texdesc
     FROM component c
     LEFT JOIN chorizon h ON h.cokey = c.cokey AND h.hzdept_r < 30
     LEFT JOIN chtexturegrp tg ON tg.chkey = h.chkey AND tg.rvindicator = 'Yes'
     WHERE c.mukey = ${mukey}
     ORDER BY c.comppct_r DESC, c.cokey, h.hzdept_r`,
  );
  return summarizeSoil(mukey, mu[0] ?? {}, comps);
}

/** Pure: turn SDA rows into the preview (ranges, ties, flags; no averaging). */
export function summarizeSoil(
  mukey: string,
  mu: Record<string, string>,
  rows: Record<string, string>[],
): SoilPreview {
  const byComp = new Map<string, Record<string, string>[]>();
  for (const r of rows) byComp.set(r.cokey ?? '', [...(byComp.get(r.cokey ?? '') ?? []), r]);
  const comps: SoilComponentSummary[] = [];
  for (const [, rs] of byComp) {
    const first = rs[0]!;
    const ph = rs.map((r) => Number(r.ph1to1h2o_r)).filter((x) => r_ok(x));
    const textures = [...new Set(rs.map((r) => r.texdesc ?? '').filter((t) => t !== ''))];
    const flags: string[] = [];
    if (DISTURBED.test(first.compname ?? '')) flags.push('disturbed-or-urban');
    if (!first.drainagecl) flags.push('drainage-missing');
    if (ph.length === 0) flags.push('ph-missing');
    comps.push({
      name: first.compname ?? '',
      percent: Number(first.comppct_r) || 0,
      majorComponent: first.majcompflag === 'Yes',
      drainage: first.drainagecl || null,
      textures,
      phTop30: ph.length ? [Math.min(...ph), Math.max(...ph)] : null,
      flags,
    });
  }
  comps.sort((a, b) => b.percent - a.percent);
  const flags: string[] = [];
  const top = comps[0] ?? null;
  if (top && comps[1] && comps[1].percent === top.percent) flags.push('dominant-tie');
  if (DISTURBED.test(mu.muname ?? '')) flags.push('urban-fill-or-disturbed-map-unit');
  if (/^water$/i.test(mu.muname ?? '')) flags.push('water');
  if (!top) flags.push('no-components');
  return {
    mukey,
    mapUnitName: mu.muname ?? '',
    surveyArea: mu.areasymbol ? `${mu.areasymbol} ${mu.areaname ?? ''}`.trim() : '',
    surveyVintage: mu.saverest || null,
    dominant: top,
    alternatives: comps.slice(1).filter((c) => c.percent >= 5),
    flags,
    caveats: SOIL_CAVEATS,
    credit:
      'Soil Survey Staff, Natural Resources Conservation Service, United States Department of Agriculture. Soil Survey Geographic (SSURGO) Database, via Soil Data Access.',
  };
}

function r_ok(x: number): boolean {
  return Number.isFinite(x) && x > 0 && x < 14;
}

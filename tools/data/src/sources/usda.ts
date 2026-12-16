import type { PoliteClient, Snapshot } from '../http';
import { parseRecords } from '../csv';

export const USDA_LIST_URL = 'https://plants.usda.gov/DocumentLibrary/Txt/plantlst.txt';
export const USDA_API = 'https://plantsservices.sc.egov.usda.gov/api';
const DAY = 86_400_000;

export interface UsdaListRow {
  symbol: string;
  synonymSymbol: string;
  nameWithAuthor: string;
  commonName: string;
  family: string;
}

export interface UsdaList {
  sha256: string;
  rows: UsdaListRow[];
}

export async function fetchUsdaList(client: PoliteClient): Promise<UsdaList> {
  const { snap, body } = await client.get(USDA_LIST_URL, 'usda-plantlst.txt', {
    maxAgeMs: 7 * DAY,
  });
  return parseUsdaList(body.toString('utf8'), snap);
}

export function parseUsdaList(text: string, snap: Pick<Snapshot, 'sha256'>): UsdaList {
  const recs = parseRecords(text.replace(/^\uFEFF/, ''));
  const first = recs[0];
  if (!first || !('Symbol' in first) || !('Synonym Symbol' in first)) {
    throw new Error('usda: plantlst.txt columns changed; source stopped');
  }
  return {
    sha256: snap.sha256,
    rows: recs.map((r) => ({
      symbol: r['Symbol'] ?? '',
      synonymSymbol: r['Synonym Symbol'] ?? '',
      nameWithAuthor: r['Scientific Name with Author'] ?? '',
      commonName: r['Common Name'] ?? '',
      family: r['Family'] ?? '',
    })),
  };
}

const INFRA = / (var\.|ssp\.|subsp\.|f\.) /;

/** True if `full` is `name` followed only by an author string (no infraspecific part). */
export function nameMatchesWithAuthor(full: string, name: string): boolean {
  if (full === name) return true;
  if (!full.startsWith(`${name} `)) return false;
  const rest = full.slice(name.length);
  if (INFRA.test(rest)) return false;
  const next = rest.trimStart()[0] ?? '';
  return next === '(' || /[A-Z]/.test(next);
}

export interface CharacteristicRow {
  name: string;
  value: string;
  category: string;
  cultivar: string | null;
  synonymName: string | null;
}

export interface UsdaProfileResult {
  symbol: string;
  plantId: number;
  acceptedSymbol: string;
  hasCharacteristics: boolean;
  snap: Snapshot;
}

export async function fetchUsdaProfile(
  client: PoliteClient,
  symbol: string,
): Promise<UsdaProfileResult> {
  const { snap, body } = await client.get(
    `${USDA_API}/PlantProfile?symbol=${encodeURIComponent(symbol)}`,
    `usda-profile-${symbol}.json`,
    { maxAgeMs: 7 * DAY },
  );
  const j = JSON.parse(body.toString('utf8')) as {
    Id: number;
    Symbol: string;
    AcceptedSymbol?: string;
    HasCharacteristics?: boolean;
  };
  if (typeof j.Id !== 'number') throw new Error(`usda: profile for ${symbol} has no Id`);
  return {
    symbol: j.Symbol,
    plantId: j.Id,
    acceptedSymbol: j.AcceptedSymbol ?? j.Symbol,
    hasCharacteristics: Boolean(j.HasCharacteristics),
    snap,
  };
}

export async function fetchUsdaCharacteristics(
  client: PoliteClient,
  plantId: number,
): Promise<{ raw: string; snap: Snapshot }> {
  const { snap, body } = await client.get(
    `${USDA_API}/PlantCharacteristics/${plantId}`,
    `usda-characteristics-${plantId}.json`,
    { maxAgeMs: 7 * DAY },
  );
  return { raw: body.toString('utf8'), snap };
}

/** Extractor A: structured JSON parse. */
export function characteristicsA(raw: string): CharacteristicRow[] {
  const arr = JSON.parse(raw) as {
    PlantCharacteristicName: string;
    PlantCharacteristicValue: string;
    PlantCharacteristicCategory: string;
    CultivarName: string | null;
    SynonymName: string | null;
  }[];
  if (!Array.isArray(arr)) throw new Error('usda: characteristics not an array');
  return arr.map((r) => ({
    name: r.PlantCharacteristicName,
    value: r.PlantCharacteristicValue,
    category: r.PlantCharacteristicCategory,
    cultivar: r.CultivarName,
    synonymName: r.SynonymName,
  }));
}

/**
 * Extractor B (blind, independent code path): scans the raw response text for
 * name/value pairs without JSON.parse. Used only to cross-check A.
 */
export function characteristicsB(raw: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const str = '"((?:[^"\\\\]|\\\\.)*)"';
  const re = new RegExp(
    `"PlantCharacteristicName"\\s*:\\s*${str}\\s*,\\s*"PlantCharacteristicValue"\\s*:\\s*${str}\\s*,\\s*"PlantCharacteristicCategory"\\s*:\\s*${str}\\s*,\\s*"CultivarName"\\s*:\\s*(null|${str})`,
    'g',
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    if (m[4] !== 'null') continue; // cultivar rows are not species evidence
    const k = JSON.parse(`"${m[1]}"`) as string;
    const v = JSON.parse(`"${m[2]}"`) as string;
    out.set(k, [...(out.get(k) ?? []), v]);
  }
  return out;
}

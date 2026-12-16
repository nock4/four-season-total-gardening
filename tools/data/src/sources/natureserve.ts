import type { PoliteClient } from '../http';

export const NS_SEARCH = 'https://explorer.natureserve.org/api/data/speciesSearch';
const DAY = 86_400_000;

export interface NatureServeRanks {
  found: boolean;
  elementGlobalId?: number;
  scientificName?: string;
  globalRank?: string;
  miRank?: string;
  miNative?: boolean;
  url?: string;
  raw?: string;
}

/**
 * CC BY Explorer slice only: global rank and Michigan subnation rank. No maps,
 * no locations, no Pro content.
 */
export async function natureServeRanks(
  client: PoliteClient,
  name: string,
): Promise<NatureServeRanks> {
  const body = JSON.stringify({
    criteriaType: 'species',
    textCriteria: [{ paramType: 'quickSearch', searchToken: name }],
    pagingOptions: { page: 0, recordsPerPage: 5 },
  });
  const res = await client.get(NS_SEARCH, `natureserve-${name}.json`, {
    method: 'POST',
    body,
    contentType: 'application/json',
    maxAgeMs: 7 * DAY,
    redact: redactNatureServe,
  });
  return parseNatureServe(res.body.toString('utf8'), name);
}

/** Keep only the fields we are allowed and need; drop everything else before caching. */
export function redactNatureServe(raw: Buffer): Buffer {
  const j = JSON.parse(raw.toString('utf8')) as { results?: Record<string, unknown>[] };
  const results = (j.results ?? []).map((r) => ({
    elementGlobalId: r.elementGlobalId,
    scientificName: r.scientificName,
    nsxUrl: r.nsxUrl,
    roundedGRank: r.roundedGRank,
    nations: ((r.nations as { nationCode: string; subnations: Record<string, unknown>[] }[]) ?? [])
      .filter((n) => n.nationCode === 'US')
      .map((n) => ({
        nationCode: n.nationCode,
        subnations: (n.subnations ?? [])
          .filter((s) => s.subnationCode === 'MI')
          .map((s) => ({
            subnationCode: s.subnationCode,
            roundedSRank: s.roundedSRank,
            native: s.native,
          })),
      })),
  }));
  return Buffer.from(JSON.stringify({ results }));
}

export function parseNatureServe(text: string, name: string): NatureServeRanks {
  const j = JSON.parse(text) as {
    results: {
      elementGlobalId: number;
      scientificName: string;
      nsxUrl: string;
      roundedGRank: string;
      nations: {
        nationCode: string;
        subnations: { subnationCode: string; roundedSRank: string; native: boolean }[];
      }[];
    }[];
  };
  const hits = j.results.filter((r) => r.scientificName === name);
  if (hits.length !== 1) return { found: false };
  const r = hits[0]!;
  const mi = r.nations
    .find((n) => n.nationCode === 'US')
    ?.subnations.find((s) => s.subnationCode === 'MI');
  return {
    found: true,
    elementGlobalId: r.elementGlobalId,
    scientificName: r.scientificName,
    globalRank: r.roundedGRank,
    miRank: mi?.roundedSRank,
    miNative: mi?.native,
    url: `https://explorer.natureserve.org${r.nsxUrl}`,
    raw: text,
  };
}

/** Rare or historical ranks need a human gate before any claim goes further. */
export function isSensitiveRank(rank: string | undefined): boolean {
  return !!rank && /^S[123HX]/.test(rank);
}

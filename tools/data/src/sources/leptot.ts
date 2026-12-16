import type { PoliteClient } from '../http';
import { SourceStopped } from '../http';
import { parseRecords } from '../csv';

/**
 * LepTot (Dryad CC0) published Lepidoptera genus totals. HELD: no public,
 * token-free download path exists (checked 2026-12-16):
 * - Dataset + file metadata API is public (CC0 confirmed, file Data_Dryad.csv, 135 KB),
 *   but /api/v2/files/<id>/download and /api/v2/datasets/<doi>/download answer 401
 *   without a bearer token (an account).
 * - The web /downloads/file_stream/<id> path answers 403 to non-browser clients.
 * - No mirror: DataCite lists no related copy and Zenodo has no record of the DOI.
 * We do not create accounts, use a browser to get past the 403, or copy the
 * file by hand, so the fetcher fails closed and reports the hold. Unblock
 * options for a person: Dryad API token (free account) in the loop's env, or a
 * human-downloaded copy committed with its checksum (CC0 allows it).
 */
export const LEPTOT_FILE = 'https://datadryad.org/api/v2/files/4812648/download';

export interface LepTotResult {
  ok: boolean;
  reason?: string;
  byGenus?: Map<string, number>;
}

export async function fetchLepTot(client: PoliteClient): Promise<LepTotResult> {
  try {
    const { body } = await client.get(LEPTOT_FILE, 'leptot-data-dryad.csv', {
      maxAgeMs: 365 * 86_400_000,
    });
    return { ok: true, byGenus: parseLepTot(body.toString('utf8')) };
  } catch (err) {
    if (err instanceof SourceStopped) return { ok: false, reason: err.reason };
    return { ok: false, reason: String(err) };
  }
}

/** Expects a genus column and a numeric total column; anything else stops the source. */
export function parseLepTot(text: string): Map<string, number> {
  const recs = parseRecords(text);
  const first = recs[0];
  if (!first) throw new Error('leptot: empty file');
  const genusCol = Object.keys(first).find((k) => /^genus$/i.test(k.trim()));
  const totalCol = Object.keys(first).find((k) => /lep|total|richness/i.test(k));
  if (!genusCol || !totalCol) throw new Error('leptot: unexpected columns; source stopped');
  const out = new Map<string, number>();
  for (const r of recs) {
    const n = Number(r[totalCol]);
    if (r[genusCol] && Number.isFinite(n)) out.set(r[genusCol]!.trim(), n);
  }
  return out;
}

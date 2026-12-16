import type { PoliteClient, Snapshot } from '../http';
import { listZip, readZipEntry } from '../zip';

export const WCVP_URL = 'https://sftp.kew.org/pub/data-repositories/WCVP/wcvp.zip';
const DAY = 86_400_000;

export interface WcvpName {
  id: string;
  name: string;
  authors: string;
  rank: string;
  status: string;
  acceptedId: string;
  ipni: string;
  family: string;
  lifeform: string;
}

export interface WcvpIndex {
  release: string;
  sha256: string;
  byName: Map<string, WcvpName[]>;
  byId: Map<string, WcvpName>;
  synonymsOf: Map<string, WcvpName[]>;
  /** Accepted plant_name_ids recorded as native (not introduced, not extinct) in TDWG L3 MIC. */
  michiganNative: Set<string>;
}

/** Stable archive: refresh by release; conditional GET at most monthly. */
export async function fetchWcvp(client: PoliteClient): Promise<{ snap: Snapshot; body: Buffer }> {
  return client.get(WCVP_URL, 'wcvp.zip', { maxAgeMs: 30 * DAY });
}

function lines(buf: Buffer): string[] {
  return buf.toString('utf8').split(/\r?\n/);
}

/**
 * Build an index restricted to the names we need (plus their accepted names and
 * synonyms), and the Michigan-native accepted id set from the distribution file.
 */
export function indexWcvp(
  zip: Buffer,
  snap: Pick<Snapshot, 'sha256' | 'lastModified'>,
  wanted: Set<string>,
  opts: { michigan?: boolean } = {},
): WcvpIndex {
  const entries = listZip(zip);
  const namesEntry = entries.find((e) => /wcvp_names\.csv$/.test(e.name));
  const distEntry = entries.find((e) => /wcvp_distribution\.csv$/.test(e.name));
  if (!namesEntry || !distEntry)
    throw new Error('wcvp: expected wcvp_names.csv and wcvp_distribution.csv');

  const michiganNative = new Set<string>();
  if (opts.michigan) {
    const dl = lines(readZipEntry(zip, distEntry));
    const h = (dl[0] ?? '').split('|');
    const iId = h.indexOf('plant_name_id');
    const iArea = h.indexOf('area_code_l3');
    const iIntro = h.indexOf('introduced');
    const iExt = h.indexOf('extinct');
    const iDoubt = h.indexOf('location_doubtful');
    if ([iId, iArea, iIntro].some((i) => i < 0))
      throw new Error('wcvp: distribution columns changed');
    for (let i = 1; i < dl.length; i++) {
      const c = (dl[i] ?? '').split('|');
      if (c[iArea] !== 'MIC') continue;
      if (c[iIntro] !== '0') continue;
      if (iExt >= 0 && c[iExt] === '1') continue;
      if (iDoubt >= 0 && c[iDoubt] === '1') continue;
      michiganNative.add(c[iId] ?? '');
    }
  }

  const nl = lines(readZipEntry(zip, namesEntry));
  const h = (nl[0] ?? '').split('|');
  const col = (n: string) => {
    const i = h.indexOf(n);
    if (i < 0) throw new Error(`wcvp: column ${n} missing (unexpected columns; source stopped)`);
    return i;
  };
  const I = {
    id: col('plant_name_id'),
    name: col('taxon_name'),
    authors: col('taxon_authors'),
    rank: col('taxon_rank'),
    status: col('taxon_status'),
    acc: col('accepted_plant_name_id'),
    ipni: col('ipni_id'),
    family: col('family'),
    lifeform: h.indexOf('lifeform_description'),
  };
  const rows: WcvpName[] = [];
  const toRow = (c: string[]): WcvpName => ({
    id: c[I.id] ?? '',
    name: c[I.name] ?? '',
    authors: c[I.authors] ?? '',
    rank: c[I.rank] ?? '',
    status: c[I.status] ?? '',
    acceptedId: c[I.acc] ?? '',
    ipni: c[I.ipni] ?? '',
    family: c[I.family] ?? '',
    lifeform: I.lifeform >= 0 ? (c[I.lifeform] ?? '') : '',
  });
  // Pass 1: rows whose name is wanted, or accepted Michigan natives.
  const acceptedWanted = new Set<string>();
  for (let i = 1; i < nl.length; i++) {
    const line = nl[i];
    if (!line) continue;
    const c = line.split('|');
    const name = c[I.name] ?? '';
    const id = c[I.id] ?? '';
    if (wanted.has(name) || michiganNative.has(id)) {
      const r = toRow(c);
      rows.push(r);
      if (r.acceptedId) acceptedWanted.add(r.acceptedId);
      acceptedWanted.add(r.id);
    }
  }
  // Pass 2: accepted rows and synonyms of everything matched.
  const have = new Set(rows.map((r) => r.id));
  for (let i = 1; i < nl.length; i++) {
    const line = nl[i];
    if (!line) continue;
    const c = line.split('|');
    const id = c[I.id] ?? '';
    if (have.has(id)) continue;
    if (acceptedWanted.has(id) || acceptedWanted.has(c[I.acc] ?? '')) {
      rows.push(toRow(c));
      have.add(id);
    }
  }
  const byName = new Map<string, WcvpName[]>();
  const byId = new Map<string, WcvpName>();
  const synonymsOf = new Map<string, WcvpName[]>();
  for (const r of rows) {
    byId.set(r.id, r);
    byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
    if (r.status !== 'Accepted' && r.acceptedId) {
      synonymsOf.set(r.acceptedId, [...(synonymsOf.get(r.acceptedId) ?? []), r]);
    }
  }
  return {
    release: snap.lastModified ?? 'unknown',
    sha256: snap.sha256,
    byName,
    byId,
    synonymsOf,
    michiganNative,
  };
}

import type { PoliteClient, Snapshot } from '../http';
import { readXlsx, type XlsxRow } from '../xlsx';

export const NWPL_URL =
  'https://wetland-plants.sec.usace.army.mil/static/reports/2022_NWPL_National.xlsx';
const DAY = 86_400_000;
export const NWPL_REGIONS = ['MW', 'NCNE'] as const;
export type NwplRegion = (typeof NWPL_REGIONS)[number];
const RATINGS = new Set(['OBL', 'FACW', 'FAC', 'FACU', 'UPL', 'NI']);

export interface NwplTable {
  sha256: string;
  headerRow: number;
  columns: Record<string, string>;
  rows: XlsxRow[];
}

export async function fetchNwpl(client: PoliteClient): Promise<{ snap: Snapshot; body: Buffer }> {
  return client.get(NWPL_URL, 'nwpl-2022-national.xlsx', { maxAgeMs: 30 * DAY });
}

export function loadNwpl(body: Buffer, snap: Pick<Snapshot, 'sha256'>): NwplTable {
  const rows = readXlsx(body);
  const header = rows.find((r) => Object.values(r.cells).some((v) => /^scientific name$/i.test(v)));
  if (!header) throw new Error('nwpl: header row not found (unexpected columns; source stopped)');
  const columns: Record<string, string> = {};
  for (const [letter, v] of Object.entries(header.cells)) columns[v.trim()] = letter;
  for (const need of ['MW', 'NCNE']) {
    if (!Object.keys(columns).some((k) => k === need || k.startsWith(`${need} `))) {
      throw new Error(`nwpl: column ${need} missing; source stopped`);
    }
  }
  return { sha256: snap.sha256, headerRow: header.rowNumber, columns, rows };
}

function colFor(t: NwplTable, label: string): string {
  const k = Object.keys(t.columns).find((x) => x === label || x.startsWith(`${label} `));
  if (!k) throw new Error(`nwpl: no column ${label}`);
  return t.columns[k]!;
}

export interface NwplRead {
  found: boolean;
  rowNumber?: number;
  ratings: Partial<Record<NwplRegion, string>>;
  locator?: string;
}

/** Extractor A: header-name lookup, exact scientific name. */
export function nwplA(t: NwplTable, name: string): NwplRead {
  const sci = colFor(t, 'Scientific Name');
  const row = t.rows.find((r) => r.rowNumber > t.headerRow && r.cells[sci] === name);
  if (!row) return { found: false, ratings: {} };
  const ratings: Partial<Record<NwplRegion, string>> = {};
  for (const reg of NWPL_REGIONS) {
    const v = row.cells[colFor(t, reg)] ?? '';
    if (v) ratings[reg] = v;
  }
  return {
    found: true,
    rowNumber: row.rowNumber,
    ratings,
    locator: `sheet1:row=${row.rowNumber};Scientific Name=${name}`,
  };
}

/**
 * Extractor B (blind): scans every cell of every row for the name (any column),
 * then reads cells whose value is a valid rating under headers equal to MW/NCNE,
 * re-deriving the column letters from the header row itself.
 */
export function nwplB(t: NwplTable, name: string): NwplRead {
  const header = t.rows.find((r) => r.rowNumber === t.headerRow)!;
  const letters: Partial<Record<NwplRegion, string>> = {};
  for (const [L, v] of Object.entries(header.cells)) {
    const k = v.split(/\s+/)[0] as NwplRegion;
    if ((NWPL_REGIONS as readonly string[]).includes(k)) letters[k] = L;
  }
  const hits = t.rows.filter(
    (r) =>
      r.rowNumber > t.headerRow &&
      Object.values(r.cells).some((v) => v.toLowerCase() === name.toLowerCase()),
  );
  if (hits.length !== 1) return { found: false, ratings: {} };
  const row = hits[0]!;
  const ratings: Partial<Record<NwplRegion, string>> = {};
  for (const reg of NWPL_REGIONS) {
    const v = row.cells[letters[reg] ?? ''] ?? '';
    if (RATINGS.has(v)) ratings[reg] = v;
  }
  return { found: true, rowNumber: row.rowNumber, ratings };
}

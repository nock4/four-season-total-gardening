/**
 * "Name a plant": resolve any common name, Latin name, synonym or species id (with typos)
 * to a species in the region pack. Pure and deterministic, so the palette, the AI reply
 * parser and tests all agree on what a name means.
 */
import type { Species } from '@fstg/schemas';

/** Lower-case, strip accents, apostrophes and punctuation, collapse spaces. */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’‘`]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Optimal string alignment distance (Levenshtein plus adjacent swaps). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => [i, ...Array<number>(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0]![j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  return d[m]![n]!;
}

/** 1 = identical, 0 = nothing alike. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const l = Math.max(a.length, b.length);
  return l ? 1 - editDistance(a, b) / l : 0;
}

/** Plural and spelling variants people type ("asters", "milkweeds", "colour"). */
const singular = (w: string) =>
  w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
const tokens = (s: string) => s.split(' ').filter(Boolean).map(singular);

export interface NameMatch {
  species: Species;
  score: number;
  /** Which name matched (shown as "matched Latin name ..."). */
  matched: string;
  kind: 'id' | 'common' | 'latin' | 'synonym';
}

function scoreName(q: string, name: string): number {
  const n = normName(name);
  if (!n) return 0;
  if (n === q) return 1;
  const qt = tokens(q);
  const nt = tokens(n);
  if (qt.join(' ') === nt.join(' ')) return 0.99;
  // whole-string similarity (typos)
  let best = similarity(qt.join(' '), nt.join(' '));
  // every query word matches some name word closely (word order / extra words)
  if (qt.length) {
    const per = qt.map((t) => Math.max(...nt.map((w) => (w === t ? 1 : similarity(t, w)))));
    const avg = per.reduce((a, b) => a + b, 0) / per.length;
    const cover = Math.min(1, qt.length / nt.length);
    best = Math.max(best, avg * (0.8 + 0.2 * cover) - (Math.min(...per) < 0.6 ? 0.25 : 0));
  }
  // a prefix of the name ("culver" -> "culvers root")
  if (q.length >= 4 && n.startsWith(q)) best = Math.max(best, 0.86);
  return best;
}

/** All species ranked by how well `query` names them (best first, score > 0.5). */
export function rankNames(all: readonly Species[], query: string): NameMatch[] {
  const q = normName(query);
  if (!q) return [];
  const out: NameMatch[] = [];
  for (const s of all) {
    const cands: [string, NameMatch['kind']][] = [
      [s.id.replace(/-/g, ' '), 'id'],
      [s.commonName, 'common'],
      [s.scientificName, 'latin'],
      ...s.synonyms.map((x) => [x, 'synonym'] as [string, NameMatch['kind']]),
    ];
    let best: NameMatch | null = null;
    for (const [name, kind] of cands) {
      const sc = scoreName(q, name) - (kind === 'synonym' ? 0.01 : 0);
      if (!best || sc > best.score) best = { species: s, score: sc, matched: name, kind };
    }
    if (best && best.score > 0.5) out.push(best);
  }
  return out.sort(
    (a, b) => b.score - a.score || a.species.commonName.localeCompare(b.species.commonName),
  );
}

export type Resolution =
  | { status: 'found'; match: NameMatch; exact: boolean }
  | { status: 'ambiguous'; options: NameMatch[] }
  | { status: 'missing'; options: NameMatch[] };

/**
 * Resolve a name to one species. `found` needs a confident match (0.8+) that clearly beats
 * the runner-up; close calls come back as `ambiguous` so nobody gets a plant they didn't ask for.
 */
export function resolveName(all: readonly Species[], query: string): Resolution {
  const direct = all.find((s) => s.id === query.trim());
  if (direct)
    return {
      status: 'found',
      match: { species: direct, score: 1, matched: direct.id, kind: 'id' },
      exact: true,
    };
  const ranked = rankNames(all, query);
  const [a, b] = ranked;
  if (a && a.score >= 0.97 && (!b || b.score < a.score - 0.01))
    return { status: 'found', match: a, exact: true };
  if (a && a.score >= 0.8 && (!b || a.score - b.score >= 0.06))
    return { status: 'found', match: a, exact: false };
  if (a && a.score >= 0.7) return { status: 'ambiguous', options: ranked.slice(0, 4) };
  return { status: 'missing', options: ranked.slice(0, 3) };
}

// ---------------------------------------------------------------- suggestions (local only)

export interface PlantSuggestion {
  name: string;
  note: string;
  /** ISO date the gardener asked for it. */
  date: string;
  region: string;
}
const KEY = 'fstg.suggestions';

export function loadSuggestions(): PlantSuggestion[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v as PlantSuggestion[]) : [];
  } catch {
    return [];
  }
}

/** Remember a "please add this plant" request on this device (no server). */
export function addSuggestion(name: string, note: string, region: string): PlantSuggestion[] {
  const clean = name.trim().slice(0, 120);
  const list = loadSuggestions().filter((s) => normName(s.name) !== normName(clean));
  list.push({
    name: clean,
    note: note.trim().slice(0, 500),
    date: new Date().toISOString().slice(0, 10),
    region,
  });
  globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  return list;
}

/** The file a gardener can send to the project (or attach to a GitHub issue). */
export function suggestionsFile(list: PlantSuggestion[]): string {
  return JSON.stringify(
    {
      schema: 'fstg.plant-suggestions',
      version: 1,
      about:
        'Plants people asked to add to a Four Seasons Total Gardening region list. Made on one device; nothing was sent anywhere.',
      suggestions: list,
    },
    null,
    2,
  );
}

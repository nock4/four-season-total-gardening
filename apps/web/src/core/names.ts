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

/**
 * Other common names people use for pack plants (not in the pack's Latin synonyms). Only
 * names that point at one plant; shared names ("blazing star") are left to the ranking.
 */
export const COMMON_ALIASES: Record<string, string[]> = {
  'butterfly-milkweed': ['butterfly weed'],
  'spotted-joe-pye': ['joe pye weed', 'spotted joe pye weed'],
  'red-osier-dogwood': ['red twig dogwood'],
  'oswego-tea': ['scarlet bee balm', 'bee balm'],
  'wild-bergamot': ['purple bee balm'],
  'blackeyed-susan': ['black eyed susan'],
  'american-witch-hazel': ['witch hazel', 'witchhazel'],
  'northern-white-cedar': ['arborvitae', 'white cedar'],
  serviceberry: ['juneberry', 'shadbush', 'saskatoon'],
  'american-smoketree': ['smoke tree', 'smokebush'],
  'golden-alexanders': ['golden alexander'],
  'cardinal-flower': ['cardinal plant'],
  'pennsylvania-sedge': ['penn sedge', 'oak sedge'],
};

export interface PlantCandidate {
  species: Species;
  /** 0–1: 1 = the exact name; under ~0.8 = a guess. */
  confidence: number;
  matched: string;
  kind: NameMatch['kind'];
}
export type PlantResolution =
  | { status: 'found'; best: PlantCandidate; candidates: PlantCandidate[] }
  | { status: 'ambiguous'; candidates: PlantCandidate[] }
  | { status: 'missing'; candidates: PlantCandidate[] };

const toCand = (m: NameMatch): PlantCandidate => ({
  species: m.species,
  confidence: Math.max(0, Math.min(1, Math.round(m.score * 100) / 100)),
  matched: m.matched,
  kind: m.kind,
});

/** Short words must be spelt right; long ones may be off by up to 2 letters. */
function typoOk(q: string, matched: string): boolean {
  const qt = tokens(normName(q));
  const nt = tokens(normName(matched));
  return qt.every((t) =>
    nt.some((w) => {
      if (w === t || w.startsWith(t) || t.startsWith(w)) return true;
      const d = editDistance(t, w);
      return t.length >= 5 ? d <= 2 : d === 0;
    }),
  );
}

/**
 * The one plant resolver: any common name, Latin name, synonym, other common name or id,
 * with accents, apostrophes, plurals and small typos forgiven. Works over the pack plus the
 * garden's own plants (pass them in `all`). Close calls come back as `ambiguous` with every
 * plant the name fits ("aster" → the asters), so nobody gets a plant they didn't ask for.
 */
export function resolvePlant(text: string, all: readonly Species[]): PlantResolution {
  const q = text.trim();
  if (!normName(q)) return { status: 'missing', candidates: [] };
  const direct = all.find((s) => s.id === q);
  if (direct) {
    const best: PlantCandidate = { species: direct, confidence: 1, matched: direct.id, kind: 'id' };
    return { status: 'found', best, candidates: [best] };
  }
  const nq = normName(q);
  // other common names first: an exact alias is as good as the name itself
  for (const s of all)
    for (const a of COMMON_ALIASES[s.id] ?? [])
      if (normName(a) === nq || tokens(normName(a)).join(' ') === tokens(nq).join(' ')) {
        const best: PlantCandidate = { species: s, confidence: 0.98, matched: a, kind: 'common' };
        return { status: 'found', best, candidates: [best] };
      }
  // the same name written as one word or two ("switch grass", "nine bark")
  const squash = (s: string) => tokens(normName(s)).join('');
  const sq = squash(q);
  for (const s of all)
    for (const [n, kind] of [
      [s.commonName, 'common'],
      [s.scientificName, 'latin'],
    ] as const)
      if (n && squash(n) === sq) {
        const confidence = normName(n) === nq ? 1 : 0.97;
        const best: PlantCandidate = { species: s, confidence, matched: n, kind };
        return { status: 'found', best, candidates: [best] };
      }
  const ranked = rankNames(all, q).filter((m) => typoOk(q, m.matched));
  const cands = ranked.map(toCand);
  const [a, b] = ranked;
  if (a && a.score >= 0.97 && (!b || b.score < a.score - 0.01))
    return { status: 'found', best: cands[0]!, candidates: cands.slice(0, 4) };
  if (a && a.score >= 0.8 && (!b || a.score - b.score >= 0.06))
    return { status: 'found', best: cands[0]!, candidates: cands.slice(0, 4) };
  if (a && a.score >= 0.7) {
    const tied = cands.filter((c) => c.confidence >= cands[0]!.confidence - 0.06).slice(0, 6);
    return { status: 'ambiguous', candidates: tied.length > 1 ? tied : cands.slice(0, 4) };
  }
  return { status: 'missing', candidates: cands.slice(0, 3) };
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

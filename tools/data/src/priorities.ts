/**
 * Loop steering: tools/data/priorities.yaml. It changes ORDER only (which existing species
 * the nightly run enriches first, which new species the weekly queue ranks first). It never
 * supplies a plant value.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PackSpecies } from './claims';
import type { EvidenceSidecar } from './evidence';
import { parseYaml, type YamlValue } from './yaml';

// Resolved here, not imported from run.ts, because run.ts imports this module.
export const DEFAULT_PRIORITIES_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'priorities.yaml',
);

const IN = 0.0254;
const LIGHT = ['full', 'part', 'shade'] as const;
const WATER = ['dry', 'medium', 'wet'] as const;
const SALT = ['low', 'medium', 'high'] as const;
/** Pack fields a tier may ask about; each has an evidence field of the same name. */
export const STEERABLE_FIELDS = ['soil.ph', 'soil.salt', 'water.drought'] as const;
export type SteerableField = (typeof STEERABLE_FIELDS)[number];

export interface NightlyTier {
  id: string;
  why: string;
  maxHeightInches?: number;
  light?: string[];
  water?: string[];
  nativeOnly: boolean;
  unknownAny: SteerableField[];
  max?: number;
}

export interface WeeklyBoost {
  id: string;
  why: string;
  score: number;
  roles?: string[];
  genera?: string[];
  light?: string[];
  water?: string[];
  maxHeightInches?: number;
  salt?: string[];
}

export interface Priorities {
  nightly: { cooldownDays: number; maxAttempts: number; tiers: NightlyTier[] };
  weekly: { boosts: WeeklyBoost[]; gapEnrichSlots: number; usdaLookups: number };
}

/** No steering: the loop's original order. Used when the file is absent. */
export const NO_PRIORITIES: Priorities = {
  nightly: { cooldownDays: 0, maxAttempts: 0, tiers: [] },
  weekly: { boosts: [], gapEnrichSlots: 0, usdaLookups: 0 },
};

type Obj = { [k: string]: YamlValue };
const isObj = (v: YamlValue | undefined): v is Obj =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function num(o: Obj, k: string, where: string, min = 0, max = 10_000): number | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw new Error(`priorities: ${where}.${k} must be a number ${min}-${max}`);
  return v;
}

function list(o: Obj, k: string, where: string, allowed?: readonly string[]): string[] | undefined {
  const v = o[k];
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string'))
    throw new Error(`priorities: ${where}.${k} must be a non-empty list of words`);
  const bad = allowed ? (v as string[]).filter((x) => !allowed.includes(x)) : [];
  if (bad.length)
    throw new Error(`priorities: ${where}.${k} has unknown value(s) ${bad.join(', ')}`);
  return v as string[];
}

function text(o: Obj, k: string, where: string): string {
  const v = o[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`priorities: ${where}.${k} is required`);
  return v;
}

const KNOWN_TIER_KEYS = new Set([
  'id',
  'why',
  'maxHeightInches',
  'light',
  'water',
  'nativeOnly',
  'unknownAny',
  'max',
]);
const KNOWN_BOOST_KEYS = new Set([
  'id',
  'why',
  'score',
  'roles',
  'genera',
  'light',
  'water',
  'maxHeightInches',
  'salt',
]);
const ROLES = ['tree', 'shrub', 'sedge', 'grass', 'fern', 'forb', 'vine', 'other'];

/** Parse + validate. Fails closed on any unknown key or value, so a typo can't silently do nothing. */
export function parsePriorities(src: string): Priorities {
  const doc = parseYaml(src);
  if (!isObj(doc) || doc.schema !== 'fstg.data-loop.priorities' || doc.version !== 1)
    throw new Error('priorities: expected schema fstg.data-loop.priorities, version 1');
  const n = isObj(doc.nightly) ? doc.nightly : {};
  const w = isObj(doc.weekly) ? doc.weekly : {};
  const ids = new Set<string>();
  const tiers: NightlyTier[] = (Array.isArray(n.tiers) ? n.tiers : []).map((t, i) => {
    const where = `nightly.tiers[${i}]`;
    if (!isObj(t)) throw new Error(`priorities: ${where} must be a map`);
    const extra = Object.keys(t).filter((k) => !KNOWN_TIER_KEYS.has(k));
    if (extra.length) throw new Error(`priorities: ${where} unknown key(s) ${extra.join(', ')}`);
    const id = text(t, 'id', where);
    if (ids.has(id)) throw new Error(`priorities: duplicate id ${id}`);
    ids.add(id);
    const unknownAny = list(t, 'unknownAny', where, STEERABLE_FIELDS) as SteerableField[];
    if (!unknownAny) throw new Error(`priorities: ${where}.unknownAny is required`);
    if (t.nativeOnly !== undefined && typeof t.nativeOnly !== 'boolean')
      throw new Error(`priorities: ${where}.nativeOnly must be true or false`);
    return {
      id,
      why: text(t, 'why', where),
      maxHeightInches: num(t, 'maxHeightInches', where, 1, 2000),
      light: list(t, 'light', where, LIGHT),
      water: list(t, 'water', where, WATER),
      nativeOnly: t.nativeOnly !== false,
      unknownAny,
      max: num(t, 'max', where, 1, 20),
    };
  });
  const boosts: WeeklyBoost[] = (Array.isArray(w.boosts) ? w.boosts : []).map((b, i) => {
    const where = `weekly.boosts[${i}]`;
    if (!isObj(b)) throw new Error(`priorities: ${where} must be a map`);
    const extra = Object.keys(b).filter((k) => !KNOWN_BOOST_KEYS.has(k));
    if (extra.length) throw new Error(`priorities: ${where} unknown key(s) ${extra.join(', ')}`);
    const id = text(b, 'id', where);
    if (ids.has(id)) throw new Error(`priorities: duplicate id ${id}`);
    ids.add(id);
    const boost: WeeklyBoost = {
      id,
      why: text(b, 'why', where),
      score: num(b, 'score', where, 1, 200) ?? 0,
      roles: list(b, 'roles', where, ROLES),
      genera: list(b, 'genera', where),
      light: list(b, 'light', where, LIGHT),
      water: list(b, 'water', where, WATER),
      maxHeightInches: num(b, 'maxHeightInches', where, 1, 2000),
      salt: list(b, 'salt', where, SALT),
    };
    if (!boost.score) throw new Error(`priorities: ${where}.score is required`);
    if (boost.genera?.some((g) => !/^[A-Z][a-z-]+$/.test(g)))
      throw new Error(`priorities: ${where}.genera needs capitalized genus names`);
    if (!boost.genera && !boost.light && !boost.water && !boost.maxHeightInches && !boost.salt)
      throw new Error(`priorities: ${where} needs genera or at least one site condition`);
    return boost;
  });
  return {
    nightly: {
      cooldownDays: num(n, 'cooldownDays', 'nightly', 0, 365) ?? 28,
      maxAttempts: num(n, 'maxAttempts', 'nightly', 0, 100) ?? 2,
      tiers,
    },
    weekly: {
      boosts,
      gapEnrichSlots: num(w, 'gapEnrichSlots', 'weekly', 0, 50) ?? 0,
      usdaLookups: num(w, 'usdaLookups', 'weekly', 0, 45) ?? 0,
    },
  };
}

export function loadPriorities(path = DEFAULT_PRIORITIES_PATH): Priorities {
  if (!existsSync(path)) return NO_PRIORITIES;
  return parsePriorities(readFileSync(path, 'utf8'));
}

// ---------- nightly ----------

/** Past nightly runs from the committed run logs: taxon id -> dates it was picked. */
export function loadRunHistory(loopDir: string): Map<string, string[]> {
  const dir = join(loopDir, 'runs');
  const out = new Map<string, string[]>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.json') || f.endsWith('-joins.json')) continue;
    const log = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
      date?: string;
      taxa?: unknown;
    };
    if (typeof log.date !== 'string' || !Array.isArray(log.taxa)) continue;
    for (const id of log.taxa)
      if (typeof id === 'string') out.set(id, [...(out.get(id) ?? []), log.date]);
  }
  return out;
}

function packGet(sp: PackSpecies, path: string): unknown {
  let cur: unknown = sp;
  for (const k of path.split('.')) cur = (cur as Record<string, unknown> | null)?.[k];
  return cur;
}

/** Unknown = no evidence claim for the field yet, and the pack value is null or an estimate. */
export function fieldUnknown(
  sp: PackSpecies,
  sidecar: EvidenceSidecar | undefined,
  field: SteerableField,
): boolean {
  if (sidecar?.claims.some((c) => c.field === field)) return false;
  const v = packGet(sp, field);
  if (v === null || v === undefined) return true;
  const section = packGet(sp, field.split('.')[0]!) as { src?: string } | undefined;
  const estimated = (sp as { estimated?: string[] }).estimated ?? [];
  return section?.src === 'estimate' || estimated.includes(field);
}

export function matureHeight(sp: PackSpecies): number | null {
  const s = (sp as { size?: { maxHeight?: number | null; height?: number | null } }).size;
  return s?.maxHeight ?? s?.height ?? null;
}

const anyOf = (have: unknown, want: string[] | undefined) =>
  !want || (Array.isArray(have) && have.some((x) => want.includes(x as string)));

export function tierMatches(
  sp: PackSpecies,
  sidecar: EvidenceSidecar | undefined,
  t: NightlyTier,
): boolean {
  if (
    t.nativeOnly &&
    (sp as { nativity?: { regionNative?: boolean } }).nativity?.regionNative !== true
  )
    return false;
  if (t.maxHeightInches !== undefined) {
    const h = matureHeight(sp);
    if (h === null || h > t.maxHeightInches * IN + 1e-9) return false;
  }
  if (!anyOf(packGet(sp, 'light.levels'), t.light)) return false;
  if (!anyOf(packGet(sp, 'water.levels'), t.water)) return false;
  return t.unknownAny.some((f) => fieldUnknown(sp, sidecar, f));
}

export interface Pick {
  sp: PackSpecies;
  tier: string;
  reason: string;
}

const DAY = 86_400_000;

/**
 * The nightly pick. Priority tiers first, in file order (fewest past attempts, then pack
 * order, inside a tier); then the default rotation (fewest evidence claims, then pack order)
 * for the rest. A taxon picked within `cooldownDays`, or already tried `maxAttempts` times,
 * is left to the default rotation. Deterministic for a given pack, evidence, run logs and date.
 */
export function prioritisedPicks(args: {
  pack: PackSpecies[];
  sidecars: EvidenceSidecar[];
  n: number;
  date: string;
  history: Map<string, string[]>;
  priorities: Priorities;
}): Pick[] {
  const { pack, n, date, history, priorities } = args;
  const cfg = priorities.nightly;
  const byId = new Map(args.sidecars.map((s) => [s.speciesId, s]));
  const today = Date.parse(date);
  const taken = new Set<string>();
  const out: Pick[] = [];
  for (const t of cfg.tiers) {
    const rows: { sp: PackSpecies; i: number; tries: number }[] = [];
    pack.forEach((sp, i) => {
      if (taken.has(sp.id) || !tierMatches(sp, byId.get(sp.id), t)) return;
      const past = (history.get(sp.id) ?? []).filter((d) => d < date);
      if (past.length >= cfg.maxAttempts && cfg.maxAttempts > 0) return;
      const last = past.at(-1);
      if (last && cfg.cooldownDays > 0 && today - Date.parse(last) < cfg.cooldownDays * DAY) return;
      rows.push({ sp, i, tries: past.length });
    });
    rows.sort((a, b) => a.tries - b.tries || a.i - b.i);
    let k = 0;
    for (const r of rows) {
      if (out.length >= n || (t.max !== undefined && k >= t.max)) break;
      const unknown = t.unknownAny.filter((f) => fieldUnknown(r.sp, byId.get(r.sp.id), f));
      out.push({
        sp: r.sp,
        tier: t.id,
        reason: `${unknown.join(', ')} unknown; ${r.tries} earlier run(s)`,
      });
      taken.add(r.sp.id);
      k++;
    }
  }
  const count = new Map(args.sidecars.map((s) => [s.speciesId, s.claims.length]));
  const rest = pack
    .map((sp, i) => ({ sp, i, c: count.get(sp.id) ?? 0 }))
    .filter((x) => !taken.has(x.sp.id))
    .sort((a, b) => a.c - b.c || a.i - b.i);
  for (const x of rest) {
    if (out.length >= n) break;
    out.push({ sp: x.sp, tier: 'default', reason: `${x.c} evidence claims` });
  }
  return out;
}

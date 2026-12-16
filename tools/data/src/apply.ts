/**
 * Apply accepted proposals to the pack (regions/<pack>/species.json + evidence sidecars).
 *
 * Rules (docs/data/RUNBOOK.md, "Applying"):
 * - Held items, claims with a conflict, a hold reason or a blind-reader
 *   disagreement are never applied.
 * - Nativity / legal / safety (edible, toxic) claims must pass a fresh
 *   source-match check against the cached snapshot; no checker = not applied.
 * - A leaf reviewed by a named human is never overwritten.
 * - The pack value must still equal what the proposal saw (stale = skipped).
 * - Idempotent: a second apply of the same file writes nothing.
 * - Every write is staged, validated (schema + evidence rules), backed up with
 *   a rollback manifest in the cache, then gated by the pack/engine tests;
 *   a failing gate rolls back automatically.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { DOSSIER_SOURCE, dossierSourceMatch } from './dossier';
import { join, relative } from 'node:path';
import { Species as SpeciesSchema, check } from '../../../packages/schemas/src/index';
import type { PackSpecies } from './claims';
import {
  listSidecars,
  readSidecar,
  sidecarPath,
  writeAtomic,
  type EvidenceClaim,
} from './evidence';
import { buildCredits, type ProposalFile } from './proposals';
import { checkRights, loadRights, type RightsLedger } from './rights';
import {
  REPO_ROOT,
  detroitDate,
  formatJson,
  formatMd,
  formatSpeciesJson,
  packPaths,
  rollbackRun,
} from './run';
import { wcvpMichiganStatus } from './sources/wcvp';
import { validateEvidence, validateSafety } from './validate';

export const AUTO_REVIEWER = 'vivi-auto (Nick standing approval 2026-12-16)';

export interface Reviewer {
  name: string;
  auto: boolean;
}

/** `vivi-auto` expands to the standing-approval reviewer; anything else is a named human. */
export function resolveReviewer(arg: string | undefined): Reviewer {
  const a = (arg ?? '').trim();
  if (!a) throw new Error('--reviewer is required (vivi-auto, or a full human name)');
  if (a === 'vivi-auto' || a === AUTO_REVIEWER) return { name: AUTO_REVIEWER, auto: true };
  if (/vivi|auto|bot|agent/i.test(a))
    throw new Error(`reviewer "${a}" looks automated; use exactly --reviewer vivi-auto`);
  if (a.split(/\s+/).length < 2) throw new Error('a human reviewer needs a full name');
  return { name: a, auto: false };
}

/** Fields whose claims need a fresh source-match before they can change the pack. */
export function isGatedField(field: string): boolean {
  return (
    /^(nativity|legal|edible|toxic|safety)(\.|$)/.test(field) || field === 'distribution.tdwgL3'
  );
}

export type SourceMatcher = (c: EvidenceClaim) => { ok: boolean; reason: string };

/**
 * Default source-match: re-read the cached snapshot the claim was taken from,
 * confirm its checksum, and re-derive the value with a different reader.
 * Fails closed for any gated field without a checker.
 */
export function defaultSourceMatcher(cacheDir: string, root: string = REPO_ROOT): SourceMatcher {
  let wcvp: Buffer | null = null;
  return (c) => {
    if (c.source === DOSSIER_SOURCE) {
      const regions = join(root, 'regions');
      const dirs = existsSync(regions) ? readdirSync(regions).map((d) => join(regions, d)) : [];
      return dossierSourceMatch(c, dirs);
    }
    if (c.source === 'wcvp' && c.field === 'distribution.tdwgL3') {
      const p = join(cacheDir, 'snapshots', 'wcvp.zip');
      if (!existsSync(p)) return { ok: false, reason: 'WCVP snapshot not in cache' };
      wcvp ??= readFileSync(p);
      const sha = createHash('sha256').update(wcvp).digest('hex');
      if (sha !== c.contentSha256)
        return { ok: false, reason: 'WCVP snapshot changed since the claim; re-run' };
      const id = /plant_name_id=(\d+)/.exec(c.recordId)?.[1];
      if (!id) return { ok: false, reason: 'claim has no plant_name_id' };
      const status = wcvpMichiganStatus(wcvp, id);
      return status === c.normalizedValue
        ? { ok: true, reason: `WCVP re-read: ${status} in MIC` }
        : {
            ok: false,
            reason: `WCVP re-read says ${status}, claim says ${String(c.normalizedValue)}`,
          };
    }
    return { ok: false, reason: `no source-match checker for ${c.source} ${c.field}` };
  };
}

// ---------- claim -> pack leaf mapping ----------

const LEVEL3 = ['low', 'medium', 'high'];
const WETLAND = ['OBL', 'FACW', 'FAC', 'FACU', 'UPL'];

export type Mapping = { path: string; value: unknown; mapped?: string } | { skip: string };

function level3(v: unknown, what: string): Mapping | { value: string; mapped?: string } {
  const s = String(v).toLowerCase();
  if (LEVEL3.includes(s)) return { value: s };
  if (s === 'none')
    return {
      value: 'low',
      mapped: `source says "None"; pack scale low/medium/high has no none, so low`,
    };
  return { skip: `${what} value ${s} is not on the pack scale` };
}

/** Map an evidence claim onto the pack leaf it fills. Unmappable fields stay evidence-only. */
export function mapClaim(c: EvidenceClaim): Mapping {
  const v = c.normalizedValue;
  switch (c.field) {
    case 'soil.ph': {
      if (!Array.isArray(v) || v.length !== 2) return { skip: 'pH is not a [min, max] pair' };
      const [a, b] = v.map(Number) as [number, number];
      if (!(a >= 0 && b <= 14 && a <= b)) return { skip: `pH ${a}-${b} out of range` };
      return { path: 'soil.ph', value: [a, b] };
    }
    case 'water.drought':
    case 'soil.salt': {
      const r = level3(v, c.field);
      return 'skip' in r ? r : { path: c.field, ...r };
    }
    case 'soil.textureClasses': {
      if (!Array.isArray(v) || !v.every((x) => ['coarse', 'medium', 'fine'].includes(String(x))))
        return { skip: 'texture classes not coarse/medium/fine' };
      if (!v.length) return { skip: 'source lists no adapted texture class' };
      return { path: 'soil.textureClasses', value: [...v] };
    }
    case 'water.wetlandIndicator':
      return typeof v === 'string' && WETLAND.includes(v)
        ? { path: 'water.wetlandIndicator', value: v }
        : { skip: 'wetland rating is not a single code (regional ratings differ)' };
    case 'light.shadeTolerance': {
      const s = String(v);
      const lvl = /^(low|intolerant)/i.test(s)
        ? 'low'
        : /^(high|tolerant)/i.test(s)
          ? 'high'
          : /^(medium|intermediate)/i.test(s)
            ? 'medium'
            : null;
      if (!lvl) return { skip: `shade tolerance ${s} not recognised` };
      return {
        path: 'light.shadeTolerance',
        value: lvl,
        ...(lvl !== s.toLowerCase() ? { mapped: `source "${s}" read as ${lvl}` } : {}),
      };
    }
    case 'conservation.miStateRank':
    case 'conservation.globalRank':
      return typeof v === 'string' && v.length <= 16
        ? { path: c.field, value: v }
        : { skip: 'rank is not a short code' };
    default:
      return { skip: `no pack slot for ${c.field} (kept as evidence only)` };
  }
}

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown, groupSrc: string) {
  const [group, leaf] = path.split('.') as [string, string];
  let g = obj[group] as Record<string, unknown> | undefined;
  if (!g) {
    g = { src: groupSrc };
    obj[group] = g;
  }
  g[leaf] = value;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// ---------- proposal files ----------

export interface SpeciesProposalItem {
  speciesId: string;
  scientificName: string;
  candidate: string;
  /** Complete pack record (schema-valid), without traitReview. */
  record: PackSpecies;
  /** Pack leaf -> claim id that sources it. */
  leafClaims: Record<string, string>;
  /** Pack leaf -> note when a source value was mapped onto the pack scale. */
  mapped: Record<string, string>;
  /** Claims that support the record as a whole (nativity, vouchers). */
  supportingClaims: string[];
  /** Leaves left as estimates (flagged in record.estimated or by group src). */
  estimates: string[];
  claims: EvidenceClaim[];
  holds: string[];
  /** Where a garden dossier and a dataset disagreed, and which value the record uses. */
  conflicts?: {
    field: string;
    dossier: unknown;
    other: unknown;
    otherSource: string;
    chosen: string;
  }[];
  /** Non-blocking notes (low-confidence dossier fields, county coverage, ...). */
  notes?: string[];
  /** Ready = every referenced claim passed; held items are listed but never applied. */
  status: 'ready' | 'held';
}

export interface SpeciesProposalFile {
  schema: 'fstg.data-loop.species-proposals';
  version: 1;
  date: string;
  pack: string;
  note: string;
  items: SpeciesProposalItem[];
  sourceFailures: string[];
}

export type AnyProposalFile = ProposalFile | SpeciesProposalFile;

export interface ApplyOutcome {
  kind: 'trait' | 'species';
  speciesId: string;
  field: string;
  claimId?: string;
  result: 'applied' | 'already-applied' | 'skipped';
  reason: string;
  before?: unknown;
  after?: unknown;
}

export interface ApplyResult {
  date: string;
  reviewer: Reviewer;
  file: string;
  applied: number;
  alreadyApplied: number;
  skipped: number;
  outcomes: ApplyOutcome[];
  written: string[];
  manifest: string | null;
  gate: { ran: boolean; ok: boolean; output: string };
}

export interface ApplyOptions {
  proposalsFile: string;
  reviewer: Reviewer;
  pack?: string;
  root?: string;
  cacheDir?: string;
  at?: string;
  ledger?: RightsLedger;
  sourceMatch?: SourceMatcher;
  /** Post-apply gate. Default runs the pack/schema/engine vitest suites. */
  gate?: (root: string) => { ok: boolean; output: string };
  dryRun?: boolean;
}

export function defaultGate(root: string): { ok: boolean; output: string } {
  const r = spawnSync(
    'pnpm',
    ['exec', 'vitest', 'run', 'regions', 'packages/schemas', 'packages/engine'],
    { cwd: root, encoding: 'utf8', timeout: 300_000 },
  );
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return { ok: r.status === 0, output: out.split('\n').slice(-12).join('\n') };
}

interface ClaimCheck {
  ok: boolean;
  reason: string;
}

function claimUsable(
  c: EvidenceClaim,
  ledger: RightsLedger,
  match: SourceMatcher,
  allowReviewed: boolean,
): ClaimCheck {
  if (c.state === 'held') return { ok: false, reason: `held: ${c.holdReasons.join('; ')}` };
  if (c.state === 'rejected') return { ok: false, reason: 'claim was rejected' };
  if (c.state === 'reviewed' && !allowReviewed) return { ok: false, reason: 'already reviewed' };
  if (!c.verifier.agree) return { ok: false, reason: 'blind second extractor disagrees' };
  if (c.conflicts.length) return { ok: false, reason: 'claim has conflicts' };
  if (c.holdReasons.length) return { ok: false, reason: c.holdReasons.join('; ') };
  const r = checkRights(ledger, c.source, c.field);
  if (!r.allowed) return { ok: false, reason: `rights: ${r.reason}` };
  if (isGatedField(c.field)) {
    const m = match(c);
    if (!m.ok) return { ok: false, reason: `source-match failed: ${m.reason}` };
  }
  return { ok: true, reason: 'ok' };
}

function sha(buf: Buffer | string) {
  return createHash('sha256').update(buf).digest('hex');
}

/** Apply one proposals file. Returns outcomes; writes only when something changes. */
export async function applyProposals(opts: ApplyOptions): Promise<ApplyResult> {
  const root = opts.root ?? REPO_ROOT;
  const paths = packPaths(opts.pack, root);
  const cacheDir =
    opts.cacheDir ??
    process.env.FSTG_DATA_CACHE ??
    join(process.env.HOME ?? '.', '.cache', 'fstg-data');
  const at = opts.at ?? new Date().toISOString();
  const ledger = opts.ledger ?? loadRights();
  const match = opts.sourceMatch ?? defaultSourceMatcher(cacheDir, root);
  const file = JSON.parse(readFileSync(opts.proposalsFile, 'utf8')) as AnyProposalFile;
  if (file.pack !== paths.pack)
    throw new Error(`proposals are for ${file.pack}, not ${paths.pack}`);
  const speciesText = readFileSync(paths.speciesFile, 'utf8');
  const pack = JSON.parse(speciesText) as PackSpecies[];
  const byId = new Map(pack.map((s) => [s.id, s]));
  const sidecars = new Map<string, ReturnType<typeof readSidecar>>();
  const sc = (id: string) => {
    if (!sidecars.has(id)) sidecars.set(id, readSidecar(paths.evidenceDir, id));
    return sidecars.get(id)!;
  };
  const touched = new Set<string>();
  const outcomes: ApplyOutcome[] = [];
  let packChanged = false;
  const review = (note: string) => ({
    reviewer: opts.reviewer.name,
    at,
    decision: 'approved' as const,
    note,
    auto: opts.reviewer.auto,
  });

  if (file.schema === 'fstg.data-loop.proposals') {
    for (const it of file.items) {
      const base = {
        kind: 'trait' as const,
        speciesId: it.speciesId,
        field: it.field,
        claimId: it.claimId,
      };
      if (it.change === 'held') {
        outcomes.push({ ...base, result: 'skipped', reason: `held: ${it.holdReasons.join('; ')}` });
        continue;
      }
      const sp = byId.get(it.speciesId);
      const side = sc(it.speciesId);
      const c = side?.claims.find((x) => x.claimId === it.claimId);
      if (!sp || !side || !c) {
        outcomes.push({ ...base, result: 'skipped', reason: 'species or claim not found' });
        continue;
      }
      const m = mapClaim(c);
      if ('skip' in m) {
        outcomes.push({ ...base, result: 'skipped', reason: m.skip });
        continue;
      }
      const tr = (sp.traitReview ?? {}) as Record<string, { claimId: string; auto: boolean }>;
      if (tr[m.path]?.claimId === c.claimId && c.state === 'reviewed') {
        outcomes.push({
          ...base,
          result: 'already-applied',
          reason: `already applied to ${m.path}`,
        });
        continue;
      }
      if (tr[m.path] && !tr[m.path]!.auto) {
        outcomes.push({ ...base, result: 'skipped', reason: `${m.path} was reviewed by a human` });
        continue;
      }
      if (sp.review === 'reviewed') {
        outcomes.push({ ...base, result: 'skipped', reason: 'species is human-reviewed' });
        continue;
      }
      const ok = claimUsable(c, ledger, match, false);
      if (!ok.ok) {
        outcomes.push({ ...base, result: 'skipped', reason: ok.reason });
        continue;
      }
      const current = getPath(sp, m.path);
      if (m.path === c.field && !same(current, c.packValue)) {
        outcomes.push({
          ...base,
          result: 'skipped',
          reason: `pack value changed since the proposal (${JSON.stringify(c.packValue)} -> ${JSON.stringify(current)})`,
        });
        continue;
      }
      setPath(sp as Record<string, unknown>, m.path, m.value, c.source);
      sp.estimated = (sp.estimated ?? []).filter((e) => e !== m.path);
      sp.traitReview = {
        ...(sp.traitReview as object | undefined),
        [m.path]: {
          src: c.source,
          claimId: c.claimId,
          reviewedBy: opts.reviewer.name,
          reviewedAt: at,
          auto: opts.reviewer.auto,
          ...(m.mapped ? { mapped: m.mapped } : {}),
        },
      };
      c.state = 'reviewed';
      c.review = review(`applied to species.json ${m.path}${m.mapped ? `; ${m.mapped}` : ''}`);
      touched.add(it.speciesId);
      packChanged = true;
      outcomes.push({
        ...base,
        result: 'applied',
        reason: m.path,
        before: current,
        after: m.value,
      });
    }
  } else if (file.schema === 'fstg.data-loop.species-proposals') {
    for (const it of file.items) {
      const base = { kind: 'species' as const, speciesId: it.speciesId, field: '(new species)' };
      const existing = byId.get(it.speciesId);
      if (existing) {
        const applied =
          existing.scientificName === it.scientificName &&
          Object.keys((existing.traitReview as object | undefined) ?? {}).length > 0;
        outcomes.push({
          ...base,
          result: applied ? 'already-applied' : 'skipped',
          reason: applied ? 'species already in the pack' : 'id already used by another record',
        });
        continue;
      }
      if (pack.some((s) => s.scientificName === it.scientificName)) {
        outcomes.push({
          ...base,
          result: 'skipped',
          reason: 'scientific name already in the pack',
        });
        continue;
      }
      if (it.status !== 'ready') {
        outcomes.push({ ...base, result: 'skipped', reason: `held: ${it.holds.join('; ')}` });
        continue;
      }
      const claims = new Map(it.claims.map((c) => [c.claimId, structuredClone(c)]));
      const nativity = it.claims.find((c) => c.field === 'distribution.tdwgL3');
      const problems: string[] = [];
      if (!nativity) problems.push('no nativity claim');
      const used = new Set(Object.values(it.leafClaims));
      if (nativity) used.add(nativity.claimId);
      for (const id of it.supportingClaims ?? []) used.add(id);
      for (const id of used) {
        const c = claims.get(id);
        if (!c) {
          problems.push(`claim ${id} missing`);
          continue;
        }
        const ok = claimUsable(c, ledger, match, false);
        if (!ok.ok) problems.push(`${c.field}: ${ok.reason}`);
      }
      const record = structuredClone(it.record);
      const errs = check(SpeciesSchema, record);
      if (errs.length)
        problems.push(`schema: ${errs.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      if (problems.length) {
        outcomes.push({ ...base, result: 'skipped', reason: problems.join(' | ') });
        continue;
      }
      const tr: Record<string, unknown> = {};
      for (const [leaf, id] of Object.entries(it.leafClaims)) {
        const c = claims.get(id)!;
        tr[leaf] = {
          src: c.source,
          claimId: id,
          reviewedBy: opts.reviewer.name,
          reviewedAt: at,
          auto: opts.reviewer.auto,
          ...(it.mapped[leaf] ? { mapped: it.mapped[leaf] } : {}),
        };
      }
      record.traitReview = tr;
      for (const id of used) {
        const c = claims.get(id)!;
        c.state = 'reviewed';
        c.review = review(
          c.field === 'distribution.tdwgL3'
            ? 'nativity source-matched against the cached WCVP snapshot; new species added'
            : 'new species added to species.json',
        );
      }
      pack.push(record);
      byId.set(record.id, record);
      const prior = sc(record.id);
      const merged = prior ?? {
        schema: 'fstg.evidence' as const,
        version: 1 as const,
        speciesId: record.id,
        scientificName: record.scientificName,
        conceptId: nativity?.conceptId ?? null,
        claims: [],
        history: [],
      };
      for (const c of claims.values())
        if (!merged.claims.some((x) => x.claimId === c.claimId)) merged.claims.push(c);
      merged.claims.sort((a, b) =>
        (a.field + a.source + a.claimId).localeCompare(b.field + b.source + b.claimId),
      );
      merged.history.push({
        runId: `apply-${file.date}`,
        at: at.slice(0, 10),
        added: [...claims.keys()],
        changed: [],
      });
      sidecars.set(record.id, merged);
      touched.add(record.id);
      packChanged = true;
      outcomes.push({
        ...base,
        result: 'applied',
        reason: `added with ${Object.keys(tr).length} sourced leaves`,
      });
    }
  } else {
    throw new Error(`unknown proposals schema ${(file as { schema: string }).schema}`);
  }

  const result: ApplyResult = {
    date: file.date,
    reviewer: opts.reviewer,
    file: relative(root, opts.proposalsFile),
    applied: outcomes.filter((o) => o.result === 'applied').length,
    alreadyApplied: outcomes.filter((o) => o.result === 'already-applied').length,
    skipped: outcomes.filter((o) => o.result === 'skipped').length,
    outcomes,
    written: [],
    manifest: null,
    gate: { ran: false, ok: true, output: '' },
  };
  if (!packChanged || opts.dryRun) return result;

  // Validate the would-be state before touching the repo.
  const schemaIssues = pack.flatMap((s) =>
    check(SpeciesSchema, s).map((e) => `${s.id}${e.path}: ${e.message}`),
  );
  if (schemaIssues.length)
    throw new Error(`apply would break the schema: ${schemaIssues.slice(0, 5).join('; ')}`);
  const safety = validateSafety(pack as unknown as Parameters<typeof validateSafety>[0]);
  if (safety.length)
    throw new Error(
      `apply would break the safety rule: ${safety
        .slice(0, 5)
        .map((i) => `${i.file}: ${i.problem}`)
        .join('; ')}`,
    );
  const allSidecars = listSidecars(paths.evidenceDir).filter((s) => !sidecars.get(s.speciesId));
  for (const s of sidecars.values()) if (s) allSidecars.push(s);
  const credits = buildCredits(ledger, allSidecars);
  const issues = validateEvidence(
    ledger,
    allSidecars.map((s) => ({ file: `${s.speciesId}.json`, text: JSON.stringify(s), data: s })),
    credits,
  );
  if (issues.length)
    throw new Error(
      `apply would break evidence rules: ${issues
        .slice(0, 5)
        .map((i) => `${i.file}: ${i.problem}`)
        .join('; ')}`,
    );

  const toWrite: { path: string; text: string }[] = [
    { path: paths.speciesFile, text: formatSpeciesJson(pack) },
    { path: join(paths.evidenceDir, '_credits.json'), text: await formatJson(credits) },
  ];
  for (const id of touched) {
    const s = sidecars.get(id);
    if (s) toWrite.push({ path: sidecarPath(paths.evidenceDir, id), text: await formatJson(s) });
  }
  const stamp = at.replace(/[^0-9]/g, '').slice(0, 14);
  const logBase = join(
    paths.loopDir,
    'applied',
    `${file.date}-${file.schema.endsWith('species-proposals') ? 'species' : 'traits'}-${stamp}`,
  );
  const log = {
    schema: 'fstg.data-loop.apply-log',
    version: 1,
    file: result.file,
    reviewer: opts.reviewer.name,
    auto: opts.reviewer.auto,
    at,
    counts: {
      applied: result.applied,
      alreadyApplied: result.alreadyApplied,
      skipped: result.skipped,
    },
    outcomes,
  };
  toWrite.push({ path: `${logBase}.json`, text: await formatJson(log) });
  toWrite.push({ path: `${logBase}.md`, text: await formatMd(applyMarkdown(result, at)) });

  const runId = `apply-${detroitDate(new Date(at))}-${stamp}`;
  const runsDir = join(cacheDir, 'runs', runId);
  const backupDir = join(runsDir, 'backup');
  mkdirSync(backupDir, { recursive: true });
  const manifest = {
    runId,
    kind: 'apply',
    proposals: result.file,
    reviewer: opts.reviewer.name,
    speciesJsonSha256Before: sha(speciesText),
    files: [] as { path: string; existed: boolean; backup?: string; sha256Before?: string }[],
  };
  for (const f of toWrite) {
    const existed = existsSync(f.path);
    const entry: (typeof manifest.files)[number] = { path: relative(root, f.path), existed };
    if (existed) {
      const b = join(backupDir, sha(f.path).slice(0, 16));
      copyFileSync(f.path, b);
      entry.backup = b;
      entry.sha256Before = sha(readFileSync(f.path));
    }
    manifest.files.push(entry);
  }
  const manifestPath = join(runsDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  if (sha(readFileSync(paths.speciesFile)) !== manifest.speciesJsonSha256Before) {
    throw new Error('species.json changed while applying; nothing written');
  }
  for (const f of toWrite) writeAtomic(f.path, f.text);
  result.written = toWrite.map((f) => relative(root, f.path));
  result.manifest = manifestPath;

  const gate = (opts.gate ?? defaultGate)(root);
  result.gate = { ran: true, ...gate };
  if (!gate.ok) {
    rollbackRun(manifestPath, root);
    throw new Error(`post-apply gate failed; rolled back. Gate output:\n${gate.output}`);
  }
  return result;
}

export function applyMarkdown(r: ApplyResult, at: string): string {
  const lines = [
    `# Applied proposals: ${r.file}`,
    '',
    `Reviewer: ${r.reviewer.name}${r.reviewer.auto ? ' (automatic review under standing approval, not a human review)' : ''}. At ${at}.`,
    '',
    `Applied ${r.applied}, already applied ${r.alreadyApplied}, skipped ${r.skipped}.`,
    '',
    '| Plant | Field | Result | Before | After | Why |',
    '|---|---|---|---|---|---|',
    ...r.outcomes.map(
      (o) =>
        `| ${o.speciesId} | ${o.field} | ${o.result} | ${o.before === undefined ? '' : JSON.stringify(o.before ?? null)} | ${o.after === undefined ? '' : JSON.stringify(o.after)} | ${o.reason.replace(/\|/g, '/')} |`,
    ),
    '',
  ];
  return lines.join('\n');
}

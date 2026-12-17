import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import {
  draftClaims,
  estimateLeaves,
  finalizeClaims,
  type PackSpecies,
  type SourceMeta,
} from './claims';
import {
  listSidecars,
  mergeClaims,
  readSidecar,
  sidecarPath,
  writeAtomic,
  type EvidenceClaim,
  type EvidenceSidecar,
} from './evidence';
import { PoliteClient, SourceStopped } from './http';
import { joinName, loadOverrides, resolveOverride, type JoinStatus, type NameJoin } from './names';
import { buildCredits, buildProposals, proposalsMarkdown, type ProposalFile } from './proposals';
import { loadRights, type RightsLedger } from './rights';
import {
  loadPriorities,
  loadRunHistory,
  NO_PRIORITIES,
  prioritisedPicks,
  type Pick,
  type Priorities,
} from './priorities';
import { natureServeRanks } from './sources/natureserve';
import { fetchNwpl, loadNwpl, nwplA, type NwplTable } from './sources/nwpl';
import {
  fetchUsdaCharacteristics,
  fetchUsdaList,
  fetchUsdaProfile,
  type UsdaList,
} from './sources/usda';
import { fetchWcvp, indexWcvp, type WcvpIndex } from './sources/wcvp';
import { validateEvidence } from './validate';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export interface PackPaths {
  pack: string;
  speciesFile: string;
  evidenceDir: string;
  loopDir: string;
}

export function packPaths(pack = 'us-mi-se', root = REPO_ROOT): PackPaths {
  if (!/^[a-z0-9-]+$/.test(pack)) throw new Error('bad pack id');
  const dir = join(root, 'regions', pack);
  return {
    pack,
    speciesFile: join(dir, 'species.json'),
    evidenceDir: join(dir, 'evidence'),
    loopDir: join(dir, 'data-loop'),
  };
}

export function loadPack(paths: PackPaths): PackSpecies[] {
  return JSON.parse(readFileSync(paths.speciesFile, 'utf8')) as PackSpecies[];
}

export async function formatJson(value: unknown): Promise<string> {
  return prettier.format(JSON.stringify(value), { parser: 'json', printWidth: 100 });
}

/**
 * The committed layout of regions/<pack>/species.json: two-space JSON.stringify plus a final
 * newline (the file is prettier-ignored). Writing it this way keeps diffs to the real changes.
 */
export function formatSpeciesJson(pack: unknown): string {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

export async function formatMd(text: string): Promise<string> {
  return prettier.format(text, { parser: 'markdown', printWidth: 100 });
}

/** Local date in America/Detroit (the loop's day boundary). */
export function detroitDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit' }).format(d);
}

export interface Sources {
  ledger: RightsLedger;
  wcvp?: WcvpIndex;
  wcvpMeta?: SourceMeta;
  usdaList?: UsdaList;
  nwpl?: NwplTable;
  nwplMeta?: SourceMeta;
  failures: string[];
}

function sha(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Acquire the stable archives once; a failure stops that source only. */
export async function loadSources(
  client: PoliteClient,
  wantedNames: Set<string>,
  date: string,
  michigan = false,
): Promise<Sources> {
  const ledger = loadRights();
  const out: Sources = { ledger, failures: [] };
  try {
    const { snap, body } = await fetchWcvp(client);
    out.wcvp = indexWcvp(body, snap, wantedNames, { michigan });
    out.wcvpMeta = {
      release: snap.lastModified ?? 'unknown',
      sha256: snap.sha256,
      accessed: date,
      url: snap.url,
    };
  } catch (err) {
    out.failures.push(`WCVP: ${err instanceof SourceStopped ? err.reason : String(err)}`);
  }
  try {
    out.usdaList = await fetchUsdaList(client);
  } catch (err) {
    out.failures.push(
      `USDA PLANTS list: ${err instanceof SourceStopped ? err.reason : String(err)}`,
    );
  }
  try {
    const { snap, body } = await fetchNwpl(client);
    out.nwpl = loadNwpl(body, snap);
    out.nwplMeta = {
      release: '2022 (v3.6 national workbook)',
      sha256: snap.sha256,
      accessed: date,
      url: snap.url,
    };
  } catch (err) {
    out.failures.push(`USACE NWPL: ${err instanceof SourceStopped ? err.reason : String(err)}`);
  }
  return out;
}

export interface NightlyOptions {
  pack?: string;
  taxa?: number;
  ids?: string[];
  date?: string;
  offline?: boolean;
  force?: boolean;
  root?: string;
  client?: PoliteClient;
  maxClaimsPerTaxon?: number;
  /** Recompute everything, write nothing, report would-be added/changed counts. */
  replay?: boolean;
  /** Extra run on the same date (e.g. "b"): own lock, run log and proposals file. */
  label?: string;
  /** Steering (default tools/data/priorities.yaml; null = original rotation only). */
  priorities?: Priorities | null;
}

export interface NightlyResult {
  runId: string;
  date: string;
  taxa: string[];
  joins: Record<
    string,
    {
      status: JoinStatus;
      wcvp: JoinStatus;
      usda: JoinStatus;
      quarantine: string[];
      acceptedName?: string;
      usdaSymbol?: string;
    }
  >;
  joinCounts: Record<JoinStatus, number>;
  proposals: ProposalFile;
  added: number;
  changed: number;
  sourceFailures: string[];
  requests: Record<string, number>;
  validationIssues: number;
  manifest: string;
  skippedAlreadyRan?: boolean;
  /** Why each taxon was picked (absent when --ids or a replay chose them). */
  picks?: { id: string; tier: string; reason: string }[];
}

/** Rotate taxa: fewest existing claims first, then pack order. Deterministic. */
export function selectTaxa(
  pack: PackSpecies[],
  sidecars: EvidenceSidecar[],
  n: number,
  ids?: string[],
): PackSpecies[] {
  if (ids?.length) {
    const out = ids.map((id) => pack.find((s) => s.id === id));
    const missing = ids.filter((_, i) => !out[i]);
    if (missing.length) throw new Error(`unknown species ids: ${missing.join(', ')}`);
    return out as PackSpecies[];
  }
  const count = new Map(sidecars.map((s) => [s.speciesId, s.claims.length]));
  return pack
    .map((s, i) => ({ s, i, c: count.get(s.id) ?? 0 }))
    .sort((a, b) => a.c - b.c || a.i - b.i)
    .slice(0, n)
    .map((x) => x.s);
}

/**
 * Tonight's pick without running anything: --ids as given, else the priorities.yaml tiers,
 * then the default rotation. Reads the pack, evidence and committed run logs only.
 */
export function planNightly(opts: {
  paths: PackPaths;
  taxa: number;
  date: string;
  ids?: string[];
  priorities?: Priorities | null;
}): Pick[] {
  const pack = loadPack(opts.paths);
  const sidecars = listSidecars(opts.paths.evidenceDir);
  if (opts.ids?.length)
    return selectTaxa(pack, sidecars, opts.taxa, opts.ids).map((sp) => ({
      sp,
      tier: 'ids',
      reason: 'named with --ids',
    }));
  return prioritisedPicks({
    pack,
    sidecars,
    n: opts.taxa,
    date: opts.date,
    history: loadRunHistory(opts.paths.loopDir),
    priorities: opts.priorities === null ? NO_PRIORITIES : (opts.priorities ?? loadPriorities()),
  });
}

/**
 * One nightly run. Writes only regions/<pack>/evidence/** and
 * regions/<pack>/data-loop/**. Never writes species.json.
 */
export async function runNightly(opts: NightlyOptions = {}): Promise<NightlyResult> {
  const date = opts.date ?? detroitDate();
  const paths = packPaths(opts.pack, opts.root);
  const client = opts.client ?? new PoliteClient({ offline: opts.offline });
  if (opts.label !== undefined && !/^[a-z0-9]{1,12}$/.test(opts.label))
    throw new Error('label must be 1-12 lower-case letters or digits');
  const tag = opts.label ? `${date}-${opts.label}` : date;
  const runId = `${tag}-${paths.pack}`;
  const runsDir = join(client.cacheDir, 'runs', runId);
  const lock = join(client.cacheDir, 'locks', `${tag}.lock`);
  mkdirSync(dirname(lock), { recursive: true });
  if (!opts.replay && existsSync(lock) && !opts.force) {
    const prev = JSON.parse(readFileSync(lock, 'utf8')) as { state: string; pid: number };
    throw new Error(
      `run lock for ${date} exists (state ${prev.state}); use --force only after checking it`,
    );
  }
  if (!opts.replay) {
    writeFileSync(
      lock,
      JSON.stringify({ state: 'running', pid: process.pid, startedAt: new Date().toISOString() }),
    );
  }
  try {
    const speciesBefore = sha(readFileSync(paths.speciesFile));
    const pack = loadPack(paths);
    const existing = listSidecars(paths.evidenceDir);
    // A replay re-runs the same taxa as that date's run log (rotation would pick others).
    let ids = opts.ids;
    const runLogPath = join(paths.loopDir, 'runs', `${tag}.json`);
    if (opts.replay && !ids?.length) {
      if (!existsSync(runLogPath)) throw new Error(`replay: no run log for ${date}`);
      ids = (JSON.parse(readFileSync(runLogPath, 'utf8')) as { taxa: string[] }).taxa;
    }
    const picks: Pick[] | null = ids?.length
      ? null
      : planNightly({ paths, taxa: opts.taxa ?? 10, date, priorities: opts.priorities });
    const chosen = picks
      ? picks.map((p) => p.sp)
      : selectTaxa(pack, existing, opts.taxa ?? 10, ids);
    const pickLog = picks?.map((p) => ({ id: p.sp.id, tier: p.tier, reason: p.reason }));
    const wanted = new Set(chosen.flatMap((s) => [s.scientificName, ...(s.synonyms ?? [])]));
    const sources = await loadSources(client, wanted, date);
    const failures = [...sources.failures];
    const joins: NightlyResult['joins'] = {};
    const joinCounts: Record<JoinStatus, number> = {
      exact: 0,
      synonym: 0,
      ambiguous: 0,
      missing: 0,
    };
    const overrides = loadOverrides(join(REPO_ROOT, 'tools', 'data', 'name-overrides.json'));
    const allClaims: EvidenceClaim[] = [];
    const claimSpecies = new Map<string, string>();
    const rightsHolds: string[] = [];
    const updated = new Map<string, EvidenceSidecar>();
    let added = 0;
    let changed = 0;

    for (const sp of chosen) {
      let join: NameJoin | null = null;
      if (sources.wcvp && sources.usdaList) {
        join = resolveOverride(
          joinName(sources.wcvp, sources.usdaList, sp.scientificName, sp.synonyms ?? []),
          overrides,
          sources.wcvp,
          sources.usdaList,
        );
        joins[sp.id] = {
          status: join.status,
          wcvp: join.wcvp.status,
          usda: join.usda.status,
          quarantine: join.quarantine,
          acceptedName: join.wcvp.acceptedName,
          usdaSymbol: join.usda.symbol,
        };
        joinCounts[join.status]++;
      }
      if (!join || join.status === 'ambiguous' || join.status === 'missing') {
        if (join?.status === 'ambiguous')
          failures.push(`${sp.id}: name quarantined (${join.quarantine.join('; ')})`);
        // Missing joins still allow the exact-name NWPL read; ambiguous ones do not.
        if (join?.status === 'ambiguous') continue;
      }
      const ctx: Parameters<typeof draftClaims>[0] = {
        sp,
        taxon: join?.wcvp.acceptedName ?? sp.scientificName,
        conceptId: join?.wcvp.acceptedId ? `wcvp:${join.wcvp.acceptedId}` : null,
        ledger: sources.ledger,
      };
      if (join?.usda.symbol) {
        try {
          const prof = await fetchUsdaProfile(client, join.usda.symbol);
          if (prof.acceptedSymbol !== join.usda.symbol) {
            failures.push(
              `${sp.id}: USDA profile symbol ${prof.acceptedSymbol} != joined ${join.usda.symbol}; held`,
            );
          } else if (prof.hasCharacteristics) {
            const ch = await fetchUsdaCharacteristics(client, prof.plantId);
            ctx.usda = {
              symbol: prof.symbol,
              plantId: prof.plantId,
              raw: ch.raw,
              meta: {
                release: `PLANTS API ${ch.snap.fetchedAt.slice(0, 10)}`,
                sha256: ch.snap.sha256,
                accessed: date,
                url: `https://plants.usda.gov/plant-profile/${prof.symbol}/characteristics`,
              },
            };
          }
        } catch (err) {
          failures.push(
            `USDA characteristics ${sp.id}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
          );
        }
      }
      if (sources.nwpl && sources.nwplMeta) {
        ctx.nwpl = { table: sources.nwpl, meta: sources.nwplMeta, name: sp.scientificName };
      }
      try {
        const ranks = await natureServeRanks(client, join?.wcvp.acceptedName ?? sp.scientificName);
        ctx.natureserve = {
          ranks,
          meta: {
            release: 'Explorer API',
            sha256: sha(ranks.raw ?? ''),
            accessed: date,
            url: ranks.url ?? '',
          },
        };
      } catch (err) {
        failures.push(
          `NatureServe ${sp.id}: ${err instanceof SourceStopped ? err.reason : String(err)}`,
        );
      }
      const prior = readSidecar(paths.evidenceDir, sp.id);
      // Rotate: fields already claimed by EARLIER runs are skipped so the cap
      // moves on to the next fields. Claims from this same run id are not
      // skipped, so a replay re-derives exactly the same set.
      const earlier = new Set(
        (prior?.history ?? [])
          .filter((h) => h.runId !== runId)
          .flatMap((h) => [...h.added, ...h.changed]),
      );
      const skipFields = new Set(
        (prior?.claims ?? [])
          .filter((c) => earlier.has(c.claimId))
          .map((c) => `${c.field}|${c.source}`),
      );
      const fin = finalizeClaims(ctx, draftClaims(ctx), {
        maxClaims: opts.maxClaimsPerTaxon ?? 5,
        skipFields,
      });
      rightsHolds.push(...fin.rightsHolds);
      const merged = mergeClaims(
        prior,
        { speciesId: sp.id, scientificName: sp.scientificName, conceptId: ctx.conceptId },
        fin.claims,
        { runId, at: date },
      );
      added += merged.added.length;
      changed += merged.changed.length;
      for (const c of fin.claims) {
        if (merged.added.includes(c.claimId) || merged.changed.includes(c.claimId)) {
          const stored = merged.sidecar.claims.find((x) => x.claimId === c.claimId)!;
          allClaims.push(stored);
          claimSpecies.set(c.claimId, sp.id);
        }
      }
      if (merged.added.length || merged.changed.length) updated.set(sp.id, merged.sidecar);
    }

    // Stage atomically with a rollback manifest (backups live in the cache, not the repo).
    const backupDir = join(runsDir, 'backup');
    rmSync(backupDir, { recursive: true, force: true });
    mkdirSync(backupDir, { recursive: true });
    const manifest = {
      runId,
      date,
      speciesJsonSha256: speciesBefore,
      files: [] as { path: string; existed: boolean; backup?: string; sha256Before?: string }[],
    };
    const toWrite: { path: string; text: string }[] = [];
    for (const [id, sc] of updated)
      toWrite.push({ path: sidecarPath(paths.evidenceDir, id), text: await formatJson(sc) });
    const allSidecars = [
      ...existing.filter((s) => !updated.has(s.speciesId)),
      ...[...updated.values()],
    ];
    const credits = buildCredits(sources.ledger, allSidecars);
    toWrite.push({
      path: join(paths.evidenceDir, '_credits.json'),
      text: await formatJson(credits),
    });

    // Validate the would-be state BEFORE touching the repo.
    const issues = validateEvidence(
      sources.ledger,
      allSidecars.map((s) => ({ file: `${s.speciesId}.json`, text: JSON.stringify(s), data: s })),
      credits,
    );
    const proposals = buildProposals({
      runId,
      date,
      pack: paths.pack,
      claimsThisRun: allClaims,
      speciesIds: claimSpecies,
      rightsHolds,
      sourceFailures: failures,
      sidecarsWritten: [...updated.keys()].map((id) =>
        relative(opts.root ?? REPO_ROOT, sidecarPath(paths.evidenceDir, id)),
      ),
      manifest: `~/.cache/fstg-data/runs/${runId}/manifest.json`,
      taxa: chosen.length,
    });
    if (issues.length) {
      writeFileSync(join(runsDir, 'validation-issues.json'), JSON.stringify(issues, null, 2));
      throw new Error(
        `validation failed (${issues.length} issues); nothing written. See ${join(runsDir, 'validation-issues.json')}`,
      );
    }
    if (opts.replay) {
      return {
        runId,
        date,
        taxa: chosen.map((s) => s.id),
        joins,
        joinCounts,
        proposals,
        added,
        changed,
        sourceFailures: failures,
        requests: {},
        validationIssues: 0,
        manifest: '(replay: nothing written)',
      };
    }
    const propJson = join(paths.loopDir, 'proposals', `${tag}.json`);
    const propMd = join(paths.loopDir, 'proposals', `${tag}.md`);
    toWrite.push({ path: propJson, text: await formatJson(proposals) });
    toWrite.push({ path: propMd, text: await formatMd(proposalsMarkdown(proposals)) });
    const runLog = {
      runId,
      date,
      taxa: chosen.map((s) => s.id),
      ...(pickLog ? { picks: pickLog } : {}),
      joinCounts,
      joins,
      claimsAdded: added,
      claimsChanged: changed,
      sourceFailures: failures,
      requests: Object.fromEntries(
        [...new Set(client.log.map((l) => l.host))].map((h) => [h, client.requestCount(h)]),
      ),
      note: 'Counts only. No locations are logged.',
    };
    toWrite.push({
      path: join(paths.loopDir, 'runs', `${tag}.json`),
      text: await formatJson(runLog),
    });

    for (const f of toWrite) {
      const existed = existsSync(f.path);
      const entry: (typeof manifest.files)[number] = {
        path: relative(opts.root ?? REPO_ROOT, f.path),
        existed,
      };
      if (existed) {
        const b = join(backupDir, sha(f.path).slice(0, 16));
        copyFileSync(f.path, b);
        entry.backup = b;
        entry.sha256Before = sha(readFileSync(f.path));
      }
      manifest.files.push(entry);
    }
    writeFileSync(join(runsDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    for (const f of toWrite) writeAtomic(f.path, f.text);
    if (sha(readFileSync(paths.speciesFile)) !== speciesBefore)
      throw new Error('species.json changed during run (must never happen)');
    writeFileSync(
      lock,
      JSON.stringify({ state: 'done', pid: process.pid, finishedAt: new Date().toISOString() }),
    );
    return {
      runId,
      date,
      taxa: chosen.map((s) => s.id),
      joins,
      joinCounts,
      proposals,
      added,
      changed,
      sourceFailures: failures,
      requests: runLog.requests,
      validationIssues: 0,
      manifest: join(runsDir, 'manifest.json'),
      ...(pickLog ? { picks: pickLog } : {}),
    };
  } catch (err) {
    if (!opts.replay) {
      writeFileSync(
        lock,
        JSON.stringify({ state: 'failed', pid: process.pid, error: String(err) }),
      );
    }
    throw err;
  }
}

/** Restore every file a run touched from its manifest (delete files it created). */
export function rollbackRun(manifestPath: string, root = REPO_ROOT): string[] {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    files: { path: string; existed: boolean; backup?: string }[];
  };
  const done: string[] = [];
  for (const f of m.files) {
    const abs = join(root, f.path);
    if (!abs.startsWith(join(root, 'regions')))
      throw new Error(`refusing to roll back outside regions/: ${f.path}`);
    if (f.existed && f.backup) copyFileSync(f.backup, abs);
    else rmSync(abs, { force: true });
    done.push(f.path);
  }
  return done;
}

/** First-week step 1: freeze the baseline (ids, checksum, estimate inventory). */
export function baselineSummary(pack: PackSpecies[], speciesText: string) {
  const leafCounts: Record<string, number> = {};
  for (const s of pack)
    for (const leaf of estimateLeaves(s)) leafCounts[leaf] = (leafCounts[leaf] ?? 0) + 1;
  return {
    records: pack.length,
    regionNative: pack.filter(
      (s) => (s.nativity as { regionNative?: boolean } | undefined)?.regionNative,
    ).length,
    speciesJsonSha256: sha(speciesText),
    ids: pack.map((s) => s.id),
    estimateLeavesTotal: Object.values(leafCounts).reduce((a, b) => a + b, 0),
    estimateLeavesByField: Object.fromEntries(
      Object.entries(leafCounts).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}

/** First-week step 3: exact-name NWPL comparison for every pack record. No synonym expansion. */
export function nwplComparison(pack: PackSpecies[], table: NwplTable) {
  const rows = pack.map((s) => {
    const r = nwplA(table, s.scientificName);
    const packValue =
      (s.water as { wetlandIndicator?: string } | undefined)?.wetlandIndicator ?? null;
    return {
      id: s.id,
      name: s.scientificName,
      found: r.found,
      packValue,
      MW: r.ratings.MW ?? null,
      NCNE: r.ratings.NCNE ?? null,
    };
  });
  const matched = rows.filter((r) => r.found);
  return {
    records: rows.length,
    exactMatches: matched.length,
    mwNcneDiffer: matched.filter((r) => r.MW && r.NCNE && r.MW !== r.NCNE).length,
    packPopulated: rows.filter((r) => r.packValue).length,
    populatedUnmatched: rows
      .filter((r) => r.packValue && !r.found)
      .map((r) => ({ id: r.id, name: r.name })),
    packDiffersFromBoth: matched
      .filter((r) => r.packValue && r.packValue !== r.MW && r.packValue !== r.NCNE)
      .map((r) => ({ id: r.id, pack: r.packValue, MW: r.MW, NCNE: r.NCNE })),
    rows,
  };
}

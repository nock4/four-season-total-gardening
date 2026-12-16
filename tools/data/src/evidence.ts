import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Conflict } from './conflicts';

/**
 * Evidence sidecar: regions/<pack>/evidence/<speciesId>.json.
 *
 * Claim states the loop may write: `pending` (verified, proposed for
 * estimate/unknown -> sourced, awaiting a human) and `held` (conflict, rights,
 * verifier disagreement, human gate). The loop never writes `reviewed`; that
 * state exists only with a named human and timestamp (see docs/data/RUNBOOK.md).
 */
export type ClaimState = 'pending' | 'held' | 'reviewed' | 'rejected';
export const LOOP_WRITABLE_STATES: ClaimState[] = ['pending', 'held'];

export interface VerifierOutcome {
  extractorA: string;
  extractorB: string;
  agree: boolean;
  valueA: unknown;
  valueB: unknown;
}

export interface EvidenceClaim {
  claimId: string;
  taxon: string;
  conceptId: string | null;
  field: string;
  source: string;
  sourceTitle: string;
  release: string;
  url: string;
  recordId: string;
  accessed: string;
  license: string;
  licenseUrl: string;
  contentSha256: string;
  quotedValue: unknown;
  normalizedValue: unknown;
  unit: string | null;
  scope: string;
  method: string;
  /** What the pack currently says, and its provenance label. */
  packValue: unknown;
  packProvenance: 'estimate' | 'unknown' | 'fstg-kit' | 'sourced' | 'reviewed';
  /** For a new leaf, the existing pack field it was checked against (context only). */
  related: { field: string; value: unknown; provenance: string } | null;
  verifier: VerifierOutcome;
  conflicts: Conflict[];
  holdReasons: string[];
  state: ClaimState;
  /** Research confidence for cited research sources (garden dossiers); null for datasets. */
  confidence: null | 'high' | 'medium' | 'low';
  /** Citations behind a research claim (URL + accessed date), at most 3. */
  citations?: { url: string; accessed: string }[];
  review: {
    reviewer: string;
    at: string;
    decision: 'approved' | 'rejected';
    note?: string;
    /** True for an agent review under a standing approval (data:apply --reviewer vivi-auto). */
    auto?: boolean;
  } | null;
}

export interface EvidenceSidecar {
  schema: 'fstg.evidence';
  version: 1;
  speciesId: string;
  scientificName: string;
  conceptId: string | null;
  claims: EvidenceClaim[];
  history: { runId: string; at: string; added: string[]; changed: string[] }[];
}

export function claimId(parts: {
  speciesId: string;
  field: string;
  source: string;
  release: string;
  normalizedValue: unknown;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        parts.speciesId,
        parts.field,
        parts.source,
        parts.release,
        parts.normalizedValue,
      ]),
    )
    .digest('hex')
    .slice(0, 16);
}

export function sidecarPath(evidenceDir: string, speciesId: string): string {
  if (!/^[a-z0-9-]+$/.test(speciesId)) throw new Error(`bad species id ${speciesId}`);
  return join(evidenceDir, `${speciesId}.json`);
}

export function readSidecar(evidenceDir: string, speciesId: string): EvidenceSidecar | null {
  const p = sidecarPath(evidenceDir, speciesId);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as EvidenceSidecar) : null;
}

export function listSidecars(evidenceDir: string): EvidenceSidecar[] {
  if (!existsSync(evidenceDir)) return [];
  return readdirSync(evidenceDir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(evidenceDir, f), 'utf8')) as EvidenceSidecar);
}

/**
 * Merge new claims into a sidecar. Replay-safe: a claim with the same id is not
 * duplicated. A human-reviewed claim is never touched; a new claim that would
 * replace a reviewed or different pending value for the same field+source is
 * kept alongside and held, never silently overwritten.
 */
export function mergeClaims(
  existing: EvidenceSidecar | null,
  base: Pick<EvidenceSidecar, 'speciesId' | 'scientificName' | 'conceptId'>,
  incoming: EvidenceClaim[],
  run: { runId: string; at: string },
): { sidecar: EvidenceSidecar; added: string[]; changed: string[] } {
  const sc: EvidenceSidecar = existing
    ? structuredClone(existing)
    : { schema: 'fstg.evidence', version: 1, ...base, claims: [], history: [] };
  const added: string[] = [];
  const changed: string[] = [];
  for (const c of incoming) {
    if (!LOOP_WRITABLE_STATES.includes(c.state))
      throw new Error(`loop may not write state ${c.state}`);
    if (c.review !== null) throw new Error('loop may not write review records');
    const same = sc.claims.find((x) => x.claimId === c.claimId);
    if (same) {
      if (same.state === 'reviewed' || same.state === 'rejected') continue;
      if (JSON.stringify({ ...same, accessed: '' }) !== JSON.stringify({ ...c, accessed: '' })) {
        Object.assign(same, c);
        changed.push(c.claimId);
      }
      continue;
    }
    const rival = sc.claims.find(
      (x) =>
        x.field === c.field &&
        x.source === c.source &&
        x.claimId !== c.claimId &&
        x.state !== 'rejected' &&
        JSON.stringify(x.normalizedValue) !== JSON.stringify(c.normalizedValue),
    );
    if (rival) {
      c.state = 'held';
      c.holdReasons = [
        ...c.holdReasons,
        `value differs from existing ${rival.state} claim ${rival.claimId}`,
      ];
    }
    sc.claims.push(c);
    added.push(c.claimId);
  }
  sc.claims.sort((a, b) =>
    (a.field + a.source + a.claimId).localeCompare(b.field + b.source + b.claimId),
  );
  if (added.length || changed.length)
    sc.history.push({ runId: run.runId, at: run.at, added, changed });
  return { sidecar: sc, added, changed };
}

/** Atomic write (tmp + rename). Caller formats. */
export function writeAtomic(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

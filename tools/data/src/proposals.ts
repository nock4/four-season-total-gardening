import type { EvidenceClaim, EvidenceSidecar } from './evidence';
import type { RightsLedger } from './rights';

export type ChangeKind = 'estimate->sourced' | 'unknown->sourced' | 'kit->sourced' | 'held';

export interface ProposalItem {
  speciesId: string;
  taxon: string;
  field: string;
  change: ChangeKind;
  from: { value: unknown; provenance: EvidenceClaim['packProvenance'] };
  checkedAgainst: EvidenceClaim['related'];
  to: { value: unknown; provenance: 'sourced' } | null;
  /** The value the source gave, also for held items. */
  found: unknown;
  claimId: string;
  source: string;
  recordId: string;
  url: string;
  holdReasons: string[];
}

export interface ProposalFile {
  schema: 'fstg.data-loop.proposals';
  version: 1;
  runId: string;
  date: string;
  pack: string;
  note: string;
  counts: {
    taxa: number;
    claims: number;
    estimateToSourced: number;
    unknownToSourced: number;
    kitToSourced: number;
    held: number;
    conflicts: number;
    rightsHolds: number;
    verifierDisagreements: number;
  };
  byTrait: Record<string, { proposed: number; held: number }>;
  items: ProposalItem[];
  rightsHolds: string[];
  sourceFailures: string[];
  rollback: { sidecarsWritten: string[]; manifest: string };
}

export function classify(c: EvidenceClaim): ChangeKind {
  if (c.state !== 'pending') return 'held';
  if (c.packProvenance === 'estimate') return 'estimate->sourced';
  if (c.packProvenance === 'unknown') return 'unknown->sourced';
  if (c.packProvenance === 'fstg-kit') return 'kit->sourced';
  return 'held';
}

/**
 * Build the review file. This NEVER writes species.json: it lists proposed
 * provenance changes with their evidence so a named human can accept them.
 */
export function buildProposals(args: {
  runId: string;
  date: string;
  pack: string;
  claimsThisRun: EvidenceClaim[];
  speciesIds: Map<string, string>;
  rightsHolds: string[];
  sourceFailures: string[];
  sidecarsWritten: string[];
  manifest: string;
  taxa: number;
}): ProposalFile {
  const items: ProposalItem[] = args.claimsThisRun.map((c) => {
    const change = classify(c);
    return {
      speciesId: args.speciesIds.get(c.claimId) ?? '',
      taxon: c.taxon,
      field: c.field,
      change,
      from: { value: c.packValue, provenance: c.packProvenance },
      checkedAgainst: c.related,
      to: change === 'held' ? null : { value: c.normalizedValue, provenance: 'sourced' },
      found: c.normalizedValue,
      claimId: c.claimId,
      source: c.source,
      recordId: c.recordId,
      url: c.url,
      holdReasons: c.holdReasons,
    };
  });
  const byTrait: ProposalFile['byTrait'] = {};
  for (const it of items) {
    const t = (byTrait[it.field] ??= { proposed: 0, held: 0 });
    if (it.change === 'held') t.held++;
    else t.proposed++;
  }
  const n = (k: ChangeKind) => items.filter((i) => i.change === k).length;
  return {
    schema: 'fstg.data-loop.proposals',
    version: 1,
    runId: args.runId,
    date: args.date,
    pack: args.pack,
    note: 'Proposed provenance changes only. species.json is not modified by the nightly run; accepted items reach it only through data:apply after the review pack check (docs/data/RUNBOOK.md).',
    counts: {
      taxa: args.taxa,
      claims: items.length,
      estimateToSourced: n('estimate->sourced'),
      unknownToSourced: n('unknown->sourced'),
      kitToSourced: n('kit->sourced'),
      held: n('held'),
      conflicts: args.claimsThisRun.filter((c) => c.conflicts.length > 0).length,
      rightsHolds: args.rightsHolds.length,
      verifierDisagreements: args.claimsThisRun.filter((c) => !c.verifier.agree).length,
    },
    byTrait,
    items,
    rightsHolds: args.rightsHolds,
    sourceFailures: args.sourceFailures,
    rollback: { sidecarsWritten: args.sidecarsWritten, manifest: args.manifest },
  };
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (Array.isArray(v)) return v.join('-');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function ctxOf(i: ProposalItem): string {
  const c = i.checkedAgainst;
  return c ? `${c.field} ${fmt(c.value)} (${c.provenance})` : '';
}

export function proposalsMarkdown(p: ProposalFile): string {
  const lines: string[] = [];
  lines.push(`# Data loop proposals, ${p.date} (${p.pack})`, '');
  lines.push(`Run \`${p.runId}\`. ${p.note}`, '');
  const c = p.counts;
  lines.push(
    `${c.taxa} plants checked, ${c.claims} claims. Ready for review: ${c.estimateToSourced} estimate to sourced, ${c.unknownToSourced} gap filled (unknown to sourced), ${c.kitToSourced} kit value confirmed. Held: ${c.held} (${c.conflicts} with conflicts, ${c.verifierDisagreements} where the two readers disagreed). Rights holds: ${c.rightsHolds}.`,
    '',
  );
  const ready = p.items.filter((i) => i.change !== 'held');
  const held = p.items.filter((i) => i.change === 'held');
  if (ready.length) {
    lines.push(
      '## Ready for a human yes',
      '',
      '| Plant | Trait | Now | Proposed | Checked against | Source |',
      '|---|---|---|---|---|---|',
    );
    for (const i of ready) {
      lines.push(
        `| ${i.taxon} | ${i.field} | ${fmt(i.from.value)} (${i.from.provenance}) | ${fmt(i.to?.value)} | ${ctxOf(i)} | [${i.source}](${i.url}) |`,
      );
    }
    lines.push('');
  }
  if (held.length) {
    lines.push(
      '## Held (not proposed)',
      '',
      '| Plant | Trait | Now | Checked against | Found | Why held |',
      '|---|---|---|---|---|---|',
    );
    for (const i of held) {
      lines.push(
        `| ${i.taxon} | ${i.field} | ${fmt(i.from.value)} (${i.from.provenance}) | ${ctxOf(i)} | ${fmt(i.found)} | ${i.holdReasons.join('; ').replace(/\|/g, '/')} |`,
      );
    }
    lines.push('');
  }
  if (p.rightsHolds.length)
    lines.push('## Rights holds', '', ...p.rightsHolds.map((r) => `- ${r}`), '');
  if (p.sourceFailures.length)
    lines.push('## Source failures', '', ...p.sourceFailures.map((r) => `- ${r}`), '');
  lines.push(
    '## Rollback',
    '',
    `Manifest: \`${p.rollback.manifest}\`. Sidecars touched: ${p.rollback.sidecarsWritten.length}.`,
    '',
  );
  return lines.join('\n');
}

/** Credits file content for every dataset that contributed a claim. */
export function buildCredits(ledger: RightsLedger, sidecars: EvidenceSidecar[]) {
  const used = new Map<string, { claims: number; releases: Set<string>; accessed: Set<string> }>();
  for (const s of sidecars) {
    for (const c of s.claims) {
      const u = used.get(c.source) ?? { claims: 0, releases: new Set(), accessed: new Set() };
      u.claims++;
      u.releases.add(c.release);
      u.accessed.add(c.accessed);
      used.set(c.source, u);
    }
  }
  const datasets = [...used.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, u]) => {
      const d = ledger.datasets.find((x) => x.id === id);
      return {
        id,
        title: d?.title ?? null,
        credit: d?.credit ?? null,
        license: d?.license ?? null,
        licenseUrl: d?.licenseUrl ?? null,
        url: d?.url ?? null,
        releases: [...u.releases].sort(),
        accessed: [...u.accessed].sort(),
        claims: u.claims,
        changes:
          'Values read verbatim from the cited cell or field, then normalised as stated in each claim (lower-casing, feet to metres, Yes/No to class lists). No values were averaged or merged.',
      };
    });
  return {
    schema: 'fstg.evidence.credits',
    version: 1,
    note: 'Code is MIT. These data notices are separate. Each claim in the sidecars carries its own record URL, licence and access date.',
    datasets,
  };
}

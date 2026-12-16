import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { packProvenance, type PackSpecies } from './claims';
import type { EvidenceSidecar } from './evidence';
import type { ProposalFile } from './proposals';
import type { CandidateFile } from './queue';

const READY_FIELDS = [
  'light.levels',
  'water.levels',
  'soil.textures',
  'soil.ph',
  'size.maxHeight',
  'size.spread',
];

/** "Ready" = Michigan native whose core site/size leaves are sourced or reviewed in the pack itself. */
export function nativeReady(pack: PackSpecies[]): { ready: number; native: number } {
  const native = pack.filter(
    (s) => (s.nativity as { regionNative?: boolean } | undefined)?.regionNative,
  );
  const ready = native.filter((s) =>
    READY_FIELDS.every((f) => ['sourced', 'reviewed'].includes(packProvenance(s, f).provenance)),
  );
  return { ready: ready.length, native: native.length };
}

function inWeek(date: string, weekEnding: string): boolean {
  const end = Date.parse(weekEnding);
  const d = Date.parse(date);
  return d <= end && d > end - 7 * 86_400_000;
}

export function loadWeek(loopDir: string, weekEnding: string): ProposalFile[] {
  const dir = join(loopDir, 'proposals');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && inWeek(f.slice(0, 10), weekEnding))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ProposalFile);
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return 'none';
  if (Array.isArray(v)) return v.join('-');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Weekly digest in the survey's format, plain English, for Nick. */
export function buildDigest(args: {
  weekEnding: string;
  pack: PackSpecies[];
  sidecars: EvidenceSidecar[];
  week: ProposalFile[];
  candidates: CandidateFile | null;
  nextBatch: string[];
  staleSources?: string[];
  /** Open second-source rechecks (regions/<pack>/data-loop/recheck.json). */
  recheck?: { speciesId: string; field: string; value: unknown; why: string; status: string }[];
}): string {
  const { ready } = nativeReady(args.pack);
  const items = args.week.flatMap((p) => p.items);
  const proposed = items.filter((i) => i.change !== 'held');
  const held = items.filter((i) => i.change === 'held');
  const estimates = proposed.filter((i) => i.change === 'estimate->sourced');
  const gaps = proposed.filter((i) => i.change === 'unknown->sourced').length;
  const kit = proposed.filter((i) => i.change === 'kit->sourced').length;
  const byTrait: Record<string, number> = {};
  for (const i of estimates) byTrait[i.field] = (byTrait[i.field] ?? 0) + 1;
  const approvals = args.sidecars
    .flatMap((s) => s.claims)
    .filter((c) => c.state === 'reviewed').length;
  const conflicts = held.filter((i) => i.holdReasons.some((r) => !/extractor/.test(r))).length;
  const rights = args.week.reduce((n, p) => n + p.counts.rightsHolds, 0);
  const sel = args.candidates?.selected ?? [];
  const bandCount = (b: 'UP' | 'north-LP' | 'south-LP') =>
    sel.filter((c) => (c.vouchers?.byBand[b] ?? 0) > 0).length;
  const failures = [...new Set(args.week.flatMap((p) => p.sourceFailures))];
  const rollbacks = args.week.map((p) => p.runId);
  // Three decisions: prefer estimate->sourced, then gap fills, then the most informative holds.
  const decisions = [
    ...proposed.filter((i) => i.change === 'estimate->sourced'),
    ...proposed.filter((i) => i.change !== 'estimate->sourced'),
  ].slice(0, 3);
  const safety = held.filter((i) =>
    /human-gate|toxic|edible|legal|nativity/.test(i.holdReasons.join(' ')),
  );
  const unknowns = items.filter((i) => i.from.provenance === 'unknown').length;

  const traitText = Object.entries(byTrait)
    .sort(([, a], [, b]) => b - a)
    .map(([t, n]) => `${t} ${n}`)
    .join(', ');
  const line = [
    'MI plants',
    `week ending ${args.weekEnding}`,
    `native ready ${ready}/300`,
    `candidates UP ${bandCount('UP')} / north LP ${bandCount('north-LP')} / south LP ${bandCount('south-LP')}`,
    `estimates → sourced ${estimates.length}${traitText ? ` (${traitText})` : ''}; unknowns filled ${gaps}; kit values confirmed ${kit}`,
    `human approvals ${approvals}`,
    `held: conflicts ${conflicts}, rights ${rights}, stale ${args.staleSources?.length ?? 0}`,
    `three decisions: ${decisions.map((d) => `${d.taxon}, ${d.field} ${fmt(d.from.value)} (${d.from.provenance}) → ${fmt(d.to?.value)} (sourced)`).join('; ') || 'none'}`,
    `source changes and failures: ${failures.length}`,
    `next batch: ${args.nextBatch.join(', ') || 'none'}`,
    `diff and rollback ID: ${rollbacks.join(', ') || 'none'}`,
  ].join(' | ');

  const out: string[] = [];
  out.push(`# Michigan plants, week ending ${args.weekEnding}`, '');
  if (safety.length) {
    out.push(
      `**First, safety and status:** ${safety.length} item(s) need a person because they touch rarity, safety or legal status. Nothing was changed.`,
      '',
    );
  } else {
    out.push('Nothing was withdrawn and no safety issues came up this week.', '');
  }
  out.push(line, '');
  out.push('## In plain words', '');
  out.push(
    `The loop checked ${args.week.reduce((n, p) => n + p.counts.taxa, 0)} plants against free public sources. It found ${proposed.length} facts it can back with a source and ${held.length} it is holding back because sources disagree, the two independent readers disagreed, or a person has to decide. It did not change the plant list; every change waits for a yes from a named reviewer.`,
    '',
  );
  out.push(
    `${unknowns} of the proposals fill a blank (the pack said nothing before), shown separately from replacing a guess. "Native ready" counts plants whose light, water, soil and size are all backed by sources or a reviewer inside the pack; it stays at ${ready} until a person accepts proposals.`,
    '',
  );
  if (decisions.length) {
    out.push('## Three decisions for you', '');
    decisions.forEach((d, n) => {
      out.push(
        `${n + 1}. **${d.taxon}**, ${d.field}: ${fmt(d.from.value)} (${d.from.provenance}) → ${fmt(d.to?.value)}. Reason: ${d.source} says so for the exact name, and an independent second read agreed. [Evidence](${d.url})`,
      );
    });
    out.push('');
  }
  if (held.length) {
    out.push('## Held back', '');
    for (const h of held.slice(0, 8))
      out.push(`- ${h.taxon}, ${h.field}: ${h.holdReasons.join('; ')}`);
    if (held.length > 8) out.push(`- ...and ${held.length - 8} more in the proposals files.`);
    out.push('');
  }
  if (failures.length) {
    out.push('## Source changes and failures', '', ...failures.map((f) => `- ${f}`), '');
  }
  const openRecheck = (args.recheck ?? []).filter((r) => r.status === 'open');
  if (openRecheck.length) {
    out.push('## Recheck with a second source', '');
    for (const r of openRecheck)
      out.push(`- ${r.speciesId}, ${r.field} = ${fmt(r.value)}: ${r.why}`);
    out.push('');
  }
  if (sel.length) {
    out.push('## New plant candidates (not added)', '');
    for (const c of sel.slice(0, 6)) {
      const v = c.vouchers;
      out.push(
        `- ${c.name} (${c.role}, ${c.slot}): vouchers UP ${v?.byBand.UP ?? 0}, north LP ${v?.byBand['north-LP'] ?? 0}, south LP ${v?.byBand['south-LP'] ?? 0}`,
      );
    }
    out.push('');
  }
  out.push(
    `Next batch: ${args.nextBatch.join(', ') || 'none'}. Rollback IDs: ${rollbacks.join(', ') || 'none'}.`,
    '',
  );
  return out.join('\n');
}

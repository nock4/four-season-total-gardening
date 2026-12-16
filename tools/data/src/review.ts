/**
 * Review pack for the visual check before `data:apply`: simulates the apply on
 * a throwaway copy of the pack, then lists every species whose record would
 * change, with before/after values. The CLI renders the app's real plant info
 * card for each (tools/data/src/cli/review-pack.ts).
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyProposals,
  defaultSourceMatcher,
  type ApplyOutcome,
  type Reviewer,
  type SourceMatcher,
} from './apply';
import type { PackSpecies } from './claims';
import { REPO_ROOT, packPaths } from './run';

export interface LeafDiff {
  path: string;
  before: unknown;
  after: unknown;
}

/** Applied items whose value did not change (the source confirmed the pack value). */
export function confirmations(e: ReviewEntry): { path: string; value: unknown; src: string }[] {
  const changed = new Set(e.diffs.map((d) => d.path));
  const tr = (e.after.traitReview ?? {}) as Record<string, { src: string }>;
  return e.outcomes
    .filter((o) => o.result === 'applied' && o.kind === 'trait' && !changed.has(o.reason))
    .map((o) => ({ path: o.reason, value: o.after, src: tr[o.reason]?.src ?? '?' }));
}

export interface ReviewEntry {
  speciesId: string;
  commonName: string;
  scientificName: string;
  isNew: boolean;
  before: PackSpecies | null;
  after: PackSpecies;
  diffs: LeafDiff[];
  outcomes: ApplyOutcome[];
}

export interface ReviewPack {
  date: string;
  pack: string;
  files: string[];
  entries: ReviewEntry[];
  skipped: ApplyOutcome[];
  counts: { changedSpecies: number; newSpecies: number; leaves: number; skipped: number };
}

const IGNORE = new Set(['traitReview']);

/** Leaf-level diff of two records (arrays compared whole). */
export function diffRecords(a: unknown, b: unknown, prefix = ''): LeafDiff[] {
  const out: LeafDiff[] = [];
  const isObj = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x);
  if (isObj(a) || isObj(b)) {
    const ao = (isObj(a) ? a : {}) as Record<string, unknown>;
    const bo = (isObj(b) ? b : {}) as Record<string, unknown>;
    for (const k of [...new Set([...Object.keys(ao), ...Object.keys(bo)])].sort()) {
      if (!prefix && IGNORE.has(k)) continue;
      out.push(...diffRecords(ao[k], bo[k], prefix ? `${prefix}.${k}` : k));
    }
    return out;
  }
  if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null))
    out.push({ path: prefix, before: a ?? null, after: b ?? null });
  return out;
}

/** Proposal files for a date: trait proposals and/or new-species proposals. */
export function proposalFilesFor(date: string, pack = 'us-mi-se', root = REPO_ROOT): string[] {
  const dir = join(packPaths(pack, root).loopDir, 'proposals');
  if (!existsSync(dir)) return [];
  // <date>.json, <date>-<label>.json (extra nightly runs) and <date>-species.json.
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') && (f === `${date}.json` || f.startsWith(`${date}-`)))
    .sort(
      (a, b) => Number(a.includes('species')) - Number(b.includes('species')) || a.localeCompare(b),
    )
    .map((f) => join(dir, f));
}

export async function buildReviewPack(args: {
  date: string;
  pack?: string;
  root?: string;
  cacheDir: string;
  reviewer: Reviewer;
  sourceMatch?: SourceMatcher;
}): Promise<ReviewPack> {
  const root = args.root ?? REPO_ROOT;
  const real = packPaths(args.pack, root);
  const files = proposalFilesFor(args.date, real.pack, root);
  if (!files.length) throw new Error(`no proposals for ${args.date} in ${real.loopDir}/proposals`);
  const before = JSON.parse(readFileSync(real.speciesFile, 'utf8')) as PackSpecies[];
  const sandbox = mkdtempSync(join(tmpdir(), 'fstg-review-'));
  try {
    const sb = packPaths(real.pack, sandbox);
    mkdirSync(join(sb.loopDir, 'proposals'), { recursive: true });
    cpSync(real.speciesFile, sb.speciesFile);
    if (existsSync(real.evidenceDir)) cpSync(real.evidenceDir, sb.evidenceDir, { recursive: true });
    const outcomes: ApplyOutcome[] = [];
    for (const f of files) {
      const copy = join(sb.loopDir, 'proposals', f.split('/').pop()!);
      cpSync(f, copy);
      const r = await applyProposals({
        proposalsFile: copy,
        reviewer: args.reviewer,
        pack: real.pack,
        root: sandbox,
        cacheDir: join(sandbox, '.cache'),
        sourceMatch: args.sourceMatch ?? defaultSourceMatcher(args.cacheDir),
        gate: () => ({ ok: true, output: 'review simulation (gate runs on the real apply)' }),
      });
      outcomes.push(...r.outcomes);
    }
    const after = JSON.parse(readFileSync(sb.speciesFile, 'utf8')) as PackSpecies[];
    const byId = new Map(before.map((s) => [s.id, s]));
    const entries: ReviewEntry[] = [];
    for (const s of after) {
      const b = byId.get(s.id) ?? null;
      const diffs = diffRecords(b, s);
      if (!diffs.length) continue;
      entries.push({
        speciesId: s.id,
        commonName: String((s as { commonName?: string }).commonName ?? s.id),
        scientificName: s.scientificName,
        isNew: !b,
        before: b,
        after: s,
        diffs: b ? diffs : [],
        outcomes: outcomes.filter((o) => o.speciesId === s.id && o.result === 'applied'),
      });
    }
    const skipped = outcomes.filter((o) => o.result === 'skipped');
    return {
      date: args.date,
      pack: real.pack,
      files: files.map((f) => f.slice(root.length + 1)),
      entries,
      skipped,
      counts: {
        changedSpecies: entries.filter((e) => !e.isNew).length,
        newSpecies: entries.filter((e) => e.isNew).length,
        leaves: entries.reduce((n, e) => n + e.diffs.length, 0),
        skipped: skipped.length,
      },
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const fmt = (v: unknown) =>
  v === null || v === undefined
    ? '—'
    : Array.isArray(v)
      ? v.join(', ')
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);

/** Leaves the app's info card shows today (others are pack-only until the web pass shows them). */
export const CARD_FIELDS = [
  'soil.ph',
  'soil.salt',
  'soil.textures',
  'soil.drainage',
  'water.drought',
  'water.flood',
  'water.wetlandIndicator',
  'water.levels',
  'light.levels',
  'light.minSunHours',
  'bloom.months',
  'size.height',
  'size.maxHeight',
  'size.spread',
];

export function reviewMarkdown(p: ReviewPack, sheets: string[]): string {
  const L: string[] = [];
  L.push(`# Review pack ${p.date} (${p.pack})`, '');
  L.push(
    `Proposals: ${p.files.map((f) => `\`${f}\``).join(', ')}. Simulated on a copy; nothing in the repo changed.`,
    '',
    `${p.counts.changedSpecies} existing plants change (${p.counts.leaves} values), ${p.counts.newSpecies} new plants, ${p.counts.skipped} items will not apply.`,
    '',
    'Visual check: open each contact sheet. Left card = now, right card = after apply; yellow rows changed on the card. Values the card does not show yet are in the tables below.',
    '',
    ...sheets.map((s) => `- ${s}`),
    '',
    'Then apply:',
    '',
    '```bash',
    ...p.files.map((f) => `pnpm data:apply ${f} --reviewer vivi-auto`),
    '```',
    '',
  );
  for (const e of p.entries) {
    L.push(`## ${e.commonName} (${e.scientificName})${e.isNew ? ' — NEW' : ''}`, '');
    if (e.isNew) {
      const a = e.after as Record<string, Record<string, unknown>>;
      const est = (e.after.estimated ?? []).length;
      const tr = Object.keys(e.after.traitReview ?? {});
      L.push(
        `Kind ${fmt(a.form?.kind)}, height ${fmt(a.size?.height)} m, light ${fmt(a.light?.levels)}, water ${fmt(a.water?.levels)}, pH ${fmt(a.soil?.ph)}, wetland ${fmt(a.water?.wetlandIndicator)}. Nativity: ${fmt(a.nativity?.label)}. Distribution: documented in ${fmt((a.distribution?.counties as string[] | undefined)?.length)} counties (reusable georeferenced specimens only; not absence), peninsulas ${fmt(a.distribution?.peninsulas)}. TreeGen preset ${fmt(a.render?.treegenPreset)} (${fmt(a.render?.proxyNote)}). Nursery ${fmt(a.availability?.nursery)}. Light ${fmt(a.light?.levels)} from ${a.light?.shadeTolerance ? `shade tolerance ${fmt(a.light.shadeTolerance)}` : 'habit estimate'}; bloom ${fmt(a.bloom?.months)} (estimate); toxic ${a.toxic?.toxic === null ? 'not checked yet' : fmt(a.toxic?.toxic)}; year 3 ${fmt(a.size?.heightYr3)} m (${fmt(a.size?.yr3Note)}). Cautions: ${a.cautions ? fmt((a.cautions as unknown as { text: string }[]).map((c) => c.text)) : 'none'}.`,
        '',
        `Sourced leaves (${tr.length}): ${tr.join(', ') || 'none'}. Estimate leaves flagged: ${est}.`,
        '',
      );
      continue;
    }
    L.push('| Field | Now | After | On card |', '|---|---|---|---|');
    for (const d of e.diffs)
      L.push(
        `| ${d.path} | ${fmt(d.before)} | **${fmt(d.after)}** | ${CARD_FIELDS.includes(d.path) ? 'yes' : 'not yet'} |`,
      );
    for (const c of confirmations(e))
      L.push(`| ${c.path} | ${fmt(c.value)} | same value, now sourced (${c.src}) | no change |`);
    L.push('');
  }
  if (p.skipped.length) {
    L.push('## Will not apply', '', '| Plant | Field | Why |', '|---|---|---|');
    for (const s of p.skipped)
      L.push(`| ${s.speciesId} | ${s.field} | ${s.reason.replace(/\|/g, '/')} |`);
    L.push('');
  }
  return L.join('\n');
}

/**
 * pnpm data:weekly [--date YYYY-MM-DD] [--limit 10] [--enrich 30] [--offline] [--no-shots]
 *
 * The weekly new-species step for the cron agent, in order:
 *   1. data:queue --enrich N          refresh the statewide candidate list
 *   2. data:add-species --limit N --dossier-first
 *                                     build proposals only for candidates that HAVE a garden
 *                                     dossier (regions/<pack>/dossiers/); the rest are skipped
 *                                     and listed under "Source failures" in the proposals .md
 *   3. data:review-pack <date>        summary.md + contact sheets for the visual check
 *
 * It never applies anything. The agent views every contact sheet, then runs data:apply on the
 * species proposals itself (docs/data/RUNBOOK.md, "Weekly"). Stops at the first failing step
 * with that step's exit code.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO_ROOT, detroitDate } from '../run';
import { parseArgs, str } from './args';

const args = parseArgs(process.argv.slice(2));
const date = str(args.date) ?? detroitDate();
const limit = str(args.limit) ?? '10';
const enrich = str(args.enrich) ?? '30';
const offline = args.offline === true ? ['--offline'] : [];
const cli = (f: string) => join(REPO_ROOT, 'tools', 'data', 'src', 'cli', f);

const steps: [string, string[]][] = [
  ['queue', [cli('queue.ts'), '--enrich', enrich, '--date', date, ...offline]],
  [
    'add-species',
    [cli('add-species.ts'), '--limit', limit, '--date', date, '--dossier-first', ...offline],
  ],
  [
    'review-pack',
    [cli('review-pack.ts'), date, ...(args['no-shots'] === true ? ['--no-shots'] : [])],
  ],
];

for (const [name, argv] of steps) {
  console.log(`\n== data:weekly ${date}: ${name} ==`);
  const r = spawnSync('pnpm', ['exec', 'tsx', ...argv], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(
      `data:weekly: ${name} failed (exit ${r.status ?? 'signal'}); later steps not run`,
    );
    process.exit(r.status ?? 1);
  }
}
console.log(
  `\ndata:weekly ${date}: done. Review tools/data/.review/${date}/ before any apply:\n` +
    `  pnpm data:apply regions/us-mi-se/data-loop/proposals/${date}-species.json --reviewer vivi-auto`,
);

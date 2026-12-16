/**
 * pnpm data:apply <proposals.json> --reviewer vivi-auto [--dry-run] [--pack us-mi-se]
 * pnpm data:apply --rollback ~/.cache/fstg-data/runs/apply-<date>-<stamp>/manifest.json
 *
 * Applies accepted proposals (trait proposals from data:nightly, or new-species
 * proposals from data:add-species) to regions/<pack>/species.json and the
 * evidence sidecars. Held items never apply. Exit 0 ok, 1 failed (nothing
 * left half-written), 2 bad arguments.
 */
import { resolve } from 'node:path';
import { applyProposals, resolveReviewer } from '../apply';
import { rollbackRun } from '../run';
import { parseArgs, str } from './args';

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const rb = str(args.rollback);
  if (rb) {
    const done = rollbackRun(resolve(rb));
    console.log(`rolled back ${done.length} files:\n${done.join('\n')}`);
    return;
  }
  const file = argv.find((a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'));
  if (!file) {
    console.error('usage: pnpm data:apply <proposals.json> --reviewer vivi-auto [--dry-run]');
    process.exit(2);
  }
  let reviewer;
  try {
    reviewer = resolveReviewer(str(args.reviewer));
  } catch (err) {
    console.error(String(err));
    process.exit(2);
  }
  const r = await applyProposals({
    proposalsFile: resolve(file),
    reviewer,
    pack: str(args.pack),
    dryRun: args['dry-run'] === true,
  });
  for (const o of r.outcomes)
    console.log(`${o.result.padEnd(15)} ${o.speciesId} ${o.field}: ${o.reason}`);
  console.log(
    `${args['dry-run'] === true ? '[dry run] ' : ''}applied ${r.applied}, already applied ${r.alreadyApplied}, skipped ${r.skipped}; reviewer ${r.reviewer.name}`,
  );
  if (r.written.length) console.log(`wrote:\n  ${r.written.join('\n  ')}`);
  if (r.manifest) console.log(`rollback: pnpm data:apply --rollback ${r.manifest}`);
  if (r.gate.ran) console.log(`gate: ${r.gate.ok ? 'pass' : 'FAIL'}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

/**
 * pnpm data:digest [--week-ending YYYY-MM-DD] [--next "id,id"]
 *
 * Weekly plain-English digest for Nick: regions/<pack>/data-loop/digests/<date>.md.
 * Reads proposals from the last 7 days, sidecars and candidates. Writes nothing else.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildDigest, loadWeek } from '../digest';
import { listSidecars, writeAtomic } from '../evidence';
import type { CandidateFile } from '../queue';
import { detroitDate, formatMd, loadPack, packPaths, selectTaxa } from '../run';
import { parseArgs, str } from './args';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const weekEnding = str(args['week-ending']) ?? detroitDate();
  const paths = packPaths(str(args.pack));
  const pack = loadPack(paths);
  const sidecars = listSidecars(paths.evidenceDir);
  const candPath = join(paths.loopDir, 'candidates.json');
  const candidates = existsSync(candPath)
    ? (JSON.parse(readFileSync(candPath, 'utf8')) as CandidateFile)
    : null;
  const next = str(args.next)?.split(',') ?? selectTaxa(pack, sidecars, 10).map((s) => s.id);
  const md = buildDigest({
    weekEnding,
    pack,
    sidecars,
    week: loadWeek(paths.loopDir, weekEnding),
    candidates,
    nextBatch: next,
    recheck: existsSync(join(paths.loopDir, 'recheck.json'))
      ? (
          JSON.parse(readFileSync(join(paths.loopDir, 'recheck.json'), 'utf8')) as {
            items: NonNullable<Parameters<typeof buildDigest>[0]['recheck']>;
          }
        ).items
      : [],
  });
  const out = join(paths.loopDir, 'digests', `${weekEnding}.md`);
  writeAtomic(out, await formatMd(md));
  console.log(md.split('\n').find((l) => l.startsWith('MI plants')) ?? '');
  console.log(`wrote ${out.replace(/^.*\/regions\//, 'regions/')}`);
}

main().catch((err: unknown) => {
  console.error(String(err));
  process.exit(1);
});

/**
 * pnpm data:add-species [candidates.json] --limit 10 [--date YYYY-MM-DD] [--offline]
 *   [--dossier-first] [--max-per-host N]
 *
 * --dossier-first skips candidates without a garden dossier (regions/<pack>/dossiers/).
 * Dossiers are always used when present.
 *
 * Builds complete new-species records for the first N candidates (default
 * regions/<pack>/data-loop/candidates.json) and writes PROPOSALS only:
 * regions/<pack>/data-loop/proposals/<date>-species.json (+ .md). The pack
 * changes only via `pnpm data:apply <that file> --reviewer ...`.
 * Exit 0 ok, 1 failed (nothing written), 2 bad arguments.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildSpeciesProposals, speciesProposalsMarkdown } from '../addspecies';
import { loadDossiers } from '../dossier';
import { curlFetch } from '../sources/silvics';
import { writeAtomic } from '../evidence';
import { loadGardenPicks, orderForBatch } from '../garden';
import { PoliteClient } from '../http';
import type { CandidateFile } from '../queue';
import { detroitDate, formatJson, formatMd, loadPack, loadSources, packPaths } from '../run';
import { fetchWcvp } from '../sources/wcvp';
import { parseArgs, str } from './args';

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const date = str(args.date) ?? detroitDate();
  const paths = packPaths(str(args.pack));
  const positional = argv.find(
    (a, i) => !a.startsWith('--') && !(argv[i - 1] ?? '').startsWith('--'),
  );
  const candFile = resolve(positional ?? join(paths.loopDir, 'candidates.json'));
  const limit = Number(str(args.limit) ?? 10);
  if (!existsSync(candFile) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    console.error('usage: pnpm data:add-species [candidates.json] --limit N (1-50)');
    process.exit(2);
  }
  const cands = JSON.parse(readFileSync(candFile, 'utf8')) as CandidateFile;
  const pack = loadPack(paths);
  const maxPerHost = Number(str(args['max-per-host']) ?? 200);
  const client = new PoliteClient({ offline: args.offline === true, maxPerHost });
  const dossiers = loadDossiers(dirname(paths.speciesFile));
  const wanted = new Set(cands.selected.map((c) => c.name));
  const sources = await loadSources(client, wanted, date, true);
  if (!sources.wcvp || !sources.wcvpMeta || !sources.usdaList)
    throw new Error(`sources missing: ${sources.failures.join('; ')}`);
  const { body: wcvpZip } = await fetchWcvp(client);
  const { body } = await client.get(
    'https://api.gbif.org/v1/geocode/gadm/search?gadmLevel=2&gadmGid=USA.23_1&limit=100',
    'gbif-gadm-michigan-counties.json',
    { maxAgeMs: 365 * 86_400_000 },
  );
  const counties = (
    JSON.parse(body.toString('utf8')) as { results: { id: string; name: string }[] }
  ).results;
  const file = await buildSpeciesProposals({
    date,
    pack,
    packId: paths.pack,
    candidates: orderForBatch(cands.selected, limit),
    limit,
    deps: {
      client,
      ledger: sources.ledger,
      wcvp: sources.wcvp,
      wcvpZip,
      wcvpMeta: sources.wcvpMeta,
      usda: sources.usdaList,
      nwpl:
        sources.nwpl && sources.nwplMeta
          ? { table: sources.nwpl, meta: sources.nwplMeta }
          : undefined,
      countyNames: new Map(counties.map((c) => [c.id, c.name])),
      picks: loadGardenPicks(),
      ...(dossiers ? { dossiers } : {}),
      requireDossier: args['dossier-first'] === true,
      archiveClient: new PoliteClient({ offline: args.offline === true, fetchImpl: curlFetch }),
    },
  });
  file.sourceFailures.unshift(...sources.failures);
  const out = join(paths.loopDir, 'proposals', `${date}-species`);
  writeAtomic(`${out}.json`, await formatJson(file));
  writeAtomic(`${out}.md`, await formatMd(speciesProposalsMarkdown(file)));
  const ready = file.items.filter((i) => i.status === 'ready').length;
  console.log(
    `add-species ${date}: ${file.items.length} built, ${ready} ready, ${file.items.length - ready} held; requests ${JSON.stringify(Object.fromEntries([...new Set(client.log.map((l) => l.host))].map((h) => [h, client.requestCount(h)])))}`,
  );
  console.log(`proposals: ${out}.json`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});

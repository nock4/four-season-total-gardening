/**
 * pnpm data:queue [--select 30] [--enrich 20] [--date YYYY-MM-DD]
 *
 * Statewide candidate list for new Michigan species. Output only:
 * regions/<pack>/data-loop/candidates.json (+ .md). Never adds species.
 * Weekly, not nightly: GBIF facet calls share the 100/host/night budget.
 */
import { dirname, join } from 'node:path';
import { loadDossiers } from '../dossier';
import { writeAtomic } from '../evidence';
import { loadPriorities, NO_PRIORITIES } from '../priorities';
import { PoliteClient } from '../http';
import { buildCandidates } from '../queue';
import { detroitDate, formatJson, formatMd, loadPack, loadSources, packPaths } from '../run';
import { parseArgs, str } from './args';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const date = str(args.date) ?? detroitDate();
  const paths = packPaths(str(args.pack));
  const pack = loadPack(paths);
  const client = new PoliteClient({ offline: args.offline === true });
  const sources = await loadSources(client, new Set(pack.map((s) => s.scientificName)), date, true);
  if (!sources.wcvp || !sources.usdaList)
    throw new Error(`sources missing: ${sources.failures.join('; ')}`);
  const { body } = await client.get(
    'https://api.gbif.org/v1/geocode/gadm/search?gadmLevel=2&gadmGid=USA.23_1&limit=100',
    'gbif-gadm-michigan-counties.json',
    { maxAgeMs: 365 * 86_400_000 },
  );
  const counties = (
    JSON.parse(body.toString('utf8')) as { results: { id: string; name: string }[] }
  ).results;
  if (counties.length < 80)
    throw new Error(`expected 83 Michigan counties, got ${counties.length}`);
  const file = await buildCandidates({
    date,
    pack,
    wcvp: sources.wcvp,
    usda: sources.usdaList,
    ledger: sources.ledger,
    client,
    countyNames: new Map(counties.map((c) => [c.id, c.name])),
    select: Number(str(args.select) ?? 30),
    enrich: Number(str(args.enrich) ?? 20),
    dossiers: loadDossiers(dirname(paths.speciesFile)),
    priorities:
      str(args.priorities) === 'none'
        ? NO_PRIORITIES
        : loadPriorities(str(args.priorities) ?? undefined),
  });
  writeAtomic(join(paths.loopDir, 'candidates.json'), await formatJson(file));
  const md = [
    `# Michigan species candidates (${date})`,
    '',
    file.note,
    '',
    `Pool: ${file.pool.michiganNativeAccepted} WCVP Michigan-native accepted species; ${file.pool.notInPack} not in the pack; ${file.pool.enriched} checked for cleared vouchers this run.`,
    '',
    '| # | Plant | Role | Slot | Gap | Dossier | Vouchers UP / north LP / south LP | USDA | Why |',
    '|---|---|---|---|---|---|---|---|---|',
    ...file.selected.map(
      (c, i) =>
        `| ${i + 1} | ${c.name} | ${c.role} | ${c.slot} | ${c.gaps?.join(', ') ?? ''} | ${c.dossier ? 'yes' : 'no'} | ${c.vouchers?.byBand.UP ?? 0} / ${c.vouchers?.byBand['north-LP'] ?? 0} / ${c.vouchers?.byBand['south-LP'] ?? 0} | ${c.usda.symbol ?? c.usda.status} | ${c.reasons.join('; ')} |`,
    ),
    '',
    `Steering (tools/data/priorities.yaml): boosts ${file.steering?.boosts.join(', ') || 'none'}; ${file.steering?.usdaLookups ?? 0} USDA PLANTS lookups; ${file.steering?.boosted ?? 0} candidates boosted.`,
    '',
    file.gapDossiersWanted?.length
      ? `Gap-fillers with no garden dossier yet (research these next, docs/data/DOSSIER-PROMPT.md): ${file.gapDossiersWanted.map((g) => `${g.name} (${g.gaps.join(', ')})`).join('; ')}`
      : 'No gap-fillers waiting for a dossier.',
    '',
    file.holds.length ? `Holds: ${file.holds.join('; ')}` : 'No holds.',
    '',
  ].join('\n');
  writeAtomic(join(paths.loopDir, 'candidates.md'), await formatMd(md));
  const reserve = file.selected.filter((c) => c.slot === 'UP/north reserve').length;
  console.log(
    `candidates: ${file.selected.length} selected (${reserve} UP/north reserve) from ${file.pool.notInPack} not in pack; MI-native pool ${file.pool.michiganNativeAccepted}; holds ${file.holds.length}; gap-fillers selected ${file.selected.filter((c) => c.gaps?.length).length} (${file.steering?.boosted ?? 0} boosted, ${file.gapDossiersWanted?.length ?? 0} need a dossier)`,
  );
}

main().catch((err: unknown) => {
  console.error(String(err));
  process.exit(1);
});

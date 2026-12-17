/**
 * pnpm data:nightly --taxa 10 [--ids a,b] [--pack us-mi-se] [--date YYYY-MM-DD]
 *                   [--offline] [--force] [--first-week] [--rollback <manifest.json>]
 *                   [--select-only] [--priorities <file>|none]
 *
 * Without --ids the taxa come from tools/data/priorities.yaml (priority tiers first, then
 * the fewest-claims rotation). --select-only prints that pick with reasons and exits: no
 * network, no lock, nothing written. --priorities none = the original rotation only.
 *
 * Writes regions/<pack>/evidence/** and regions/<pack>/data-loop/** only.
 * Never writes species.json. Exit 0 = run complete, 1 = failed (nothing staged),
 * 2 = refused (lock exists / bad args).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PoliteClient, SourceStopped } from '../http';
import { loadRights } from '../rights';
import { fetchLepTot } from '../sources/leptot';
import {
  gadmCountyId,
  gbifBackboneKey,
  npnMichiganSiteYears,
  npnSpeciesId,
  voucherFacets,
  DRY_RUN_COUNTIES,
} from '../sources/occurrence';
import { writeAtomic } from '../evidence';
import { joinName, loadOverrides, resolveOverride } from '../names';
import {
  baselineSummary,
  detroitDate,
  formatJson,
  loadPack,
  loadSources,
  nwplComparison,
  packPaths,
  planNightly,
  REPO_ROOT,
  rollbackRun,
  runNightly,
} from '../run';
import { loadPriorities } from '../priorities';
import { parseArgs, str } from './args';

const args = parseArgs(process.argv.slice(2));

async function main(): Promise<number> {
  if (args.rollback) {
    const m = str(args.rollback);
    if (!m || !existsSync(m)) {
      console.error('usage: --rollback <path to runs/<runId>/manifest.json>');
      return 2;
    }
    const done = rollbackRun(m);
    console.log(`rolled back ${done.length} files:\n${done.join('\n')}`);
    return 0;
  }
  const taxa = Number(str(args.taxa) ?? 10);
  if (!Number.isInteger(taxa) || taxa < 1 || taxa > 20) {
    console.error('--taxa must be 1-20 (pilot is 10)');
    return 2;
  }
  const date = str(args.date) ?? detroitDate();
  const ids = str(args.ids)?.split(',').filter(Boolean);
  const pFlag = str(args.priorities);
  const priorities = pFlag === 'none' ? null : pFlag ? loadPriorities(pFlag) : undefined;
  if (args['select-only']) {
    // Pick only: no network, no lock, nothing written.
    const picks = planNightly({ paths: packPaths(str(args.pack)), taxa, date, ids, priorities });
    console.log(`select-only ${date}: ${picks.length} taxa`);
    for (const p of picks) console.log(`  ${p.sp.id}  [${p.tier}] ${p.reason}`);
    return 0;
  }
  const client = new PoliteClient({ offline: args.offline === true });
  const res = await runNightly({
    pack: str(args.pack),
    taxa,
    ids,
    date,
    force: args.force === true,
    replay: args.replay === true,
    label: str(args.label),
    client,
    priorities,
  });
  if (args.replay) {
    console.log(
      `replay ${res.runId}: would add ${res.added}, change ${res.changed} claims (must be 0 and 0 on unchanged inputs)`,
    );
    return res.added === 0 && res.changed === 0 ? 0 : 1;
  }
  const p = res.proposals.counts;
  console.log(`run ${res.runId}: ${res.taxa.length} taxa (${res.taxa.join(', ')})`);
  if (res.picks) {
    const tiers = new Map<string, number>();
    for (const p of res.picks) tiers.set(p.tier, (tiers.get(p.tier) ?? 0) + 1);
    console.log(`picked by tier: ${JSON.stringify(Object.fromEntries(tiers))}`);
  }
  console.log(`name joins: ${JSON.stringify(res.joinCounts)}`);
  console.log(
    `claims added ${res.added}, changed ${res.changed}; estimate->sourced ${p.estimateToSourced}, unknown->sourced ${p.unknownToSourced}, kit->sourced ${p.kitToSourced}, held ${p.held} (conflicts ${p.conflicts}, verifier disagreements ${p.verifierDisagreements}), rights holds ${p.rightsHolds}`,
  );
  console.log(`requests per host: ${JSON.stringify(res.requests)}`);
  if (res.sourceFailures.length)
    console.log(`source failures:\n  ${res.sourceFailures.join('\n  ')}`);
  console.log(`rollback manifest: ${res.manifest}`);

  if (args['first-week']) await firstWeek(client, date, res.taxa);
  return 0;
}

/** First-week extras: baseline, NWPL reproduction, vouchers in 3 counties, NPN site-years, LepTot status. */
async function firstWeek(client: PoliteClient, date: string, taxa: string[]) {
  const paths = packPaths(str(args.pack));
  const pack = loadPack(paths);
  const reports = join(paths.loopDir, 'reports');
  const baselinePath = join(paths.loopDir, 'baseline.json');
  if (!existsSync(baselinePath)) {
    const b = baselineSummary(pack, readFileSync(paths.speciesFile, 'utf8'));
    writeAtomic(baselinePath, await formatJson({ frozenOn: date, ...b }));
    console.log(`baseline frozen: ${b.records} records, ${b.estimateLeavesTotal} estimate leaves`);
  }
  const sources = await loadSources(
    client,
    new Set(pack.flatMap((s) => [s.scientificName, ...(s.synonyms ?? [])])),
    date,
  );
  if (sources.wcvp && sources.usdaList) {
    const rows = pack.map((s) => {
      const j = resolveOverride(
        joinName(sources.wcvp!, sources.usdaList!, s.scientificName, s.synonyms ?? []),
        loadOverrides(join(REPO_ROOT, 'tools', 'data', 'name-overrides.json')),
        sources.wcvp!,
        sources.usdaList!,
      );
      return {
        id: s.id,
        name: s.scientificName,
        status: j.status,
        wcvp: j.wcvp.status,
        wcvpAccepted: j.wcvp.acceptedName ?? null,
        usda: j.usda.status,
        usdaSymbol: j.usda.symbol ?? null,
        notes: [...j.wcvp.reasons, ...j.usda.reasons, ...j.quarantine],
      };
    });
    const count = (k: 'status' | 'wcvp' | 'usda') =>
      Object.fromEntries(
        ['exact', 'synonym', 'ambiguous', 'missing'].map((st) => [
          st,
          rows.filter((r) => r[k] === st).length,
        ]),
      );
    writeAtomic(
      join(reports, `names-${date}.json`),
      await formatJson({
        combined: count('status'),
        wcvp: count('wcvp'),
        usda: count('usda'),
        rows,
      }),
    );
    console.log(
      `names (all ${rows.length}): combined ${JSON.stringify(count('status'))}; WCVP ${JSON.stringify(count('wcvp'))}; USDA ${JSON.stringify(count('usda'))}`,
    );
  }
  if (sources.nwpl) {
    const cmp = nwplComparison(pack, sources.nwpl);
    writeAtomic(join(reports, `nwpl-comparison-${date}.json`), await formatJson(cmp));
    console.log(
      `NWPL exact-name: ${cmp.exactMatches}/${cmp.records} matched, ${cmp.mwNcneDiffer} MW/NCNE differ, ${cmp.populatedUnmatched.length} populated pack indicators unmatched, ${cmp.packDiffersFromBoth.length} pack values differ from both columns`,
    );
  }
  const ledger = loadRights();
  const chosen = pack.filter((s) => taxa.includes(s.id));
  const counties: { name: string; region: string; gadm: string | null }[] = [];
  for (const c of DRY_RUN_COUNTIES)
    counties.push({ ...c, gadm: await gadmCountyId(client, c.name).catch(() => null) });
  const vouchers: unknown[] = [];
  const npn: unknown[] = [];
  for (const s of chosen) {
    try {
      const key = await gbifBackboneKey(client, s.scientificName);
      if (!key) {
        vouchers.push({ id: s.id, name: s.scientificName, held: 'no exact GBIF backbone match' });
      } else {
        const f = await voucherFacets(client, ledger, key);
        vouchers.push({
          id: s.id,
          name: s.scientificName,
          gbifTaxonKey: key,
          clearedRecordsStatewide: f.total,
          managedOrCultivated: f.managed,
          byDataset: f.byDataset,
          counties: Object.fromEntries(
            counties.map((c) => [
              `${c.name} (${c.region})`,
              c.gadm ? (f.byCounty[c.gadm] ?? 0) : null,
            ]),
          ),
          rightsHeld: f.rightsHeld,
        });
      }
    } catch (err) {
      vouchers.push({ id: s.id, error: err instanceof SourceStopped ? err.reason : String(err) });
    }
    try {
      const sid = await npnSpeciesId(client, s.scientificName);
      if (!sid) npn.push({ id: s.id, name: s.scientificName, npnSpeciesId: null });
      else {
        const n = await npnMichiganSiteYears(client, sid);
        npn.push({ id: s.id, name: s.scientificName, npnSpeciesId: sid, ...n });
      }
    } catch (err) {
      npn.push({ id: s.id, error: err instanceof SourceStopped ? err.reason : String(err) });
    }
  }
  writeAtomic(
    join(reports, `vouchers-${date}.json`),
    await formatJson({
      note: 'Counts of cleared (CC0 / CC BY) preserved-specimen records only, via GBIF search facets. Records, not unique specimens: duplicate sheets across herbaria are possible and cannot be collapsed from facets. No coordinates were fetched. Zero is not proof of absence. Michigan Flora, MNFI and state orders still need a manual check.',
      counties,
      taxa: vouchers,
    }),
  );
  writeAtomic(
    join(reports, `npn-${date}.json`),
    await formatJson({
      note: "USA-NPN Nature's Notebook, Michigan sites, 2015-2025. Site-years only; coordinates were stripped before caching. Bloom months may be proposed only with >=3 flowering sites across >=2 years in a band.",
      credit:
        "Data were provided by the USA National Phenology Network and the many participants who contribute to its Nature's Notebook program. USA-NPN, Tucson, Arizona, USA. https://doi.org/10.5066/F78S4N1V",
      taxa: npn,
    }),
  );
  const lep = await fetchLepTot(client);
  writeAtomic(
    join(reports, `leptot-${date}.json`),
    await formatJson({
      ok: lep.ok,
      reason: lep.reason ?? null,
      genera: lep.byGenus ? lep.byGenus.size : 0,
    }),
  );
  console.log(
    `vouchers, NPN and LepTot reports written to ${reports.replace(/^.*\/regions\//, 'regions/')}`,
  );
  console.log(`LepTot: ${lep.ok ? 'ok' : `held (${lep.reason})`}`);
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(String(err instanceof Error ? err.message : err));
    process.exit(/lock/.test(String(err)) ? 2 : 1);
  },
);

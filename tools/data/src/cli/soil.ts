/**
 * pnpm data:soil --synthetic
 *
 * SSURGO preview on SYNTHETIC Michigan points (public land and city centres,
 * rounded to 0.01 degree; no addresses, no gardens). Writes a report keyed by
 * point label only: coordinates are not written to the report.
 */
import { join } from 'node:path';
import { writeAtomic } from '../evidence';
import { PoliteClient, SourceStopped } from '../http';
import { detroitDate, formatJson, packPaths } from '../run';
import { soilPreview, SOIL_CAVEATS } from '../sources/ssurgo';
import { parseArgs, str } from './args';

export const SYNTHETIC_POINTS = [
  { label: 'synthetic-UP-forest', note: 'state forest land, central UP', lat: 46.35, lon: -86.9 },
  {
    label: 'synthetic-north-LP-sand-plain',
    note: 'jack pine sand plain, state forest',
    lat: 44.62,
    lon: -84.55,
  },
  {
    label: 'synthetic-south-LP-till',
    note: 'farmland till plain, mid-Michigan',
    lat: 42.83,
    lon: -84.95,
  },
  {
    label: 'synthetic-urban-core',
    note: 'city centre (expect urban land / fill)',
    lat: 42.96,
    lon: -85.67,
  },
  {
    label: 'synthetic-lakeshore-dunes',
    note: 'Lake Michigan dune state park',
    lat: 43.79,
    lon: -86.52,
  },
] as const;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.synthetic) {
    console.error(
      'Only --synthetic is supported from the CLI. The app does its own on-device lookup.',
    );
    process.exit(2);
  }
  const client = new PoliteClient();
  const date = str(args.date) ?? detroitDate();
  const results: unknown[] = [];
  for (const p of SYNTHETIC_POINTS) {
    try {
      const r = await soilPreview(client, p.lat, p.lon);
      results.push({ label: p.label, note: p.note, ...r, caveats: undefined });
      const d = r.dominant;
      console.log(
        `${p.label}: ${r.mapUnitName} [${r.surveyArea}, ${r.surveyVintage ?? 'vintage ?'}] dominant ${d?.name ?? '-'} ${d?.percent ?? '-'}% drainage=${d?.drainage ?? '-'} pH(top 30 cm)=${d?.phTop30?.join('-') ?? '-'} textures=${d?.textures.join('/') || '-'} flags=${[...r.flags, ...(d?.flags ?? [])].join(',') || 'none'}`,
      );
    } catch (err) {
      results.push({
        label: p.label,
        error: err instanceof SourceStopped ? err.reason : String(err),
      });
      console.log(`${p.label}: ${String(err)}`);
    }
  }
  const out = join(packPaths(str(args.pack)).loopDir, 'reports', `soil-synthetic-${date}.json`);
  writeAtomic(
    out,
    await formatJson({
      note: 'Synthetic points only (labels, not coordinates, are stored). Site soil is separate from what a plant tolerates and never backfills species traits. Compare against Web Soil Survey by hand before relying on it.',
      caveats: SOIL_CAVEATS,
      results,
    }),
  );
  console.log(`wrote ${out.replace(/^.*\/regions\//, 'regions/')}`);
}

main().catch((err: unknown) => {
  console.error(String(err));
  process.exit(1);
});

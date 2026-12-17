/**
 * pnpm data:photos [--ids a,b] [--max 2] [--pack us-mi-se] [--offline] [--check] [--sheets]
 *
 * Picks up to two openly licensed photos per species (primary: flower or the most
 * recognisable feature; secondary: fruit for woody plants, else another view), stores
 * 640x480 + 160x120 WebP files under regions/<pack>/photos/<id>/ and records full credits
 * in regions/<pack>/photos/credits.json. Writes labelled contact sheets for a visual
 * correct-ID check to tools/data/.review/photos/<date>/. Overrides (photos rejected on
 * review, species with no acceptable photo) live in tools/data/photo-overrides.json.
 *
 * --check     validate credits.json against files, sha256, licences and rights.yaml only
 * --sheets    rebuild the contact sheets only (no network)
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PoliteClient } from '../http';
import { loadRights } from '../rights';
import {
  commonsCandidates,
  inatPhotoCandidates,
  type PhotoCandidate,
  type SpeciesQuery,
} from '../photos/sources';
import {
  contactSheets,
  photoRecord,
  readCredits,
  storePhoto,
  validatePhotoCredits,
  writeCredits,
} from '../photos/store';
import { parseArgs, str } from './args';

interface SpeciesLite {
  id: string;
  commonName: string;
  scientificName: string;
  synonyms?: string[];
  form: { kind: string; evergreen: boolean };
  bloom: { months: number[] };
}

interface Overrides {
  /** Candidate keys (inat-photo:N, inat-obs:N, commons:File:...) rejected on review. */
  skip?: Record<string, string[]>;
  /** Species left without photos on purpose, with the reason. */
  none?: Record<string, string>;
  /** Species that keep only one photo (no acceptable second one on review), with the reason. */
  single?: Record<string, string>;
  /** iNaturalist taxon names to search instead of the scientific name (concept differences). */
  inatTaxa?: Record<string, string[]>;
}

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
const OVERRIDES = join(REPO, 'tools/data/photo-overrides.json');

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function dirBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    n += e.isDirectory() ? dirBytes(p) : statSync(p).size;
  }
  return n;
}

export function speciesQuery(s: SpeciesLite): SpeciesQuery {
  const conifer = (s.form.kind === 'tree' || s.form.kind === 'shrub') && s.form.evergreen;
  return {
    id: s.id,
    scientificName: s.scientificName,
    synonyms: (s.synonyms ?? []).filter((x) => /^[A-Z][a-z]+ [a-z-]+/.test(x)).slice(0, 3),
    flowering: s.bloom.months.length > 0 && s.form.kind !== 'fern' && !conifer,
    fruiting: ['tree', 'shrub', 'vine'].includes(s.form.kind) && !conifer,
  };
}

/** Choose primary + optional secondary from ordered candidates. */
export function choose(
  primary: PhotoCandidate[],
  fruit: PhotoCandidate[],
  skip: Set<string>,
  max: number,
): PhotoCandidate[] {
  const ok = (c: PhotoCandidate) => !skip.has(c.key) && !(c.obsKey && skip.has(c.obsKey));
  const pool = primary.filter(ok);
  const first = pool[0];
  if (!first) return [];
  if (max < 2) return [first];
  const second =
    fruit.filter(ok).find((c) => c.obsKey !== first.obsKey) ??
    pool.slice(1).find((c) => c.observer !== first.observer) ??
    pool.slice(1).find((c) => c.obsKey !== first.obsKey);
  return second ? [first, second] : [first];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pack = str(args.pack) ?? 'us-mi-se';
  const date = str(args.date) ?? today();
  const max = Math.max(1, Math.min(2, Number(str(args.max) ?? '2')));
  const packDir = join(REPO, 'regions', pack);
  const photosDir = join(packDir, 'photos');
  const creditsPath = join(photosDir, 'credits.json');
  const species = JSON.parse(readFileSync(join(packDir, 'species.json'), 'utf8')) as SpeciesLite[];
  const ledger = loadRights();
  const overrides: Overrides = existsSync(OVERRIDES)
    ? (JSON.parse(readFileSync(OVERRIDES, 'utf8')) as Overrides)
    : {};
  const credits = readCredits(creditsPath, pack, date);
  const reviewDir = join(REPO, 'tools/data/.review/photos', date);

  if (!args.check && !args.sheets) {
    const ids = str(args.ids)?.split(',').filter(Boolean);
    const todo = ids ? species.filter((s) => ids.includes(s.id)) : species;
    const unknown = (ids ?? []).filter((id) => !species.some((s) => s.id === id));
    if (unknown.length) throw new Error(`unknown species ids: ${unknown.join(', ')}`);
    const client = new PoliteClient({
      minIntervalMs: 1100,
      maxPerHost: 2000,
      offline: Boolean(args.offline),
    });
    for (const s of todo) {
      const reason = overrides.none?.[s.id];
      const dir = join(photosDir, s.id);
      if (reason) {
        delete credits.photos[s.id];
        rmSync(dir, { recursive: true, force: true });
        console.log(`${s.id}: none (${reason})`);
        continue;
      }
      const q = { ...speciesQuery(s), inatTaxa: overrides.inatTaxa?.[s.id] };
      const skip = new Set(overrides.skip?.[s.id] ?? []);
      let picks: PhotoCandidate[];
      try {
        const inat = await inatPhotoCandidates(client, q);
        const m = overrides.single?.[s.id] ? 1 : max;
        picks = choose(inat.primary, inat.fruit, skip, m);
        if (!picks.length) picks = choose(await commonsCandidates(client, q), [], skip, m);
      } catch (err) {
        console.log(`${s.id}: source error ${String(err)}; keeping what it had`);
        continue;
      }
      rmSync(dir, { recursive: true, force: true });
      if (!picks.length) {
        delete credits.photos[s.id];
        console.log(`${s.id}: no acceptable licensed photo`);
        continue;
      }
      const records = [];
      for (const [i, c] of picks.entries()) {
        const { snap } = await client.get(c.imageUrl, `photo-${c.key}`, {
          maxAgeMs: 365 * 24 * 3600 * 1000,
        });
        const stored = storePhoto(snap.path, photosDir, s.id, (i + 1) as 1 | 2);
        records.push(photoRecord(c, stored, i === 0 ? 'primary' : 'secondary', s, date));
      }
      credits.photos[s.id] = records;
      console.log(
        `${s.id}: ${picks.map((c) => `${c.key} [${c.license}, ${c.where}${c.phenology ? `, ${c.phenology}` : ''}]`).join(' + ')}`,
      );
    }
    credits.generated = date;
    writeCredits(creditsPath, credits);
  }

  const problems = validatePhotoCredits(
    credits,
    photosDir,
    species.map((s) => s.id),
    ledger,
  );
  const withPrimary = species.filter((s) => (credits.photos[s.id]?.length ?? 0) >= 1);
  const withSecond = species.filter((s) => (credits.photos[s.id]?.length ?? 0) >= 2);
  const missing = species.filter((s) => !credits.photos[s.id]?.length).map((s) => s.id);
  const bySource: Record<string, number> = {};
  for (const list of Object.values(credits.photos))
    for (const p of list) {
      const k = `${p.source} ${p.license}`;
      bySource[k] = (bySource[k] ?? 0) + 1;
    }
  const report = {
    date,
    species: species.length,
    withPrimary: withPrimary.length,
    withSecondary: withSecond.length,
    missing,
    bySource,
    packPhotoBytes: dirBytes(photosDir),
    problems,
    sheets: [] as string[],
  };
  if (!args.check) {
    // a run limited to --ids gets its own sheets (rerun-N) so a re-review sees only the changes
    const only = str(args.ids)?.split(',').filter(Boolean);
    let outDir = reviewDir;
    if (only) {
      let n = 1;
      while (existsSync(join(reviewDir, `rerun-${n}`))) n++;
      outDir = join(reviewDir, `rerun-${n}`);
    }
    const shown = only ? species.filter((s) => only.includes(s.id)) : species;
    report.sheets = contactSheets(credits, photosDir, shown, outDir).map((p) =>
      p.slice(REPO.length),
    );
    writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify(report, null, 2));
  if (problems.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err);
    process.exit(2);
  });
}

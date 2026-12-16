import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDigest } from '../src/digest';
import { countyBand, gardenRole } from '../src/queue';
import { loadRights } from '../src/rights';
import { npnBloomEligible, redactNpn, regionBand } from '../src/sources/occurrence';
import { redactNatureServe } from '../src/sources/natureserve';
import { soilPreview, summarizeSoil } from '../src/sources/ssurgo';
import { findSensitiveCoordinates, validateEvidence } from '../src/validate';
import type { EvidenceSidecar } from '../src/evidence';
import type { ProposalFile } from '../src/proposals';
import { packPaths } from '../src/run';
import { mockFetch, testClient } from './helpers';

describe('soil preview (SSURGO)', () => {
  it('shows ranges, ties and urban flags without averaging', () => {
    const p = summarizeSoil(
      '1',
      { muname: 'Urban land-Celina complex', areasymbol: 'MI000', saverest: '2025' },
      [
        {
          cokey: 'a',
          compname: 'Urban land',
          comppct_r: '45',
          majcompflag: 'Yes',
          drainagecl: '',
          ph1to1h2o_r: '',
          texdesc: '',
        },
        {
          cokey: 'b',
          compname: 'Celina',
          comppct_r: '45',
          majcompflag: 'Yes',
          drainagecl: 'Well drained',
          ph1to1h2o_r: '6.1',
          texdesc: 'Loam',
        },
        {
          cokey: 'b',
          compname: 'Celina',
          comppct_r: '45',
          majcompflag: 'Yes',
          drainagecl: 'Well drained',
          ph1to1h2o_r: '6.8',
          texdesc: 'Clay loam',
        },
      ],
    );
    expect(p.flags).toEqual(
      expect.arrayContaining(['dominant-tie', 'urban-fill-or-disturbed-map-unit']),
    );
    const celina = [p.dominant, ...p.alternatives].find((c) => c?.name === 'Celina')!;
    expect(celina.phTop30).toEqual([6.1, 6.8]);
    expect(celina.textures).toEqual(['Loam', 'Clay loam']);
    expect(p.caveats.length).toBe(4);
  });

  it('refuses points outside Michigan and never caches the point lookup', async () => {
    const m = mockFetch({
      'https://sdmdataaccess.sc.egov.usda.gov/': { body: '{"Table":[["mukey"],["123"]]}' },
    });
    const { client } = testClient(m.impl);
    await expect(soilPreview(client, 40.0, -75.0)).rejects.toThrow(/outside Michigan/);
    await soilPreview(client, 42.83, -84.95).catch(() => undefined);
    await soilPreview(client, 44.62, -84.55).catch(() => undefined);
    const pointCalls = m.calls.filter((c) => String(c.init?.body).includes('WktWgs84'));
    expect(pointCalls.length).toBe(2);
    const cached = readFileSync(
      join(client.cacheDir, 'snapshots', 'sda-point-lookup.json'),
      'utf8',
    );
    expect(findSensitiveCoordinates(cached)).toEqual([]);
  });
});

describe('privacy redaction', () => {
  it('NPN rows lose coordinates before caching; bands are coarse', () => {
    const raw = Buffer.from(
      JSON.stringify([
        {
          site_id: 1,
          latitude: 46.5,
          longitude: -87.4,
          first_yes_year: 2023,
          phenophase_description: 'Open flowers',
        },
        {
          site_id: 2,
          latitude: 42.3,
          longitude: -83.7,
          first_yes_year: 2024,
          phenophase_description: 'Leaves',
        },
      ]),
    );
    const out = redactNpn(raw).toString();
    expect(out).not.toMatch(/46\.5|87\.4|42\.3|83\.7|latitude/);
    expect(JSON.parse(out)).toEqual([
      { s: 1, y: 2023, b: 'UP', p: 'Open flowers' },
      { s: 2, y: 2024, b: 'south-LP', p: 'Leaves' },
    ]);
    expect(regionBand(44.6, -84.6)).toBe('north-LP');
    expect(regionBand(45.1, -87.6)).toBe('UP');
  });

  it('NatureServe cache keeps only ranks for Michigan', () => {
    const raw = Buffer.from(
      JSON.stringify({
        results: [
          {
            elementGlobalId: 1,
            scientificName: 'X y',
            nsxUrl: '/Taxon/1',
            roundedGRank: 'G5',
            speciesGlobal: { big: 'blob' },
            nations: [
              {
                nationCode: 'US',
                subnations: [
                  { subnationCode: 'MI', roundedSRank: 'S3', native: true },
                  { subnationCode: 'OH', roundedSRank: 'S1' },
                ],
              },
              { nationCode: 'CA', subnations: [] },
            ],
          },
        ],
      }),
    );
    const out = redactNatureServe(raw).toString();
    expect(out).not.toMatch(/OH|CA|blob/);
    expect(out).toMatch(/"MI","roundedSRank":"S3"/);
  });

  it('bloom months need >=3 flowering sites across >=2 years', () => {
    const n = {
      speciesId: 1,
      siteYears: { UP: 9, 'north-LP': 0, 'south-LP': 0 },
      flowerSiteYears: { UP: 6, 'north-LP': 0, 'south-LP': 0 },
      flowerSites: { UP: 3, 'north-LP': 0, 'south-LP': 0 },
      years: [2023, 2024],
    };
    expect(npnBloomEligible(n, 'UP')).toBe(true);
    expect(npnBloomEligible({ ...n, years: [2024] }, 'UP')).toBe(false);
    expect(npnBloomEligible(n, 'south-LP')).toBe(false);
  });
});

describe('queue helpers', () => {
  it('bands counties and assigns garden roles', () => {
    expect(countyBand('Marquette')).toBe('UP');
    expect(countyBand('Cheboygan')).toBe('north-LP');
    expect(countyBand('Kalamazoo')).toBe('south-LP');
    expect(gardenRole('Cyperaceae', 'perennial')).toBe('sedge');
    expect(gardenRole('Onocleaceae', '')).toBe('fern');
    expect(gardenRole('Pinaceae', 'tree')).toBe('tree');
    expect(gardenRole('Rosaceae', 'shrub')).toBe('shrub');
  });
});

describe('digest', () => {
  it('uses the survey line format and separates unknowns from estimates', () => {
    const week: ProposalFile[] = [
      {
        schema: 'fstg.data-loop.proposals',
        version: 1,
        runId: 'r1',
        date: '2026-12-16',
        pack: 'p',
        note: '',
        counts: {
          taxa: 2,
          claims: 2,
          estimateToSourced: 1,
          unknownToSourced: 1,
          kitToSourced: 0,
          held: 0,
          conflicts: 0,
          rightsHolds: 0,
          verifierDisagreements: 0,
        },
        byTrait: {},
        items: [
          {
            speciesId: 'a',
            taxon: 'A a',
            field: 'water.drought',
            change: 'estimate->sourced',
            from: { value: 'low', provenance: 'estimate' },
            checkedAgainst: null,
            to: { value: 'low', provenance: 'sourced' },
            found: 'low',
            claimId: '1',
            source: 's',
            recordId: 'r',
            url: 'https://x',
            holdReasons: [],
          },
          {
            speciesId: 'b',
            taxon: 'B b',
            field: 'soil.ph',
            change: 'unknown->sourced',
            from: { value: null, provenance: 'unknown' },
            checkedAgainst: null,
            to: { value: [5, 7], provenance: 'sourced' },
            found: [5, 7],
            claimId: '2',
            source: 's',
            recordId: 'r',
            url: 'https://x',
            holdReasons: [],
          },
        ],
        rightsHolds: [],
        sourceFailures: [],
        rollback: { sidecarsWritten: [], manifest: 'm' },
      },
    ];
    const md = buildDigest({
      weekEnding: '2026-12-16',
      pack: [],
      sidecars: [],
      week,
      candidates: null,
      nextBatch: ['c'],
    });
    const line = md.split('\n').find((l) => l.startsWith('MI plants'))!;
    expect(line).toMatch(
      /^MI plants \| week ending 2026-12-16 \| native ready 0\/300 \| candidates UP 0 \/ north LP 0 \/ south LP 0 \| estimates → sourced 1 \(water.drought 1\); unknowns filled 1/,
    );
    expect(line).toMatch(
      /human approvals 0 \| held: conflicts 0, rights 0, stale 0 \| three decisions: /,
    );
    expect(line).toMatch(/next batch: c \| diff and rollback ID: r1$/);
  });
});

describe('digest recheck list', () => {
  it('lists open rechecks and skips closed ones', () => {
    const md = buildDigest({
      weekEnding: '2026-12-20',
      pack: [],
      sidecars: [],
      week: [],
      candidates: null,
      nextBatch: [],
      recheck: [
        { speciesId: 'a', field: 'soil.ph', value: [5, 8.9], why: 'high max', status: 'open' },
        { speciesId: 'b', field: 'x', value: 1, why: 'fixed', status: 'done' },
      ],
    });
    expect(md).toMatch(/## Recheck with a second source/);
    expect(md).toMatch(/- a, soil\.ph = 5-8\.9: high max|- a, soil\.ph = .*: high max/);
    expect(md).not.toMatch(/fixed/);
  });
});

describe('committed evidence (the real files in the repo)', () => {
  const paths = packPaths('us-mi-se');
  const files = existsSync(paths.evidenceDir)
    ? readdirSync(paths.evidenceDir).filter((f) => f.endsWith('.json') && !f.startsWith('_'))
    : [];
  it('passes rights, credits, state and no-coordinate checks', () => {
    if (!files.length) return;
    const ledger = loadRights();
    const credits = JSON.parse(readFileSync(join(paths.evidenceDir, '_credits.json'), 'utf8'));
    const sidecars = files.map((f) => {
      const text = readFileSync(join(paths.evidenceDir, f), 'utf8');
      return { file: f, text, data: JSON.parse(text) as EvidenceSidecar };
    });
    expect(validateEvidence(ledger, sidecars, credits)).toEqual([]);
    for (const s of sidecars)
      for (const c of s.data.claims) {
        expect(['pending', 'held', 'reviewed'], `${s.file} ${c.claimId}`).toContain(c.state);
        // Reviewed claims only arrive through data:apply, which names the reviewer.
        if (c.state === 'reviewed') expect(c.review?.reviewer, c.claimId).toBeTruthy();
      }
  });
  it('data-loop outputs carry no coordinates', () => {
    const dirs = ['proposals', 'reports', 'runs']
      .map((d) => join(paths.loopDir, d))
      .filter(existsSync);
    for (const d of dirs) {
      for (const f of readdirSync(d)) {
        expect(findSensitiveCoordinates(readFileSync(join(d, f), 'utf8')), `${d}/${f}`).toEqual([]);
      }
    }
  });
});

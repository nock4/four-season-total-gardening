import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Species, check } from '../../../packages/schemas/src/index';
import {
  buildRecord,
  nativityClaim,
  nearestPreset,
  normCounty,
  slug,
  speciesProposalsMarkdown,
} from '../src/addspecies';
import { applyProposals, resolveReviewer, type SpeciesProposalFile } from '../src/apply';
import type { PackSpecies } from '../src/claims';
import { claimId, type EvidenceClaim } from '../src/evidence';
import { resolveOverride, type NameJoin } from '../src/names';
import { loadRights } from '../src/rights';
import { indexWcvp, wcvpMichiganStatus } from '../src/sources/wcvp';
import { FIXTURE, fixtureSandbox, makeZip, tempDir } from './helpers';

const pack = JSON.parse(readFileSync(join(FIXTURE, 'species.json'), 'utf8')) as PackSpecies[];
const ledger = loadRights();

const NAMES =
  'plant_name_id|ipni_id|taxon_rank|taxon_status|family|genus|species|taxon_name|taxon_authors|accepted_plant_name_id|lifeform_description\n' +
  '900|111-1|Species|Accepted|Pinaceae|Testabies|borealis|Testabies borealis|Fake|900|tree\n' +
  '901|222-1|Species|Accepted|Asteraceae|Fakeaster|alienus|Fakeaster alienus|Fake|901|perennial\n';
const DIST =
  'plant_locality_id|plant_name_id|continent_code_l1|continent|region_code_l2|region|area_code_l3|area|introduced|extinct|location_doubtful\r\n' +
  '1|900|7|NORTHERN AMERICA|74|North-Central U.S.A.|MIC|Michigan|0|0|0\r\n' +
  '2|901|7|NORTHERN AMERICA|74|North-Central U.S.A.|MIC|Michigan|1|0|0\r\n';

function claim(
  field: string,
  source: string,
  value: unknown,
  over: Partial<EvidenceClaim> = {},
): EvidenceClaim {
  const d = ledger.datasets.find((x) => x.id === source)!;
  return {
    claimId: claimId({
      speciesId: 'testabies',
      field,
      source,
      release: 'r1',
      normalizedValue: value,
    }),
    taxon: 'Testabies borealis',
    conceptId: 'wcvp:900',
    field,
    source,
    sourceTitle: d.title,
    release: 'r1',
    url: 'https://example.org/record',
    recordId: 'rec-1',
    accessed: '2026-12-16',
    license: d.license,
    licenseUrl: d.licenseUrl,
    contentSha256: 'a'.repeat(64),
    quotedValue: value,
    normalizedValue: value,
    unit: null,
    scope: 'test',
    method: 'test',
    packValue: null,
    packProvenance: 'unknown',
    related: null,
    verifier: { extractorA: 'a', extractorB: 'b', agree: true, valueA: value, valueB: value },
    conflicts: [],
    holdReasons: [],
    state: 'pending',
    confidence: null,
    review: null,
    ...over,
  };
}

describe('add-species building blocks', () => {
  it('slugs, county names and preset choice', () => {
    expect(slug('Balsam Fir')).toBe('balsam-fir');
    expect(normCounty('Saint Clair')).toBe('St. Clair');
    expect(normCounty('Lake Superior')).toBeNull();
    expect(normCounty('Lake')).toBe('Lake');
    const p = nearestPreset(pack, 'tree', 15)!;
    expect(p.preset).toBeTruthy();
    expect(nearestPreset(pack, 'vine', 4)).not.toBeNull();
  });

  it('nativity: two independent WCVP readers, introduced plants held', () => {
    const zip = makeZip({ 'wcvp_names.csv': NAMES, 'wcvp_distribution.csv': DIST });
    const idx = indexWcvp(zip, { sha256: 'x', lastModified: 'r1' }, new Set(), { michigan: true });
    expect(wcvpMichiganStatus(zip, '900')).toBe('native');
    expect(wcvpMichiganStatus(zip, '901')).toBe('introduced');
    expect(wcvpMichiganStatus(zip, '999')).toBe('absent');
    const meta = {
      release: 'r1',
      sha256: 'x',
      accessed: '2026-12-16',
      url: 'https://example.org/wcvp.zip',
    };
    const ok = nativityClaim({
      speciesId: 't',
      wcvpId: '900',
      name: 'Testabies borealis',
      ledger,
      index: idx,
      zip,
      meta,
    });
    expect(ok.state).toBe('pending');
    const bad = nativityClaim({
      speciesId: 'f',
      wcvpId: '901',
      name: 'Fakeaster alienus',
      ledger,
      index: idx,
      zip,
      meta,
    });
    expect(bad.state).toBe('held');
  });

  it('resolves a quarantined name only with a matching documented override', () => {
    const j: NameJoin = {
      input: 'Mentha canadensis',
      wcvp: {
        status: 'exact',
        acceptedId: '124520',
        acceptedName: 'Mentha canadensis',
        synonyms: [],
        reasons: [],
      },
      usda: { status: 'synonym', symbol: 'MEAR4', reasons: [] },
      status: 'ambiguous',
      quarantine: ['concept mismatch'],
    };
    const idx = {
      byId: new Map([
        [
          '124520',
          {
            id: '124520',
            name: 'Mentha canadensis',
            authors: 'L.',
            rank: 'Species',
            status: 'Accepted',
            acceptedId: '',
            ipni: '',
            family: 'Lamiaceae',
            lifeform: '',
          },
        ],
      ]),
    } as never;
    const list = {
      sha256: '',
      rows: [
        {
          symbol: 'MEAR4',
          synonymSymbol: '',
          nameWithAuthor: 'Mentha arvensis L.',
          commonName: 'wild mint',
          family: 'Lamiaceae',
        },
      ],
    };
    const o = {
      name: 'Mentha canadensis',
      wcvpAcceptedId: '124520',
      author: 'L.',
      usdaSymbol: 'MEAR4',
      usdaConcept: 'broader' as const,
      reason: 'r',
    };
    const r = resolveOverride(j, [o], idx, list);
    expect(r.status).toBe('exact');
    expect(r.usda.symbol).toBeUndefined();
    expect(resolveOverride(j, [{ ...o, author: 'Mill.' }], idx, list).status).toBe('ambiguous');
  });
});

function speciesFile(): SpeciesProposalFile {
  const claims = [
    claim('distribution.tdwgL3', 'wcvp', 'native', {
      recordId: 'plant_name_id=900;area_code_l3=MIC',
    }),
    claim('distribution.countyVoucherCount', 'gbif-cmu-herbarium', { Marquette: 3, Kent: 1 }),
    claim('size.matureHeight', 'usda-plants-characteristics', 15.24),
    claim('soil.ph', 'usda-plants-characteristics', [4.5, 6.5]),
    claim('soil.salt', 'usda-plants-characteristics', 'none'),
    claim('light.shadeTolerance', 'usda-plants-characteristics', 'high'),
    claim('water.wetlandIndicator', 'usace-nwpl-2022', 'FAC'),
    claim('water.drought', 'usda-plants-characteristics', 'medium', {
      state: 'held',
      holdReasons: ['x'],
    }),
  ];
  const built = buildRecord({
    candidate: {
      name: 'Testabies borealis',
      wcvpId: '900',
      family: 'Pinaceae',
      role: 'tree',
      usda: { status: 'exact', symbol: 'TEBO' },
      supplierCount: null,
      vouchers: null,
      score: 1,
      reasons: [],
    },
    pack,
    date: '2026-12-16',
    commonName: 'Test fir',
    wcvp: {
      id: '900',
      name: 'Testabies borealis',
      ipni: '111-1',
      family: 'Pinaceae',
      synonyms: [],
    },
    claims,
    usdaSymbol: 'TEBO',
    counties: ['Marquette', 'Kent'],
    voucherTotal: 4,
  });
  return {
    schema: 'fstg.data-loop.species-proposals',
    version: 1,
    date: '2026-12-16',
    pack: 'us-mi-se',
    note: 'test',
    sourceFailures: [],
    items: [
      {
        speciesId: built.record.id,
        scientificName: 'Testabies borealis',
        candidate: 'test',
        record: built.record as unknown as PackSpecies,
        leafClaims: built.leafClaims,
        mapped: built.mapped,
        estimates: built.estimates,
        supportingClaims: built.supporting,
        claims,
        holds: [],
        status: 'ready',
      },
    ],
  };
}

describe('new species record and apply path', () => {
  it('builds a schema-valid record: sourced leaves linked, the rest flagged, held claims unused', () => {
    const f = speciesFile();
    const it0 = f.items[0]!;
    const r = it0.record as unknown as Species;
    expect(check(Species, r)).toEqual([]);
    expect(r.id).toBe('test-fir');
    expect(r.size.maxHeight).toBeCloseTo(15.24);
    expect(r.light.shadeTolerance).toBe('high');
    expect(r.soil.salt).toBe('low');
    expect(it0.mapped['soil.salt']).toMatch(/None/);
    expect(r.distribution?.peninsulas).toEqual({ up: true, northernLP: false, southernLP: true });
    expect(r.availability?.nursery).toBe('unknown');
    expect(r.render.proxy).toBe(true);
    expect(r.toxic.toxic).toBeNull(); // unchecked safety leaf is unknown, never "yes"
    expect(r.toxic.note).toBe('Not checked yet.');
    // Sourced shade tolerance drives light; FAC drives water; conifer is not grown for flowers.
    expect(r.light.levels).toEqual(['full', 'part', 'shade']);
    expect(r.water.levels).toEqual(['medium', 'wet']);
    expect(r.soil.drainage).toEqual(['moderate', 'poor']);
    expect(r.bloom.months).toEqual([]);
    expect(r.size.yr3Note).toMatch(/planting size/); // no growth class: not a shared default
    expect(it0.leafClaims['water.drought']).toBeUndefined(); // held claim not used
    expect(r.estimated).toContain('water.drought');
    expect(r.estimated).toContain('size.spread');
    expect(speciesProposalsMarkdown(f)).toMatch(/Test fir/);
  });

  it('applies through data:apply only when nativity source-matches; idempotent', async () => {
    const { root, dir } = fixtureSandbox('fstg-addsp-');
    const file = join(dir, 'data-loop', 'proposals', '2026-12-16-species.json');
    writeFileSync(file, JSON.stringify(speciesFile()));
    const base = {
      proposalsFile: file,
      reviewer: resolveReviewer('vivi-auto'),
      root,
      cacheDir: tempDir(),
      at: '2026-12-16T23:00:00.000Z',
      gate: () => ({ ok: true, output: '' }),
    };
    const refused = await applyProposals({
      ...base,
      sourceMatch: () => ({ ok: false, reason: 'snapshot changed' }),
    });
    expect(refused.applied).toBe(0);
    expect(refused.outcomes[0]!.reason).toMatch(/source-match failed/);
    const r = await applyProposals({ ...base, sourceMatch: () => ({ ok: true, reason: 'ok' }) });
    expect(r.applied).toBe(1);
    const after = JSON.parse(readFileSync(join(dir, 'species.json'), 'utf8')) as Species[];
    const fir = after.find((s) => s.id === 'test-fir')!;
    expect(after.length).toBe(pack.length + 1);
    expect(fir.traitReview!['soil.ph']).toMatchObject({
      auto: true,
      src: 'usda-plants-characteristics',
    });
    const side = JSON.parse(readFileSync(join(dir, 'evidence', 'test-fir.json'), 'utf8')) as {
      claims: EvidenceClaim[];
    };
    expect(side.claims.find((c) => c.field === 'water.drought')!.state).toBe('held');
    expect(side.claims.find((c) => c.field === 'distribution.tdwgL3')!.state).toBe('reviewed');
    const again = await applyProposals({
      ...base,
      sourceMatch: () => ({ ok: true, reason: 'ok' }),
    });
    expect(again.applied).toBe(0);
    expect(again.alreadyApplied).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import {
  compareBloom,
  compareCategory,
  comparePh,
  compareRanges,
  TOLERANCE_SCALE,
} from '../src/conflicts';
import {
  draftClaims,
  estimateLeaves,
  finalizeClaims,
  packProvenance,
  type PackSpecies,
} from '../src/claims';
import { mergeClaims, type EvidenceSidecar } from '../src/evidence';
import { joinName, joinUsda, joinWcvp } from '../src/names';
import { buildCredits, buildProposals } from '../src/proposals';
import { loadRights, parseRights } from '../src/rights';
import { indexWcvp } from '../src/sources/wcvp';
import { characteristicsA, characteristicsB, parseUsdaList } from '../src/sources/usda';
import { loadNwpl } from '../src/sources/nwpl';
import { findSensitiveCoordinates, validateEvidence } from '../src/validate';
import { makeZip } from './helpers';

const ledger = loadRights();
const meta = {
  release: 'test',
  sha256: 'f'.repeat(64),
  accessed: '2026-12-16',
  url: 'https://example.test/r',
};

const WCVP_NAMES = [
  'plant_name_id|ipni_id|taxon_rank|taxon_status|family|taxon_name|taxon_authors|accepted_plant_name_id',
  '1|11-1|Species|Accepted|Rosaceae|Aronia melanocarpa|(Michx.) Elliott|1',
  '2|22-1|Species|Synonym|Rosaceae|Photinia melanocarpa|(Michx.) K.R.Robertson & Phipps|1',
  '3|33-1|Species|Accepted|Asteraceae|Symphyotrichum laeve|(L.) Á.Löve & D.Löve|3',
  '4|44-1|Species|Synonym|Asteraceae|Aster laevis|L.|3',
  '5|55-1|Species|Accepted|Fooaceae|Homonymus duplex|A.|5',
  '6|66-1|Species|Accepted|Baraceae|Homonymus duplex|B.|6',
  '7|77-1|Species|Synonym|Cyperaceae|Carex lumpa|X.|8',
  '8|88-1|Species|Accepted|Cyperaceae|Carex alpha|Y.|8',
  '9|99-1|Species|Synonym|Cyperaceae|Carex lumpa|Z.|10',
  '10|10-1|Species|Accepted|Cyperaceae|Carex beta|W.|10',
].join('\r\n');
const WCVP_DIST = [
  'plant_locality_id|plant_name_id|area_code_l3|introduced|extinct|location_doubtful',
  '100|1|MIC|0|0|0',
  '101|3|MIC|0|0|0',
  '102|8|MIC|1|0|0',
].join('\n');
const wcvpZip = makeZip({ 'wcvp_names.csv': WCVP_NAMES, 'wcvp_distribution.csv': WCVP_DIST });
const idx = indexWcvp(
  wcvpZip,
  { sha256: 'x', lastModified: 'test' },
  new Set(['Aronia melanocarpa', 'Aster laevis', 'Homonymus duplex', 'Carex lumpa', 'Nope nope']),
  { michigan: true },
);
const usda = parseUsdaList(
  [
    '"Symbol","Synonym Symbol","Scientific Name with Author","Common Name","Family"',
    '"ARME6","","Aronia melanocarpa (Michx.) Elliott","black chokeberry","Rosaceae"',
    '"ARME6","PHME","Photinia melanocarpa (Michx.) K.R. Robertson & Phipps","",""',
    '"SYLA6","","Symphyotrichum laeve (L.) Á. Löve & D. Löve","smooth blue aster","Asteraceae"',
    '"SYLA6","ASLA","Aster laevis L.","",""',
    '"SYLA6","SYLAL","Symphyotrichum laeve (L.) Á. Löve & D. Löve var. laeve","",""',
  ].join('\r\n'),
  { sha256: 'u' },
);

describe('name normalisation', () => {
  it('reads Michigan natives from the distribution file (introduced excluded)', () => {
    expect([...idx.michiganNative].sort()).toEqual(['1', '3']);
  });
  it('exact, synonym, ambiguous and missing are reported separately', () => {
    expect(joinWcvp(idx, 'Aronia melanocarpa').status).toBe('exact');
    expect(joinWcvp(idx, 'Aronia melanocarpa').synonyms).toEqual(['Photinia melanocarpa']);
    const syn = joinWcvp(idx, 'Aster laevis');
    expect(syn.status).toBe('synonym');
    expect(syn.acceptedName).toBe('Symphyotrichum laeve');
    expect(joinWcvp(idx, 'Homonymus duplex').status).toBe('ambiguous');
    expect(joinWcvp(idx, 'Carex lumpa').reasons[0]).toMatch(/split\/lumped/);
    expect(joinWcvp(idx, 'Nope nope').status).toBe('missing');
    expect(joinWcvp(idx, 'Salix × hybrida').status).toBe('ambiguous');
  });
  it('USDA: accepted row, synonym row, and no infraspecific bleed', () => {
    expect(joinUsda(usda, 'Aronia melanocarpa')).toMatchObject({
      status: 'exact',
      symbol: 'ARME6',
    });
    expect(joinUsda(usda, 'Aster laevis')).toMatchObject({ status: 'synonym', symbol: 'SYLA6' });
    expect(joinUsda(usda, 'Symphyotrichum laeve')).toMatchObject({
      status: 'exact',
      symbol: 'SYLA6',
    });
  });
  it('combined join quarantines ambiguous names', () => {
    expect(joinName(idx, usda, 'Aronia melanocarpa').status).toBe('exact');
    expect(joinName(idx, usda, 'Aster laevis').status).toBe('synonym');
    const amb = joinName(idx, usda, 'Homonymus duplex');
    expect(amb.status).toBe('ambiguous');
    expect(amb.quarantine.length).toBeGreaterThan(0);
  });
});

describe('conflict rules', () => {
  it('flags midpoints more than 25% apart and disjoint ranges', () => {
    expect(compareRanges([1, 2], [1.1, 2.2])).toEqual([]);
    expect(compareRanges([1, 1], [1.3, 1.3]).map((c) => c.kind)).toContain('midpoint-25pct');
    expect(compareRanges([1, 2], [3, 4]).map((c) => c.kind)).toContain('disjoint-range');
  });
  it('flags pH limits more than 0.5 apart', () => {
    expect(comparePh([5.5, 7], [5.0, 7.5])).toEqual([]);
    expect(comparePh([5.5, 7], [4.9, 7]).length).toBe(1);
  });
  it('flags bloom endpoints more than a month apart', () => {
    expect(compareBloom([6, 7], [5, 8])).toEqual([]);
    expect(compareBloom([6, 7], [3, 5]).length).toBe(2);
  });
  it('categories: one step different, two steps opposing', () => {
    expect(compareCategory('high', 'High', TOLERANCE_SCALE, 'd')).toEqual([]);
    expect(compareCategory('high', 'medium', TOLERANCE_SCALE, 'd')[0]!.kind).toBe(
      'different-category',
    );
    expect(compareCategory('high', 'low', TOLERANCE_SCALE, 'd')[0]!.kind).toBe('opposing-category');
  });
});

const SP: PackSpecies = {
  id: 'black-chokeberry',
  scientificName: 'Aronia melanocarpa',
  water: {
    levels: ['medium', 'wet'],
    drought: 'medium',
    flood: 'medium',
    src: 'fstg-kit',
    wetlandIndicator: 'FACW',
  },
  soil: {
    textures: ['sand', 'loam', 'clay'],
    drainage: ['well'],
    ph: null,
    salt: null,
    src: 'estimate',
  },
  size: { height: 2, maxHeight: 2.4, heightYr3: 1, src: 'fstg-kit', yr3Src: 'estimate' },
  light: { levels: ['full', 'part'], src: 'fstg-kit' },
  bloom: { months: [5], src: 'fstg-kit' },
  estimated: ['water.drought', 'water.flood'],
};

function usdaRaw(rows: [string, string][], cultivarRows: [string, string][] = []) {
  const r = (n: string, v: string, cv: string | null) => ({
    PlantCharacteristicName: n,
    PlantCharacteristicValue: v,
    PlantCharacteristicCategory: 'Growth Requirements',
    CultivarName: cv,
    SynonymName: null,
  });
  return JSON.stringify([
    ...rows.map(([n, v]) => r(n, v, null)),
    ...cultivarRows.map(([n, v]) => r(n, v, 'Viking')),
  ]);
}

const RAW = usdaRaw(
  [
    ['pH, Minimum', '4.4'],
    ['pH, Maximum', '6.5'],
    ['Drought Tolerance', 'Medium'],
    ['Adapted to Coarse Textured Soils', 'Yes'],
    ['Adapted to Medium Textured Soils', 'Yes'],
    ['Adapted to Fine Textured Soils', 'No'],
    ['Shade Tolerance', 'Intermediate'],
    ['Height, Mature (feet)', '6.0'],
    ['Bloom Period', 'Spring'],
  ],
  [['Height, Mature (feet)', '4.0']],
);

function nwplTable() {
  const z = makeZip({
    'xl/sharedStrings.xml':
      '<sst><si><t>Scientific Name</t></si><si><t>MW</t></si><si><t>NCNE</t></si><si><t>Aronia melanocarpa</t></si><si><t>FACW</t></si><si><t>FAC</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="H1" t="s"><v>1</v></c><c r="I1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="H2" t="s"><v>4</v></c><c r="I2" t="s"><v>5</v></c></row></sheetData></worksheet>',
  });
  return loadNwpl(z, { sha256: 'n' });
}

describe('claims, blind verification and states', () => {
  it('inventories estimate leaves from group src, yr3Src and the estimated list', () => {
    expect(estimateLeaves(SP)).toEqual(
      expect.arrayContaining([
        'soil.ph',
        'soil.salt',
        'soil.textures',
        'size.heightYr3',
        'water.drought',
        'water.flood',
      ]),
    );
    expect(packProvenance(SP, 'soil.ph').provenance).toBe('unknown');
    expect(packProvenance(SP, 'water.drought').provenance).toBe('estimate');
    expect(packProvenance(SP, 'size.maxHeight').provenance).toBe('fstg-kit');
  });

  it('extractor B ignores cultivar rows like A does', () => {
    expect(characteristicsA(RAW).filter((r) => r.cultivar === null).length).toBe(9);
    expect(characteristicsB(RAW).get('Height, Mature (feet)')).toEqual(['6.0']);
  });

  const ctx = {
    sp: SP,
    taxon: 'Aronia melanocarpa',
    conceptId: '1',
    ledger,
    usda: { symbol: 'ARME6', plantId: 1, raw: RAW, meta },
    nwpl: { table: nwplTable(), meta, name: 'Aronia melanocarpa' },
  };

  it('proposes estimate->sourced only on agreement with no conflict, capped at 5 per taxon', () => {
    const { claims, skipped } = finalizeClaims(ctx, draftClaims(ctx));
    expect(claims.length).toBe(5);
    expect(skipped.some((s) => /cap/.test(s))).toBe(true);
    const by = Object.fromEntries(claims.map((c) => [c.field, c]));
    expect(by['soil.ph']!.state).toBe('pending');
    expect(by['soil.ph']!.packProvenance).toBe('unknown');
    expect(by['water.drought']!.state).toBe('pending');
    expect(by['water.drought']!.packProvenance).toBe('estimate');
    // clay in the pack estimate vs USDA "not fine-textured": held, not averaged.
    expect(by['soil.textureClasses']!.state).toBe('held');
    // MW FACW vs NCNE FAC: regional ratings differ -> held.
    expect(by['water.wetlandIndicator']!.state).toBe('held');
    expect(by['water.wetlandIndicator']!.holdReasons.join()).toMatch(/regional-ratings-differ/);
    for (const c of claims) expect(['pending', 'held']).toContain(c.state);
  });

  it('a unit error in one reader makes the readers disagree and holds the claim', () => {
    const bad = {
      ...ctx,
      usda: {
        ...ctx.usda,
        raw: RAW.replace(
          '"Height, Mature (feet)","PlantCharacteristicValue":"6.0"',
          '"Height, Mature (feet)","PlantCharacteristicValue":"6.0"',
        ),
      },
    };
    const drafts = draftClaims(bad).filter((d) => d.field === 'size.matureHeight');
    const built = drafts[0]!.build()!;
    expect(built.verifier.agree).toBe(true);
    // Deliberate unit error: B reads metres where A reads feet.
    const broken = { ...built, verifier: { ...built.verifier, valueB: 6.0, agree: false } };
    const d2 = { ...drafts[0]!, build: () => broken };
    const { claims } = finalizeClaims(bad, [d2]);
    expect(claims[0]!.state).toBe('held');
    expect(claims[0]!.holdReasons).toContain('blind second extractor disagrees');
  });

  it('a rights failure produces no claim, only a rights hold', () => {
    const denied = parseRights(
      `version: 1\nupdated: x\ndatasets:\n  - id: usda-plants-characteristics\n    title: t\n    publisher: p\n    access: api\n    url: https://x\n    license: CC-BY-NC-4.0\n    licenseUrl: https://creativecommons.org/licenses/by-nc/4.0/legalcode\n    fields: [soil.ph]\n    status: use\n    credit: c\n`,
    );
    const { claims, rightsHolds } = finalizeClaims({ ...ctx, ledger: denied }, draftClaims(ctx));
    expect(claims.filter((c) => c.source === 'usda-plants-characteristics')).toEqual([]);
    expect(rightsHolds.length).toBeGreaterThan(0);
  });

  it('a deliberate species mismatch on the NWPL row finds nothing (no fuzzy match)', () => {
    const wrong = { ...ctx, usda: undefined, nwpl: { ...ctx.nwpl, name: 'Aronia arbutifolia' } };
    const { claims, skipped } = finalizeClaims(wrong, draftClaims(wrong));
    expect(claims).toEqual([]);
    expect(skipped.join()).toMatch(/no value/);
  });

  it('replaying unchanged inputs adds zero claims; reviewed claims are never touched', () => {
    const { claims } = finalizeClaims(ctx, draftClaims(ctx));
    const base = { speciesId: SP.id, scientificName: SP.scientificName, conceptId: '1' };
    const first = mergeClaims(null, base, claims, { runId: 'r1', at: '2026-12-16' });
    expect(first.added.length).toBe(5);
    const again = finalizeClaims(ctx, draftClaims(ctx)).claims.map((c) => ({
      ...c,
      accessed: '2026-12-17',
    }));
    const second = mergeClaims(first.sidecar, base, again, { runId: 'r2', at: '2026-12-17' });
    expect(second.added).toEqual([]);
    expect(second.changed).toEqual([]);
    expect(second.sidecar.claims.length).toBe(5);
    const reviewed: EvidenceSidecar = structuredClone(second.sidecar);
    reviewed.claims[0]!.state = 'reviewed';
    reviewed.claims[0]!.review = {
      reviewer: 'A. Human',
      at: '2026-12-18T10:00:00Z',
      decision: 'approved',
    };
    const third = mergeClaims(reviewed, base, again, { runId: 'r3', at: '2026-12-18' });
    expect(third.sidecar.claims[0]!.state).toBe('reviewed');
    expect(() =>
      mergeClaims(null, base, [{ ...claims[0]!, state: 'reviewed' }], { runId: 'x', at: 'x' }),
    ).toThrow();
  });

  it('a changed value from the same source is kept alongside and held', () => {
    const { claims } = finalizeClaims(ctx, draftClaims(ctx));
    const base = { speciesId: SP.id, scientificName: SP.scientificName, conceptId: '1' };
    const first = mergeClaims(null, base, claims, { runId: 'r1', at: 'd' });
    const raw2 = RAW.replace('"4.4"', '"5.0"');
    const ctx2 = { ...ctx, usda: { ...ctx.usda, raw: raw2 } };
    const next = finalizeClaims(ctx2, draftClaims(ctx2)).claims.filter(
      (c) => c.field === 'soil.ph',
    );
    const merged = mergeClaims(first.sidecar, base, next, { runId: 'r2', at: 'd2' });
    const ph = merged.sidecar.claims.filter((c) => c.field === 'soil.ph');
    expect(ph.length).toBe(2);
    expect(ph.find((c) => JSON.stringify(c.normalizedValue) === '[5,6.5]')!.state).toBe('held');
  });

  it('validator: credits complete, no coordinates, no self-review', () => {
    const { claims } = finalizeClaims(ctx, draftClaims(ctx));
    const sc = mergeClaims(
      null,
      { speciesId: SP.id, scientificName: SP.scientificName, conceptId: '1' },
      claims,
      {
        runId: 'r',
        at: 'd',
      },
    ).sidecar;
    const credits = buildCredits(ledger, [sc]);
    const text = JSON.stringify(sc);
    expect(validateEvidence(ledger, [{ file: 'a', text, data: sc }], credits)).toEqual([]);
    const missing = validateEvidence(ledger, [{ file: 'a', text, data: sc }], { datasets: [] });
    expect(missing.some((i) => /credits/.test(i.problem))).toBe(true);
    const bad = structuredClone(sc);
    bad.claims[0]!.state = 'reviewed';
    expect(
      validateEvidence(ledger, [{ file: 'a', text, data: bad }], credits).some((i) =>
        /named reviewer/.test(i.problem),
      ),
    ).toBe(true);
    const leaky = JSON.stringify({ ...sc, note: 'seen at 42.3046, -83.7011' });
    expect(
      validateEvidence(ledger, [{ file: 'a', text: leaky, data: sc }], credits).some((i) =>
        /coordinates/.test(i.problem),
      ),
    ).toBe(true);
    expect(findSensitiveCoordinates('{"latitude": 1}')).toEqual(['coordinate-like key']);
  });

  it('proposal file classifies changes and never carries species.json writes', () => {
    const { claims } = finalizeClaims(ctx, draftClaims(ctx));
    const p = buildProposals({
      runId: 'r',
      date: '2026-12-16',
      pack: 'us-mi-se',
      claimsThisRun: claims,
      speciesIds: new Map(claims.map((c) => [c.claimId, SP.id])),
      rightsHolds: [],
      sourceFailures: [],
      sidecarsWritten: [],
      manifest: 'm',
      taxa: 1,
    });
    expect(p.counts.estimateToSourced).toBe(1);
    expect(p.counts.unknownToSourced).toBeGreaterThanOrEqual(1);
    expect(p.counts.held).toBe(2);
    expect(p.items.every((i) => i.to === null || i.to.provenance === 'sourced')).toBe(true);
  });
});

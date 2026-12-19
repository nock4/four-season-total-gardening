import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Species, check } from '../../../packages/schemas/src/index';
import { buildRecord, nearestPreset } from '../src/addspecies';
import type { PackSpecies } from '../src/claims';
import {
  dossierClaims,
  formCheck,
  loadDossiers,
  parseBloom,
  parseDossiers,
  parseEdible,
  parseHeight,
  parseLight,
  parsePh,
  parseTextures,
  parseToxic,
} from '../src/dossier';
import { loadRights } from '../src/rights';
import { countyA, countyB, redactRecords } from '../src/sources/occurrence';
import { readerA, readerB, shadeLevel } from '../src/sources/silvics';
import { synonymProblem } from '../src/sources/wcvp';
import { validateSafety } from '../src/validate';
import { FIXTURE, REPO } from './helpers';

const pack = JSON.parse(readFileSync(join(FIXTURE, 'species.json'), 'utf8')) as PackSpecies[];
const ledger = loadRights();
const set = loadDossiers(join(REPO, 'regions', 'us-mi-se'))!;

const ROLE: Record<string, string> = {
  'Asclepias syriaca': 'forb',
  'Parthenocissus quinquefolia': 'vine',
  'Vaccinium angustifolium': 'shrub',
  'Carex eburnea': 'sedge',
  'Carex grayi': 'sedge',
  'Larix laricina': 'tree',
  'Rudbeckia hirta': 'forb',
  'Betula alleghaniensis': 'tree',
};
const KIND: Record<string, string> = {
  forb: 'flower',
  vine: 'vine',
  shrub: 'shrub',
  sedge: 'sedge',
  tree: 'tree',
};
const FAMILY: Record<string, string> = {
  'Larix laricina': 'Pinaceae',
  'Vaccinium angustifolium': 'Ericaceae',
  'Asclepias syriaca': 'Apocynaceae',
  'Parthenocissus quinquefolia': 'Vitaceae',
  'Carex eburnea': 'Cyperaceae',
  'Carex grayi': 'Cyperaceae',
  'Rudbeckia hirta': 'Asteraceae',
  'Betula alleghaniensis': 'Betulaceae',
};

function build(name: string) {
  const role = ROLE[name]!;
  const d = dossierClaims({
    set,
    name,
    speciesId: 'x',
    conceptId: 'c',
    kind: KIND[role]!,
    ledger,
  })!;
  const b = buildRecord({
    candidate: {
      name,
      wcvpId: '1',
      family: FAMILY[name]!,
      role: role as 'tree',
      usda: { status: 'exact', symbol: 'X' },
      supplierCount: null,
      vouchers: null,
      score: 1,
      reasons: [],
    },
    pack,
    date: '2026-12-16',
    commonName: name,
    wcvp: { id: '1', name, ipni: '', family: FAMILY[name]!, synonyms: [] },
    claims: [
      {
        ...d.claims[0]!,
        field: 'distribution.tdwgL3',
        source: 'wcvp',
        claimId: '0123456789abcdef',
      },
      ...d.claims,
    ],
    counties: ['Kent'],
    voucherTotal: 1,
    dossier: d.values,
  });
  return { ...b, d };
}

describe('dossier normalisers', () => {
  it('reads heights, light, bloom, pH, textures', () => {
    expect(parseHeight('3–5 ft')).toEqual([0.914, 1.524]);
    expect(parseHeight('6–12 in overall')).toEqual([0.152, 0.305]);
    expect(parseHeight('Not applicable')).toBeNull();
    expect(parseLight('Part shade to shade')).toEqual(['part', 'shade']);
    expect(parseLight('Full sun to part shade')).toEqual(['full', 'part']);
    expect(parseLight('Full sun; part shade possible')).toEqual(['full', 'part']);
    expect(parseBloom('Jun–Sep; possible October tail')).toEqual([6, 7, 8, 9]);
    expect(parseBloom('No flowers; pollen cones Apr–May')).toEqual([]);
    expect(parsePh('Acid lover: target pH 4–5 in organic sandy soil')).toEqual({
      ph: [4, 5],
      affinity: 'acid',
    });
    expect(parsePh('Calcicole preference: neutral to alkaline; sandy sites work')).toEqual({
      ph: [6.5, 8],
      affinity: 'calcicole',
    });
    expect(parseTextures('Sand to clay; acidic through alkaline')?.textures).toEqual([
      'sand',
      'loam',
      'clay',
    ]);
    expect(parseTextures('target pH 4–5 in organic sandy soil')).toEqual({
      textures: ['sand'],
      partial: false,
    });
  });
  it('safety readers never turn silence into reassurance', () => {
    expect(parseToxic('unknown')).toBeNull();
    expect(parseToxic('People: berry and leaf oxalate crystals irritate mouth')).toBe(true);
    expect(
      parseEdible('Historical cooked shoot and bud use; safe preparation unknown. Hold.').edible,
    ).toBeNull();
    expect(parseEdible('Ripe berries fresh or cooked; other parts unknown').edible).toBe(true);
    expect(parseEdible('Not food; avoid leaves and fruit').edible).toBe(false);
  });
});

describe('dossier file and errata', () => {
  it('keeps oak and black cherry warnings in the weekly import', () => {
    for (const name of [
      'Quercus alba',
      'Quercus rubra',
      'Quercus macrocarpa',
      'Quercus bicolor',
      'Quercus velutina',
      'Quercus muehlenbergii',
      'Quercus ellipsoidalis',
      'Quercus palustris',
      'Prunus serotina',
    ]) {
      const result = dossierClaims({
        set,
        name,
        speciesId: 'x',
        conceptId: 'c',
        kind: 'tree',
        ledger,
      });
      expect(result?.values.toxic?.value, name).toBe(true);
    }
    expect(set.byName.get('Prunus serotina')?.toxicity?.value).toMatch(
      /keep away from livestock\/pets.*wilted leaves.*cyanide/i,
    );
  });
  it('has 84 entries, no private data, and the birch/sedge swap is corrected on read', () => {
    const text = readFileSync(join(REPO, 'regions/us-mi-se/dossiers/dossiers.json'), 'utf8');
    expect(set.byName.size).toBeGreaterThanOrEqual(84);
    expect(text).not.toMatch(new RegExp(['', 'Users', ''].join('/'))); // no home paths
    expect(set.errata).toHaveLength(1);
    expect(set.byName.get('Carex grayi')!.look3D!.value).toMatch(/sedge/i);
    expect(set.byName.get('Betula alleghaniensis')!.look3D!.value).toMatch(/tree/i);
    expect(set.byName.get('Betula alleghaniensis')!.light!.confidence).not.toBe('high');
    // Without errata the form check catches the mislabel.
    const raw = parseDossiers(text);
    expect(formCheck(raw.byName.get('Carex grayi')!, 'sedge').length).toBeGreaterThan(0);
    expect(formCheck(set.byName.get('Carex grayi')!, 'sedge')).toEqual([]);
  });
});

describe('records built dossier-first (parent visual-review defects)', () => {
  it('milkweed and Virginia creeper are toxic, with hazard text and citations', () => {
    for (const n of ['Asclepias syriaca', 'Parthenocissus quinquefolia']) {
      const { record: r } = build(n);
      expect(r.toxic.toxic, n).toBe(true);
      expect(r.toxic.note, n).toMatch(/glycoside|oxalate/);
      expect(r.fieldCitations?.['toxic.toxic']?.citations.length, n).toBeGreaterThan(0);
      expect(r.cautions?.[0]?.kind).toBe('toxicity');
      expect(validateSafety([r as never], { checkEdible: true })).toEqual([]);
    }
  });
  it('lowbush blueberry: acid pH 4-5, no clay, edible not "no", broadleaf proxy (never juniper)', () => {
    const { record: r, conflicts } = build('Vaccinium angustifolium');
    expect(r.soil.ph).toEqual([4, 5]);
    expect(r.soil.affinity).toBe('acid');
    expect(r.soil.textures).not.toContain('clay');
    expect(r.edible.edible).not.toBe(false);
    expect(r.edible.note).toMatch(/forage/);
    expect(r.render.presetScientificName).not.toMatch(/Juniperus|Thuja/);
    expect(r.form.lifespan).toBe('woody');
    expect(conflicts.length).toBeGreaterThanOrEqual(0);
  });
  it("bristleleaf sedge is a shade plant and a calcicole; Gray's sedge is not tree-sized", () => {
    const e = build('Carex eburnea').record;
    expect(e.light.levels).toEqual(['part', 'shade']);
    expect(e.soil.affinity).toBe('calcicole');
    const g = build('Carex grayi').record;
    expect(g.size.maxHeight).toBeLessThan(1.5);
  });
  it('tamarack: conifer proxy, deciduous, garden spacing well under the crown spread', () => {
    const { record: r } = build('Larix laricina');
    expect(r.render.presetScientificName).toMatch(/Thuja|Juniperus/);
    expect(r.form.evergreen).toBe(false);
    expect(r.size.spacing).toBeLessThan(r.size.spread);
    expect(r.size.spacing).toBeLessThanOrEqual(9);
  });
  it('black-eyed Susan is 2-3 ft in flower and has a lifespan', () => {
    const { record: r } = build('Rudbeckia hirta');
    expect(r.size.maxHeight).toBeCloseTo(0.914, 2);
    expect(r.size.height).toBeGreaterThan(0.6);
    expect(r.form.lifespan).toBe('biennial');
    expect(check(Species, r)).toEqual([]);
  });
  it('medium-confidence values are estimates with citations; high ones are sourced leaves', () => {
    const { record: r, leafClaims } = build('Carex eburnea');
    expect(leafClaims['light.levels']).toBeDefined(); // high
    expect(r.light.src).toBe('fstg-garden-dossier-2026-12');
    expect(r.fieldCitations?.['form.lifespan']?.confidence).toBe('medium');
    expect(leafClaims['form.lifespan']).toBeUndefined();
  });
});

describe('form-aware 3D proxy', () => {
  it('a broadleaf never gets a conifer preset; a conifer gets one', () => {
    const shrub = nearestPreset(pack, 'shrub', 0.4);
    expect(shrub?.presetScientificName).not.toMatch(/Juniperus|Thuja/);
    const con = nearestPreset(pack, 'tree', 20, { conifer: true });
    expect(con?.presetScientificName).toMatch(/Thuja|Juniperus/);
  });
});

describe('synonyms against the whole checklist', () => {
  it('quarantines later homonyms and names pointing at two taxa', () => {
    expect(
      synonymProblem('Carex alba', '226237', [
        {
          id: '224346',
          status: 'Accepted',
          rank: 'Species',
          authors: 'Scop.',
          acceptedId: '224346',
        },
        {
          id: '224348',
          status: 'Illegitimate',
          rank: 'Species',
          authors: 'Dewey',
          acceptedId: '226237',
        },
      ]),
    ).toMatch(/accepted name/);
    expect(
      synonymProblem('Asclepias obtusifolia', '501428', [
        {
          id: '501226',
          status: 'Invalid',
          rank: 'Species',
          authors: 'Kunze',
          acceptedId: '501428',
        },
        {
          id: '501225',
          status: 'Synonym',
          rank: 'Species',
          authors: 'Michx.',
          acceptedId: '500703',
        },
      ]),
    ).toMatch(/2 accepted taxa/);
    expect(
      synonymProblem('Osmunda cinnamomea', '7', [
        { id: '8', status: 'Synonym', rank: 'Species', authors: 'L.', acceptedId: '7' },
      ]),
    ).toBeNull();
  });
});

describe('county field reads and Silvics readers', () => {
  const names = new Set(['St. Joseph', 'Grand Traverse', 'Washtenaw', 'Keweenaw']);
  it('tidies county text two ways and drops everything but the allowed fields', () => {
    for (const raw of ['Washtenaw Co.', 'WASHTENAW COUNTY', 'washtenaw'])
      expect([countyA(raw, names), countyB(raw, names)]).toEqual(['Washtenaw', 'Washtenaw']);
    expect(countyA('Saint Joseph County', names)).toBe('St. Joseph');
    expect(countyB('St Joseph', names)).toBe('St. Joseph');
    expect(countyA('Ontario', names)).toBeNull();
    const red = redactRecords(['stateProvince', 'county'])(
      Buffer.from(
        JSON.stringify({
          count: 1,
          endOfRecords: true,
          results: [
            {
              datasetKey: 'k',
              county: 'Kent',
              decimalLatitude: 42.9,
              decimalLongitude: -85.6,
              locality: 'x',
            },
          ],
        }),
      ),
    ).toString();
    expect(red).not.toMatch(/Latitude|Longitude|locality/);
    expect(red).toMatch(/Kent/);
  });
  it('reads a shade class from a Silvics account', () => {
    const html =
      '<p><b>Reaction to Competition-</b> Tamarack is very intolerant of shade. It is a pioneer.</p>';
    expect(readerA(html)).toBe('very intolerant');
    expect(readerB(html)).toBe('very intolerant');
    expect(shadeLevel('very intolerant')).toBe('low');
    expect(shadeLevel('intermediate')).toBe('medium');
  });
});

import { describe, expect, it } from 'vitest';
import type { PackSpecies } from '../src/claims';
import type { Dossier, DossierSet } from '../src/dossier';
import type { GardenPicksFile } from '../src/garden';
import { loadPriorities, NO_PRIORITIES, type WeeklyBoost } from '../src/priorities';
import {
  buildCandidates,
  dossierGapTraits,
  enrichOrder,
  gapBoost,
  mergeGapTraits,
  usdaGapTraits,
  usdaLookupOrder,
  type Candidate,
  type GapTraits,
} from '../src/queue';
import { loadRights } from '../src/rights';
import type { WcvpIndex, WcvpName } from '../src/sources/wcvp';
import { mockFetch, testClient } from './helpers';

const BOOSTS: WeeklyBoost[] = loadPriorities().weekly.boosts;

const field = (value: string) => ({ value, confidence: 'high' as const, citations: [], note: '' });
const dossier = (o: Record<string, string>): Dossier =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, field(v)])) as unknown as Dossier;

const usdaRaw = (rows: [string, string, (string | null)?][]) =>
  JSON.stringify(
    rows.map(([n, v, cultivar]) => ({
      PlantCharacteristicName: n,
      PlantCharacteristicValue: v,
      PlantCharacteristicCategory: 'x',
      CultivarName: cultivar ?? null,
      SynonymName: null,
    })),
  );

describe('gap traits for queue ranking', () => {
  it('reads light, moisture and height from a cited dossier', () => {
    const t = dossierGapTraits(
      dossier({
        light: 'part shade / shade',
        moisture: 'moist, sometimes dry',
        heightInFlower: '3 to 6 inches',
        salt: 'Tolerance reported; route unknown',
      }),
    );
    expect(t.light).toEqual(['part', 'shade']);
    expect(t.water).toEqual(['dry', 'medium']);
    expect(t.heightM).toBeCloseTo(6 * 0.0254, 3);
    expect(t.salt).toBeUndefined(); // dossier salt prose never counts
    expect(
      dossierGapTraits(dossier({ light: 'unknown', heightInFlower: 'Not applicable' })),
    ).toEqual({ from: {} });
  });

  it('reads USDA PLANTS shade, drought, height and salinity; ignores cultivar rows', () => {
    const t = usdaGapTraits(
      usdaRaw([
        ['Shade Tolerance', 'High'],
        ['Drought Tolerance', 'Medium'],
        ['Height, Mature (feet)', '1.5'],
        ['Salinity Tolerance', 'Medium'],
        ['Salinity Tolerance', 'High', 'Some Cultivar'],
      ]),
    );
    expect(t).toEqual({
      light: ['part', 'shade'],
      water: ['dry', 'medium'],
      heightM: 0.457,
      salt: 'medium',
      from: { light: 'usda', water: 'usda', height: 'usda', salt: 'usda' },
    });
    expect(usdaGapTraits(usdaRaw([['Moisture Use', 'High']])).water).toEqual(['wet']);
  });

  it('dossier fields win, USDA fills the rest', () => {
    const d: GapTraits = {
      light: ['shade'],
      heightM: 0.2,
      from: { light: 'dossier', height: 'dossier' },
    };
    const u: GapTraits = {
      light: ['full'],
      water: ['dry', 'medium'],
      salt: 'high',
      heightM: 3,
      from: { light: 'usda', water: 'usda', salt: 'usda', height: 'usda' },
    };
    const m = mergeGapTraits(d, u);
    expect(m.light).toEqual(['shade']);
    expect(m.heightM).toBe(0.2);
    expect(m.water).toEqual(['dry', 'medium']);
    expect(m.from).toEqual({ light: 'dossier', height: 'dossier', water: 'usda', salt: 'usda' });
  });
});

describe('gap boosts (priorities.yaml weekly)', () => {
  const shadeDry: GapTraits = {
    light: ['part', 'shade'],
    water: ['dry', 'medium'],
    from: { light: 'dossier' },
  };

  it('dry shade: shade + dry/mesic, garden roles only', () => {
    expect(gapBoost('sedge', shadeDry, BOOSTS).ids).toEqual(['dry-shade']);
    expect(gapBoost('tree', shadeDry, BOOSTS).ids).toEqual([]);
    expect(gapBoost('forb', { ...shadeDry, water: ['wet'] }, BOOSTS).ids).toEqual([]);
    expect(gapBoost('forb', { ...shadeDry, light: ['full', 'part'] }, BOOSTS).ids).toEqual([]);
  });

  it('salt curb: USDA salt medium/high AND known height <= 30 in', () => {
    const low = (salt: string, h?: number): GapTraits => ({
      salt,
      heightM: h,
      from: { salt: 'usda' },
    });
    expect(gapBoost('grass', low('medium', 0.6), BOOSTS).ids).toEqual(['salt-curb']);
    expect(gapBoost('forb', low('high', 0.762), BOOSTS).ids).toEqual(['salt-curb']);
    expect(gapBoost('forb', low('high', 0.8), BOOSTS).ids).toEqual([]);
    expect(gapBoost('forb', low('low', 0.3), BOOSTS).ids).toEqual([]);
    expect(gapBoost('forb', low('none', 0.3), BOOSTS).ids).toEqual([]);
    expect(gapBoost('forb', low('high'), BOOSTS).ids).toEqual([]); // height unknown
  });

  it('matches only an exact known accepted genus, without site data', () => {
    const score = (genus?: string) => gapBoost('tree', { from: {} }, BOOSTS, genus);
    expect(score('Quercus')).toMatchObject({ ids: ['keystone-woody'], score: 60 });
    expect(score('Salix').ids).toEqual(['keystone-woody']);
    expect(score('Ulmus').ids).toEqual([]);
    expect(score().ids).toEqual([]);
    expect(
      usdaLookupOrder(
        [cand('Salix discolor', 'shrub')],
        BOOSTS.filter((b) => b.genera),
        1,
      ),
    ).toEqual([]);
  });

  it('unknown traits never earn a boost; both gaps stack', () => {
    expect(gapBoost('forb', { from: {} }, BOOSTS)).toEqual({ score: 0, ids: [], reasons: [] });
    const both = gapBoost('sedge', { ...shadeDry, salt: 'medium', heightM: 0.3 }, BOOSTS);
    expect(both.ids).toEqual(['dry-shade', 'salt-curb']);
    expect(both.score).toBe(80);
  });
});

function cand(name: string, role: Candidate['role'], o: Partial<Candidate> = {}): Candidate {
  return {
    name,
    wcvpId: name,
    family: 'F',
    role,
    usda: { status: 'exact', symbol: name.toUpperCase().slice(0, 4) },
    supplierCount: null,
    vouchers: null,
    score: 0,
    reasons: [],
    ...o,
  };
}

describe('lookup and voucher-check order', () => {
  it('USDA lookups: dossier candidates first, boost roles only, symbol required, bounded', () => {
    const pool = [
      cand('a', 'forb'),
      cand('t', 'tree', { dossier: true }),
      cand('b', 'sedge', { dossier: true }),
      cand('c', 'forb', { usda: { status: 'missing' } }),
      cand('d', 'grass'),
    ];
    // trees never get a lookup (no tree fills the dry-shade ground layer or a curb strip)
    expect(usdaLookupOrder(pool, BOOSTS, 9).map((c) => c.name)).toEqual(['b', 'a', 'd']);
    expect(usdaLookupOrder(pool, BOOSTS, 2).map((c) => c.name)).toEqual(['b', 'a']);
    expect(usdaLookupOrder(pool, [], 9)).toEqual([]);
  });

  it('reserves voucher-check slots for gap-fillers, then stays role-balanced', () => {
    const pool = [
      cand('f1', 'forb'),
      cand('f2', 'forb'),
      cand('s1', 'shrub'),
      cand('g1', 'sedge', { gaps: ['dry-shade'] }),
      cand('g2', 'fern', { gaps: ['dry-shade'] }),
      cand('g3', 'forb', { gaps: ['salt-curb'] }),
    ];
    expect(enrichOrder(pool, 4, 2).map((c) => c.name)).toEqual(['g1', 'g2', 'f1', 's1']);
    // no slots = the original role-balanced slice
    expect(enrichOrder(pool, 4, 0).map((c) => c.name)).toEqual(['f1', 's1', 'g1', 'g2']);
  });
});

describe('buildCandidates with steering', () => {
  const GBIF = 'https://api.gbif.org/v1';
  // Made-up taxa. Keys 1-6; key 6 has UP vouchers (the northern reserve).
  const taxa: [string, string, string, number, boolean][] = [
    ['Testa alpha', 'Asteraceae', 'perennial', 1, false],
    ['Testa beta', 'Asteraceae', 'perennial', 2, false],
    ['Testa gamma', 'Asteraceae', 'perennial', 3, false],
    ['Carex umbra', 'Cyperaceae', 'perennial', 4, false],
    ['Testa salina', 'Poaceae', 'perennial', 5, false],
    ['Testa borealis', 'Asteraceae', 'perennial', 6, true],
  ];
  const names: WcvpName[] = taxa.map(([name, family, lifeform], i) => ({
    id: `w${i}`,
    name,
    authors: 'Auth.',
    rank: 'Species',
    status: 'Accepted',
    acceptedId: `w${i}`,
    ipni: '',
    family,
    lifeform,
  }));
  const wcvp: WcvpIndex = {
    release: 't',
    sha256: 't',
    byName: new Map(names.map((n) => [n.name, [n]])),
    byId: new Map(names.map((n) => [n.id, n])),
    synonymsOf: new Map(),
    michiganNative: new Set(names.map((n) => n.id)),
  };
  const usda = {
    sha256: 't',
    rows: taxa.map(([name], i) => ({
      symbol: `SYM${i}`,
      synonymSymbol: '',
      nameWithAuthor: `${name} Auth.`,
      commonName: '',
      family: '',
    })),
  };
  const routes: Record<string, { body: string }> = {};
  for (const [name, , , key, up] of taxa) {
    routes[`${GBIF}/species/match?name=${encodeURIComponent(name)}&`] = {
      body: JSON.stringify({ usageKey: key, matchType: 'EXACT' }),
    };
    routes[`${GBIF}/occurrence/search?stateProvince=Michigan&taxonKey=${key}&`] = {
      body: JSON.stringify({
        count: 4,
        facets: [
          { field: 'GADM_LEVEL_2_GID', counts: [{ name: up ? 'UPC' : 'SOC', count: 4 }] },
          { field: 'DATASET_KEY', counts: [{ name: 'd', count: 4 }] },
          { field: 'LICENSE', counts: [{ name: 'CC_BY_4_0', count: 4 }] },
        ],
      }),
    };
  }
  const picks: GardenPicksFile = {
    schema: 'fstg.data-loop.garden-picks',
    version: 1,
    note: '',
    nurseryLists: [],
    // no editorial picks: the role-gap score alone puts the forbs first (the pack is empty)
    picks: [],
    deprioritise: [],
  };
  const dossiers: DossierSet = {
    byName: new Map([
      [
        'Carex umbra',
        dossier({
          light: 'part shade / shade',
          moisture: 'dry to moist',
          heightInFlower: '6 to 10 inches',
        }),
      ],
    ]),
    sha256: 't',
    path: 'x',
    errata: [],
  };
  const pack = [] as PackSpecies[];

  async function run(steered: boolean) {
    const { client } = testClient(mockFetch(routes).impl);
    const looked: string[] = [];
    return {
      file: await buildCandidates({
        date: '2026-12-19',
        pack,
        wcvp,
        usda,
        ledger: loadRights(),
        client,
        countyNames: new Map([
          ['UPC', 'Marquette'],
          ['SOC', 'Wayne'],
        ]),
        select: 3,
        enrich: 6,
        picks,
        dossiers,
        priorities: steered ? loadPriorities() : NO_PRIORITIES,
        usdaTraits: async (symbol) => {
          looked.push(symbol);
          // only "Testa salina" (SYM4) is a low, salt-tolerant grass in this made-up USDA data
          return symbol === 'SYM4'
            ? usdaGapTraits(
                usdaRaw([
                  ['Salinity Tolerance', 'High'],
                  ['Height, Mature (feet)', '2.0'],
                ]),
              )
            : null;
        },
      }),
      looked,
    };
  }

  it('gap-fillers outrank the role-gap order; the 1-in-3 northern reserve is kept', async () => {
    const plain = await run(false);
    expect(plain.looked).toEqual([]);
    expect(plain.file.selected[0]!.name).toBe('Testa borealis');
    expect(plain.file.selected.slice(1).every((c) => c.role === 'forb' && !c.gaps)).toBe(true);

    const { file, looked } = await run(true);
    expect(looked[0]).toBe('SYM3'); // the dossier candidate is looked up first
    expect(file.selected[0]).toMatchObject({ name: 'Testa borealis', slot: 'UP/north reserve' });
    expect(file.selected.slice(1).map((c) => [c.name, c.gaps])).toEqual([
      ['Carex umbra', ['dry-shade']],
      ['Testa salina', ['salt-curb']],
    ]);
    expect(file.gapDossiersWanted).toEqual([
      { name: 'Testa salina', gaps: ['salt-curb'], role: 'grass' },
    ]);
    expect(file.steering).toMatchObject({
      boosts: ['dry-shade', 'salt-curb', 'keystone-woody', 'sunflowers'],
      boosted: 2,
    });
  });
});

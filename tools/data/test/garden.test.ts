import { describe, expect, it } from 'vitest';
import {
  cautionsFor,
  deprioritised,
  gardenScore,
  grownForFlowers,
  lightFromShade,
  loadGardenPicks,
  orderForBatch,
  uniqueSynonyms,
  waterFromWetland,
  yearThree,
} from '../src/garden';

const picks = loadGardenPicks();

describe('garden picks and ranking', () => {
  it('ranks nursery-listed garden picks above weedy pioneers and annuals', () => {
    const oak = gardenScore(picks, 'Quercus alba', 'tree');
    const boxelder = gardenScore(picks, 'Acer negundo', 'tree');
    const bent = gardenScore(picks, 'Agrostis scabra', 'perennial');
    const annual = gardenScore(picks, 'Acalypha rhomboidea', 'annual');
    expect(oak.score).toBeGreaterThan(70);
    expect(oak.reasons.join(' ')).toMatch(/nursery list/);
    expect(boxelder.score).toBeLessThan(0);
    expect(bent.score).toBeLessThan(0);
    expect(annual.score).toBeLessThan(0);
    expect(deprioritised(picks, 'Agrostis hyemalis')).toMatch(/bentgrass/);
  });
  it('the picks file stores yes/no nursery signals only, with a dated list link', () => {
    for (const l of picks.nurseryLists) {
      expect(l.url).toMatch(/^https:\/\//);
      expect(l.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    for (const p of picks.picks)
      for (const v of Object.values(p.nursery)) expect(typeof v).toBe('boolean');
    expect(new Set(picks.picks.map((p) => p.name)).size).toBe(picks.picks.length);
    expect(picks.picks.filter((p) => p.north).length).toBeGreaterThanOrEqual(10);
  });
});

describe('batch order', () => {
  it('reserve third first, one of each role, then at most two per role', () => {
    const c = (name: string, role: string, score: number, slot?: string) => ({
      name,
      role,
      score,
      ...(slot ? { slot } : {}),
    });
    const order = orderForBatch(
      [
        c('n1', 'grass', 50, 'UP/north reserve'),
        c('n2', 'grass', 49, 'UP/north reserve'),
        c('n3', 'grass', 48, 'UP/north reserve'),
        c('n4', 'tree', 47, 'UP/north reserve'),
        c('s1', 'shrub', 99),
        c('s2', 'shrub', 98),
        c('s3', 'shrub', 97),
        c('v1', 'vine', 10),
      ],
      6,
    ).map((x) => x.name);
    expect(order.slice(0, 2)).toEqual(['n1', 'n2']); // reserve, max two grasses
    expect(order.slice(2, 6)).toEqual(['s1', 'n4', 'v1', 's2']); // new roles by score, then fill
  });
});

describe('estimates never contradict sources', () => {
  it('shade tolerance drives light levels', () => {
    expect(lightFromShade('low').levels).toEqual(['full']);
    expect(lightFromShade('medium').levels).toEqual(['full', 'part']);
    expect(lightFromShade('high').levels).toEqual(['full', 'part', 'shade']);
  });
  it('NWPL drives water; a split rating uses both', () => {
    expect(waterFromWetland(['OBL'])!.levels).toEqual(['wet']);
    expect(waterFromWetland(['FACW'])!.levels).toEqual(['medium', 'wet']);
    expect(waterFromWetland(['FAC'])!.levels).toEqual(['medium', 'wet']);
    expect(waterFromWetland(['FACU'])!.levels).toEqual(['dry', 'medium']);
    expect(waterFromWetland(['UPL'])!.levels).toEqual(['dry']);
    expect(waterFromWetland(['FACW', 'FAC'])!.flood).toBe('high');
    expect(waterFromWetland([])).toBeNull();
  });
  it('conifers, grasses, oaks and ferns are not grown for flowers', () => {
    expect(grownForFlowers('Pinaceae', 'Abies balsamea', 'tree')).toBe(false);
    expect(grownForFlowers('Poaceae', 'Andropogon gerardii', 'grass')).toBe(false);
    expect(grownForFlowers('Sapindaceae', 'Acer nigrum', 'tree')).toBe(false);
    expect(grownForFlowers('Osmundaceae', 'Osmunda regalis', 'fern')).toBe(false);
    expect(grownForFlowers('Ranunculaceae', 'Clematis virginiana', 'vine')).toBe(true);
  });
  it('year 3 comes from the growth class; unknown woody growth gives null, not a default', () => {
    const slow = yearThree('tree', 25, 15, 'slow')!;
    const fast = yearThree('tree', 25, 15, 'fast')!;
    expect(slow.heightYr3).toBeLessThan(fast.heightYr3);
    expect(fast.heightYr3).toBeLessThanOrEqual(25);
    expect(yearThree('tree', 25, 15, undefined)).toBeNull();
    expect(yearThree('flower', 1, 0.5, undefined)!.heightYr3).toBeCloseTo(0.9);
  });
});

describe('cautions and synonyms', () => {
  it('flags the bittersweet look-alike and separate-sex plants', () => {
    const c = cautionsFor('Celastrus scandens');
    expect(c.map((x) => x.kind).sort()).toEqual(['dioecious', 'look-alike', 'toxicity']);
    expect(cautionsFor('Asclepias syriaca').map((x) => x.kind)).toEqual(['toxicity']);
    expect(c.find((x) => x.kind === 'look-alike')!.text).toMatch(/Oriental bittersweet/);
    expect(cautionsFor('Lindera benzoin').map((x) => x.kind)).toEqual(['dioecious']);
    expect(cautionsFor('Quercus alba')).toEqual([]);
  });
  it('quarantines synonyms shared within the batch, with the pack, or with accepted names', () => {
    const out = uniqueSynonyms(
      [
        {
          id: 'a',
          scientificName: 'Agrostis perennans',
          synonyms: ['Agrostis scabra', 'Agrostis laxiflora', 'X one'],
        },
        { id: 'b', scientificName: 'Agrostis hyemalis', synonyms: ['Agrostis laxiflora', 'X two'] },
      ],
      [{ id: 'p', scientificName: 'Acer rubrum', synonyms: ['X two'] }],
      new Set(['Agrostis scabra']),
    );
    expect(out.get('a')!.kept).toEqual(['X one']);
    expect(
      out
        .get('a')!
        .quarantined.map((q) => q.name)
        .sort(),
    ).toEqual(['Agrostis laxiflora', 'Agrostis scabra']);
    expect(out.get('b')!.kept).toEqual([]);
  });
});

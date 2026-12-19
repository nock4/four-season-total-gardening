import { expect, it } from 'vitest';
import { species } from '@fstg/region-us-mi-se';
import { gardenRegion, listsPlant, regions, reopens, sellers } from '../src/core/buy';

it('only announces closed recurring seasons, including the last day in season', () => {
  const day = (m: number, d: number) => new Date(2026, m - 1, d);
  const range = 'Order February 1 to October 15. Pickup by appointment.';
  expect(reopens(range, day(2, 1))).toBeUndefined();
  expect(reopens(range, day(10, 15))).toBeUndefined();
  expect(reopens(range, day(10, 16))).toBe('February');
  expect(reopens('May to October.', day(1, 1))).toBe('May');
  expect(reopens('May to October.', day(10, 31))).toBeUndefined();
  for (const season of ['May to October 2026.', 'Open through October 31.', 'Spring sales.'])
    expect(reopens(season, day(12, 1))).toBeUndefined();
});

it('bundles unique, sourced Michigan sellers and dated pack matches', () => {
  const all = sellers();
  expect(all.length).toBeGreaterThan(0);
  const ids = new Set(species.map((s) => s.id));
  for (const key of ['url', 'name'] as const)
    expect(new Set(all.map((s) => s[key].trim().toLowerCase())).size).toBe(all.length);
  for (const s of all) {
    for (const value of [s.name, s.city, s.sells, s.season]) expect(value.trim()).not.toBe('');
    expect(Object.keys(regions)).toContain(s.region);
    expect(['nursery', 'mail order', 'annual sale']).toContain(s.type);
    expect(s.sources).toContain(s.url);
    expect(s.checked).toMatch(/^\d{4}-\d\d-\d\d$/);
    for (const link of [...s.sources, ...(s.catalog ? [s.catalog.url] : [])])
      expect(new URL(link).protocol).toBe('https:');
    if (s.catalog) {
      expect(s.type).not.toBe('annual sale');
      expect(s.catalog.checked).toMatch(/^\d{4}-\d\d-\d\d$/);
      const matches = s.catalog.speciesIds;
      expect(matches.length).toBeGreaterThan(0);
      expect(new Set(matches).size).toBe(matches.length);
      for (const id of matches) expect(ids.has(id), id).toBe(true);
    }
  }
});
it('does not mistake default coordinates for a garden; local sellers precede distant matches', () => {
  const point = { lat: 46.55, lon: -87.4 };
  expect(gardenRegion({ ...point, from: 'default' })).toBeUndefined();
  expect(gardenRegion({ ...point, from: 'aerial' })).toBe('UP');
  const all = sellers('UP', 'wild-bergamot');
  expect(
    all.slice(0, all.filter((s) => s.region === 'UP').length).every((s) => s.region === 'UP'),
  ).toBe(true);
  expect(all).toHaveLength(sellers().length);
});
it('badges only exact catalog matches', () => {
  const first = sellers(undefined, 'wild-bergamot')[0]!;
  expect(listsPlant(first, 'wild-bergamot')).toBe(true);
  expect(listsPlant(first, 'bergamot')).toBe(false);
  expect(
    listsPlant(
      sellers().find((s) => !s.catalog)!,
      'wild-bergamot',
    ),
  ).toBe(false);
});

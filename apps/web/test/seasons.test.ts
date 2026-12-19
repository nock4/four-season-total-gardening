import { it, expect } from 'vitest';
import { species } from '@fstg/region-us-mi-se';
import type { Species } from '@fstg/schemas';
import { monthState, bloomCalendar, gapSuggestions } from '../src/core/seasons';

const base = species.find((s) => /wild bergamot/i.test(s.commonName))!;
const plant: Species = {
  ...base,
  seasons: [],
  appearance: { ...base.appearance, winterInterest: 'Not checked yet.' },
  toxic: { ...base.toxic, toxic: null },
  cautions: [],
};
it('uses recorded blooms, not filler colours or adjacent months', () => {
  expect(monthState(base, 7)).toBe('bloom');
  expect(monthState(plant, 6)).toBe('unknown');
  expect(monthState(undefined, 7)).toBe('unknown');
  expect(monthState(plant, 1)).toBe('unknown');
  expect(monthState({ ...plant, form: { ...plant.form, evergreen: true } }, 1)).toBe('green');
  expect(
    monthState(
      {
        ...plant,
        appearance: { ...plant.appearance, winterInterest: 'standing stems and seed heads' },
      },
      12,
    ),
  ).toBe('standing');
});
it.each([
  ['bare', 'resting'],
  ['collapsed', 'resting'],
  ['leafy', 'green'],
  ['evergreen', 'green'],
  ['seedheads', 'standing'],
  ['dormant-standing', 'standing'],
  ['flowering', 'unknown'],
] as const)('uses the exact snapshot: %s', (look, state) => {
  expect(monthState({ ...plant, seasons: [{ name: 'January', month: 1, look }] }, 1)).toBe(state);
});
it('counts kinds once, keeps ties and omits zero peaks', () => {
  const other = { ...plant, id: 'other', bloom: { ...plant.bloom, months: [6, 7, 8] } };
  expect(bloomCalendar([plant, other, other])).toEqual({ best: [7, 8], gaps: [4, 5, 10] });
  expect(bloomCalendar([]).best).toEqual([]);
});
it('requires a fitting site and recorded month, excludes hazards and caps choices', () => {
  const spot = { sunHours: 8, texture: plant.soil.textures[0]! };
  expect(gapSuggestions([plant], 7, spot)).toEqual([plant]);
  expect(gapSuggestions([plant], 6, spot)).toEqual([]);
  expect(gapSuggestions([plant], 7, { ...spot, sunHours: 0 })).toEqual([]);
  expect(gapSuggestions([plant], 7, {})).toEqual([]);
  expect(
    gapSuggestions(
      [
        { ...plant, soil: { ...plant.soil, textures: [] } },
        { ...plant, toxic: { ...base.toxic, toxic: true } },
      ],
      7,
      spot,
    ),
  ).toEqual([]);
  expect(
    gapSuggestions(
      [1, 2, 3, 4].map((id) => ({ ...plant, id: String(id) })),
      7,
      spot,
    ),
  ).toHaveLength(3);
});

/** N4 M1: the shared plant resolver, over the pack and the garden's own plants. */
import { describe, expect, it } from 'vitest';
import { species } from '@fstg/region-us-mi-se';
import { resolvePlant } from '../src/core/names';
import { userPlantToSpecies } from '../src/core/userPlants';

const mine = userPlantToSpecies({
  id: 'user:blue-false-indigo',
  commonName: 'Blue false indigo',
  scientificName: 'Baptisia australis',
  kind: 'flower',
  height: 1.2,
  spread: 1,
  light: ['full'],
  water: ['dry', 'medium'],
  soil: [],
  bloomMonths: [5, 6],
  bloomColour: '#3355aa',
});
const all = [...species, mine];

// [input, expected id] — found
const FOUND: [string, string][] = [
  ['culvers root', 'culvers-root'],
  ["Culver's root", 'culvers-root'],
  ['culver’s roots', 'culvers-root'],
  ['CULVERS ROOT', 'culvers-root'],
  ['culvers-root', 'culvers-root'],
  ['bergamot', 'wild-bergamot'],
  ['wild bergamot', 'wild-bergamot'],
  ['wild bergamots', 'wild-bergamot'],
  ['Monarda fistulosa', 'wild-bergamot'],
  ['monarda fistulossa', 'wild-bergamot'],
  ['bee balm', 'oswego-tea'],
  ['butterfly weed', 'butterfly-milkweed'],
  ['Aster novae-angliae', 'new-england-aster'],
  ['new england asters', 'new-england-aster'],
  ['new englnd aster', 'new-england-aster'],
  ['Symphyotrichum laeve', 'smooth-aster'],
  ['Aster laevis', 'smooth-aster'],
  ['swamp milkwed', 'swamp-milkweed'],
  ['swamp milkweeds', 'swamp-milkweed'],
  ['rattlesnake master', 'rattlesnake-master'],
  ['rattlesnak mastr', 'rattlesnake-master'],
  ['penn sedge', 'pennsylvania-sedge'],
  ['pennsylvania sedge', 'pennsylvania-sedge'],
  ['Carex pensylvanica', 'pennsylvania-sedge'],
  ['solomons seal', 'solomons-seal'],
  ["Solomon's seal", 'solomons-seal'],
  ['joe pye weed', 'spotted-joe-pye'],
  ['black eyed susan', 'blackeyed-susan'],
  ['switch grass', 'switchgrass'],
  ['ninebark', 'ninebark'],
  ['nine bark', 'ninebark'],
  ['red maple', 'red-maple'],
  ['serviceberry', 'serviceberry'],
  ['juneberry', 'serviceberry'],
  ['Asclepias asperula', ''], // not here
  ['blue false indigo', 'user:blue-false-indigo'],
  ['Baptisia australis', 'user:blue-false-indigo'],
  ['blue false indgo', 'user:blue-false-indigo'],
];

describe('resolvePlant', () => {
  it.each(FOUND.filter(([, id]) => id))('"%s" → %s', (q, id) => {
    const r = resolvePlant(q, all);
    expect(r.status).toBe('found');
    if (r.status === 'found') expect(r.best.species.id).toBe(id);
  });

  it('"aster" is ambiguous and lists the asters', () => {
    const r = resolvePlant('aster', all);
    expect(r.status).toBe('ambiguous');
    const ids = r.candidates.map((c) => c.species.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'new-england-aster',
        'smooth-aster',
        'heart-leaved-aster',
        'sky-blue-aster',
      ]),
    );
    expect(ids.every((id) => id.includes('aster'))).toBe(true);
  });

  it('"milkweed" and "asters" are ambiguous too', () => {
    expect(resolvePlant('milkweed', all).status).toBe('ambiguous');
    expect(resolvePlant('asters', all).status).toBe('ambiguous');
  });

  it.each(['zzzz', 'Asclepias asperula', 'kudzu', 'tomato', 'xyz plant'])(
    '"%s" is missing (offer to add it)',
    (q) => expect(resolvePlant(q, all).status).toBe('missing'),
  );

  it('short words must be spelt right (no 1-letter guesses under 5 letters)', () => {
    expect(resolvePlant('rse', all).status).toBe('missing');
  });

  it('gives a confidence between 0 and 1, exact names 1', () => {
    const r = resolvePlant('Wild bergamot', all);
    expect(r.status === 'found' && r.best.confidence).toBe(1);
    const t = resolvePlant('wild bergamt', all);
    expect(t.status === 'found' && t.best.confidence).toBeLessThan(1);
  });
});

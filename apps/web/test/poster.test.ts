import { expect, it } from 'vitest';
import { contextFromPack, validate } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import { buildDemo } from '../src/core/demo';
import { makeBackdrop } from '../src/core/aerial';
import { posterModel, posterSvg } from '../src/core/poster';
const ctx = contextFromPack(species, rules, styles, objects, starters);
const pack = new Map(species.map((s) => [s.id, s]));
const p = buildDemo(ctx);
const totals = validate(p, ctx).totals!;
it('draws numbered beds and counts each plant as in the summary', () => {
  const model = posterModel(p, totals, pack);
  expect(model.beds).toHaveLength(3);
  expect(model.plants).toHaveLength(19);
  expect(model.plants.find((s) => s.id === 'rattlesnake-master')?.months).toContain(7);
  expect(Object.fromEntries(model.plants.map((s) => [s.id, s.count]))).toEqual(totals.quantities);
  expect(posterSvg(model, 'Low')).toContain('>03</text>');
});
it('prints hazards on their rows and explains unchecked toxicity once', () => {
  const model = posterModel(p, totals, pack);
  const svg = posterSvg(model, 'Low');
  expect(svg).not.toContain(' ?');
  expect(
    svg.match(
      /Toxicity not checked yet for most plants; see the app before planting near pets or children\./g,
    ),
  ).toHaveLength(1);
  expect(svg).toContain('Blue flag iris ! caution');
  expect(svg.match(/! caution/g)).toHaveLength(model.plants.filter((s) => s.hazard).length);
  expect(svg).toContain('part‑sun');
  expect(svg).toMatch(/>\d+ ft<\/text>/);
  expect(svg).toContain('clip-path="url(#beds)"');
});
it('uses the pack months exactly and outlines white petals instead of using green map ink', () => {
  const model = posterModel(p, totals, pack);
  for (const row of model.plants) expect(row.months).toEqual(pack.get(row.id)!.bloom.months);
  const master = model.plants.find((row) => row.id === 'rattlesnake-master')!;
  const svg = posterSvg({ ...model, plants: [master] }, 'Low');
  expect(svg.match(/fill="#ffffff" stroke=/g)).toHaveLength(master.months.length);
  expect(svg).toContain('2 months of bloom');
});
it('never renders the backdrop, location, address or user labels', () => {
  const privatePlan = structuredClone(p);
  privatePlan.name = privatePlan.planting.beds[0]!.label = '123 Invented Street';
  privatePlan.site.backdrop = {
    ...makeBackdrop({
      kind: 'aerial',
      imageKey: 'secret',
      widthPx: 400,
      heightPx: 400,
      mPerPx: 1,
      centre: [0, 0],
    }),
    image: 'data:image/png;base64,SECRET',
    geo: { lat: 42.123456, lon: -84.654321 },
  };
  const svg = posterSvg(posterModel(privatePlan, totals, pack), 'Low');
  expect(svg).not.toMatch(/<image|data:image|Invented Street|secret|42\.123456|84\.654321/i);
  expect(svg).toBe(posterSvg(posterModel(p, totals, pack), 'Low'));
});

/** N4 M0: April cut-back rules, bloom wording, stake-out key totals and bag rounding. */
import { describe, expect, it } from 'vitest';
import { compute, contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import { buildDemo } from '../src/core/demo';
import { bloomLine, carePlan, cutBackGroups, firstBloomMonth } from '../src/core/care';
import { plantKey } from '../src/core/key';
import { M3_PER_CU_FT, materials, volumeText } from '../src/core/measure';
import { plantLetter, stakeGrid, stakeLegend } from '../src/core/stakegrid';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));
const sp = (id: string) => {
  const s = byId.get(id);
  if (!s) throw new Error(`no ${id} in the pack`);
  return s;
};
const LOW_OR_EARLY = ['wild-ginger', 'pennsylvania-sedge', 'woodland-phlox', 'wild-geranium'];

describe('April cut-back', () => {
  const plants = [
    ...LOW_OR_EARLY.map(sp),
    sp('culvers-root'),
    sp('new-england-aster'),
    sp('rattlesnake-master'),
  ];
  const april = carePlan(plants).months[3]!;
  const task = (re: RegExp) => april.tasks.find((t) => re.test(t.title));

  it.each(LOW_OR_EARLY)('never cuts %s back, only tidies it', (id) => {
    const name = sp(id).commonName;
    expect(task(/^Cut back/)?.plants ?? []).not.toContain(name);
    expect(task(/^Cut grasses/)?.plants ?? []).not.toContain(name);
    expect(task(/^Tidy only/)!.plants).toContain(name);
  });

  it('cuts tall perennials to stubble', () => {
    expect(task(/^Cut back/)!.plants).toEqual(
      expect.arrayContaining(["Culver's root", 'New England aster', 'Rattlesnake master']),
    );
  });

  it('cuts tall grasses to 4–6 in, never a plant blooming that month', () => {
    const g = cutBackGroups([sp('fox-sedge'), sp('tussock-sedge'), sp('pennsylvania-sedge')]);
    expect(g.grasses.map((s) => s.id)).toContain('fox-sedge');
    expect(g.tidy.map((s) => s.id)).toContain('pennsylvania-sedge');
    for (const s of species) {
      const c = cutBackGroups([s]);
      if (s.bloom.months.includes(4)) expect(c.stems.length + c.grasses.length).toBe(0);
    }
  });

  it('says "starts blooming" only in the first bloom month', () => {
    expect(firstBloomMonth(sp('wild-geranium'))).toBe(4);
    expect(firstBloomMonth({ bloom: { ...sp('wild-geranium').bloom, months: [12, 1, 2] } })).toBe(
      12,
    );
    const line = bloomLine(april);
    expect(line).toMatch(/^Starts blooming this month: .*Wild geranium/);
    expect(line).not.toMatch(/In bloom:/);
    const may = carePlan(plants).months[4]!;
    expect(bloomLine(may)).toMatch(/In bloom: .*Wild geranium/);
    expect(may.starting).not.toContain('Wild geranium');
  });

  it('collapses repeated weeding into "same as last month"', () => {
    const m = carePlan(plants).months;
    const weed = (i: number) => m[i - 1]!.tasks.find((t) => t.kind === 'weed')!;
    expect(weed(4).detail).toMatch(/Pull weeds/);
    expect(weed(5).detail).toBe('Same as last month.');
    expect(weed(7).detail).toMatch(/set seed/);
    expect(weed(8).detail).toBe('Same as last month.');
  });

  it('words the shrub check for one or many', () => {
    const one = carePlan([sp('ninebark')]).months[2]!.tasks.find((t) => t.kind === 'prune')!;
    expect(one.detail).toMatch(/look this one up/);
    const two = carePlan([sp('ninebark'), sp('eastern-redbud')]).months[2]!.tasks.find(
      (t) => t.kind === 'prune',
    )!;
    expect(two.detail).toMatch(/look up each one/);
  });
});

describe('stake-out key', () => {
  it('legend total == cell total == header, for the lot and every bed', () => {
    const demo = buildDemo(ctx);
    const c = compute(demo, ctx);
    const key = plantKey(demo, null, byId);
    for (const scope of ['lot', ...demo.planting.beds.map((b) => b.id)]) {
      const g = stakeGrid(demo, c, key, { scope, units: 'ft' })!;
      const legend = stakeLegend(g, key);
      const cells = g.cells.reduce((s, x) => s + x.counts.reduce((a, y) => a + y.count, 0), 0);
      expect(legend.reduce((s, e) => s + e.count, 0)).toBe(cells);
      expect(cells).toBe(g.total);
      const inCells = new Set(g.cells.flatMap((x) => x.counts.map((y) => y.sid)));
      expect(new Set(legend.map((e) => e.sid))).toEqual(inCells);
      for (const e of legend) expect(e.symbols.length).toBeGreaterThan(0);
    }
  });

  it('marks scattered plants as dots and shrubs as ringed dots', () => {
    const demo = buildDemo(ctx);
    const key = plantKey(demo, null, byId);
    const g = stakeGrid(demo, compute(demo, ctx), key, { scope: 'lot', units: 'ft' })!;
    const legend = stakeLegend(g, key);
    for (const s of demo.planting.scatter)
      expect(legend.find((e) => e.sid === s.speciesId)!.symbols).toContain('dots');
    for (const w of demo.planting.woody)
      expect(legend.find((e) => e.sid === w.speciesId)!.symbols).toContain('woody');
  });

  it('keys plants with lower-case letters', () => {
    expect([0, 1, 25, 26].map(plantLetter)).toEqual(['a', 'b', 'z', 'aa']);
  });
});

describe('mulch bags', () => {
  it('says the bag count is rounded up', () => {
    // 100 cu ft = 50 bags exactly; a little over needs the 51st
    const m3 = 100 * M3_PER_CU_FT;
    expect(materials(m3, 1).bags).toBe(50);
    expect(volumeText(materials(m3, 1), 'ft')).toMatch(/50 bags of 2 cu ft, rounded up/);
    expect(materials(m3 * 1.01, 1).bags).toBe(51);
  });
});

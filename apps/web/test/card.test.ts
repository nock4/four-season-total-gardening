import { describe, expect, it } from 'vitest';
import { species } from '@fstg/region-us-mi-se';
import type { Species } from '@fstg/schemas';
import {
  availabilityText,
  distributionText,
  lifespanText,
  partlyEstimated,
  shadeText,
  sortedCautions,
  sourceName,
  spreadText,
  synonymSummary,
  tallerText,
  textOn,
  vinePlaceholderNote,
  yearThreeText,
} from '../src/core/card';

const fmt = (m: number) => `${m.toFixed(1)} m`;
const byId = new Map(species.map((s) => [s.id, s]));
const sp = (id: string) => byId.get(id)!;
const tweak = (base: Species, patch: (s: Species) => void): Species => {
  const s = structuredClone(base);
  patch(s);
  return s;
};

describe('plant card wording', () => {
  it('never says "in flower" for trees, ferns, vines, grasses, sedges or conifers', () => {
    for (const s of species) {
      const t = tallerText(s, fmt);
      if (
        ['tree', 'fern', 'vine', 'grass', 'sedge'].includes(s.form.kind) ||
        !s.bloom.months.length
      )
        expect(t, s.id).not.toMatch(/in flower/);
      if (s.size.maxHeight <= s.size.height + 0.01) expect(t, s.id).toBe('');
    }
    const creeper = sp('virginia-creeper');
    expect(tallerText(creeper, fmt)).toMatch(/^, up to /);
    const flower = tweak(sp('butterfly-milkweed'), (s) => (s.size.maxHeight = s.size.height + 0.3));
    expect(tallerText(flower, fmt)).toMatch(/in flower/);
  });

  it('shows lifespan or "Not checked yet"', () => {
    expect(lifespanText(sp('common-milkweed'))).toMatch(/^perennial/);
    expect(lifespanText(sp('virginia-creeper'))).toMatch(/^woody/);
    expect(lifespanText(tweak(sp('common-milkweed'), (s) => delete s.form.lifespan))).toBe(
      'Not checked yet',
    );
  });

  it('light row reflects shade tolerance', () => {
    expect(shadeText(sp('virginia-creeper'))).toMatch(/medium/);
    const t = tweak(sp('virginia-creeper'), (s) => (s.light.shadeTolerance = 'high'));
    expect(shadeText(t)).toMatch(/copes with shade/);
    expect(shadeText(tweak(t, (s) => delete s.light.shadeTolerance))).toBe('');
  });

  it('flags a sourced group with estimated leaves as partly estimated', () => {
    const cm = sp('common-milkweed');
    expect(cm.size.src).not.toBe('estimate');
    expect(partlyEstimated(cm, 'size')).toBe(true);
    expect(partlyEstimated(cm, 'light')).toBe(false); // whole group is an estimate
    expect(partlyEstimated(sp('butterfly-milkweed'), 'light')).toBe(false);
  });

  it('counties: "Documented in N counties" + peninsula chips, never "absent"', () => {
    const d = distributionText(sp('common-milkweed'))!;
    expect(d.text).toBe('Documented in 11 counties');
    expect(d.chips).toEqual([
      'Upper Peninsula',
      'Northern Lower Peninsula',
      'Southern Lower Peninsula',
    ]);
    for (const s of species) {
      const x = distributionText(s);
      if (x) expect(`${x.text} ${x.chips.join(' ')}`, s.id).not.toMatch(/absent/i);
    }
    expect(distributionText(sp('butterfly-milkweed'))).toBeNull();
  });

  it('nursery list availability line', () => {
    expect(availabilityText(sp('common-milkweed'))).toBe('On a Michigan native nursery list');
    expect(availabilityText(sp('butterfly-milkweed'))).toBeNull();
  });

  it('vine placeholder note follows the 3D model', () => {
    const vc = sp('virginia-creeper');
    expect(vinePlaceholderNote(vc, false)).toMatch(/climbing the nearest fence or house wall/);
    expect(vinePlaceholderNote(vc, true)).toMatch(/WeedsJS trial/);
    expect(vinePlaceholderNote(sp('common-milkweed'), false)).toBeNull();
  });

  it('spread wording', () => {
    const tip = species.find((s) => s.spreadHabit.mode === 'tip-layer')!;
    expect(spreadText(tip)).toMatch(/roots from cane tips/);
    const rh = tweak(
      tip,
      (s) => (s.spreadHabit = { ...s.spreadHabit, mode: 'rhizome', aggressiveness: 'low' }),
    );
    expect(spreadText(rh)).toBe('Spreads slowly by rhizomes (underground stems)');
    for (const s of species) expect(spreadText(s)).not.toMatch(/Stays put/);
  });

  it('year 3 line', () => {
    const p = tweak(sp('virginia-creeper'), (s) => (s.size.yr3Note = 'planting size only'));
    expect(yearThreeText(p, fmt)).toMatch(/^Year 3: not known yet \(planted at about/);
    expect(yearThreeText(sp('butterfly-milkweed'), fmt)).toBeNull();
  });

  it('collapses long synonym lists', () => {
    expect(synonymSummary(sp('virginia-creeper').synonyms)).toEqual({
      shown: sp('virginia-creeper').synonyms.slice(0, 2),
      more: 4,
    });
    expect(synonymSummary([]).more).toBe(0);
  });

  it('source names are human readable', () => {
    const slugs = new Set<string>();
    for (const s of species)
      for (const v of Object.values(s))
        if (v && typeof v === 'object' && 'src' in v) slugs.add((v as { src: string }).src);
    for (const slug of slugs) {
      const n = sourceName(slug);
      expect(n, slug).not.toMatch(/-/);
    }
    expect(sourceName('fstg-garden-dossier-2026-12')).toBe('Garden research notes');
    expect(sourceName('some-new-source-2027')).toBe('Some new source');
  });

  it('cautions: toxicity first', () => {
    const c = sortedCautions(sp('common-milkweed'));
    expect(c[0]!.kind).toBe('toxicity');
  });

  it('bloom-strip letters stay readable on light and dark colours', () => {
    expect(textOn('#e6e4c4')).toBe('#2b2a26');
    expect(textOn('#5a2a5a')).toBe('#ffffff');
  });
});

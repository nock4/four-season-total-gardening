/**
 * Overnight N1 clean-up: zoomed-out bed names (shrink, abbreviate, stay inside), pins that
 * yield to the selection and merge when zoomed out, plural copy and the plant-named hint.
 */
import { describe, expect, it } from 'vitest';
import {
  abbreviate,
  bedLabelRule,
  FAR_K,
  layoutLabels,
  showSiteMarks,
  type LabelSpec,
} from '../src/core/labels';
import { type CheckPin, CLUSTER_K, clusterPins, yieldToSelection } from '../src/core/pins';
import { countList, plural } from '../src/core/units';
import { toolHint } from '../src/app/actions';
import { matchRanges, swapTitle } from '../src/core/palette';
import { carGapCentres, plantedStarter } from '../src/core/starters';
import { contextFromPack, validate } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Vec2 } from '@fstg/schemas';

const bed = (key: string, text: string, inside: [number, number, number, number], k: number) =>
  ({
    key,
    text,
    cls: 'lbl-bed',
    at: [(inside[0] + inside[2]) / 2, inside[1] + 11],
    priority: 1,
    inside,
    leader: false,
    strict: true,
    ...bedLabelRule(text, k),
  }) as LabelSpec;

describe('zoomed-out bed names', () => {
  it('abbreviates multi-word names only', () => {
    expect(abbreviate('Front meadow')).toBe('Front m.');
    expect(abbreviate('Walk border')).toBe('Walk b.');
    expect(abbreviate('Rain garden north')).toBe('Rain g. n.');
    expect(abbreviate('Hellstrip')).toBeNull();
  });

  it('close up: full size, may step outside with a leader; far: smaller, abbreviated, clamped', () => {
    expect(bedLabelRule('Front meadow', FAR_K)).toEqual({ fs: 11.5, leaderFallback: true });
    expect(bedLabelRule('Front meadow', 5.6)).toEqual({
      fs: 10,
      alts: ['Front m.'],
      leaderFallback: false,
    });
  });

  it('a name that only fits abbreviated is abbreviated; one that fits nowhere is dropped', () => {
    const k = 5.6;
    const opts = { viewport: [0, 0, 1000, 800] as [number, number, number, number] };
    // 70 px wide: "FRONT MEADOW" (~92 px) doesn't fit, "FRONT M." (~64 px) does
    const fits = layoutLabels([bed('a', 'Front meadow', [100, 100, 170, 140], k)], opts);
    expect(fits.map((l) => l.text)).toEqual(['Front m.']);
    expect(fits[0]!.leaderFrom).toBeUndefined();
    // 30 px wide: nothing fits inside, and zoomed out it never sits outside
    expect(layoutLabels([bed('b', 'Walk border', [300, 100, 330, 140], k)], opts)).toEqual([]);
    // close up the same bed keeps its full name (it may run past the bed's edges)
    const near = layoutLabels([bed('b', 'Walk border', [300, 100, 330, 140], 20)], opts);
    expect(near.map((l) => l.text)).toEqual(['Walk border']);
  });

  it('two neighbouring beds at ~28% never stack: each name stays inside its own bed', () => {
    const k = 5.6;
    const a: [number, number, number, number] = [586, 500, 660, 575];
    const b: [number, number, number, number] = [660, 520, 724, 575];
    const out = layoutLabels(
      [bed('meadow', 'Front meadow', a, k), bed('walk', 'Walk border', b, k)],
      { viewport: [0, 0, 1440, 900] },
    );
    for (const l of out) {
      const box = l.key === 'meadow' ? a : b;
      expect(l.x - l.w / 2).toBeGreaterThanOrEqual(box[0]);
      expect(l.x + l.w / 2).toBeLessThanOrEqual(box[2]);
      expect(l.leaderFrom).toBeUndefined();
    }
    if (out.length === 2) {
      const [p, q] = out as [(typeof out)[0], (typeof out)[0]];
      const apart =
        p.x + p.w / 2 <= q.x - q.w / 2 ||
        q.x + q.w / 2 <= p.x - p.w / 2 ||
        p.y + p.h / 2 <= q.y - q.h / 2 ||
        q.y + q.h / 2 <= p.y - p.h / 2;
      expect(apart).toBe(true);
    }
  });

  it('doors and windows show close up or when the house is selected', () => {
    expect(showSiteMarks(5.6, false)).toBe(false);
    expect(showSiteMarks(5.6, true)).toBe(true);
    expect(showSiteMarks(FAR_K, false)).toBe(true);
  });
});

describe('pins and the selection', () => {
  const pin = (itemId: string, at: Vec2, severity: 'error' | 'warning' = 'warning'): CheckPin => ({
    itemId,
    at,
    severity,
    messages: [`${itemId} problem`],
  });
  const toPx = (k: number) => (w: Vec2) => [w[0] * k, w[1] * k] as const;

  it('drops pins that would sit on the selection or its handles, keeps the rest', () => {
    const k = 20;
    // selection 100..200 x 100..200 px; pins keep 24 px off its sides, 40 px above (rotate knob)
    const sel: [number, number, number, number] = [100, 100, 200, 200];
    const pins = [
      pin('on-edge', [10.1, 5]), // (202,100): the pin's head lands on the corner handle
      pin('above', [7.5, 3.5]), // (150,70): on the rotate knob
      pin('far-right', [12, 6]), // (240,120): clear
      pin('below', [7.5, 12.5]), // (150,250): head from 226 down, clear of the handles
    ];
    const kept = yieldToSelection(pins, sel, toPx(k)).map((p) => p.itemId);
    expect(kept).toEqual(['far-right', 'below']);
    expect(yieldToSelection(pins, null, toPx(k))).toHaveLength(4);
  });

  it('zoomed out, nearby pins merge (worst severity, every item); close up they stand alone', () => {
    const pins = [pin('a', [1, 1]), pin('b', [2, 1], 'error'), pin('c', [20, 1])];
    const far = clusterPins(pins, 10, toPx(10));
    expect(far).toHaveLength(2);
    expect(far[0]!.itemIds).toEqual(['a', 'b']);
    expect(far[0]!.severity).toBe('error');
    expect(far[0]!.messages).toEqual(['a problem', 'b problem']);
    expect(far[1]!.itemIds).toEqual(['c']);
    const near = clusterPins(pins, CLUSTER_K, toPx(CLUSTER_K));
    expect(near.map((p) => p.itemIds)).toEqual([['a'], ['b'], ['c']]);
  });
});

describe('plural copy', () => {
  it('says 1 shrub, 2 shrubs, 1 new tree', () => {
    expect(plural(1, 'shrub')).toBe('1 shrub');
    expect(plural(2, 'shrub')).toBe('2 shrubs');
    expect(plural(1013, 'plug')).toBe('1,013 plugs');
    expect(plural(1, 'new tree')).toBe('1 new tree');
    expect(plural(0, 'bulb')).toBe('0 bulbs');
  });
  it('lists only the counts that are not zero', () => {
    expect(
      countList([
        [1013, 'plug'],
        [0, 'bulb'],
        [1, 'shrub'],
        [1, 'new tree'],
      ]),
    ).toBe('1,013 plugs, 1 shrub and 1 new tree');
    expect(countList([[3, 'plug']])).toBe('3 plugs');
    expect(countList([[0, 'plug']])).toBe('');
  });
  it('the single-plant hint names the plant', () => {
    expect(toolHint('plant', 'Wild bergamot')).toBe(
      'Tap to place one Wild bergamot. Shrubs and trees show their mature size.',
    );
    expect(toolHint('drift', 'Fox sedge')).toMatch(/^Outline a group of Fox sedge\./);
    expect(toolHint('plant', null)).toMatch(/^Tap to place one plant\./);
  });
});

describe('curb strip step-outs', () => {
  it('a 30 ft strip gets 3 gravel step-outs, 9 ft apart, centred', () => {
    const xs = carGapCentres(9.144);
    expect(xs).toHaveLength(3);
    expect(xs.map((x) => Math.round(x / 0.3048))).toEqual([6, 15, 24]);
  });
  it('every gap 8-10 ft from the next; short strips get fewer', () => {
    for (const ft of [12, 20, 30, 45, 60]) {
      const xs = carGapCentres(ft * 0.3048);
      for (let i = 1; i < xs.length; i++) expect((xs[i]! - xs[i - 1]!) / 0.3048).toBeCloseTo(9, 1);
      expect(xs[0]! / 0.3048).toBeGreaterThanOrEqual(4 - 1e-6);
    }
    expect(carGapCentres(1.5)).toEqual([]);
    expect(carGapCentres(3)).toHaveLength(1);
  });
  it('the hellstrip starter opens with 3 step-outs, and its counts and cost drop to match', () => {
    const ctx = contextFromPack(species, rules, styles, objects, starters);
    const s = starters.find((x) => x.id === 'salt-tolerant-hellstrip')!;
    const withGaps = plantedStarter(s, ctx);
    const without = plantedStarter(s, ctx, { carGaps: false });
    const gaps = withGaps.objects.filter((o) => o.typeId === 'gravel-path');
    expect(gaps.map((o) => o.label)).toEqual(['Step-out gap', 'Step-out gap', 'Step-out gap']);
    const a = validate(withGaps, ctx).totals!;
    const b = validate(without, ctx).totals!;
    // three 2 ft gaps take about 3 x 2 ft of a 30 ft strip: roughly a fifth fewer plugs
    expect(a.units.plug).toBeLessThan(b.units.plug);
    expect(a.units.plug / b.units.plug).toBeGreaterThan(0.7);
    expect(a.cost.low).toBeLessThan(b.cost.low);
  });
});

describe('Cmd+K swap rows', () => {
  it('name the plant they replace', () => {
    expect(swapTitle(['Wild bergamot'], 'Butterfly milkweed')).toBe(
      'Swap Wild bergamot → Butterfly milkweed',
    );
    expect(swapTitle(['Wild bergamot', 'Wild bergamot'], 'Fox sedge')).toBe(
      'Swap Wild bergamot → Fox sedge',
    );
    expect(swapTitle(['Wild bergamot', 'Smooth aster'], 'Fox sedge')).toBe(
      'Swap 2 plantings → Fox sedge',
    );
  });
  it('bold the typed words: word starts first, merged, in order', () => {
    const t = 'Swap Wild bergamot → Butterfly milkweed';
    expect(matchRanges('swap butter', t)).toEqual([
      [0, 4],
      [21, 27],
    ]);
    // "milk" matches the start of "milkweed", not inside another word
    expect(matchRanges('milk', t)).toEqual([[31, 35]]);
    expect(matchRanges('', t)).toEqual([]);
    expect(matchRanges('zzz', t)).toEqual([]);
  });
});

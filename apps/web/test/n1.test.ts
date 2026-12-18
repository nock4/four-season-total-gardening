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
    // selection 100..200 x 100..200 px; handles reach 16 px out, the rotate knob 40 px up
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
    expect(toolHint('drift', 'Fox sedge')).toMatch(/^Outline a drift of Fox sedge\./);
    expect(toolHint('plant', null)).toMatch(/^Tap to place one plant\./);
  });
});

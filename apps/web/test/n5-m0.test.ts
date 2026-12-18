/** N5 M0: tidy-only wording and distinct ground-layer patterns on the stake-out key. */
import { describe, expect, it } from 'vitest';
import { compute, contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import { buildDemo } from '../src/core/demo';
import { carePlan } from '../src/core/care';
import { plantKey } from '../src/core/key';
import { GROUND_STYLES, groundStyle, stakeGrid, stakeLegend } from '../src/core/stakegrid';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));

describe('N5 M0', () => {
  it('tidy-only says leafy (not evergreen) and mentions combing sedges', () => {
    const plants = ['wild-ginger', 'wild-geranium', 'pennsylvania-sedge'].map((id) =>
      byId.get(id)!,
    );
    const tidy = carePlan(plants)
      .months[3]!.tasks.filter((t) => /Tidy only/.test(t.title))
      .map((t) => t.detail)
      .join(' ');
    expect(tidy).toMatch(/low, leafy or about to bloom/);
    expect(tidy).not.toMatch(/evergreen/);
    expect(tidy).toMatch(/comb/i);
    expect(tidy).toMatch(/sedge/i);
  });

  it('each ground-layer plant on the key gets its own dash and texture', () => {
    const p = buildDemo(ctx);
    const r = compute(p, ctx);
    const key = plantKey(p, null, byId);
    const legend = stakeLegend(stakeGrid(p, r, key, { scope: 'lot', units: 'ft' })!, key);
    const ground = legend.filter((t) => t.symbols.includes('ground'));
    expect(ground.length).toBeGreaterThan(1);
    expect(ground.map((t) => t.ground)).toEqual(ground.map((_, i) => i));
    const looks = ground
      .slice(0, GROUND_STYLES.length)
      .map((t) => JSON.stringify(groundStyle(t.ground!)));
    expect(new Set(looks).size).toBe(looks.length);
  });
});

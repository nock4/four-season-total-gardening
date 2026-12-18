/**
 * Overnight N2, M0 carry-overs: the compact size readout for skewed outlines (and its
 * area-only fallback), pins that stay well clear of handles, and curb-strip drifts that
 * keep back from the step-out gravel.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { objectFootprint } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Project, Vec2 } from '@fstg/schemas';
import { dimsText, fmtPrime } from '../src/core/units';
import { spillsOnBeds } from '../src/app/PlanOverlay';
import { type CheckPin, yieldToSelection } from '../src/core/pins';
import { plantedStarter } from '../src/core/starters';
import { newProject, rectPoly } from '../src/core/projectFile';

describe('size readout', () => {
  it('says "about" in a compact form for a skewed outline, with no box jargon', () => {
    const t = dimsText({ w: 5.664, d: 1.295, area: 6.69 }, 'ft');
    expect(t).toBe('about 18′7″ × 4′3″ · 72 sq ft');
    expect(t).not.toMatch(/box/);
    expect(fmtPrime(0.2032, 'ft')).toBe('8″');
    expect(fmtPrime(3.048, 'ft')).toBe('10′');
  });

  it('falls back to the area only when the plate would run over a neighbouring bed', () => {
    const p = newProject({ width: 20, depth: 20 });
    p.planting.beds = [
      { id: 'a', polygon: rectPoly(0, 0, 6, 3) },
      { id: 'b', polygon: rectPoly(0, 3.2, 6, 3) },
    ];
    const px = (n: number) => n / 20; // k = 20 px/m
    const sel = { x: 2, y: 1, w: 1, h: 1.9 }; // a drift at the foot of bed a
    // a plate centred under the selection, 12 m wide: it lands on bed b
    expect(spillsOnBeds(p, sel, { cx: 2.5, cy: 3.6, tw: 12 }, px)).toBe(true);
    // the same plate in open ground below both beds
    expect(spillsOnBeds(p, sel, { cx: 2.5, cy: 9, tw: 12 }, px)).toBe(false);
  });
});

describe('pins keep clear of the handles', () => {
  const pin = (id: string, at: Vec2): CheckPin => ({
    itemId: id,
    at,
    severity: 'warning',
    messages: ['x'],
  });
  it('drops a pin whose head would sit within 12 px of a side handle', () => {
    const k = 20;
    const toPx = (w: Vec2) => [w[0] * k, w[1] * k] as const;
    const sel: [number, number, number, number] = [100, 100, 200, 200];
    // the side handle reaches ~10 px past the box (x 210); a pin head 11 px wide
    // centred at x 230 sits 9 px from it, too close; at x 240 it is 19 px clear
    const kept = yieldToSelection(
      [pin('near', [230 / k, 160 / k]), pin('clear', [240 / k, 160 / k])],
      sel,
      toPx,
    ).map((p) => p.itemId);
    expect(kept).toEqual(['clear']);
  });
});

describe('curb strip starter', () => {
  it('keeps every drift at least 8 in back from the step-out gravel', () => {
    const ctx = contextFromPack(species, rules, styles, objects, starters);
    const s = starters.find((x) => x.id === 'salt-tolerant-hellstrip')!;
    const p: Project = plantedStarter(s, ctx);
    const gaps = p.objects.filter((o) => o.typeId === 'gravel-path');
    expect(gaps.length).toBe(3);
    const boxes = gaps.map((o) => {
      const f = objectFootprint(o, ctx.objects?.[o.typeId]);
      const xs = f.map((q) => q[0]);
      return [Math.min(...xs), Math.max(...xs)] as const;
    });
    let nearest = Infinity;
    for (const d of p.planting.drifts)
      for (const [x] of d.polygon)
        for (const [g0, g1] of boxes) {
          const gap = x < g0 ? g0 - x : x > g1 ? x - g1 : 0;
          nearest = Math.min(nearest, gap);
        }
    expect(p.planting.drifts.length).toBeGreaterThan(0);
    expect(nearest).toBeGreaterThanOrEqual(0.2032 - 0.02);
  });
});

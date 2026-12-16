import { describe, expect, it } from 'vitest';
import { contextFromPack, executeAll } from '@fstg/engine';
import { objects, rules, species, styles } from '@fstg/region-us-mi-se';
import {
  DEFAULT_ANSWERS,
  rankStyles,
  wizardPlanting,
  wizardSite,
  type WizardAnswers,
} from '../src/core/wizard';
import { layoutLabels, type LabelSpec } from '../src/core/labels';
import { offsetText, plantList, references, stakeOut } from '../src/core/install';

const ctx = contextFromPack(species, rules, styles, objects);

const YARDS: Record<string, WizardAnswers> = {
  'sunny clay': { ...DEFAULT_ANSWERS, name: 'Synthetic sunny clay', sun: 'full', soil: 'clay' },
  'shady wet': {
    ...DEFAULT_ANSWERS,
    name: 'Synthetic shady wet',
    sun: 'shade',
    soil: 'wet',
    look: 'woodland',
    budget: 'high',
  },
};

describe('wizard', () => {
  for (const [yard, a] of Object.entries(YARDS))
    for (const st of styles)
      it(`${yard} + ${st.id}: generated plan has 0 engine errors`, () => {
        const site = wizardSite(a, ctx);
        const cmds = wizardPlanting(site, a, st.id);
        const r = executeAll(site, cmds, ctx);
        expect(r.ok, r.error).toBe(true);
        expect(r.report.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual(
          [],
        );
        expect(r.project.planting.beds.length).toBeGreaterThanOrEqual(3);
        expect(r.project.planting.matrix.length).toBe(r.project.planting.beds.length);
        // one undo step takes the planting away again
        const back = executeAll(r.project, r.inverse, ctx).project;
        expect(back.planting.beds).toEqual([]);
        expect(back.planting.drifts).toEqual([]);
      });

  it('ranks the style that matches the look first', () => {
    expect(rankStyles(styles, YARDS['shady wet']!)[0]!.id).toBe('woodland-edge');
    expect(rankStyles(styles, { ...DEFAULT_ANSWERS, look: 'tidy' })[0]!.id).toBe('tidy-neighbour');
  });

  it('front-only and back-only plans keep to their side of the house', () => {
    for (const where of ['front', 'back'] as const) {
      const a = { ...DEFAULT_ANSWERS, where };
      const site = wizardSite(a, ctx);
      const r = executeAll(site, wizardPlanting(site, a, 'oudolf-meadow'), ctx);
      const houseY = Math.min(...site.site.house!.footprint.map((v) => v[1]));
      for (const b of r.project.planting.beds) {
        const y = Math.min(...b.polygon.map((v) => v[1]));
        expect(where === 'front' ? y > houseY : y < houseY).toBe(true);
      }
    }
  });
});

describe('plan labels', () => {
  it('never overlap, stay in bounds, and get leaders when moved', () => {
    const specs: LabelSpec[] = Array.from({ length: 30 }, (_, i) => ({
      key: `l${i}`,
      text: `Wild bergamot · ${i}`,
      cls: 'lbl-plant',
      fs: 11,
      at: [100 + (i % 5) * 20, 100 + Math.floor(i / 5) * 6] as [number, number],
      priority: i,
      leader: true,
    }));
    const placed = layoutLabels(specs, { viewport: [0, 0, 400, 400], bounds: [20, 20, 380, 380] });
    expect(placed.length).toBeGreaterThan(5);
    for (const a of placed) {
      expect(a.x - a.w / 2).toBeGreaterThanOrEqual(20);
      expect(a.x + a.w / 2).toBeLessThanOrEqual(380);
      for (const b of placed)
        if (a !== b)
          expect(
            a.x + a.w / 2 <= b.x - b.w / 2 + 1 ||
              b.x + b.w / 2 <= a.x - a.w / 2 + 1 ||
              a.y + a.h / 2 <= b.y - b.h / 2 + 1 ||
              b.y + b.h / 2 <= a.y - a.h / 2 + 1,
          ).toBe(true);
    }
    expect(placed.some((l) => l.leaderFrom)).toBe(true);
  });

  it('keeps a label inside its own outline when it fits', () => {
    const [l] = layoutLabels(
      [
        {
          key: 'a',
          text: 'Aster · 9',
          cls: 'lbl-plant',
          fs: 11,
          at: [50, 50],
          priority: 0,
          inside: [0, 30, 200, 70],
        },
      ],
      { viewport: [0, 0, 300, 300] },
    );
    expect(l!.y).toBe(50);
  });
});

describe('install sheet', () => {
  const a = { ...DEFAULT_ANSWERS, name: 'Synthetic install' };
  const site = wizardSite(a, ctx);
  const r = executeAll(site, wizardPlanting(site, a, 'oudolf-meadow'), ctx);
  const byId = new Map(species.map((s) => [s.id, s]));

  it('stake-out offsets lead back to each point from a house or lot corner', () => {
    const refs = references(r.project);
    expect(refs.filter((x) => x.name.includes('house')).length).toBe(4);
    const rows = stakeOut(
      r.project,
      (sid) => byId.get(sid)!.commonName,
      (t) => t,
    );
    expect(rows.length).toBeGreaterThan(r.project.planting.drifts.length);
    for (const row of rows) {
      const ref = refs.find((x) => x.name === row.ref)!;
      expect(ref.at[0] + row.east).toBeCloseTo(row.at[0], 6);
      expect(ref.at[1] + row.south).toBeCloseTo(row.at[1], 6);
    }
    expect(offsetText({ ...rows[0]!, east: -1.524, south: 3.048 }, 'ft')).toBe(
      '5 ft west, 10 ft south',
    );
  });

  it('plant list counts bulbs in threes and adds up costs', () => {
    const rows = plantList(r.report.totals!, byId, true);
    const total = rows.reduce((acc, x) => acc + x.buy, 0);
    const t = r.report.totals!;
    expect(total).toBe(t.units.plug + t.units.bulb + t.units.shrub + t.units.tree);
    expect(rows.reduce((acc, x) => acc + x.low, 0)).toBeCloseTo(t.cost.low, 6);
    expect(rows[0]!.key).toBe(1);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { compute, contextFromPack, executeAll } from '@fstg/engine';
import { objects, rules, species, styles } from '@fstg/region-us-mi-se';
import {
  DEFAULT_ANSWERS,
  openYardArea,
  rankStyles,
  wizardPlanting,
  wizardSite,
  type WizardAnswers,
} from '../src/core/wizard';
import { layoutLabels, type LabelSpec } from '../src/core/labels';
import { installPlan, offsetText, plantList, references, stakeOut } from '../src/core/install';
import { colourDistance, plantKey } from '../src/core/key';
import { fmtFtIn, localizeMessage } from '../src/core/units';

const ctx = contextFromPack(species, rules, styles, objects);
// whole-yard plans (beds, lawn, a back-yard meadow) take a few seconds each on slow CI runners
vi.setConfig({ testTimeout: 30_000 });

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

  it('woodland on wet ground: many layers in part shade, an explained gap in deep shade', () => {
    const kinds = (r: ReturnType<typeof executeAll>) =>
      new Set(
        Object.keys(r.report.totals!.quantities).filter((k) => r.report.totals!.quantities[k]! > 0),
      );
    const fitWarn = (r: ReturnType<typeof executeAll>) =>
      r.report.issues.filter((i) => i.code === 'W_LIGHT' || i.code === 'W_WATER');
    // part shade + wet: shrubs, ferns, sedge matrix, wet-edge flowers
    const part = { ...YARDS['shady wet']!, sun: 'part' as const };
    const s1 = wizardSite(part, ctx);
    const r1 = executeAll(s1, wizardPlanting(s1, part, 'woodland-edge'), ctx);
    expect(kinds(r1).size).toBeGreaterThanOrEqual(8);
    expect(fitWarn(r1)).toEqual([]);
    expect(r1.project.planting.woody.length).toBeGreaterThan(0);
    // deep shade + wet: the list has only a couple of plants for that; say so in Checks
    const a = YARDS['shady wet']!;
    const s2 = wizardSite(a, ctx);
    const r2 = executeAll(s2, wizardPlanting(s2, a, 'woodland-edge'), ctx);
    expect(fitWarn(r2)).toEqual([]);
    expect(kinds(r2).size).toBeGreaterThanOrEqual(2);
    const few = r2.report.issues.filter((i) => i.code === 'I_FEW_KINDS');
    expect(few.length).toBe(1);
    expect(few[0]!.message).toMatch(/Sensitive fern/);
    // the open back yard is offered as woodland, not left as struggling lawn
    expect(r2.project.planting.beds.some((b) => b.id === 'back-woodland')).toBe(true);
    // a sunny loam yard never gets the note
    const sun = { ...DEFAULT_ANSWERS, soil: 'loam' as const };
    const s3 = wizardSite(sun, ctx);
    const r3 = executeAll(s3, wizardPlanting(s3, sun, 'oudolf-meadow'), ctx);
    expect(r3.report.issues.some((i) => i.code === 'I_FEW_KINDS')).toBe(false);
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
    const key = plantKey(r.project, r.report.totals, byId);
    const rows = stakeOut(r.project, compute(r.project, ctx), key, 'ft', (t) => t);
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
    const key = plantKey(r.project, r.report.totals, byId);
    const rows = plantList(r.project, r.report.totals!, compute(r.project, ctx), byId, key);
    const total = rows.reduce((acc, x) => acc + x.buy, 0);
    const t = r.report.totals!;
    expect(total).toBe(t.units.plug + t.units.bulb + t.units.shrub + t.units.tree);
    expect(rows.reduce((acc, x) => acc + x.low, 0)).toBeCloseTo(t.cost.low, 6);
    expect(rows[0]!.key).toBe(1);
  });
});

describe('plan key, install steps and units', () => {
  const a = {
    ...DEFAULT_ANSWERS,
    name: 'Synthetic key',
    sun: 'full' as const,
    soil: 'clay' as const,
  };
  const site = wizardSite(a, ctx);
  const r = executeAll(site, wizardPlanting(site, a, 'oudolf-meadow'), ctx);
  const byId = new Map(species.map((s) => [s.id, s]));
  const key = plantKey(r.project, r.report.totals, byId);

  it('numbers every plant once, ground layer first, and the list sums to the total', () => {
    expect(key[0]!.layer).toBe('matrix');
    expect(new Set(key.map((e) => e.n)).size).toBe(key.length);
    const t = r.report.totals!;
    for (const id of Object.keys(t.quantities)) expect(key.some((e) => e.id === id)).toBe(true);
    const buy = key.reduce((acc, e) => acc + e.buy, 0);
    expect(buy).toBe(t.units.plug + t.units.bulb + t.units.shrub + t.units.tree);
    // bulbs: spots x 3
    for (const e of key.filter((x) => x.bulb)) expect(e.buy).toBe(e.count * 3);
  });

  it('keeps plant colours on the plan apart', () => {
    const shown = key.filter((e) => e.layer !== 'matrix' && e.layer !== 'woody');
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++)
        expect(colourDistance(shown[i]!.colour, shown[j]!.colour)).toBeGreaterThan(40);
  });

  it('a meadow plan has a real palette: 12+ kinds, a spring layer, matrix as plugs', () => {
    const t = r.report.totals!;
    expect(Object.keys(t.quantities).length).toBeGreaterThanOrEqual(12);
    expect(t.bloomMonths[4]).toBeGreaterThan(0); // May
    const plants = Object.values(t.quantities).reduce((x, y) => x + y, 0);
    const perSqft = plants / (t.areas.beds / 0.09290304);
    expect(perSqft).toBeGreaterThan(0.6);
    expect(perSqft).toBeLessThan(1.1);
    // soil fit: only a couple of spring plants may be off-soil on clay
    const soil = r.report.issues.filter((i) => i.code === 'W_SOIL');
    const pl = r.project.planting;
    const items = [...pl.drifts, ...pl.scatter, ...pl.matrix.map((m) => ({ ...m }))];
    const off = new Set(soil.map((i) => items.find((x) => x.id === i.itemId)?.speciesId));
    expect(off.size).toBeLessThanOrEqual(3);
  });

  it('the rest of the yard becomes meadow or lawn, never left undefined', () => {
    expect(openYardArea(site, a)).toBeGreaterThan(100);
    const t = r.report.totals!;
    expect(t.areas.remainder).toBeLessThan(20);
    expect(r.project.planting.beds.some((b) => b.id === 'back-meadow')).toBe(true);
    // lawn never covers a bed: planted + lawn fit inside the lot
    const lotA = 15.24 * 36.576;
    expect(t.areas.beds + t.areas.lawn).toBeLessThan(lotA);
    const lawnA = { ...a, rest: 'lawn' as const };
    const r2 = executeAll(site, wizardPlanting(site, lawnA, 'oudolf-meadow'), ctx);
    expect(r2.report.totals!.areas.lawn).toBeGreaterThan(100);
    expect(r2.report.totals!.areas.remainder).toBeLessThan(20);
  });

  it('install plan: one reference per bed, rows for the ground layer and dotted plants', () => {
    const plan = installPlan(r.project, compute(r.project, ctx), key, 'ft', (t) => t);
    for (const b of plan.filter((x) => x.id)) {
      expect(new Set(b.stakes.map((s) => s.ref)).size).toBe(1);
      expect(b.steps.some((s) => s.startsWith('Fill the rest of'))).toBe(true);
    }
    expect(plan.some((b) => b.steps.some((s) => /clusters of 3/.test(s)))).toBe(true);
  });

  it('formats feet and inches and localizes engine messages', () => {
    expect(fmtFtIn(3.429, 'ft')).toBe('11 ft 3 in');
    expect(fmtFtIn(0.2794, 'ft')).toBe('11 in');
    expect(fmtFtIn(3.048, 'ft')).toBe('10 ft');
    expect(localizeMessage('340.7 m² of the yard is not bed', 'ft')).toBe(
      '3,667 sq ft of the yard is not bed',
    );
    expect(
      localizeMessage('Fox sedge 13 (front.d1) is isolated', 'ft', (id) =>
        id === 'front' ? 'Front bed' : undefined,
      ),
    ).toBe('Fox sedge 13 in Front bed is isolated');
  });
});

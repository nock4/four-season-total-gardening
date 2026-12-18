/** N3: care calendar rules, the .ics file, measure maths and the stake-out grid. */
import { describe, expect, it } from 'vitest';
import { compute, contextFromPack } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Species } from '@fstg/schemas';
import { buildDemo } from '../src/core/demo';
import { carePlan, careFor, plantsInPlan, waterNeed } from '../src/core/care';
import { careIcs, escapeText, foldLine } from '../src/core/ics';
import { plantKey } from '../src/core/key';
import {
  M_PER_FT,
  M_PER_IN,
  materials,
  measureText,
  pathLength,
  polygonArea,
  volumeText,
} from '../src/core/measure';
import { apportion, colLabel, stakeGrid } from '../src/core/stakegrid';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));
const sp = (id: string) => {
  const s = byId.get(id);
  if (!s) throw new Error(`no ${id} in the pack`);
  return s;
};
/** A made-up plant with only the traits the care rules read. */
const fake = (o: Partial<Species> & { id: string }): Species =>
  ({
    ...sp('prairie-alumroot'),
    commonName: o.id,
    estimated: [],
    ...o,
  }) as Species;

describe('care calendar', () => {
  const plan = carePlan([
    sp('prairie-alumroot'),
    sp('virginia-mountain-mint'),
    sp('gray-dogwood'),
    sp('christmas-fern'),
  ]);
  const month = (m: number) => plan.months[m - 1]!;
  const kinds = (m: number) => month(m).tasks.map((t) => t.kind);

  it('waters new plants through the first summer, and only dry spells in the second', () => {
    for (const m of [5, 6, 7, 8, 9]) expect(kinds(m)).toContain('water');
    expect(
      month(7)
        .tasks.filter((t) => t.kind === 'water')
        .map((t) => t.years),
    ).toEqual(['1', '2']);
    expect(kinds(1)).not.toContain('water');
    expect(kinds(12)).not.toContain('water');
    // shrubs get one deep soak before the ground freezes
    const oct = month(10).tasks.find((t) => t.kind === 'water')!;
    expect(oct.plants).toEqual(['Gray dogwood']);
  });

  it('cuts back in April, leaves the leaves in fall, weeds in season', () => {
    const cut = month(4).tasks.find((t) => t.title.startsWith('Cut back'))!;
    expect(cut.detail).toMatch(/50°F/);
    expect(cut.plants).toEqual(expect.arrayContaining(['Virginia mountain mint']));
    expect(cut.plants).not.toContain('Gray dogwood');
    expect(month(4).tasks.some((t) => /fern/i.test(t.title))).toBe(true);
    expect(kinds(10)).toContain('leaves');
    expect(kinds(11)).toContain('leaves');
    for (const m of [4, 5, 6, 7, 8, 9]) expect(kinds(m)).toContain('weed');
    expect(kinds(5)).toContain('mulch');
  });

  it('thins strong spreaders from the pack and never invents pruning times', () => {
    const thin = month(5).tasks.find((t) => t.kind === 'divide')!;
    expect([...thin.plants].sort()).toEqual(['Gray dogwood', 'Virginia mountain mint']);
    const prune = month(3).tasks.find((t) => t.kind === 'prune')!;
    expect(prune.plants).toEqual(['Gray dogwood']);
    expect(prune.detail).toMatch(/look this one up/i);
  });

  it('lists bloom by month from the pack and says "check" when bloom is missing', () => {
    expect(month(5).blooming).toContain('Prairie alumroot');
    expect(month(9).blooming).not.toContain('Prairie alumroot');
    // ferns don't flower; a plant with no bloom months is flagged instead of guessed
    expect(plan.bloomUnknown).not.toContain('Christmas fern');
    const odd = carePlan([
      fake({ id: 'Mystery sedge', bloom: { ...sp('prairie-alumroot').bloom, months: [] } }),
    ]);
    expect(odd.bloomUnknown).toEqual(['Mystery sedge']);
    expect(odd.months[2]!.tasks.find((t) => t.kind === 'check')!.detail).toMatch(/Mystery sedge/);
  });

  it('reads water need from the moisture levels', () => {
    const w = (levels: ('dry' | 'medium' | 'wet')[]) =>
      waterNeed({ water: { ...sp('prairie-alumroot').water, levels } });
    expect(w(['dry'])).toBe('dry');
    expect(w(['dry', 'medium'])).toBe('dry');
    expect(w(['medium'])).toBe('medium');
    expect(w(['medium', 'wet'])).toBe('wet');
    expect(w(['dry', 'medium', 'wet'])).toBe('medium');
  });

  it('builds from the plants in a real plan; an empty plan has no jobs', () => {
    const demo = buildDemo(ctx);
    const plants = plantsInPlan(demo, byId);
    expect(plants.length).toBeGreaterThan(3);
    const c = careFor(demo, byId);
    expect(c.plantCount).toBe(plants.length);
    expect(carePlan([]).months.every((m) => m.tasks.length === 0)).toBe(true);
  });
});

describe('.ics calendar', () => {
  const plan = carePlan([sp('prairie-alumroot'), sp('gray-dogwood')]);
  const ics = careIcs(plan, {
    startYear: 2027,
    startMonth: 3,
    garden: 'Test garden; front, side',
    uid: 'p1',
    now: new Date('2026-12-18T05:00:00Z'),
  });
  const lines = ics.split('\r\n');

  it('is a VCALENDAR with CRLF lines and all-day events on the 1st', () => {
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
    expect(ics).toContain('DTSTART;VALUE=DATE:20270501');
    expect(ics).toContain('DTEND;VALUE=DATE:20270502');
    expect(ics).toContain('DTSTART;VALUE=DATE:20281201');
    expect(ics).toContain('DTEND;VALUE=DATE:20281202');
    expect(ics).toContain('DTSTAMP:20261218T050000Z');
    const n = (re: RegExp) => (ics.match(re) ?? []).length;
    expect(n(/BEGIN:VEVENT/g)).toBe(n(/END:VEVENT/g));
    expect(n(/BEGIN:VEVENT/g)).toBeGreaterThanOrEqual(20);
    expect(new Set(ics.match(/UID:[^\r]+/g)).size).toBe(n(/BEGIN:VEVENT/g));
  });

  it('folds long lines at 75 octets and escapes text', () => {
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(lines.some((l) => l.startsWith(' '))).toBe(true);
    // unfolding gives back the escaped calendar name
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('X-WR-CALNAME:Test garden\\; front\\, side: garden care');
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    // multi-byte characters are never split
    const folded = foldLine(`DESCRIPTION:${'é°'.repeat(60)}`);
    for (const part of folded.split('\r\n'))
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(`DESCRIPTION:${'é°'.repeat(60)}`);
  });

  it('puts first-year watering in year 1 only and second-year watering in year 2', () => {
    const unfolded = ics.replace(/\r\n /g, '');
    const ev = (ym: string) =>
      unfolded.split('BEGIN:VEVENT').find((e) => e.includes(`DTSTART;VALUE=DATE:${ym}01`))!;
    expect(ev('202707')).toContain('Year 1: Water about 1 in a week');
    expect(ev('202707')).not.toContain('Year 2:');
    expect(ev('202807')).toContain('Year 2: Water in dry spells');
    expect(ev('202807')).not.toContain('Year 1:');
  });
});

describe('measure', () => {
  it('measures length and area', () => {
    expect(
      pathLength([
        [0, 0],
        [3, 4],
        [3, 10],
      ]),
    ).toBeCloseTo(11, 9);
    expect(
      polygonArea([
        [0, 0],
        [10, 0],
        [10, 5],
        [0, 5],
      ]),
    ).toBeCloseTo(50, 9);
    expect(
      polygonArea([
        [0, 0],
        [0, 5],
        [10, 5],
        [10, 0],
      ]),
    ).toBeCloseTo(50, 9); // either way round
    expect(
      polygonArea([
        [0, 0],
        [1, 1],
      ]),
    ).toBe(0);
  });

  it('works out mulch: 100 sq ft at 3 in is 25 cu ft, 0.93 cu yd, 13 bags', () => {
    const sqft = 100 * M_PER_FT * M_PER_FT;
    const v = materials(sqft, 3 * M_PER_IN);
    expect(v.cuFt).toBeCloseTo(25, 6);
    expect(v.cuYd).toBeCloseTo(25 / 27, 6);
    expect(v.bags).toBe(13);
    expect(materials(sqft, 2 * M_PER_IN).bags).toBe(9); // 16.7 cu ft
    expect(materials(24 * M_PER_FT * M_PER_FT, 1 * M_PER_IN).bags).toBe(1); // exactly 2 cu ft
    expect(materials(0, 0.05).bags).toBe(0);
    expect(volumeText(v, 'ft')).toBe('0.9 cu yd (13 bags of 2 cu ft, rounded up)');
    expect(volumeText(materials(10, 0.05), 'm')).toBe('0.5 m³ (9 bags of 2 cu ft, rounded up)');
  });

  it('writes copyable text', () => {
    const sq: [number, number][] = [
      [0, 0],
      [10 * M_PER_FT, 0],
      [10 * M_PER_FT, 10 * M_PER_FT],
      [0, 10 * M_PER_FT],
    ];
    expect(measureText(sq.slice(0, 2), false, 'ft')).toBe('Length 10 ft');
    expect(
      measureText(sq, true, 'ft', { what: 'mulch', depthLabel: '3 in', depthM: 3 * M_PER_IN }),
    ).toBe(
      'Area 100 sq ft · perimeter 40 ft · mulch at 3 in: 0.9 cu yd (13 bags of 2 cu ft, rounded up)',
    );
  });
});

describe('stake-out grid', () => {
  it('labels columns A..Z then AA', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(colLabel)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
    ]);
  });

  it('shares a count out so the parts add up', () => {
    expect(apportion(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(apportion(7, [0.5, 0.25, 0.25])).toEqual([3, 2, 2]);
    expect(apportion(0, [1, 2])).toEqual([0, 0]);
    expect(apportion(5, [0, 0])).toEqual([0, 0]);
  });

  it('puts every plant of the demo in exactly one cell, on a 5 ft grid from a corner', () => {
    const demo = buildDemo(ctx);
    const c = compute(demo, ctx);
    const key = plantKey(demo, null, byId);
    const g = stakeGrid(demo, c, key, { scope: 'lot', units: 'ft' })!;
    expect(g.step).toBeCloseTo(5 * M_PER_FT, 9);
    expect(g.anchor.id).toBe('lot-NW');
    expect(g.anchorCell).toBe('A1');
    const want =
      c.drifts.reduce((s, d) => s + d.count, 0) +
      c.matrix.reduce((s, m) => s + m.count, 0) +
      c.points.length +
      c.shrubs.length +
      c.trees.filter((t) => !t.existing && t.speciesId).length;
    expect(g.total).toBe(want);
    // a point lands in the cell that contains it
    const pt = c.points[0] ?? c.shrubs[0]!;
    const col = Math.floor((pt.at[0] - g.x0) / g.step);
    const row = Math.floor((pt.at[1] - g.y0) / g.step);
    const cell = g.cells.find((x) => x.label === `${colLabel(col)}${row + 1}`)!;
    expect(cell.counts.some((k) => k.sid === pt.speciesId)).toBe(true);
  });

  it('a bed sheet counts only that bed, anchored to a corner on a grid line', () => {
    const demo = buildDemo(ctx);
    const c = compute(demo, ctx);
    const key = plantKey(demo, null, byId);
    const bed = demo.planting.beds[0]!;
    const g = stakeGrid(demo, c, key, { scope: bed.id, units: 'm' })!;
    expect(g.step).toBe(1);
    // the anchor sits on grid lines
    expect(((g.anchor.at[0] - g.x0) / g.step) % 1).toBeCloseTo(0, 6);
    expect(((g.anchor.at[1] - g.y0) / g.step) % 1).toBeCloseTo(0, 6);
    const all = stakeGrid(demo, c, key, { scope: 'lot', units: 'm' })!;
    expect(g.total).toBeGreaterThan(0);
    expect(g.total).toBeLessThanOrEqual(all.total);
    expect(stakeGrid(demo, c, key, { scope: 'no-such-bed', units: 'm' })).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { contextFromPack, executeAll, totals } from '@fstg/engine';
import { objects, rules, species, starters, styles, photoCredits } from '@fstg/region-us-mi-se';
import { newProject } from '../src/core/projectFile';
import {
  AERIAL_SIDE_M,
  BED_MAX,
  BED_MIN,
  STYLE_CHOICES,
  bedPolygon,
  bedSizeText,
  bloomSpan,
  styleChoicesFor,
  boxAreaSqFt,
  copyFileName,
  costRange,
  dragCorner,
  drawingHouseCommand,
  drawingSite,
  firstRunCommands,
  mainPlants,
  showcasePlants,
  bedsLine,
  moveBed,
  placeBed,
  summaryLine,
  visibleTools,
  type Box,
} from '../src/core/firstrun';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const lot = { w: AERIAL_SIDE_M, d: AERIAL_SIDE_M };
const inside = (b: Box, w: number, d: number) =>
  b.x0 >= 0.29 && b.y0 >= 0.29 && b.x1 <= w - 0.29 && b.y1 <= d - 0.29;

describe('bed placement', () => {
  it('says the size in feet, short side first', () => {
    const b = placeBed([20, 20], lot);
    expect(bedSizeText(b)).toBe('10 × 15 ft · 150 sq ft');
    expect(bedSizeText({ x0: 0, y0: 0, x1: 6.1, y1: 3.05 })).toBe('10 × 20 ft · 200 sq ft');
  });
  it('puts a 10 x 15 ft bed centred on the tap', () => {
    const b = placeBed([30, 30], lot);
    expect(boxAreaSqFt(b)).toBeGreaterThan(145);
    expect(boxAreaSqFt(b)).toBeLessThan(155);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(30, 1);
    expect((b.y0 + b.y1) / 2).toBeCloseTo(30, 1);
  });
  it('clamps a tap at the lot edge back inside', () => {
    for (const at of [
      [0, 0],
      [lot.w, lot.d],
      [-5, 20],
      [20, lot.d + 9],
    ] as [number, number][]) {
      const b = placeBed(at, lot);
      expect(inside(b, lot.w, lot.d)).toBe(true);
      expect(boxAreaSqFt(b)).toBeGreaterThan(145);
    }
  });
  it('moves off a known house, to the nearest side that fits', () => {
    const s = drawingSite('medium');
    const h = s.house;
    const b = placeBed([(h.x0 + h.x1) / 2, h.y1 - 1], { w: s.w, d: s.d }, h);
    const over = b.x0 < h.x1 && b.x1 > h.x0 && b.y0 < h.y1 && b.y1 > h.y0;
    expect(over).toBe(false);
    expect(b.y0).toBeGreaterThanOrEqual(h.y1); // the front, nearest the tap
    expect(inside(b, s.w, s.d)).toBe(true);
  });
  it('corner drags keep 4-30 ft sides and stay in the lot', () => {
    const b = placeBed([30, 30], lot);
    const tiny = dragCorner(b, 'se', [b.x0 + 0.1, b.y0 + 0.1], lot);
    expect(tiny.x1 - tiny.x0).toBeCloseTo(BED_MIN, 1);
    expect(tiny.x0).toBe(b.x0); // the opposite corner stays
    const huge = dragCorner(b, 'nw', [-100, -100], lot);
    expect(huge.x1 - huge.x0).toBeLessThanOrEqual(BED_MAX + 0.01);
    expect(huge.x1).toBe(b.x1);
    expect(inside(huge, lot.w, lot.d)).toBe(true);
    const moved = moveBed(b, [500, 0], lot);
    expect(inside(moved, lot.w, lot.d)).toBe(true);
  });
  it('outline is a closed rounded rectangle of the same size', () => {
    const b = placeBed([30, 30], lot);
    const poly = bedPolygon(b);
    expect(poly.length).toBe(16);
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      a += p[0] * q[1] - q[0] * p[1];
    }
    const sqft = (Math.abs(a) / 2) * 10.7639;
    expect(sqft).toBeGreaterThan(140);
    expect(sqft).toBeLessThan(151);
  });
});

describe('quiz -> plan', () => {
  it('maps the answers to site defaults, one bed and applyStyle', () => {
    const b = placeBed([30, 30], lot);
    const cmds = firstRunCommands(b, {
      sun: 'unsure',
      soil: 'unknown',
      style: 'tidy-neighbour',
      work: 'low',
    });
    expect(cmds.map((c) => c.type)).toEqual(['setSiteFact', 'addBed', 'applyStyle']);
    const d = cmds[0] as Extract<(typeof cmds)[number], { type: 'setSiteFact' }>;
    expect(d.value).toMatchObject({ sunHours: 4.5, texture: 'loam', moisture: 'medium' });
    expect(cmds[2]).toMatchObject({
      styleId: 'tidy-neighbour',
      beds: ['bed-1'],
      upkeep: 'low',
      budget: 'medium',
    });
    const sandy = firstRunCommands(b, {
      sun: 'shade',
      soil: 'sandy',
      style: 'woodland-edge',
      work: 'high',
    });
    expect((sandy[0] as typeof d).value).toMatchObject({
      sunHours: 2,
      texture: 'sand',
      moisture: 'dry',
    });
  });
  it('plants a 150 sq ft bed for roughly $300-600 in every style', () => {
    const p0 = newProject({ width: lot.w, depth: lot.d });
    const b = placeBed([30, 30], lot);
    for (const s of STYLE_CHOICES) {
      const r = executeAll(
        p0,
        firstRunCommands(b, { sun: 'full', soil: 'loam', style: s.id, work: 'medium' }),
        ctx,
      );
      expect(r.ok, s.id).toBe(true);
      if (!r.ok) continue;
      const t = totals(r.project, ctx);
      const mid = (t.cost.low + t.cost.high) / 2;
      expect(mid, s.id).toBeGreaterThan(250);
      expect(mid, s.id).toBeLessThan(750);
      expect(r.project.planting.beds).toHaveLength(1);
    }
  });
  it('a drawing adds its house, and the bed avoids it', () => {
    const s = drawingSite('small');
    const p0 = newProject({ width: s.w, depth: s.d });
    const b = placeBed([s.w / 2, (s.house.y0 + s.house.y1) / 2], { w: s.w, d: s.d }, s.house);
    const r = executeAll(
      p0,
      [
        drawingHouseCommand('small'),
        ...firstRunCommands(b, {
          sun: 'full',
          soil: 'clay',
          style: 'oudolf-meadow',
          work: 'medium',
        }),
      ],
      ctx,
    );
    expect(r.ok).toBe(true);
  });
  it('every style choice has a photo', () => {
    for (const s of STYLE_CHOICES)
      expect(photoCredits.photos[s.photo]?.[s.photoIndex ?? 0], s.photo).toBeTruthy();
  });
});

describe('style choices', () => {
  it('puts woodland first in shade and offers a rain garden only on clay', () => {
    expect(styleChoicesFor('full', 'loam').map((s) => s.id)[0]).toBe('oudolf-meadow');
    expect(styleChoicesFor('shade', 'loam')[0]!.id).toBe('woodland-edge');
    expect(styleChoicesFor('full', 'loam').some((s) => s.id === 'rain-wet-prairie')).toBe(false);
    expect(styleChoicesFor('part', 'clay').some((s) => s.id === 'rain-wet-prairie')).toBe(true);
  });
});

describe('summary', () => {
  it('writes one plain line', () => {
    const bloom = [0, 0, 0, 1, 2, 3, 3, 2, 1, 1, 0, 0];
    expect(summaryLine({ sun: 'full', styleId: 'oudolf-meadow', bloom })).toBe(
      'A sunny pollinator meadow bed that blooms April to October',
    );
    expect(
      summaryLine({ sun: 'shade', styleId: 'woodland-edge', bloom: new Array(12).fill(0) }),
    ).toBe('A shady woodland bed');
    expect(bloomSpan([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0])).toBe('in May');
  });
  it('main plants are the most numerous, then by id', () => {
    const byId = new Map(species.map((s) => [s.id, s]));
    const ids = species.slice(0, 7).map((s) => s.id);
    const q = Object.fromEntries(ids.map((id, i) => [id, i === 3 ? 50 : 5]));
    const top = mainPlants(q, byId, 4);
    expect(top).toHaveLength(4);
    expect(top[0]!.species.id).toBe(ids[3]);
    expect(top[0]!.count).toBe(50);
  });
  it('shows flowers first (longest bloom leading) and grasses and sedges last', () => {
    const byId = new Map(species.map((s) => [s.id, s]));
    const q = { 'prairie-dropseed': 60, 'pennsylvania-sedge': 40, 'wild-bergamot': 5 };
    const ids = showcasePlants(q, byId, 5).map((p) => p.species.id);
    expect(ids[0]).toBe('wild-bergamot');
    expect(ids.slice(1)).toEqual(['prairie-dropseed', 'pennsylvania-sedge']);
  });
  it('says the bed size for one bed and the total for several', () => {
    const b = placeBed([20, 20], lot);
    expect(bedsLine([{ polygon: bedPolygon(b) }])).toBe('10 × 15 ft bed · 150 sq ft');
    expect(bedsLine([{ polygon: bedPolygon(b) }, { polygon: bedPolygon(b) }])).toBe(
      '2 beds · 290 sq ft',
    );
    expect(bedsLine([])).toBeNull();
  });
  it('formats cost and the copy file name', () => {
    expect(costRange(263.4, 655)).toBe('$260–$660');
    expect(copyFileName('My Front Bed!', new Date(2026, 11, 18))).toBe(
      'my-front-bed-2026-12-18.fstg.json',
    );
    expect(copyFileName('  ', new Date(2026, 0, 2))).toBe('my-garden-2026-01-02.fstg.json');
  });
});

describe('calm editor', () => {
  it('hides the advanced planting tools only for beginners', () => {
    const tools = ['select', 'plant', 'drift', 'matrix', 'scatter', 'object', 'bed'].map((id) => ({
      id,
    }));
    expect(visibleTools(tools, true).map((t) => t.id)).toEqual(['select', 'plant', 'drift', 'bed']);
    expect(visibleTools(tools, false)).toHaveLength(7);
  });
});

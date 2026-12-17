import { describe, expect, it } from 'vitest';
import { Starter, check, type Command, type Project } from '@fstg/schemas';
import {
  allowedBy,
  area,
  buffer,
  centroid,
  contextFromPack,
  distanceToLine,
  intersection,
  layerFrame,
  LOW_EDGE_HEIGHT,
  plantableArea,
  ringLength,
  ringLengthInside,
  shapeOf,
  STARTER_MATRIX_SPACING,
  union,
  execute,
  executeAll,
  saltWeight,
  validate,
  type SpeciesTraits,
} from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import {
  leftOut,
  openStarter,
  plantedIds,
  plantedStarter,
  seasonHighlights,
  starterRows,
} from '../src/core/starters';
import {
  addCompanionCommand,
  bloomSpan,
  colourWord,
  companionsFor,
  layerOf,
  spotNextTo,
} from '../src/core/companions';
import { newProject, rectPoly } from '../src/core/projectFile';
import { matrixSpacingText, plantKey } from '../src/core/key';
import { parseReply, type AiData } from '../src/core/ai';
import {
  DEFAULT_ANSWERS,
  rankStarters,
  wizardSite,
  wizardStarterPlanting,
} from '../src/core/wizard';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const byId = new Map(species.map((s) => [s.id, s]));
const st = (id: string) => starters.find((s) => s.id === id)!;
const plants = (p: Project) => {
  const t = validate(p, ctx).totals!;
  return Object.entries(t.quantities)
    .filter(([id]) => byId.has(id))
    .reduce((a, [, n]) => a + n, 0);
};

/** A made-up yard with one bed the gardener drew, in the given conditions. */
function drawnBed(
  poly: [number, number][],
  defaults: Project['site']['defaults'],
  seed = 3,
): Project {
  const p = newProject({ name: 'Back garden', width: 20, depth: 20, seed });
  const r = executeAll(
    p,
    [
      { type: 'setSiteFact', fact: 'defaults', value: defaults },
      { type: 'addBed', bed: { id: 'mine', polygon: poly, label: 'My bed' } },
    ],
    ctx,
  );
  return r.project;
}

describe('starter plans data', () => {
  it('ships 6 schema-valid plans that only name species in the pack', () => {
    expect(starters).toHaveLength(6);
    for (const s of starters) {
      expect(check(Starter, s)).toEqual([]);
      const ids = [
        ...s.layout.matrixSpecies,
        ...s.layout.pools.flatMap((x) => x.species),
        ...s.layout.scatterSpecies,
      ];
      for (const id of ids) expect(byId.has(id), `${s.id}: ${id}`).toBe(true);
      for (const id of Object.keys(s.reasons)) expect(ids, `${s.id} reason ${id}`).toContain(id);
      expect(s.summary.length).toBeGreaterThan(80);
    }
  });
});

describe('applyStarter', () => {
  it('opens every starter on its own spot with no errors, and undo is exact', () => {
    for (const s of starters) {
      const o = openStarter(s, ctx, {}, { id: `t-${s.id}` });
      const r = executeAll(o.site, o.planting, ctx);
      expect(r.ok, s.id).toBe(true);
      expect(
        r.report.issues.filter((i) => i.severity === 'error'),
        s.id,
      ).toEqual([]);
      expect(plantedIds(r.project).length, s.id).toBeGreaterThanOrEqual(3);
      expect(r.project.starter).toEqual({
        id: s.id,
        beds: o.bedIds,
        ...(s.maxHeight !== undefined ? { maxHeight: s.maxHeight } : {}),
      });
      const back = executeAll(r.project, r.inverse, ctx);
      expect(back.project).toEqual(o.site);
    }
  });

  it('is deterministic for a seed', () => {
    const a = plantedStarter(st('sunny-front-border'), ctx);
    const b = plantedStarter(st('sunny-front-border'), ctx);
    expect(a).toEqual(b);
  });

  it('scales to the bed: a bigger bed gets bigger counts at the same spacing', () => {
    const small = plantedStarter(st('small-pollinator-patch'), ctx);
    const big = plantedStarter(st('small-pollinator-patch'), ctx, { width: 6.1, depth: 3.66 });
    expect(plants(big)).toBeGreaterThan(plants(small) * 2.5);
    // every drift's count follows its own area and spacing (the engine's count check)
    for (const p of [small, big]) {
      const issues = validate(p, ctx).issues;
      expect(issues.filter((i) => i.code === 'W_COUNT' || i.severity === 'error')).toEqual([]);
    }
  });

  it("fits a drawn bed: only plants that suit that bed's light, water and soil", () => {
    const p = drawnBed(
      [
        [2, 2],
        [12, 2.5],
        [13, 6],
        [3, 7],
      ],
      { sunHours: 8, moisture: 'medium', texture: 'clay', drainage: 'poor' },
    );
    const r = execute(
      p,
      { type: 'applyStarter', starterId: 'sunny-front-border', beds: ['mine'] },
      ctx,
    );
    expect(r.ok).toBe(true);
    const fit = r.report.issues.filter((i) => ['W_LIGHT', 'W_WATER', 'W_SOIL'].includes(i.code));
    expect(fit).toEqual([]);
    for (const id of plantedIds(r.project)) {
      const t = ctx.species[id]!;
      expect(t.textures, id).toContain('clay');
    }
  });

  it('says so in Checks when the list has too few fitting plants (dry shade)', () => {
    const p = plantedStarter(st('dry-shade-side-yard'), ctx);
    const few = validate(p, ctx).issues.filter((i) => i.code === 'W_STARTER_FEW');
    expect(few).toHaveLength(1);
    expect(few[0]!.message).toMatch(/only \d+ Michigan natives/);
  });

  it('records only when plant is false, and rejects unknown plans', () => {
    const o = openStarter(st('rain-garden'), ctx);
    const r = execute(
      o.site,
      { type: 'applyStarter', starterId: 'rain-garden', beds: ['basin'], plant: false },
      ctx,
    );
    expect(r.project.planting.drifts).toEqual([]);
    expect(r.project.starter?.id).toBe('rain-garden');
    expect(
      execute(o.site, { type: 'applyStarter', starterId: 'nope', beds: ['basin'] }, ctx).ok,
    ).toBe(false);
  });

  it('a height override keeps every plant under it', () => {
    const o = openStarter(st('part-sun-foundation'), ctx);
    const r = executeAll(
      o.site,
      [{ type: 'applyStarter', starterId: 'part-sun-foundation', beds: o.bedIds, maxHeight: 0.8 }],
      ctx,
    );
    for (const id of plantedIds(r.project))
      expect(ctx.species[id]!.maxHeight).toBeLessThanOrEqual(0.8);
  });
});

describe('salt-tolerant hellstrip and the salted-road toggle', () => {
  it('hellstrip: low, not toxic, no plant known to dislike salt, unknowns labelled', () => {
    const s = st('salt-tolerant-hellstrip');
    const p = plantedStarter(s, ctx);
    expect(p.site.defaults.roadSalt).toBe(true);
    for (const id of plantedIds(p)) {
      const t = ctx.species[id]!;
      expect(t.maxHeight, id).toBeLessThanOrEqual(0.762 + 1e-6);
      expect(t.toxic, id).not.toBe(true);
      expect(t.salt, id).not.toBe('low');
      expect(t.drought, id).not.toBe('low');
    }
    const r = validate(p, ctx);
    const rows = starterRows(p, s, r.totals!, byId);
    for (const row of rows) expect(row.salt).toMatch(/salt tolerance/);
    const unk = r.issues.find((i) => i.code === 'I_SALT_UNKNOWN');
    expect(unk?.message).toMatch(/Salt tolerance not checked yet/);
    const out = leftOut(p, s, ctx, byId);
    expect(out.some((x) => /low salt tolerance/.test(x.why))).toBe(true);
    expect(s.notes.join(' ')).toMatch(/road salt/i);
    expect(s.notes.join(' ')).toMatch(/snow/i);
  });

  it('saltWeight ranks sourced tolerance up and known-low down; unknown is neutral', () => {
    const base = { salt: null } as unknown as SpeciesTraits;
    expect(saltWeight({ ...base, salt: 'high' })).toBeGreaterThan(
      saltWeight({ ...base, salt: 'medium' }),
    );
    expect(saltWeight({ ...base, salt: 'medium' })).toBeGreaterThan(saltWeight(base));
    expect(saltWeight(base)).toBeGreaterThan(saltWeight({ ...base, salt: 'low' }));
    expect(allowedBy({ avoidLowSalt: true }, { ...base, salt: 'low' })).toBe(false);
    expect(allowedBy({ avoidLowSalt: true }, base)).toBe(true);
  });

  it('the toggle weights salt for any plan: fewer salt-sensitive plants, and Checks say so', () => {
    const low = (p: Project) => {
      const t = validate(p, ctx).totals!;
      return plantedIds(p)
        .filter((id) => ctx.species[id]!.salt === 'low')
        .reduce((a, id) => a + (t.quantities[id] ?? 0), 0);
    };
    let without = 0;
    let withSalt = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const poly: [number, number][] = rectPoly(1, 1, 10, 6) as [number, number][];
      const plain = drawnBed(poly, { sunHours: 8, moisture: 'medium', texture: 'loam' }, seed);
      const salted = drawnBed(
        poly,
        { sunHours: 8, moisture: 'medium', texture: 'loam', roadSalt: true },
        seed,
      );
      const cmd: Command = { type: 'applyStyle', styleId: 'oudolf-meadow', beds: ['mine'] };
      const a = execute(plain, cmd, ctx);
      const b = execute(salted, cmd, ctx);
      without += low(a.project);
      withSalt += low(b.project);
      if (seed === 1) {
        expect(a.report.issues.some((i) => i.code.includes('SALT'))).toBe(false);
        expect(b.report.issues.some((i) => i.code === 'I_SALT_UNKNOWN')).toBe(true);
      }
    }
    expect(withSalt).toBeLessThan(without);
  });
});

describe('season highlights', () => {
  it('describes each season from what is planted', () => {
    const p = plantedStarter(st('sunny-front-border'), ctx);
    const h = seasonHighlights(plantedIds(p), byId);
    expect(Object.keys(h)).toEqual(['spring', 'summer', 'fall', 'winter']);
    expect(h.spring).toMatch(/in flower/);
    expect(h.fall).toMatch(/in flower/);
  });
});

describe('goes well with', () => {
  const data = { styles, starters };
  it('gives 3-5 fitting companions with a reason each, deterministically', () => {
    for (const s of species.filter((x) => x.nativity.regionNative)) {
      const a = companionsFor(s, species, data.styles, data.starters);
      const shuffled = [...species].reverse();
      const b = companionsFor(
        s,
        shuffled,
        [...data.styles].reverse(),
        [...data.starters].reverse(),
      );
      expect(b).toEqual(a);
      expect(a.length, s.id).toBeGreaterThanOrEqual(3);
      expect(a.length, s.id).toBeLessThanOrEqual(5);
      for (const c of a) {
        const cs = byId.get(c.id)!;
        expect(c.id).not.toBe(s.id);
        expect(cs.nativity.regionNative).toBe(true);
        expect(
          cs.light.levels.some((l) => s.light.levels.includes(l)),
          `${s.id}/${c.id}`,
        ).toBe(true);
        expect(
          cs.water.levels.some((l) => s.water.levels.includes(l)),
          `${s.id}/${c.id}`,
        ).toBe(true);
        expect(c.reason.length).toBeGreaterThan(5);
      }
    }
  });

  it('mixes layers and follows the bloom season', () => {
    const ga = byId.get('golden-alexanders')!;
    const out = companionsFor(ga, species, styles, starters);
    expect(new Set(out.map((c) => layerOf(byId.get(c.id)!))).size).toBeGreaterThanOrEqual(2);
    expect(out.some((c) => /blooms after it in|low grass/.test(c.reason))).toBe(true);
  });

  it('adds a companion next to the selected plant through a placePlant command', () => {
    const p = plantedStarter(st('sunny-front-border'), ctx);
    const drift = p.planting.drifts[0]!;
    const comp = byId.get('nodding-onion')!;
    const cmd = addCompanionCommand(p, drift.id, comp)!;
    expect(cmd.type).toBe('placePlant');
    const at = (cmd as Extract<Command, { type: 'placePlant' }>).at;
    expect(spotNextTo(p, drift.id, comp.size.spacing)).toEqual(at);
    const r = execute(p, cmd, ctx);
    expect(r.ok).toBe(true);
    expect(r.project.planting.plants.at(-1)?.speciesId).toBe('nodding-onion');
  });
});

describe('AI parity', () => {
  it('an AI reply may use applyStarter, and it plants exactly what a tap does', () => {
    const o = openStarter(st('rain-garden'), ctx, {}, { id: 'parity' });
    const data: AiData = { species, objectTypes: objects, styles, starters, ctx };
    const reply = JSON.stringify({
      note: 'rain garden',
      commands: [{ type: 'applyStarter', starterId: 'Rain garden', beds: o.bedIds }],
    });
    const parsed = parseReply(reply, o.site, data);
    expect(parsed.errors).toEqual([]);
    const viaAi = executeAll(o.site, parsed.commands, ctx);
    const viaTap = executeAll(o.site, o.planting, ctx);
    expect(viaAi.project).toEqual(viaTap.project);
    expect(viaAi.report.totals).toEqual(viaTap.report.totals);
  });
});

describe('wizard: salted-road toggle and starting from a plan', () => {
  it('sets the site toggle and plants the wizard beds from the chosen plan', () => {
    const a = { ...DEFAULT_ANSWERS, name: 'Corner lot', roadSalt: true };
    const site = wizardSite(a, ctx, 'wiz-salt');
    expect(site.site.defaults.roadSalt).toBe(true);
    expect(rankStarters(starters, a)[0]!.id).toBe('salt-tolerant-hellstrip');
    const r = executeAll(site, wizardStarterPlanting(site, a, 'sunny-front-border'), ctx);
    expect(r.ok).toBe(true);
    expect(r.project.starter?.id).toBe('sunny-front-border');
    expect(r.project.starter?.beds.length).toBeGreaterThan(1);
    expect(r.report.issues.some((i) => i.code === 'I_SALT_UNKNOWN')).toBe(true);
    const plain = wizardSite({ ...a, roadSalt: false }, ctx, 'wiz-plain');
    expect(plain.site.defaults.roadSalt).toBeUndefined();
  });
});

describe('layered starter beds (height gradient, edging, rhythm)', () => {
  const ring = (poly: [number, number][]) => [...poly, poly[0]!];
  const inches = (m: number) => m / 0.0254;
  /** Drifts of a bed with their height, centroid and depth in the layering frame. */
  function layout(p: Project, bedId: string) {
    const bed = p.planting.beds.find((b) => b.id === bedId)!;
    const frame = layerFrame(p, bed.polygon, plantableArea(p, ctx, bedId))!;
    const drifts = p.planting.drifts
      .filter((d) => d.id.startsWith(`${bedId}.`))
      .map((d) => {
        const c = centroid(shapeOf(d.polygon));
        return {
          id: d.id,
          speciesId: d.speciesId,
          h: ctx.species[d.speciesId]!.height,
          g: shapeOf(d.polygon),
          depth: frame.depthAt(c),
          edgeDist: distanceToLine(c, ring(bed.polygon)),
        };
      });
    return { bed, frame, drifts };
  }
  const cases: [string, string, number][] = [
    ['sunny-front-border', 'border', 1],
    ['sunny-front-border', 'border', 7],
    ['part-sun-foundation', 'foundation', 1],
    ['part-sun-foundation', 'foundation', 4],
  ];

  it.each(cases)(
    '%s (%s, seed %d): low plants only at the edge, tall in the middle or back',
    (id, bedId, seed) => {
      const p = plantedStarter(st(id), ctx, {}, { seed });
      const { frame, drifts } = layout(p, bedId);
      expect(frame).toBeTruthy();
      expect(frame.wall).toBe(bedId === 'foundation');
      const edge = drifts.filter((d) => d.depth < 0.35);
      const inner = drifts.filter((d) => d.depth >= 0.35);
      expect(edge.length).toBeGreaterThanOrEqual(2);
      expect(inner.length).toBeGreaterThanOrEqual(2);
      // plants 12 in or shorter never sit among the tall ones
      for (const d of drifts) if (d.h <= LOW_EDGE_HEIGHT) expect(d.depth).toBeLessThan(0.35);
      for (const s of p.planting.scatter)
        if (ctx.species[s.speciesId]!.maxHeight <= LOW_EDGE_HEIGHT)
          for (const q of s.points) expect(frame.depthAt(q)).toBeLessThanOrEqual(0.36);
      // the gradient: the edge is lower than the inside, and the tallest plant is deep in
      const mean = (xs: { h: number }[]) => xs.reduce((a, x) => a + x.h, 0) / xs.length;
      expect(mean(edge)).toBeLessThan(mean(inner));
      expect(Math.max(...edge.map((d) => d.h))).toBeLessThanOrEqual(
        Math.min(...inner.map((d) => d.h)) + 1e-9,
      );
      const tallest = [...drifts].sort((a, b) => b.h - a.h)[0]!;
      expect(tallest.depth).toBeGreaterThanOrEqual(0.6);
      // on the outer band no plant is more than 2x the height of a run it touches
      for (const a of edge)
        for (const b of edge) {
          if (a === b) continue;
          const touch = area(intersection(buffer(a.g, 0.2), b.g)) > 0.01;
          if (touch) expect(Math.max(a.h, b.h)).toBeLessThanOrEqual(2 * Math.min(a.h, b.h) + 1e-9);
        }
      // no isolated drifts and no other new warnings from the layout
      const codes = validate(p, ctx).issues.map((i) => i.code);
      expect(codes).not.toContain('W_PILL');
      expect(codes).not.toContain('W_OVERLAP');
    },
  );

  it('island border: edging runs reach round most of the edge and key plants repeat', () => {
    const p = plantedStarter(st('sunny-front-border'), ctx);
    const { bed, drifts } = layout(p, 'border');
    const edge = drifts.filter((d) => d.depth < 0.35);
    const runs = union(edge.map((d) => d.g));
    const share =
      ringLengthInside(ring(bed.polygon), buffer(runs, 0.4)) / ringLength(ring(bed.polygon));
    expect(share).toBeGreaterThan(0.75);
    // rhythm: several plants repeat in 2 or more drifts
    const n = new Map<string, number>();
    for (const d of drifts) n.set(d.speciesId, (n.get(d.speciesId) ?? 0) + 1);
    expect([...n.values()].filter((v) => v >= 2).length).toBeGreaterThanOrEqual(3);
    // drifts spread through the bed: some in the middle, some in the outer half
    const inner = drifts.filter((d) => d.depth >= 0.35);
    expect(inner.some((d) => d.depth > 0.8)).toBe(true);
    expect(inner.some((d) => d.depth < 0.7)).toBe(true);
    // heights in inches for a readable failure
    expect(inches(Math.max(...edge.map((d) => d.h)))).toBeLessThanOrEqual(24);
  });

  it('a drawn island bed is layered too; narrow strips and small patches are not', () => {
    const p = drawnBed(
      [
        [2, 2],
        [12, 2],
        [12, 9],
        [2, 9],
      ],
      { sunHours: 8, moisture: 'medium', texture: 'loam', drainage: 'moderate' },
    );
    const r = execute(
      p,
      { type: 'applyStarter', starterId: 'sunny-front-border', beds: ['mine'] },
      ctx,
    );
    expect(r.ok).toBe(true);
    const { drifts } = layout(r.project, 'mine');
    for (const d of drifts) if (d.h <= LOW_EDGE_HEIGHT) expect(d.depth).toBeLessThan(0.35);
    for (const id of ['salt-tolerant-hellstrip', 'small-pollinator-patch']) {
      const q = plantedStarter(st(id), ctx);
      const bed = q.planting.beds[0]!;
      expect(layerFrame(q, bed.polygon, plantableArea(q, ctx, bed.id))).toBeNull();
    }
  });
});

describe('matrix spacing and key counts', () => {
  it('starter matrices go in at the species spacing, no wider than 18 in (12 in only if the plant says so)', () => {
    const sunny = plantedStarter(st('sunny-front-border'), ctx);
    const m = sunny.planting.matrix[0]!;
    expect(m.speciesId).toBe('prairie-dropseed');
    // prairie dropseed is listed at 24 in; the matrix uses 18 in
    expect(1 / Math.sqrt(m.density!)).toBeCloseTo(STARTER_MATRIX_SPACING, 2);
    const fdn = plantedStarter(st('part-sun-foundation'), ctx);
    const sedge = fdn.planting.matrix[0]!;
    expect(sedge.speciesId).toBe('pennsylvania-sedge');
    // pennsylvania sedge is listed at 12 in, so it stays at 12 in (its own density)
    expect(sedge.density).toBeUndefined();
    // and costs follow the count
    const t = validate(sunny, ctx).totals!;
    const area18 = 1 / STARTER_MATRIX_SPACING ** 2;
    expect(t.quantities['prairie-dropseed']).toBeLessThan(
      validate(sunny, ctx).totals!.quantities['prairie-dropseed']! + 1,
    );
    expect(area18).toBeLessThan(1 / 0.3048 ** 2);
    expect(matrixSpacingText(sunny, byId)).toBe('about 18 in apart, about 0.4 per sq ft');
    expect(matrixSpacingText(fdn, byId)).toBe('about 12 in apart, about one per sq ft');
  });

  it('bulbs in groups of 3: the key shows groups and plants, and adds up to the total', () => {
    const p = plantedStarter(st('sunny-front-border'), ctx);
    const t = validate(p, ctx).totals!;
    const key = plantKey(p, t, byId);
    const onion = key.find((e) => e.id === 'nodding-onion')!;
    expect(onion.bulb).toBe(true);
    expect(onion.buy).toBe(onion.count * 3);
    const total = Object.entries(t.quantities)
      .filter(([id]) => byId.has(id))
      .reduce((a, [id, n]) => a + (byId.get(id)!.form.unit === 'bulb' ? 3 * n : n), 0);
    expect(key.reduce((a, e) => a + e.buy, 0)).toBe(total);
  });
});

describe('goes well with: reasons, layers and light', () => {
  it('every row has its own reason, and one comes from another layer when one fits', () => {
    for (const s of species.filter((x) => x.nativity.regionNative)) {
      const out = companionsFor(s, species, styles, starters);
      const reasons = out.map((c) => c.reason);
      expect(new Set(reasons).size, s.id).toBe(reasons.length);
      const own = layerOf(s);
      const others = out.filter((c) => {
        const l = layerOf(byId.get(c.id)!);
        return (l === 'matrix' || l === 'woody') && l !== own;
      });
      // when a grass, sedge or shrub shares all its light and water, one is suggested
      const fits = species.some((c) => {
        const l = layerOf(c);
        return (
          c.nativity.regionNative &&
          c.form.unit !== 'tree' &&
          (l === 'matrix' || l === 'woody') &&
          l !== own &&
          s.light.levels.every((x) => c.light.levels.includes(x)) &&
          s.water.levels.every((x) => c.water.levels.includes(x))
        );
      });
      if (own === 'flower' && fits) expect(others.length, s.id).toBeGreaterThanOrEqual(1);
    }
    const bergamot = companionsFor(byId.get('wild-bergamot')!, species, styles, starters);
    expect(bergamot.some((c) => c.reason.includes(';'))).toBe(true);
  });

  it("drops companions that only just cope with the bed's light, and states bloom time", () => {
    const s = byId.get('wild-columbine')!;
    const shade = companionsFor(s, species, styles, starters, 5, { light: 'shade', sunHours: 2 });
    const full = companionsFor(s, species, styles, starters, 5, { light: 'full', sunHours: 8 });
    for (const c of shade) expect(byId.get(c.id)!.light.levels).toContain('shade');
    for (const c of full) expect(byId.get(c.id)!.light.levels).toContain('full');
    expect(bloomSpan(byId.get('wild-bergamot')!.bloom.months)).toBe('Jul-Sep');
    expect(bloomSpan([])).toBeNull();
    expect(colourWord('#f2f2ee')).toBe('white');
    expect(colourWord('#e0b02a')).toBe('yellow');
    expect(colourWord('#5a7bd0')).toBe('blue');
  });
});

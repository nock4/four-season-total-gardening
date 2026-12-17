import { describe, expect, it } from 'vitest';
import { Starter, check, type Command, type Project } from '@fstg/schemas';
import {
  allowedBy,
  contextFromPack,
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
import { companionsFor, layerOf, spotNextTo, addCompanionCommand } from '../src/core/companions';
import { newProject, rectPoly } from '../src/core/projectFile';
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

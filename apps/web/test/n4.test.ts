/** N4: plain-words commands, your own plants (commands, rules, file round trip). */
import { describe, expect, it } from 'vitest';
import { compute, contextFromPack, executeAll, validate } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Project, UserPlant } from '@fstg/schemas';
import { buildDemo } from '../src/core/demo';
import { parseNatural, planNatural, resolveBed, bedRefs } from '../src/core/nlcommands';
import { applyCommands, openSession, undo } from '../src/core/session';
import { parseProjectText, exportProjectText } from '../src/core/projectFile';
import { EMPTY_FILTERS, passesFilters, searchPlants } from '../src/core/plants';
import {
  emptyDraft,
  userPlantId,
  userPlantToSpecies,
  validateUserPlant,
  USER_PLANT_LABEL,
} from '../src/core/userPlants';

const ctx = contextFromPack(species, rules, styles, objects, starters);
const demo = () => buildDemo(ctx);
const pc = (p: Project, extra: UserPlant[] = []) => ({
  species: [...species, ...extra.map(userPlantToSpecies)],
  selected: [] as string[],
  spacing: (id: string) => ctx.species[id]?.spacing ?? 0.3,
});
const indigo: UserPlant = {
  id: 'user:blue-false-indigo',
  commonName: 'Blue false indigo',
  scientificName: 'Baptisia australis',
  kind: 'flower',
  height: 1.2,
  spread: 1,
  light: ['full'],
  water: ['dry', 'medium'],
  soil: ['loam', 'clay'],
  bloomMonths: [5, 6],
  bloomColour: '#3355aa',
};

describe('parseNatural', () => {
  it.each([
    [
      'add culvers root to front meadow',
      { verb: 'add', count: 1, plant: 'culvers root', bed: 'front meadow' },
    ],
    ['Add 5 bergamot to the meadow', { verb: 'add', count: 5, plant: 'bergamot', bed: 'meadow' }],
    ['add three asters in bed 2', { verb: 'add', count: 3, plant: 'asters', bed: 'bed 2' }],
    ['add culvers root', { verb: 'add', count: 1, plant: 'culvers root' }],
    [
      'swap fox sedge for bergamot in walk border',
      { verb: 'swap', plant: 'fox sedge', to: 'bergamot', bed: 'walk border' },
    ],
    ['swap to bergamot', { verb: 'swap', plant: '', to: 'bergamot' }],
    ['select all milkweed', { verb: 'select', plant: 'milkweed' }],
    ['find culvers root', { verb: 'select', plant: 'culvers root' }],
    [
      'remove fox sedge from front meadow',
      { verb: 'remove', plant: 'fox sedge', bed: 'front meadow' },
    ],
  ])('%s', (text, want) => expect(parseNatural(text)).toMatchObject(want));

  it.each(['fit', 'undo', '3D', 'add', 'swap', ''])('"%s" is not a plain-words command', (t) =>
    expect(parseNatural(t)).toBeNull(),
  );
});

describe('beds by name', () => {
  const beds = bedRefs(demo());
  it.each([
    ['front meadow', 'front-bed'],
    ['meadow', 'front-bed'],
    ['Front Medow', 'front-bed'],
    ['walk border', 'walk-bed'],
    ['shade', 'shade-bed'],
    ['bed 3', 'shade-bed'],
  ])('%s → %s', (q, id) => {
    const r = resolveBed(q, beds);
    expect(r.status).toBe('found');
    if (r.status === 'found') expect(r.bed.id).toBe(id);
  });
  it('an unknown bed lists the beds', () => {
    const r = resolveBed('vegetable patch', beds);
    expect(r.status).toBe('missing');
  });
});

describe('planNatural', () => {
  it('adds one plant at a free spot in the named bed, one undo step', () => {
    const p = demo();
    const plan = planNatural(parseNatural('add culvers root to front meadow')!, p, pc(p));
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.preview).toBe(
      'Add 1 Culver’s root to Front meadow at a free spot.'.replace('’', "'"),
    );
    expect(plan.commands).toHaveLength(1);
    const s = openSession(p, ctx);
    const r = applyCommands(s, plan.commands, plan.label, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const added = r.session.project.planting.plants.at(-1)!;
    expect(added.speciesId).toBe('culvers-root');
    expect(undo(r.session, ctx).project).toEqual(s.project);
  });

  it('adds a small drift of 5', () => {
    const p = demo();
    const plan = planNatural(parseNatural('add 5 bergamot to meadow')!, p, pc(p));
    expect(plan.ok && plan.commands[0]).toMatchObject({
      type: 'drawDrift',
      speciesId: 'wild-bergamot',
      count: 5,
    });
  });

  it('swaps, selects and removes by name inside a bed', () => {
    const p = demo();
    const used = p.planting.drifts[0]!;
    const sp = species.find((s) => s.id === used.speciesId)!;
    const bed = bedRefs(p).find((b) => used.id.startsWith(b.id)) ?? bedRefs(p)[0]!;
    const sel = planNatural(parseNatural(`select all ${sp.commonName}`)!, p, pc(p));
    expect(sel.ok && sel.select!.length).toBeGreaterThan(0);
    const swap = planNatural(
      parseNatural(`swap ${sp.commonName} for rattlesnake master in ${bed.name}`)!,
      p,
      pc(p),
    );
    if (swap.ok) {
      expect(swap.commands[0]).toMatchObject({ type: 'swapSpecies', to: 'rattlesnake-master' });
      const r = executeAll(p, swap.commands, ctx);
      expect(r.ok).toBe(true);
    }
    const rm = planNatural(parseNatural(`remove ${sp.commonName}`)!, p, pc(p));
    expect(rm.ok).toBe(true);
    if (rm.ok) {
      const r = executeAll(p, rm.commands, ctx);
      expect(r.ok).toBe(true);
      expect(r.project.planting.drifts.some((d) => d.speciesId === sp.id)).toBe(false);
    }
  });

  it('asks which aster, and offers to add an unknown plant', () => {
    const p = demo();
    const a = planNatural(parseNatural('add aster to front meadow')!, p, pc(p));
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.choices!.length).toBeGreaterThanOrEqual(4);
    const u = planNatural(parseNatural('add blue false indigo to front meadow')!, p, pc(p));
    expect(!u.ok && u.addName).toBe('blue false indigo');
  });

  it('says which bed when there are several and none was named', () => {
    const p = demo();
    const r = planNatural(parseNatural('add culvers root')!, p, pc(p));
    expect(r.ok).toBe(false);
    expect(r.preview).toMatch(/Say which bed/);
  });
});

describe('your own plants', () => {
  it('validates the form: name, kind, size, light and water are needed', () => {
    const r = validateUserPlant(emptyDraft(''), 'user:x');
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(Object.keys(r.errors).sort()).toEqual([
        'commonName',
        'height',
        'kind',
        'light',
        'spread',
        'water',
      ]);
    const ok = validateUserPlant(
      {
        ...emptyDraft(' Blue  false indigo '),
        kind: 'flower',
        height: 1.2,
        spread: 1,
        light: ['full'],
        water: ['dry'],
      },
      'user:blue-false-indigo',
    );
    expect(ok.ok && ok.plant.commonName).toBe('Blue false indigo');
  });

  it('makes unique user: ids', () => {
    expect(userPlantId("Culver's root", new Set())).toBe('user:culvers-root');
    expect(userPlantId('Blue false indigo', new Set(['user:blue-false-indigo']))).toBe(
      'user:blue-false-indigo-2',
    );
  });

  it('is never native, never safe-checked, never in native filters', () => {
    const s = userPlantToSpecies(indigo);
    expect(s.nativity.regionNative).toBe(false);
    expect(s.nativity.label).toBe(USER_PLANT_LABEL);
    expect(s.toxic.toxic).toBeNull();
    expect(s.edible.edible).toBeNull();
    expect(s.light.src).toBe('user');
    expect(passesFilters(s, { ...EMPTY_FILTERS, nativeOnly: true })).toBe(false);
    expect(searchPlants([s], { ...EMPTY_FILTERS, query: 'indigo' })).toHaveLength(1);
  });

  it('add / place / edit / remove go through commands with exact inverses', () => {
    const p0 = demo();
    const s0 = openSession(p0, ctx);
    const a = applyCommands(s0, [{ type: 'addUserPlant', plant: indigo }], 'Add a plant', ctx);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const bed = p0.planting.beds[0]!;
    const b = applyCommands(
      a.session,
      [{ type: 'placePlant', id: `${bed.id}.indigo-1`, speciesId: indigo.id, at: bed.polygon[0]! }],
      'Place',
      ctx,
    );
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    // checks run on its traits, and it is reported as your own, not native
    const rep = validate(b.session.project, ctx);
    expect(rep.issues.some((i) => i.code === 'I_USER_PLANT')).toBe(true);
    expect(rep.issues.some((i) => i.code === 'W_NOT_NATIVE' && /indigo/i.test(i.message))).toBe(
      false,
    );
    expect(rep.totals?.quantities[indigo.id]).toBe(1);
    expect(compute(b.session.project, ctx).points.length).toBeGreaterThan(0);
    // can't delete while planted
    const blocked = applyCommands(
      b.session,
      [{ type: 'removeUserPlant', id: indigo.id }],
      'x',
      ctx,
    );
    expect(blocked.ok).toBe(false);
    const e = applyCommands(
      b.session,
      [{ type: 'updateUserPlant', plant: { ...indigo, height: 0.9 } }],
      'Edit',
      ctx,
    );
    expect(e.ok && e.session.project.userPlants![0]!.height).toBe(0.9);
    if (!e.ok) return;
    expect(undo(e.session, ctx).project).toEqual(b.session.project);
    expect(undo(undo(e.session, ctx), ctx).project).toEqual(a.session.project);
    const r = applyCommands(a.session, [{ type: 'removeUserPlant', id: indigo.id }], 'Delete', ctx);
    expect(r.ok && r.session.project.userPlants).toBeUndefined();
    if (r.ok) expect(undo(r.session, ctx).project).toEqual(a.session.project);
  });

  it('rejects bad ids and duplicates', () => {
    const p = demo();
    expect(
      executeAll(p, [{ type: 'addUserPlant', plant: { ...indigo, id: 'culvers-root' } }], ctx).ok,
    ).toBe(false);
    expect(
      executeAll(
        p,
        [
          { type: 'addUserPlant', plant: indigo },
          { type: 'addUserPlant', plant: indigo },
        ],
        ctx,
      ).ok,
    ).toBe(false);
    // no native flag can be smuggled in: unknown fields fail the schema
    expect(
      executeAll(
        p,
        [{ type: 'addUserPlant', plant: { ...indigo, regionNative: true } as UserPlant }],
        ctx,
      ).ok,
    ).toBe(false);
  });

  it('travels in the project file and comes back the same', () => {
    const r = executeAll(
      demo(),
      [
        { type: 'addUserPlant', plant: indigo },
        {
          type: 'placePlant',
          id: 'front-bed.indigo-1',
          speciesId: indigo.id,
          at: demo().planting.beds[0]!.polygon[0]!,
        },
      ],
      ctx,
    );
    expect(r.ok).toBe(true);
    const text = exportProjectText(r.project);
    const back = parseProjectText(text, new Set(species.map((s) => s.id)));
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.project.userPlants).toEqual([indigo]);
      expect(back.project.planting.plants.at(-1)!.speciesId).toBe(indigo.id);
    }
    // a file that plants a user: id it doesn't define is refused
    const broken = JSON.parse(text) as Project;
    delete broken.userPlants;
    expect(parseProjectText(JSON.stringify(broken), new Set(species.map((s) => s.id))).ok).toBe(
      false,
    );
  });
});

import { plantFile } from '../src/core/agentCatalog';
import { describe, expect, it, vi } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { objects, rules, species, styles } from '@fstg/region-us-mi-se';
import type { Command, Project } from '@fstg/schemas';
import demo from '../src/demo-yard.json';
import { applyCommands, openSession } from '../src/core/session';
import {
  AI_COMMANDS,
  setupInstructions,
  ASK_TEMPLATES,
  askWithKey,
  buildBrief,
  diffPlans,
  extractJson,
  parseReply,
  previewCommands,
  revisionOf,
  type AiData,
} from '../src/core/ai';
import {
  addSuggestion,
  editDistance,
  loadSuggestions,
  rankNames,
  resolveName,
  suggestionsFile,
} from '../src/core/names';

const ctx = contextFromPack(species, rules, styles, objects);
const data: AiData = { species, objectTypes: objects, styles, ctx };
const project = demo as unknown as Project;
const session = openSession(project, ctx);

describe('name a plant', () => {
  const id = (q: string) => {
    const r = resolveName(species, q);
    return r.status === 'found' ? r.match.species.id : r.status;
  };
  it('resolves common, Latin, synonym and id names', () => {
    expect(id("Culver's root")).toBe('culvers-root');
    expect(id('culvers root')).toBe('culvers-root');
    expect(id('Veronicastrum virginicum')).toBe('culvers-root');
    expect(id('wild-bergamot')).toBe('wild-bergamot');
    expect(id('Monarda fistulosa')).toBe('wild-bergamot');
  });
  it('tolerates typos, plurals and word order', () => {
    expect(id('culvers roots')).toBe('culvers-root');
    expect(id('culvrs root')).toBe('culvers-root');
    expect(id('swamp milkwed')).toBe('swamp-milkweed');
    expect(id('bergamot wild')).toBe('wild-bergamot');
    expect(id('virgina creeper')).toBe('virginia-creeper');
  });
  it('says when a plant is not in the list, with near names', () => {
    const r = resolveName(species, 'Japanese barberry');
    expect(r.status).toBe('missing');
    expect(resolveName(species, 'zzzz').status).toBe('missing');
  });
  it('ranks close names and measures edits', () => {
    expect(rankNames(species, 'aster')[0]!.species.commonName).toMatch(/aster/i);
    expect(editDistance('milkwede', 'milkweed')).toBe(1);
  });
  it('keeps suggestions on this device and exports them as a file', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
    addSuggestion('Wild senna', 'saw it at a native nursery', 'us-mi-se');
    addSuggestion('wild senna', 'again', 'us-mi-se');
    expect(loadSuggestions()).toHaveLength(1);
    const f = JSON.parse(suggestionsFile(loadSuggestions())) as {
      schema: string;
      suggestions: unknown[];
    };
    expect(f.schema).toBe('fstg.plant-suggestions');
    expect(f.suggestions).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe('copy-paste AI brief', () => {
  const brief = buildBrief(ASK_TEMPLATES[1]!.ask, project, session.report, data);
  it('is bounded and self-contained', () => {
    expect(brief).toContain('MY REQUEST: Add a bird bath and a bench');
    expect(brief).toContain(`"revision":"${revisionOf(project)}"`);
    expect(brief).toContain('front-bed');
    expect(brief).toContain('"type":"placePlant"');
    for (const s of species) expect(brief).toContain(`\n${s.id} | `);
    expect(brief).toContain('birdbath (Bird bath)');
    expect(brief.length).toBeLessThan(40_000);
    expect(brief).not.toMatch(/setSiteFact|restoreItem/);
  });
});

describe('parse an AI reply', () => {
  const rev = revisionOf(project);
  const body = (cmds: unknown[], note = 'Added a bench.') =>
    JSON.stringify({ revision: rev, note, commands: cmds });
  it('finds the JSON inside fences and prose', () => {
    const t = `Sure! Here you go:\n\n\`\`\`json\n${body([])}\n\`\`\`\nHope that helps.`;
    expect(extractJson(t)).toMatchObject({ revision: rev });
    expect(extractJson(`blah ${body([])} more`)).toMatchObject({ revision: rev });
    expect(extractJson('{“revision”: “r1”, "commands": [],}')).toMatchObject({ revision: 'r1' });
    expect(extractJson('no json here')).toBeUndefined();
  });
  it('validates, resolves plant names and gives new ids', () => {
    const r = parseReply(
      body([
        { type: 'placePlant', speciesId: "Culver's root", at: [6, 12] },
        { type: 'placeObject', object: { typeId: 'bird bath', at: [10, 4] } },
        {
          type: 'placeObject',
          object: { id: 'bench-1', typeId: 'bench', at: [12, 4], rotation: 0 },
        },
      ]),
      project,
      data,
    );
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.stale).toBe(false);
    expect(r.commands).toHaveLength(3);
    const [a, b, c] = r.commands as [Command & { speciesId: string }, Command, Command];
    expect(a.speciesId).toBe('culvers-root');
    expect((b as { object: { typeId: string; rotation: number } }).object).toMatchObject({
      typeId: 'birdbath',
      rotation: 0,
    });
    expect((c as { object: { id: string } }).object.id).not.toBe('bench-1');
    expect(r.fixes.join(' ')).toMatch(/Culver/);
  });
  it('rejects unknown plants, forbidden commands, bad shapes and engine failures', () => {
    expect(
      parseReply(
        body([{ type: 'placePlant', speciesId: 'Japanese barberry', at: [6, 12] }]),
        project,
        data,
      ).errors[0],
    ).toMatch(/isn't in the plant list/);
    expect(
      parseReply(body([{ type: 'setSiteFact', fact: 'lot', value: [] }]), project, data).errors[0],
    ).toMatch(/isn't something/);
    expect(
      parseReply(
        body([{ type: 'placePlant', speciesId: 'culvers-root', at: 'here' }]),
        project,
        data,
      ).errors[0],
    ).toMatch(/wrong shape/);
    expect(
      parseReply(body([{ type: 'removeItem', id: 'no-such-thing' }]), project, data).errors[0],
    ).toMatch(/can't be done/);
    expect(parseReply('just words', project, data).ok).toBe(false);
    expect(parseReply('', project, data).errors[0]).toMatch(/empty/);
  });
  it('flags a reply written for an older plan', () => {
    const r = parseReply(JSON.stringify({ revision: 'r-old', commands: [] }), project, data);
    expect(r.ok).toBe(true);
    expect(r.stale).toBe(true);
  });
  it('accepts a bare command list', () => {
    const r = parseReply(
      JSON.stringify([{ type: 'swapSpecies', from: 'wild-bergamot', to: 'Monarda fistulosa' }]),
      project,
      data,
    );
    expect(r.ok).toBe(true);
  });
});

describe('preview diff and parity with touch', () => {
  it('diffs added/removed/changed items with totals and warnings', () => {
    const r = parseReply(
      JSON.stringify({
        commands: [
          {
            type: 'placeObject',
            object: { id: 'bath-2', typeId: 'birdbath', at: [10, 4], rotation: 0 },
          },
          { type: 'removeItem', id: 'drift-aster' },
          { type: 'swapSpecies', ids: ['drift-bergamot'], to: 'butterfly-milkweed' },
        ],
      }),
      project,
      data,
    );
    expect(r.ok).toBe(true);
    const after = previewCommands(project, r.commands, ctx)!;
    const d = diffPlans(session, after, species);
    expect(d.added).toEqual(['bath-2']);
    expect(d.removed).toEqual(['drift-aster']);
    expect(d.changed).toEqual(['drift-bergamot']);
    expect(d.plants[1]).toBeLessThan(d.plants[0]);
    expect(d.species.some((s) => s.id === 'sky-blue-aster' && s.after === 0)).toBe(true);
  });
  it('the same change by touch commands and by paste gives identical totals and warnings', () => {
    const touch: Command[] = [
      { type: 'placePlant', id: 'root-1', speciesId: 'culvers-root', at: [6, 12] },
    ];
    const viaTouch = applyCommands(session, touch, 'Place', ctx);
    const pasted = parseReply(
      '```json\n{"commands":[{"type":"placePlant","speciesId":"culvers root","at":[6,12]}]}\n```',
      project,
      data,
    );
    const viaPaste = applyCommands(session, pasted.commands, 'AI', ctx);
    expect(viaTouch.ok && viaPaste.ok).toBe(true);
    if (!viaTouch.ok || !viaPaste.ok) return;
    expect(viaPaste.session.report.totals).toEqual(viaTouch.session.report.totals);
    expect(viaPaste.session.report.issues.map((i) => i.message)).toEqual(
      viaTouch.session.report.issues.map((i) => i.message),
    );
  });
});

describe('bring your own key (expert)', () => {
  it('posts the brief to the chosen OpenAI-compatible endpoint only', async () => {
    const calls: [string, RequestInit][] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"commands":[]}' } }] }),
      );
    }) as unknown as typeof fetch;
    const text = await askWithKey(
      { baseUrl: 'https://example.test/v1/', model: 'm', key: 'k-test' },
      'hi',
      fake,
    );
    expect(text).toBe('{"commands":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe('https://example.test/v1/chat/completions');
    expect((calls[0]![1].headers as Record<string, string>).authorization).toBe('Bearer k-test');
  });
});

describe('TreeGen Scene Designer export', () => {
  it('exports plant positions with prefabs from the 3D presets', async () => {
    const { sceneFromProject, SCENE_MAX_ENTITIES } = await import('../src/core/sceneExport');
    const { scene, stats } = sceneFromProject(project, species);
    expect(scene.kind).toBe('treegen-scene');
    expect(scene.version).toBe(1);
    expect(stats.entities).toBeGreaterThan(100);
    expect(stats.entities).toBeLessThanOrEqual(SCENE_MAX_ENTITIES);
    const ids = new Set(scene.prefabs.map((p) => p.id));
    expect(ids.size).toBe(scene.prefabs.length);
    for (const e of scene.entities) {
      expect(ids.has(e.prefab)).toBe(true);
      expect(Math.abs(e.position[0])).toBeLessThan(20);
      expect(e.treeSeed).toBeGreaterThanOrEqual(0);
      expect(e.treeSeed).toBeLessThan(1_000_000);
    }
    // no lot, house or costs leak into the scene
    expect(JSON.stringify(scene)).not.toMatch(/cost|lot|house/i);
    expect(sceneFromProject(project, species)).toEqual({ scene, stats });
  });
});

it('keeps setup public and short requests limited to the current plan', () => {
  const instructions = setupInstructions(data);
  expect(instructions.length).toBeLessThan(8000);
  expect(instructions).toContain(`"revision":"<from PROJECT>","note":`);
  for (const type of AI_COMMANDS) expect(instructions).toContain(`"type":"${type}"`);
  const garden = structuredClone(project);
  garden.planting.beds[0]!.label = 'Private Person';
  Object.assign(garden.site, {
    address: '123 Example Street',
    latitude: 42.123456,
    aerial: 'private-photo',
  });
  const short = buildBrief('Add a bench', garden, session.report, data, true);
  expect(short).toContain(`MY REQUEST: Add a bench\n\nPROJECT (revision ${revisionOf(garden)})`);
  expect(short).toContain('Beds:');
  expect(short).not.toMatch(/COMMAND SHAPES|SPECIES|RULES/);
  const file = plantFile();
  expect(JSON.parse(file).plants).toHaveLength(species.length);
  for (const value of [
    file,
    instructions,
    short,
    buildBrief('Add a bench', garden, session.report, data),
  ])
    expect(value).not.toMatch(/Private Person|123 Example Street|42\.123456|private-photo/);
});

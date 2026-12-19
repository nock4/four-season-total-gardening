import { expect, it, vi } from 'vitest';
import { contextFromPack } from '@fstg/engine';
import { species, objects, rules, styles } from '@fstg/region-us-mi-se';
import type { Project } from '@fstg/schemas';
import { createAgent, tools } from '../src/agent/tools';
import { AI_COMMANDS } from '../src/core/ai';
import { openSession } from '../src/core/session';
import demo from '../src/demo-yard.json';
const ctx = contextFromPack(species, rules, styles, objects);
const project = structuredClone(demo) as unknown as Project;
const s = openSession(project, ctx);
Object.assign(project.site, {
  address: '123 Example Street',
  latitude: 42.123456,
  aerial: 'private-photo',
});
project.planting.beds[0]!.label = 'Private Person';
const review = vi.fn(async () => 'rejected');
const requestUndo = vi.fn(() => true);
const call = createAgent({
  session: () => s,
  data: { species, objectTypes: objects, ctx, styles },
  review,
  requestUndo,
});
it('publishes closed inputs and keeps private fields out of reads', async () => {
  for (const t of tools) {
    expect(t.inputSchema.additionalProperties).toBe(false);
    expect(t.description).toContain('Example:');
    expect(await call(t.name, { extra: true })).toHaveProperty('error');
    if (t.annotations.readOnlyHint)
      expect(JSON.stringify(await call(t.name))).not.toMatch(
        /Example Street|42.123456|private-photo|Private Person/,
      );
  }
  expect((await call('get_plan_summary')).summary).toContain('Beds:');
  expect((await call('get_totals')).totals).toMatchObject({ cost: s.report.totals!.cost });
  expect((await call('get_checks')).issues).toHaveLength(s.report.issues.length);
  expect((await call('get_bloom_calendar')).counts).toHaveLength(12);
  expect((await call('get_allowed_commands')).schemas).toHaveLength(AI_COMMANDS.length);
});
it('filters the public catalog and retains warnings', async () => {
  const p = species.find((x) => x.bloom.months.length && x.soil.textures.length)!;
  const filter = {
    text: p.scientificName,
    height: p.size.height,
    soil: p.soil.textures[0],
    moisture: p.water.levels[0],
    light: p.light.levels[0],
    bloomMonth: p.bloom.months[0],
  };
  expect((await call('list_plants', filter)).plants).toContainEqual(
    expect.objectContaining({
      id: p.id,
      toxicity: expect.any(String),
      cautions: expect.any(Array),
    }),
  );
  expect(await call('list_plants', { ...filter, height: 0 })).toEqual({ plants: [] });
  expect(await call('list_plants', { bloomMonth: 13 })).toHaveProperty('error');
});
it('refuses invalid edits, then previews without applying', async () => {
  const bench = {
    type: 'placeObject',
    object: { typeId: 'bench', id: 'seat', at: [2, 3], rotation: 0 },
  };
  for (const commands of [
    Array(61).fill(bench),
    [{ type: 'setLot' }],
    [{ type: 'placePlant' }],
    [{ type: 'removeItem', id: 'absent' }],
  ])
    expect(await call('propose_changes', { note: 'test', commands })).toHaveProperty('error');
  expect(review).not.toHaveBeenCalled();
  const before = JSON.stringify(s);
  expect(await call('propose_changes', { note: 'test', commands: [bench] })).toEqual({
    status: 'rejected',
  });
  expect(review).toHaveBeenCalledOnce();
  expect(JSON.stringify(s)).toBe(before);
  expect(await call('undo_last_ai_change')).toEqual({ status: 'declined' });
  expect(requestUndo).not.toHaveBeenCalled();
});

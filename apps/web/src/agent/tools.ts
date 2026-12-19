import { Command } from '@fstg/schemas';
import { publicPlants } from '../core/agentCatalog';
import {
  AI_COMMANDS,
  MAX_AI_COMMANDS,
  parseReply,
  previewCommands,
  projectSummary,
  diffPlans,
  type AiData,
} from '../core/ai';
import type { Session } from '../core/session';
import type { AiPreview } from '../app/store';

const plants = publicPlants();
const options = (key: 'light' | 'moisture' | 'soil') => ({
  type: 'string',
  enum: [...new Set(plants.flatMap((p) => [...p[key]]))],
});
const filters = {
  light: options('light'),
  moisture: options('moisture'),
  soil: options('soil'),
  height: { type: 'number', minimum: 0 },
  bloomMonth: { type: 'integer', minimum: 1, maximum: 12 },
  text: { type: 'string' },
};
const object = (properties: object = {}, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const proposal = object(
  {
    note: { type: 'string', maxLength: 400 },
    commands: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_AI_COMMANDS,
      items: { type: 'object', properties: { type: { enum: AI_COMMANDS } }, required: ['type'] },
    },
  },
  ['note', 'commands'],
);
const definitions = {
  get_plan_summary: ['Read beds, plants, counts and warnings. Example: {}'],
  list_plants: [
    'Find public plants by maximum height, month (January = 1), name or growing conditions. Example: {"light":"full","height":1,"bloomMonth":8}',
    object(filters),
  ],
  get_checks: ['Read plan issues by severity and code. Example: {}'],
  get_totals: ['Read plant counts, estimated USD costs and areas in square metres. Example: {}'],
  get_bloom_calendar: ['Count species in bloom from January to December. Example: {}'],
  get_allowed_commands: ['Read the allowed change schemas before proposing edits. Example: {}'],
  propose_changes: [
    'Preview up to 60 edits. Wait for the gardener; never click Apply. Example: {"note":"Add a bench","commands":[{"type":"placeObject","object":{"id":"seat","typeId":"bench","at":[2,3],"rotation":0}}]}',
    proposal,
  ],
  undo_last_ai_change: [
    'Ask the gardener to undo the latest step, only if it was an AI edit. Example: {}',
  ],
} as const;
export type ToolName = keyof typeof definitions;
export const tools = (Object.keys(definitions) as ToolName[]).map((name) => {
  const [description, inputSchema = object()] = definitions[name];
  const write = name === 'propose_changes' || name === 'undo_last_ai_change';
  return {
    name,
    description: `Plan units: metres, x east, y south. ${description}`,
    inputSchema,
    annotations: { readOnlyHint: !write, consequentialHint: write },
  };
});

interface Host {
  session(): Session | null;
  data: AiData;
  review(p: AiPreview, signal?: AbortSignal): Promise<string>;
  requestUndo(): boolean;
}
const invalid = { error: 'Invalid input. Check the tool schema.' };
function search(f: Record<string, unknown>) {
  for (const key of ['light', 'moisture', 'soil'] as const) {
    if (key in f && !filters[key].enum.some((v) => v === f[key])) return invalid;
  }
  const { height, bloomMonth, text } = f;
  if (
    height !== undefined &&
    (typeof height !== 'number' || !Number.isFinite(height) || height < 0)
  )
    return invalid;
  if (
    bloomMonth !== undefined &&
    (typeof bloomMonth !== 'number' ||
      !Number.isInteger(bloomMonth) ||
      bloomMonth < 1 ||
      bloomMonth > 12)
  )
    return invalid;
  if (text !== undefined && typeof text !== 'string') return invalid;
  return {
    plants: plants.filter(
      (p) =>
        (['light', 'moisture', 'soil'] as const).every(
          (key) => !(key in f) || p[key].some((v) => v === f[key]),
        ) &&
        (height === undefined || p.height <= height) &&
        (bloomMonth === undefined || p.bloomMonths.includes(bloomMonth)) &&
        (!text || `${p.id} ${p.common} ${p.latin}`.toLowerCase().includes(text.toLowerCase())),
    ),
  };
}

/** Results cross a JSON boundary even for page JS. Never hand out a live store or schema reference. */
export function createAgent(host: Host) {
  async function invoke(name: ToolName, input: unknown = {}, signal?: AbortSignal) {
    const def = tools.find((t) => t.name === name);
    if (
      !def ||
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((k) => !Object.hasOwn(def.inputSchema.properties, k))
    )
      return invalid;
    if (name === 'get_allowed_commands')
      return {
        limit: MAX_AI_COMMANDS,
        schemas: AI_COMMANDS.map((type) =>
          Command.anyOf.find((c) => c.properties.type.const === type),
        ),
      };
    if (name === 'list_plants') return search(input as Record<string, unknown>);
    const s = host.session();
    if (!s) return { error: 'Open a garden first.' };
    const { project, report } = s;
    switch (name) {
      case 'get_plan_summary':
        return { summary: projectSummary(project, report, host.data) };
      case 'get_checks':
        return {
          issues: report.issues.map(({ code, severity, itemId }) => ({ code, severity, itemId })),
        };
      case 'get_totals': {
        const t = report.totals;
        return {
          totals: t
            ? {
                ...t,
                quantities: Object.fromEntries(
                  Object.entries(t.quantities).filter(([id]) => plants.some((p) => p.id === id)),
                ),
              }
            : null,
        };
      }
      case 'get_bloom_calendar':
        return { counts: report.totals?.bloomMonths ?? null };
      case 'undo_last_ai_change':
        return {
          status:
            s.past.at(-1)?.label.startsWith('AI: ') && host.requestUndo() ? 'undone' : 'declined',
        };
      case 'propose_changes': {
        const { note, commands } = input as Record<string, unknown>;
        if (
          typeof note !== 'string' ||
          note.length > 400 ||
          !Array.isArray(commands) ||
          !commands.length
        )
          return invalid;
        const parsed = parseReply(JSON.stringify({ note, commands }), project, host.data);
        if (!parsed.ok)
          return { error: `Check the allowed commands, ids and ${MAX_AI_COMMANDS}-command limit.` };
        const after = previewCommands(project, parsed.commands, host.data.ctx);
        if (!after) return invalid;
        return {
          status: await host.review(
            {
              ...after,
              commands: parsed.commands,
              note: parsed.note,
              fixes: parsed.fixes,
              stale: parsed.stale,
              diff: diffPlans(s, after, host.data.species),
            },
            signal,
          ),
        };
      }
    }
  }
  return async (
    name: ToolName,
    input?: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> => {
    try {
      return JSON.parse(JSON.stringify(await invoke(name, structuredClone(input), signal)));
    } catch {
      return { ...invalid };
    }
  };
}

/**
 * Plain-words commands for the command palette, no AI: "add culvers root to front meadow",
 * "add 5 bergamot to bed 2", "swap aster for bergamot in the meadow", "select all milkweed",
 * "remove fox sedge from bed 1". Each one becomes ordinary commands (one undo step) or a
 * selection, with a preview sentence that says exactly what Enter will do.
 */
import type { Command, Project, Species, Vec2 } from '@fstg/schemas';
import { contains, shapeOf } from '@fstg/engine';
import { freeSpotInBed } from './inspect';
import { normName, resolvePlant, similarity, type PlantResolution } from './names';

export type NlVerb = 'add' | 'swap' | 'select' | 'remove';

export interface NlParse {
  verb: NlVerb;
  count: number;
  /** Plant words as typed ("culvers root"); for swap, the plant being replaced. */
  plant: string;
  /** Swap only: the plant to put in. Empty for "swap to X" (uses the selection). */
  to?: string;
  /** Bed words as typed, if any. */
  bed?: string;
}

const NUM: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
};

const clean = (s: string) =>
  s
    .trim()
    .replace(/^(the|some|all|all the|every)\s+/i, '')
    .replace(/[.!?]+$/, '')
    .trim();

/** Read a typed command, or null when it isn't one of the plain-words commands. */
export function parseNatural(text: string): NlParse | null {
  const t = text.trim().replace(/\s+/g, ' ');
  let m = /^(?:add|plant|put)\s+(.+?)(?:\s+(?:to|in|into)\s+(?:the\s+)?(.+))?$/i.exec(t);
  if (m) {
    let what = m[1]!.trim();
    let count = 1;
    const n =
      /^(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(.+)$/i.exec(what);
    if (n) {
      count = /^\d+$/.test(n[1]!) ? parseInt(n[1]!, 10) : NUM[n[1]!.toLowerCase()]!;
      what = n[2]!;
    }
    const plant = clean(what);
    if (!plant || count < 1 || count > 200) return null;
    return { verb: 'add', count, plant, ...(m[2] ? { bed: clean(m[2]) } : {}) };
  }
  m =
    /^(?:swap|change|switch)\s+(?:it\s+|them\s+|these\s+|this\s+)?(?:to|for|with|into)\s+(.+)$/i.exec(
      t,
    );
  if (m) return { verb: 'swap', count: 0, plant: '', to: clean(m[1]!) };
  m =
    /^(?:swap|replace|change|switch)\s+(.+?)\s+(?:for|with|to|into)\s+(.+?)(?:\s+in\s+(?:the\s+)?(.+))?$/i.exec(
      t,
    );
  if (m)
    return {
      verb: 'swap',
      count: 0,
      plant: clean(m[1]!),
      to: clean(m[2]!),
      ...(m[3] ? { bed: clean(m[3]) } : {}),
    };
  m = /^(?:select|find|show|highlight)\s+(.+?)(?:\s+in\s+(?:the\s+)?(.+))?$/i.exec(t);
  if (m && clean(m[1]!))
    return { verb: 'select', count: 0, plant: clean(m[1]!), ...(m[2] ? { bed: clean(m[2]) } : {}) };
  m = /^(?:remove|delete|take out)\s+(.+?)(?:\s+(?:from|in)\s+(?:the\s+)?(.+))?$/i.exec(t);
  if (m && clean(m[1]!))
    return { verb: 'remove', count: 0, plant: clean(m[1]!), ...(m[2] ? { bed: clean(m[2]) } : {}) };
  return null;
}

export interface BedRef {
  id: string;
  name: string;
  polygon: Vec2[];
}

/** Beds with the names people see ("Front meadow", or "Bed 2" when unnamed). */
export function bedRefs(p: Project): BedRef[] {
  return p.planting.beds.map((b, i) => ({
    id: b.id,
    name: b.label?.trim() || `Bed ${i + 1}`,
    polygon: b.polygon,
  }));
}

export type BedResolution =
  | { status: 'found'; bed: BedRef }
  | { status: 'ambiguous'; beds: BedRef[] }
  | { status: 'missing'; beds: BedRef[] };

/** "front meadow", "meadow", "bed 2", "the second bed"… to one bed. */
export function resolveBed(text: string, beds: BedRef[]): BedResolution {
  const q = normName(text)
    .replace(/\bbed\b/g, '')
    .trim();
  const num = /^(\d+)$/.exec(q) ?? /^#?(\d+)$/.exec(normName(text));
  if (num) {
    const b = beds[parseInt(num[1]!, 10) - 1];
    if (b) return { status: 'found', bed: b };
  }
  const scored = beds
    .map((b) => {
      const n = normName(b.name);
      const nq = normName(text);
      const words = n.split(' ');
      const qw = nq.split(' ').filter((w) => w !== 'bed');
      let s = similarity(nq, n);
      if (n === nq) s = 1;
      else if (qw.length && qw.every((w) => words.some((x) => x === w || similarity(x, w) >= 0.8)))
        s = Math.max(s, 0.9 - 0.02 * (words.length - qw.length));
      return { b, s };
    })
    .sort((a, b) => b.s - a.s);
  const [a, c] = scored;
  if (a && a.s >= 0.75 && (!c || a.s - c.s >= 0.05)) return { status: 'found', bed: a.b };
  if (a && a.s >= 0.75)
    return { status: 'ambiguous', beds: scored.filter((x) => x.s >= a.s - 0.05).map((x) => x.b) };
  return { status: 'missing', beds };
}

/** What Enter will do: a preview sentence plus commands to run, or ids to select. */
export type NlPlan =
  | { ok: true; preview: string; label: string; commands: Command[]; select?: string[] }
  | { ok: true; preview: string; label: string; commands: []; select: string[] }
  | {
      ok: false;
      preview: string;
      /** The name to offer in "Add a plant" when the plant isn't in the list. */
      addName?: string;
      /** Plants to choose from when the name fits several. */
      choices?: Species[];
      beds?: BedRef[];
      /** Which typed name the choices replace. */
      field?: 'plant' | 'to';
    };

interface PlanCtx {
  species: readonly Species[];
  /** The selected item ids (for "swap to X"). */
  selected: readonly string[];
  /** Spacing (m) of a species, for drift size. */
  spacing: (id: string) => number;
}

type Item = { id: string; speciesId: string; at?: Vec2; polygon?: Vec2[]; points?: Vec2[] };
const itemsOf = (p: Project): Item[] => {
  const pl = p.planting;
  return [...pl.matrix, ...pl.drifts, ...pl.scatter, ...pl.plants, ...pl.woody] as Item[];
};
const centre = (it: Item): Vec2 => {
  const q = it.at ? [it.at] : (it.polygon ?? it.points ?? []);
  return [q.reduce((s, v) => s + v[0], 0) / q.length, q.reduce((s, v) => s + v[1], 0) / q.length];
};
const inBed = (it: Item, bed: BedRef) => contains(shapeOf(bed.polygon), centre(it));
const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function needPlant(
  r: PlantResolution,
  typed: string,
  field: 'plant' | 'to' = 'plant',
): { ok: true; s: Species } | Extract<NlPlan, { ok: false }> {
  if (r.status === 'found') return { ok: true, s: r.best.species };
  if (r.status === 'ambiguous')
    return {
      ok: false,
      preview: `“${typed}” fits ${r.candidates.length} plants. Pick one:`,
      choices: r.candidates.map((c) => c.species),
      field,
    };
  return {
    ok: false,
    preview: `“${typed}” isn’t in the plant list.`,
    addName: typed,
    choices: r.candidates.map((c) => c.species),
    field,
  };
}

/** A fresh item id like "bed-2.bergamot-3" (never clashing with ids in the project). */
export function freshId(
  p: Project,
  base: string,
  s: Species,
  extra: Set<string> = new Set(),
): string {
  const tail =
    s.id
      .replace(/^user:/, '')
      .split('-')
      .slice(-1)[0] || 'plant';
  const pid = `${base}.${tail}`.slice(0, 56);
  const used = new Set([
    ...itemsOf(p).map((x) => x.id),
    ...p.planting.beds.map((b) => b.id),
    ...extra,
  ]);
  let n = 1;
  while (used.has(`${pid}-${n}`)) n++;
  return `${pid}-${n}`;
}

/** Turn a parsed command into its exact effect on this project. */
export function planNatural(cmd: NlParse, p: Project, c: PlanCtx): NlPlan {
  const beds = bedRefs(p);
  let bed: BedRef | null = null;
  if (cmd.bed) {
    const b = resolveBed(cmd.bed, beds);
    if (b.status !== 'found')
      return {
        ok: false,
        preview:
          b.status === 'ambiguous'
            ? `“${cmd.bed}” fits more than one bed: ${b.beds.map((x) => x.name).join(', ')}.`
            : beds.length
              ? `No bed called “${cmd.bed}”. Beds: ${beds.map((x) => x.name).join(', ')}.`
              : 'There are no beds yet. Draw a bed first.',
        beds: b.status === 'ambiguous' ? b.beds : beds,
      };
    bed = b.bed;
  }
  const where = bed ? ` in ${bed.name}` : '';

  if (cmd.verb === 'add') {
    const r = needPlant(resolvePlant(cmd.plant, c.species), cmd.plant);
    if (!r.ok) return r;
    if (!bed) {
      if (beds.length === 1) bed = beds[0]!;
      else
        return {
          ok: false,
          preview: beds.length
            ? `Say which bed: add ${r.s.commonName} to ${beds.map((x) => x.name).join(', ')}.`
            : 'There are no beds yet. Draw a bed first.',
          beds,
        };
    }
    const at = freeSpotInBed(p, bed.polygon);
    if (!at) return { ok: false, preview: `No free spot in ${bed.name}.` };
    if (cmd.count === 1)
      return {
        ok: true,
        preview: `Add 1 ${r.s.commonName} to ${bed.name} at a free spot.`,
        label: `Add ${r.s.commonName}`,
        commands: [{ type: 'placePlant', id: freshId(p, bed.id, r.s), speciesId: r.s.id, at }],
      };
    // a small drift: a rounded patch just big enough for the plants at their spacing
    const sp = c.spacing(r.s.id);
    const rad = Math.max(sp, Math.sqrt((cmd.count * sp * sp) / Math.PI));
    const poly: Vec2[] = Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2;
      return [r3(at[0] + Math.cos(a) * rad), r3(at[1] + Math.sin(a) * rad)];
    });
    return {
      ok: true,
      preview: `Add a small drift of ${cmd.count} ${r.s.commonName} to ${bed.name}.`,
      label: `Add ${cmd.count} ${r.s.commonName}`,
      commands: [
        {
          type: 'drawDrift',
          id: freshId(p, bed.id, r.s),
          speciesId: r.s.id,
          polygon: poly,
          count: cmd.count,
        },
      ],
    };
  }

  if (cmd.verb === 'swap') {
    const to = needPlant(resolvePlant(cmd.to ?? '', c.species), cmd.to ?? '', 'to');
    if (!to.ok) return to;
    if (!cmd.plant) {
      const items = itemsOf(p).filter((x) => c.selected.includes(x.id));
      if (!items.length)
        return { ok: false, preview: `Select plants first, then swap to ${to.s.commonName}.` };
      return {
        ok: true,
        preview: `Swap the ${plural(items.length, 'selected planting')} to ${to.s.commonName}.`,
        label: `Swap to ${to.s.commonName}`,
        commands: [{ type: 'swapSpecies', to: to.s.id, ids: items.map((x) => x.id) }],
      };
    }
    const from = needPlant(resolvePlant(cmd.plant, c.species), cmd.plant);
    if (!from.ok) return from;
    if (from.s.id === to.s.id) return { ok: false, preview: 'That’s the same plant.' };
    const items = itemsOf(p).filter((x) => x.speciesId === from.s.id && (!bed || inBed(x, bed)));
    if (!items.length) return { ok: false, preview: `No ${from.s.commonName}${where} to swap.` };
    return {
      ok: true,
      preview: `Swap ${plural(items.length, 'planting')} of ${from.s.commonName}${where} for ${to.s.commonName}.`,
      label: `Swap ${from.s.commonName} for ${to.s.commonName}`,
      commands: [{ type: 'swapSpecies', to: to.s.id, ids: items.map((x) => x.id) }],
    };
  }

  const r = needPlant(resolvePlant(cmd.plant, c.species), cmd.plant);
  if (!r.ok) return r;
  const items = itemsOf(p).filter((x) => x.speciesId === r.s.id && (!bed || inBed(x, bed)));
  if (!items.length)
    return { ok: false, preview: `No ${r.s.commonName}${where} in this garden yet.` };
  if (cmd.verb === 'select')
    return {
      ok: true,
      preview: `Select ${plural(items.length, 'planting')} of ${r.s.commonName}${where}.`,
      label: `Select ${r.s.commonName}`,
      commands: [],
      select: items.map((x) => x.id),
    };
  return {
    ok: true,
    preview: `Remove ${plural(items.length, 'planting')} of ${r.s.commonName}${where}.`,
    label: `Remove ${r.s.commonName}`,
    commands: items.map((x) => ({ type: 'removeItem', id: x.id }) as Command),
  };
}

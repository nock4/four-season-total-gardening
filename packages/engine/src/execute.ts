/**
 * Command executor. apply(command) -> new project + validation report + inverse commands.
 * The input project is never mutated.
 */
import {
  Backdrop,
  Bed,
  COLLECTIONS,
  Command as CommandSchema,
  Drift,
  Lawn,
  MatrixFill,
  PlacedObject,
  Plant,
  Scatter,
  Site,
  Woody,
  check,
  type Collection,
  type Command,
  type Project,
  type ValidationReport,
  type Vec2,
} from '@fstg/schemas';
import type { TSchema } from '@sinclair/typebox';
import { area, bbox, contains, isSimple, shapeOf } from './geom';
import { validate, conditionsAt, fitIssues } from './check';
import { createRng, hashString, roundHalfEven } from './rng';
import { withUserPlants, type EngineContext } from './traits';
import { planStyle, starterOptions, styleFromStarter } from './style';

export interface CommandResult {
  ok: boolean;
  error?: string;
  project: Project;
  report: ValidationReport;
  inverse: Command[];
  result?: unknown;
}

type AnyItem = { id: string } & Record<string, unknown>;

/** The schema each addItem collection checks its item against. */
const ADD_SCHEMA: Record<string, TSchema> = {
  'planting.beds': Bed,
  'planting.drifts': Drift,
  'planting.matrix': MatrixFill,
  'planting.scatter': Scatter,
  'planting.plants': Plant,
  'planting.woody': Woody,
  'planting.lawn': Lawn,
  objects: PlacedObject,
};
/** Which collections each updateItem field applies to. */
const UPDATABLE: Record<'label' | 'count' | 'density' | 'rotation', readonly Collection[]> = {
  label: ['planting.beds', 'planting.drifts', 'planting.matrix', 'planting.rainGardens', 'objects'],
  count: ['planting.drifts'],
  density: ['planting.matrix'],
  rotation: ['objects'],
};
/** Collections whose items have an outline reshapeItem can replace. */
const RESHAPEABLE = new Set<Collection>([
  'planting.beds',
  'planting.drifts',
  'planting.matrix',
  'planting.lawn',
  'planting.rainGardens',
]);

function getList(p: Project, c: Collection): AnyItem[] {
  if (c === 'objects') return p.objects as AnyItem[];
  if (c === 'notes') return p.notes as AnyItem[];
  const key = c.slice('planting.'.length) as keyof Project['planting'];
  return p.planting[key] as AnyItem[];
}

export function findItem(
  p: Project,
  id: string,
): { collection: Collection; index: number; item: AnyItem } | null {
  for (const c of COLLECTIONS) {
    const list = getList(p, c);
    const index = list.findIndex((x) => x.id === id);
    if (index >= 0) return { collection: c, index, item: list[index]! };
  }
  return null;
}

function mapGeometry(item: AnyItem, f: (v: Vec2) => Vec2): AnyItem {
  const out: AnyItem = { ...item };
  if (Array.isArray(item.polygon)) out.polygon = (item.polygon as Vec2[]).map(f);
  if (Array.isArray(item.line)) out.line = (item.line as Vec2[]).map(f);
  if (Array.isArray(item.points)) out.points = (item.points as Vec2[]).map(f);
  if (Array.isArray(item.at)) out.at = f(item.at as Vec2);
  return out;
}

function anchor(item: AnyItem): Vec2 | null {
  for (const k of ['at', 'polygon', 'line', 'points'] as const) {
    const v = item[k];
    if (k === 'at' && Array.isArray(v)) return v as Vec2;
    if (Array.isArray(v) && v.length) return (v as Vec2[])[0]!;
  }
  return null;
}

function centre(item: AnyItem): Vec2 | null {
  const pts: Vec2[] = [];
  for (const k of ['polygon', 'line', 'points'] as const)
    if (Array.isArray(item[k])) pts.push(...(item[k] as Vec2[]));
  if (Array.isArray(item.at)) pts.push(item.at as Vec2);
  if (!pts.length) return null;
  const [x0, y0, x1, y1] = bbox(pts);
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

function scatterPoints(
  p: Project,
  ctx: EngineContext,
  id: string,
  speciesId: string,
  within: Vec2[],
  count: number,
  minDistance: number | undefined,
): Vec2[] {
  const shape = shapeOf(within);
  const [x0, y0, x1, y1] = bbox(within);
  const rng = createRng((p.seed ^ hashString(id)) >>> 0);
  const md = minDistance ?? ctx.species[speciesId]?.spacing ?? 0.3;
  const pts: Vec2[] = [];
  for (let tries = 0; pts.length < count && tries < count * 300; tries++) {
    const q: Vec2 = [
      Math.round(rng.range(x0, x1) * 1000) / 1000,
      Math.round(rng.range(y0, y1) * 1000) / 1000,
    ];
    if (!contains(shape, q)) continue;
    if (pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < md)) continue;
    pts.push(q);
  }
  return pts;
}

function fail(p: Project, ctx: EngineContext, error: string): CommandResult {
  return { ok: false, error, project: p, report: validate(p, ctx), inverse: [] };
}

/** Apply one command. Returns a new project, a validation report and the inverse commands. */
export function execute(project: Project, cmd: Command, packCtx: EngineContext): CommandResult {
  const ctx = withUserPlants(packCtx, project);
  const errs = check(CommandSchema, cmd);
  if (errs.length)
    return fail(project, ctx, `invalid command: ${errs[0]!.path} ${errs[0]!.message}`);
  const p: Project = structuredClone(project);
  const exists = (id: string) => findItem(p, id) !== null;
  const needSpecies = (id: string) => (ctx.species[id] ? null : `unknown species id "${id}"`);
  const push = (c: Collection, item: AnyItem): Command[] => {
    getList(p, c).push(item);
    return [{ type: 'removeItem', id: item.id }];
  };
  let inverse: Command[] = [];
  let result: unknown;

  switch (cmd.type) {
    case 'addBed':
      if (exists(cmd.bed.id)) return fail(project, ctx, `id "${cmd.bed.id}" already used`);
      inverse = push('planting.beds', cmd.bed as AnyItem);
      break;
    case 'addLawn':
      if (exists(cmd.lawn.id)) return fail(project, ctx, `id "${cmd.lawn.id}" already used`);
      inverse = push('planting.lawn', cmd.lawn as AnyItem);
      break;
    case 'drawDrift': {
      if (exists(cmd.id)) return fail(project, ctx, `id "${cmd.id}" already used`);
      const bad = needSpecies(cmd.speciesId);
      if (bad) return fail(project, ctx, bad);
      const s = ctx.species[cmd.speciesId]!;
      const count =
        cmd.count ??
        Math.max(1, roundHalfEven(area(shapeOf(cmd.polygon)) / (s.spacing * s.spacing)));
      const drift: AnyItem = { id: cmd.id, speciesId: cmd.speciesId, polygon: cmd.polygon, count };
      if (cmd.label) drift.label = cmd.label;
      inverse = push('planting.drifts', drift);
      break;
    }
    case 'fillMatrix': {
      if (exists(cmd.fill.id)) return fail(project, ctx, `id "${cmd.fill.id}" already used`);
      const bad = needSpecies(cmd.fill.speciesId);
      if (bad) return fail(project, ctx, bad);
      inverse = push('planting.matrix', cmd.fill as AnyItem);
      break;
    }
    case 'scatter': {
      if (exists(cmd.id)) return fail(project, ctx, `id "${cmd.id}" already used`);
      const bad = needSpecies(cmd.speciesId);
      if (bad) return fail(project, ctx, bad);
      let points = cmd.points;
      if (!points) {
        if (!cmd.within || !cmd.count)
          return fail(project, ctx, 'scatter needs points, or within + count');
        points = scatterPoints(
          p,
          ctx,
          cmd.id,
          cmd.speciesId,
          cmd.within,
          cmd.count,
          cmd.minDistance,
        );
      }
      inverse = push('planting.scatter', { id: cmd.id, speciesId: cmd.speciesId, points });
      result = { placed: points.length };
      break;
    }
    case 'placePlant': {
      if (exists(cmd.id)) return fail(project, ctx, `id "${cmd.id}" already used`);
      const bad = needSpecies(cmd.speciesId);
      if (bad) return fail(project, ctx, bad);
      const unit = ctx.species[cmd.speciesId]!.unit;
      if (unit === 'shrub' || unit === 'tree') {
        const w: AnyItem = { id: cmd.id, speciesId: cmd.speciesId, at: cmd.at };
        if (cmd.crownDiameter !== undefined) w.crownDiameter = cmd.crownDiameter;
        inverse = push('planting.woody', w);
      } else
        inverse = push('planting.plants', { id: cmd.id, speciesId: cmd.speciesId, at: cmd.at });
      break;
    }
    case 'placeObject':
      if (exists(cmd.object.id)) return fail(project, ctx, `id "${cmd.object.id}" already used`);
      inverse = push('objects', cmd.object as AnyItem);
      break;
    case 'addNote':
      if (exists(cmd.note.id)) return fail(project, ctx, `id "${cmd.note.id}" already used`);
      inverse = push('notes', cmd.note as AnyItem);
      break;
    case 'addUserPlant': {
      const list = (p.userPlants ??= []);
      if (list.some((u) => u.id === cmd.plant.id) || packCtx.species[cmd.plant.id])
        return fail(project, ctx, `plant id "${cmd.plant.id}" already used`);
      list.splice(Math.min(cmd.index ?? list.length, list.length), 0, structuredClone(cmd.plant));
      inverse = [{ type: 'removeUserPlant', id: cmd.plant.id }];
      break;
    }
    case 'updateUserPlant': {
      const list = p.userPlants ?? [];
      const i = list.findIndex((u) => u.id === cmd.plant.id);
      if (i < 0) return fail(project, ctx, `no plant of yours with id "${cmd.plant.id}"`);
      inverse = [{ type: 'updateUserPlant', plant: list[i]! }];
      list[i] = structuredClone(cmd.plant);
      break;
    }
    case 'removeUserPlant': {
      const list = p.userPlants ?? [];
      const i = list.findIndex((u) => u.id === cmd.id);
      if (i < 0) return fail(project, ctx, `no plant of yours with id "${cmd.id}"`);
      const pl = p.planting;
      const inUse = [...pl.drifts, ...pl.matrix, ...pl.scatter, ...pl.plants, ...pl.woody].some(
        (x) => x.speciesId === cmd.id,
      );
      if (inUse)
        return fail(project, ctx, `${list[i]!.commonName} is still planted: remove those first`);
      inverse = [{ type: 'addUserPlant', plant: list[i]!, index: i }];
      list.splice(i, 1);
      if (!list.length) delete p.userPlants;
      break;
    }
    case 'moveItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      const a = anchor(f.item);
      if (!a) return fail(project, ctx, `item "${cmd.id}" has no position`);
      const by: Vec2 | undefined =
        cmd.by ?? (cmd.to ? [cmd.to[0] - a[0], cmd.to[1] - a[1]] : undefined);
      if (!by) return fail(project, ctx, 'moveItem needs `by` or `to`');
      getList(p, f.collection)[f.index] = mapGeometry(f.item, (v) => [v[0] + by[0], v[1] + by[1]]);
      // exact undo (no float drift): put the original item back
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
      ];
      break;
    }
    case 'rotateItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      const c = centre(f.item);
      if (!c) return fail(project, ctx, `item "${cmd.id}" has no position`);
      const cos = Math.cos(cmd.angle);
      const sin = Math.sin(cmd.angle);
      // y grows south, so counter-clockwise on the plan is a negative mathematical angle
      const rot = (v: Vec2): Vec2 => {
        const dx = v[0] - c[0];
        const dy = v[1] - c[1];
        return [c[0] + dx * cos + dy * sin, c[1] - dx * sin + dy * cos];
      };
      let item = f.item;
      if (f.collection === 'objects')
        item = { ...item, rotation: (item.rotation as number) + cmd.angle };
      else item = mapGeometry(item, rot);
      getList(p, f.collection)[f.index] = item;
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
      ];
      break;
    }
    case 'removeItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      getList(p, f.collection).splice(f.index, 1);
      inverse = [{ type: 'restoreItem', collection: f.collection, index: f.index, item: f.item }];
      break;
    }
    case 'restoreItem': {
      const item = cmd.item as AnyItem;
      if (!item || typeof item.id !== 'string')
        return fail(project, ctx, 'restoreItem needs an item with an id');
      if (exists(item.id)) return fail(project, ctx, `id "${item.id}" already used`);
      const list = getList(p, cmd.collection);
      list.splice(Math.min(cmd.index, list.length), 0, structuredClone(item));
      inverse = [{ type: 'removeItem', id: item.id }];
      break;
    }
    case 'addItem': {
      const schema = ADD_SCHEMA[cmd.collection];
      const e = check(schema, cmd.item);
      if (e.length)
        return fail(project, ctx, `invalid ${cmd.collection} item: ${e[0]!.path} ${e[0]!.message}`);
      const item = structuredClone(cmd.item) as AnyItem;
      if (exists(item.id)) return fail(project, ctx, `id "${item.id}" already used`);
      if (typeof item.speciesId === 'string') {
        const bad = needSpecies(item.speciesId);
        if (bad) return fail(project, ctx, bad);
      }
      inverse = push(cmd.collection, item);
      break;
    }
    case 'reshapeItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      if (!RESHAPEABLE.has(f.collection) || !Array.isArray(f.item.polygon))
        return fail(project, ctx, `item "${cmd.id}" has no outline to reshape`);
      if (!isSimple(cmd.polygon)) return fail(project, ctx, 'the outline crosses itself');
      const a1 = area(shapeOf(cmd.polygon));
      if (!(a1 > 0.01)) return fail(project, ctx, 'that outline is too small');
      const next: AnyItem = { ...f.item, polygon: cmd.polygon.map((v) => [v[0], v[1]] as Vec2) };
      // a drift keeps its planting density: the count scales with its area
      if (f.collection === 'planting.drifts' && typeof f.item.count === 'number') {
        const a0 = area(shapeOf(f.item.polygon as Vec2[]));
        next.count = a0 > 0 ? Math.max(1, roundHalfEven((f.item.count * a1) / a0)) : f.item.count;
      }
      getList(p, f.collection)[f.index] = next;
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
      ];
      break;
    }
    case 'resizeObject': {
      const f = findItem(p, cmd.id);
      if (!f || f.collection !== 'objects') return fail(project, ctx, `no object "${cmd.id}"`);
      const o = f.item as unknown as PlacedObject;
      const t = ctx.objects?.[o.typeId];
      const params: Record<string, number | string> = { ...(o.params ?? {}) };
      const r3 = (v: number) => Math.round(v * 1000) / 1000;
      if (t?.footprint.shape === 'circle') params.diameter = r3(cmd.width);
      else {
        delete params.width;
        params.length = r3(cmd.width);
        params.depth = r3(cmd.depth);
      }
      const next: AnyItem = { ...f.item, params };
      if (cmd.at) next.at = [cmd.at[0], cmd.at[1]];
      getList(p, f.collection)[f.index] = next;
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
      ];
      break;
    }
    case 'updateItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      const set = cmd.set;
      const keys = Object.keys(set) as (keyof typeof set)[];
      if (!keys.length) return fail(project, ctx, 'updateItem needs at least one field in `set`');
      const c = f.collection;
      for (const k of keys)
        if (!UPDATABLE[k].includes(c))
          return fail(project, ctx, `"${k}" can't be set on item "${cmd.id}"`);
      const next: AnyItem = { ...f.item };
      if ('label' in set) {
        const l = set.label?.trim();
        if (l) next.label = l;
        else delete next.label;
      }
      if (set.count !== undefined) next.count = set.count;
      if (set.density !== undefined) next.density = set.density;
      if (set.rotation !== undefined) next.rotation = set.rotation;
      const schema = ADD_SCHEMA[c];
      if (schema) {
        const e = check(schema, next);
        if (e.length)
          return fail(project, ctx, `invalid ${c} item: ${e[0]!.path} ${e[0]!.message}`);
      }
      getList(p, c)[f.index] = next;
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: c, index: f.index, item: f.item },
      ];
      break;
    }
    case 'reorderItem': {
      const f = findItem(p, cmd.id);
      if (!f) return fail(project, ctx, `no item with id "${cmd.id}"`);
      const list = getList(p, f.collection);
      const to = Math.max(0, Math.min(list.length - 1, f.index + cmd.by));
      if (to === f.index) return fail(project, ctx, `item "${cmd.id}" is already at that end`);
      list.splice(f.index, 1);
      list.splice(to, 0, f.item);
      inverse = [
        { type: 'removeItem', id: cmd.id },
        { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
      ];
      break;
    }
    case 'swapSpecies': {
      const bad = needSpecies(cmd.to);
      if (bad) return fail(project, ctx, bad);
      const targets: string[] = [];
      for (const c of COLLECTIONS)
        for (const it of getList(p, c))
          if (
            typeof it.speciesId === 'string' &&
            (cmd.ids ? cmd.ids.includes(it.id) : it.speciesId === cmd.from)
          )
            targets.push(it.id);
      if (!targets.length) return fail(project, ctx, 'swapSpecies matched no items');
      const s = ctx.species[cmd.to]!;
      for (const id of targets) {
        const f = findItem(p, id)!;
        const next: AnyItem = { ...f.item, speciesId: cmd.to };
        if (f.collection === 'planting.drifts' && !cmd.keepCount)
          next.count = Math.max(
            1,
            roundHalfEven(area(shapeOf(next.polygon as Vec2[])) / (s.spacing * s.spacing)),
          );
        getList(p, f.collection)[f.index] = next;
        inverse.unshift(
          { type: 'removeItem', id },
          { type: 'restoreItem', collection: f.collection, index: f.index, item: f.item },
        );
      }
      result = { swapped: targets };
      break;
    }
    case 'setSiteFact': {
      const sub = (Site.properties as Record<string, TSchema>)[cmd.fact]!;
      const old = (p.site as Record<string, unknown>)[cmd.fact];
      if (cmd.value === null || cmd.value === undefined) {
        if (!['rightOfWay', 'roadEdge', 'house'].includes(cmd.fact))
          return fail(project, ctx, `${cmd.fact} cannot be removed`);
        delete (p.site as Record<string, unknown>)[cmd.fact];
      } else {
        const e = check(sub, cmd.value);
        if (e.length)
          return fail(project, ctx, `invalid ${cmd.fact}: ${e[0]!.path} ${e[0]!.message}`);
        (p.site as Record<string, unknown>)[cmd.fact] = structuredClone(cmd.value);
      }
      inverse = [{ type: 'setSiteFact', fact: cmd.fact, value: old === undefined ? null : old }];
      break;
    }
    case 'setBackdrop': {
      const e = check(Backdrop, cmd.backdrop);
      if (e.length) return fail(project, ctx, `invalid backdrop: ${e[0]!.path} ${e[0]!.message}`);
      const old = p.site.backdrop;
      p.site.backdrop = structuredClone(cmd.backdrop);
      inverse = [old ? { type: 'setBackdrop', backdrop: old } : { type: 'removeBackdrop' }];
      break;
    }
    case 'updateBackdrop': {
      const b = p.site.backdrop;
      if (!b) return fail(project, ctx, 'there is no picture under the plan');
      const keys = Object.keys(cmd.set) as (keyof typeof cmd.set)[];
      if (!keys.length) return fail(project, ctx, 'nothing to change');
      const next = { ...b, ...structuredClone(cmd.set) };
      const e = check(Backdrop, next);
      if (e.length) return fail(project, ctx, `invalid backdrop: ${e[0]!.path} ${e[0]!.message}`);
      const back: Record<string, unknown> = {};
      for (const k of keys) back[k] = structuredClone(b[k]);
      p.site.backdrop = next;
      inverse = [{ type: 'updateBackdrop', set: back as typeof cmd.set }];
      break;
    }
    case 'removeBackdrop': {
      const old = p.site.backdrop;
      if (!old) return fail(project, ctx, 'there is no picture under the plan');
      delete p.site.backdrop;
      inverse = [{ type: 'setBackdrop', backdrop: old }];
      break;
    }
    case 'applyStyle': {
      const old = p.styleId ?? null;
      let gen: Command[] = [];
      if (cmd.beds?.length) {
        const style = cmd.styleId ? ctx.styles?.[cmd.styleId] : undefined;
        if (!style) return fail(project, ctx, `unknown style "${cmd.styleId}"`);
        for (const b of cmd.beds)
          if (!p.planting.beds.some((x) => x.id === b)) return fail(project, ctx, `no bed "${b}"`);
        const plan = planStyle(p, ctx, style, cmd.beds, { upkeep: cmd.upkeep, budget: cmd.budget });
        const r = executeAll(p, plan.cmds, ctx);
        if (!r.ok) return fail(project, ctx, `style generation failed: ${r.error}`);
        gen = r.inverse;
        Object.assign(p, r.project);
        result = {
          added: plan.cmds.filter((c) => c.type !== 'removeItem').length,
          notes: plan.notes,
        };
      }
      if (cmd.styleId === null) delete p.styleId;
      else p.styleId = cmd.styleId;
      inverse = [...gen, { type: 'applyStyle', styleId: old }];
      break;
    }
    case 'applyStarter': {
      const old = p.starter ? structuredClone(p.starter) : null;
      let gen: Command[] = [];
      const st = cmd.starterId ? ctx.starters?.[cmd.starterId] : undefined;
      if (cmd.starterId && !st)
        return fail(project, ctx, `unknown starter plan "${cmd.starterId}"`);
      const beds = cmd.beds ?? [];
      if (cmd.plant !== false && beds.length && st) {
        for (const b of beds)
          if (!p.planting.beds.some((x) => x.id === b)) return fail(project, ctx, `no bed "${b}"`);
        // one bed at a time, so a later bed (a rain garden's edge) plants around an
        // earlier one (its basin)
        const style = styleFromStarter(st);
        let added = 0;
        const notes: string[] = [];
        for (const b of beds) {
          const plan = planStyle(
            p,
            ctx,
            style,
            [b],
            starterOptions(p, st, {
              maxHeight: cmd.maxHeight,
              upkeep: cmd.upkeep,
              budget: cmd.budget,
            }),
          );
          const r = executeAll(p, plan.cmds, ctx);
          if (!r.ok) return fail(project, ctx, `starter plan failed: ${r.error}`);
          gen = [...r.inverse, ...gen];
          Object.assign(p, r.project);
          added += plan.cmds.filter((c) => c.type !== 'removeItem').length;
          notes.push(...plan.notes);
        }
        result = { added, notes };
      }
      if (!st) delete p.starter;
      else {
        const cap = cmd.maxHeight ?? st.maxHeight;
        p.starter = {
          id: st.id,
          beds: [...beds],
          ...(cap !== undefined ? { maxHeight: cap } : {}),
        };
      }
      inverse = [
        ...gen,
        old
          ? {
              type: 'applyStarter',
              starterId: old.id,
              beds: old.beds,
              ...(old.maxHeight !== undefined ? { maxHeight: old.maxHeight } : {}),
              plant: false,
            }
          : { type: 'applyStarter', starterId: null, plant: false },
      ];
      break;
    }
    case 'query': {
      const report = validate(project, ctx);
      if (cmd.what === 'totals') result = report.totals;
      else if (cmd.what === 'validate') result = report;
      else if (cmd.what === 'species')
        result = cmd.id ? (ctx.species[cmd.id] ?? null) : Object.keys(ctx.species);
      else if (cmd.what === 'item')
        result = cmd.id ? (findItem(project, cmd.id)?.item ?? null) : null;
      else if (cmd.what === 'fit') {
        const f = cmd.id ? findItem(project, cmd.id) : null;
        const sid = f?.item.speciesId as string | undefined;
        const at = f ? anchor(f.item) : null;
        result =
          sid && at && ctx.species[sid]
            ? fitIssues(ctx.species[sid]!, conditionsAt(project, at), sid, f!.item.id)
            : null;
      }
      return { ok: true, project, report, inverse: [], result };
    }
  }
  return {
    ok: true,
    project: p,
    report: validate(p, ctx),
    inverse,
    ...(result !== undefined ? { result } : {}),
  };
}

/** Apply several commands in order; stops at the first failure. Inverse undoes all of them. */
export function executeAll(project: Project, cmds: Command[], ctx: EngineContext): CommandResult {
  let cur = project;
  let inverse: Command[] = [];
  let last: CommandResult | null = null;
  for (const c of cmds) {
    last = execute(cur, c, ctx);
    if (!last.ok) return { ...last, project, inverse: [] };
    cur = last.project;
    inverse = [...last.inverse, ...inverse];
  }
  return last
    ? { ...last, project: cur, inverse }
    : { ok: true, project, report: validate(project, ctx), inverse: [] };
}

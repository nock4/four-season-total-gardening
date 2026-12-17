/**
 * The new-garden wizard as pure functions: answers -> a site (built with commands) and the
 * planting step (addBed + applyStyle commands) the editor runs as one undoable step.
 */
import type { Command, Moisture, Project, SoilTexture, Starter, Style, Vec2 } from '@fstg/schemas';
import {
  area,
  difference,
  executeAll,
  intersection,
  outerRings,
  shapeOf,
  union,
  type EngineContext,
  type Level,
} from '@fstg/engine';
import { newProject, rectPoly } from './projectFile';
import { LIGHT_DEFAULT_HOURS } from './plants';

export type SunAnswer = 'full' | 'part' | 'shade';
export type SoilAnswer = 'sandy' | 'loam' | 'clay' | 'wet';
export type LookAnswer = 'flowing' | 'tidy' | 'woodland' | 'edible' | 'rain';
export type WhereAnswer = 'front' | 'back' | 'both';
/** What to do with yard that is not a bed, paving or house. */
export type RestAnswer = 'meadow' | 'lawn' | 'leave';

export interface WizardAnswers {
  name: string;
  /** Lot width along the street and depth front to back, metres. */
  lotWidth: number;
  lotDepth: number;
  /** House footprint, metres. */
  houseWidth: number;
  houseDepth: number;
  /** Distance from the street-side lot line to the front of the house. */
  setback: number;
  driveway: boolean;
  where: WhereAnswer;
  sun: SunAnswer;
  soil: SoilAnswer;
  look: LookAnswer;
  upkeep: Level;
  budget: Level;
  /** The rest of the yard; when unset, a meadow for the flowing and rain looks, else lawn. */
  rest?: RestAnswer;
  /** Near a salted road or sidewalk: plans weight salt tolerance. */
  roadSalt?: boolean;
  seed?: number;
}

/**
 * Default for the rest of the yard: planted for the flowing and rain looks, and for a
 * woodland look where lawn struggles anyway (shade or ground that stays wet); else lawn.
 * 'meadow' means "plant it in the chosen style" (meadow, woodland or rain garden).
 */
export const restDefault = (
  a: Pick<WizardAnswers, 'look' | 'rest'> & Partial<Pick<WizardAnswers, 'sun' | 'soil'>>,
): RestAnswer =>
  a.rest ??
  (a.look === 'flowing' ||
  a.look === 'rain' ||
  (a.look === 'woodland' && (a.sun === 'shade' || a.soil === 'wet'))
    ? 'meadow'
    : 'lawn');

/** What planting the rest of the yard is called for a look. */
export function restPlanting(look: LookAnswer): { id: string; label: string; title: string } {
  if (look === 'woodland')
    return { id: 'back-woodland', label: 'Back woodland', title: 'Back yard woodland' };
  if (look === 'rain')
    return { id: 'back-rain', label: 'Back rain garden', title: 'Back yard rain garden' };
  return { id: 'back-meadow', label: 'Back meadow', title: 'Back yard meadow' };
}

export const DEFAULT_ANSWERS: WizardAnswers = {
  name: '',
  lotWidth: 15.24, // 50 ft
  lotDepth: 36.576, // 120 ft
  houseWidth: 10.4, // 34 ft
  houseDepth: 8.5, // 28 ft
  setback: 7.6, // 25 ft
  driveway: true,
  where: 'both',
  sun: 'full',
  soil: 'loam',
  look: 'flowing',
  upkeep: 'medium',
  budget: 'medium',
};

export const SOIL_FACTS: Record<
  SoilAnswer,
  { texture: SoilTexture; moisture: Moisture; drainage: 'well' | 'moderate' | 'poor' }
> = {
  sandy: { texture: 'sand', moisture: 'dry', drainage: 'well' },
  loam: { texture: 'loam', moisture: 'medium', drainage: 'moderate' },
  clay: { texture: 'clay', moisture: 'medium', drainage: 'poor' },
  wet: { texture: 'clay', moisture: 'wet', drainage: 'poor' },
};

export const LOOK_STYLE: Record<LookAnswer, string> = {
  flowing: 'oudolf-meadow',
  tidy: 'tidy-neighbour',
  woodland: 'woodland-edge',
  edible: 'edible-bird',
  rain: 'rain-wet-prairie',
};

/** How well a style suits the answers: 2 = suits, 1 = workable, 0 = poor. */
export function styleSuit(style: Style, a: WizardAnswers): 0 | 1 | 2 {
  const light = style.eligible.light.includes(a.sun);
  const wet = style.eligible.moisture.includes(SOIL_FACTS[a.soil].moisture);
  return light && wet ? 2 : light || wet ? 1 : 0;
}

/** Styles in the order to offer them: the one matching the look first, then by suitability. */
export function rankStyles(styles: readonly Style[], a: WizardAnswers): Style[] {
  const want = LOOK_STYLE[a.look];
  return [...styles].sort(
    (x, y) =>
      Number(y.id === want) * 3 + styleSuit(y, a) - (Number(x.id === want) * 3 + styleSuit(x, a)),
  );
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** House, paving and conditions. Street is along the south edge (y = lot depth). */
export function siteCommands(a: WizardAnswers): Command[] {
  const W = a.lotWidth;
  const D = a.lotDepth;
  const hw = clampN(a.houseWidth, 3, W - 2);
  const hd = clampN(a.houseDepth, 3, D * 0.6);
  const front = clampN(a.setback, 2, D - hd - 2); // house front, measured from the street
  const hy = D - front - hd;
  const hx = clampN((W - hw) / 2 - (a.driveway ? 1.2 : 0), 1, W - hw - 1);
  const doorX = Math.round((hx + hw / 2) * 100) / 100;
  const facts = SOIL_FACTS[a.soil];
  const hardscape: { id: string; kind: 'drive' | 'walk'; polygon: Vec2[] }[] = [
    { id: 'front-walk', kind: 'walk', polygon: rectPoly(doorX - 0.6, hy + hd, 1.2, front) },
  ];
  if (a.driveway) {
    const dx = Math.min(W - 3.6, hx + hw + 0.6);
    hardscape.push({
      id: 'drive',
      kind: 'drive',
      polygon: rectPoly(dx, hy + hd * 0.4, 3.2, D - hy - hd * 0.4),
    });
  }
  return [
    {
      type: 'setSiteFact',
      fact: 'house',
      value: {
        footprint: rectPoly(hx, hy, hw, hd),
        doors: [{ id: 'front-door', at: [doorX, hy + hd], width: 0.9 }],
        windows: [],
      },
    },
    { type: 'setSiteFact', fact: 'hardscape', value: hardscape },
    {
      type: 'setSiteFact',
      fact: 'defaults',
      value: {
        sunHours: LIGHT_DEFAULT_HOURS[a.sun],
        texture: facts.texture,
        drainage: facts.drainage,
        moisture: facts.moisture,
        ...(a.roadSalt ? { roadSalt: true } : {}),
      },
    },
  ];
}

/** Bed outlines that fit around the house, walk and drive. Bigger budget, deeper beds. */
export function bedCommands(p: Project, a: WizardAnswers): Command[] {
  const lot = p.site.lot;
  const W = Math.max(...lot.map((v) => v[0]));
  const D = Math.max(...lot.map((v) => v[1]));
  const h = p.site.house!.footprint;
  const hx0 = Math.min(...h.map((v) => v[0]));
  const hx1 = Math.max(...h.map((v) => v[0]));
  const hy0 = Math.min(...h.map((v) => v[1]));
  const hy1 = Math.max(...h.map((v) => v[1]));
  const walk = p.site.hardscape.find((x) => x.kind === 'walk');
  const drive = p.site.hardscape.find((x) => x.kind === 'drive');
  const wx0 = walk ? Math.min(...walk.polygon.map((v) => v[0])) : (hx0 + hx1) / 2;
  const wx1 = walk ? Math.max(...walk.polygon.map((v) => v[0])) : (hx0 + hx1) / 2;
  const dx0 = drive ? Math.min(...drive.polygon.map((v) => v[0])) : W;
  const depth = a.budget === 'low' ? 2.7 : a.budget === 'high' ? 4.5 : 3.6; // 9, 15, 12 ft
  const g = 0.3; // gap to paving and the lot line
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] =>
    rectPoly(r2(x0), r2(y0), r2(x1 - x0), r2(y1 - y0));
  const beds: { id: string; label: string; polygon: Vec2[] }[] = [];
  const add = (id: string, label: string, x0: number, y0: number, x1: number, y1: number) => {
    if (x1 - x0 >= 1.5 && y1 - y0 >= 1.5) beds.push({ id, label, polygon: rect(x0, y0, x1, y1) });
  };
  if (a.where !== 'back') {
    const fy0 = hy1 + g;
    const fy1 = Math.min(D - g, fy0 + depth);
    add('front-left', 'Front bed (left)', Math.max(g, hx0 - 1.5), fy0, wx0 - g, fy1);
    add('front-right', 'Front bed (right)', wx1 + g, fy0, Math.min(dx0 - g, hx1 + 1.5), fy1);
    if (a.budget !== 'low')
      add('street', 'Street meadow', g, Math.max(fy1 + 1.5, D - depth - g), wx0 - g, D - g);
  }
  if (a.where !== 'front') {
    const by1 = Math.min(hy0 - 1.5, g + depth);
    add('back-border', 'Back border', g, g, W - g, by1);
    if (a.budget === 'high' && restDefault(a) !== 'meadow')
      add('side-border', 'Side border', g, by1 + 1.5, g + Math.min(depth, 3), hy0 - g);
    // turn the open back yard into meadow, with a 4 ft mown strip along the back border
    // and 5 ft kept clear behind the house
    if (restDefault(a) === 'meadow') {
      const rp = restPlanting(a.look);
      add(rp.id, rp.label, g, by1 + 1.2, W - g, hy0 - 1.5);
    }
  }
  return beds.map((b) => ({ type: 'addBed', bed: b }));
}

/** A new project with the wizard's site already set (no planting yet). */
export function wizardSite(a: WizardAnswers, ctx: EngineContext, id?: string): Project {
  const base = newProject({
    name: a.name || 'My garden',
    width: a.lotWidth,
    depth: a.lotDepth,
    seed: a.seed ?? 1,
    ...(id ? { id } : {}),
  });
  const r = executeAll(base, siteCommands(a), ctx);
  if (!r.ok) throw new Error(`wizard site failed: ${r.error}`);
  return r.project;
}

/** The planting step: beds + applyStyle over them. */
export function wizardPlanting(p: Project, a: WizardAnswers, styleId: string): Command[] {
  const beds = bedCommands(p, a);
  const polys = beds.map((c) => (c as Extract<Command, { type: 'addBed' }>).bed);
  const ids = polys.map((b) => b.id);
  const lawn =
    restDefault(a) === 'leave'
      ? []
      : lawnCommands(
          p,
          polys.map((b) => b.polygon),
        );
  return [
    ...beds,
    ...lawn,
    { type: 'applyStyle', styleId, beds: ids, upkeep: a.upkeep, budget: a.budget },
  ];
}

/** The planting step from a starter plan: the same beds and lawn, then applyStarter. */
export function wizardStarterPlanting(p: Project, a: WizardAnswers, starterId: string): Command[] {
  const cmds = wizardPlanting(p, a, 'unused');
  const last = cmds.pop() as Extract<Command, { type: 'applyStyle' }>;
  return [
    ...cmds,
    { type: 'applyStarter', starterId, beds: last.beds ?? [], upkeep: a.upkeep, budget: a.budget },
  ];
}

/** Starter plans in the order to offer them: the ones suiting the sun and soil first. */
export function rankStarters(starters: readonly Starter[], a: WizardAnswers): Starter[] {
  const suit = (s: Starter) =>
    Number(s.suits.light.includes(a.sun)) * 2 +
    Number(s.suits.moisture.includes(SOIL_FACTS[a.soil].moisture)) +
    Number(!!a.roadSalt && !!s.salt) * 2;
  return [...starters].sort((x, y) => suit(y) - suit(x) || x.id.localeCompare(y.id));
}

/** Yard left over once house, paving and the given beds are placed (square metres). */
export function openYardArea(p: Project, a: WizardAnswers): number {
  const beds = bedCommands(p, { ...a, rest: 'leave' }).map(
    (c) => (c as Extract<Command, { type: 'addBed' }>).bed.polygon,
  );
  return area(leftover(p, beds));
}

function leftover(p: Project, beds: Vec2[][]): ReturnType<typeof shapeOf> {
  const taken = union([
    shapeOf(p.site.house?.footprint),
    ...p.site.hardscape.map((h) => shapeOf(h.polygon)),
    ...beds.map((b) => shapeOf(b)),
  ]);
  return difference(shapeOf(p.site.lot), taken);
}

/**
 * Lawn over whatever the beds leave, cut into hole-free pieces at the house's front and
 * back walls so a lawn never covers the house.
 */
export function lawnCommands(p: Project, beds: Vec2[][]): Command[] {
  const rest = leftover(p, beds);
  const h = p.site.house?.footprint;
  const lot = p.site.lot;
  const xs = lot.map((v) => v[0]);
  const ys = lot.map((v) => v[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // cut at the house walls and at every bed's top and bottom edge, so no lawn piece wraps
  // around a bed (a ring with a hole would lose the hole and cover the bed)
  const cuts = [
    ...(h ? [Math.min(...h.map((v) => v[1])), Math.max(...h.map((v) => v[1]))] : []),
    ...beds.flatMap((b) => [Math.min(...b.map((v) => v[1])), Math.max(...b.map((v) => v[1]))]),
  ].filter((y) => y > y0 + 1e-6 && y < y1 - 1e-6);
  const bands = [...new Set([y0, ...cuts, y1])].sort((a, b) => a - b);
  const out: Command[] = [];
  const r2 = (v: number) => Math.round(v * 1000) / 1000;
  for (let i = 0; i + 1 < bands.length; i++) {
    const band = shapeOf(rectPoly(x0, bands[i]!, x1 - x0, bands[i + 1]! - bands[i]!));
    for (const ring of outerRings(intersection(rest, band))) {
      if (area(shapeOf(ring)) < 2) continue; // slivers stay as they are
      out.push({
        type: 'addLawn',
        lawn: { id: `lawn-${out.length + 1}`, polygon: ring.map((q) => [r2(q[0]), r2(q[1])]) },
      });
    }
  }
  return out;
}

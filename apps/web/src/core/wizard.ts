/**
 * The new-garden wizard as pure functions: answers -> a site (built with commands) and the
 * planting step (addBed + applyStyle commands) the editor runs as one undoable step.
 */
import type { Command, Moisture, Project, SoilTexture, Style, Vec2 } from '@fstg/schemas';
import { executeAll, type EngineContext, type Level } from '@fstg/engine';
import { newProject, rectPoly } from './projectFile';
import { LIGHT_DEFAULT_HOURS } from './plants';

export type SunAnswer = 'full' | 'part' | 'shade';
export type SoilAnswer = 'sandy' | 'loam' | 'clay' | 'wet';
export type LookAnswer = 'flowing' | 'tidy' | 'woodland' | 'edible' | 'rain';
export type WhereAnswer = 'front' | 'back' | 'both';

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
  seed?: number;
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
  const depth = a.budget === 'low' ? 2.1 : a.budget === 'high' ? 3.6 : 2.7;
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
    if (a.budget === 'high')
      add('side-border', 'Side border', g, by1 + 1.5, g + Math.min(depth, 3), hy0 - g);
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
  const ids = beds.map((c) => (c as Extract<Command, { type: 'addBed' }>).bed.id);
  return [...beds, { type: 'applyStyle', styleId, beds: ids, upkeep: a.upkeep, budget: a.budget }];
}

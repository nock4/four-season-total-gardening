/**
 * Starter plans: a ready-made design opened on its own made-up spot, or fitted to a bed the
 * gardener drew. Both go through commands: the site is built with setSiteFact/addBed/addLawn
 * and the planting is one `applyStarter` command (validated, undoable, same as an AI reply).
 */
import type { Command, Project, Species, Starter, Totals, Vec2 } from '@fstg/schemas';
import {
  executeAll,
  findItem,
  starterOptions,
  starterFits,
  allowedBy,
  type EngineContext,
} from '@fstg/engine';
import { newProject, rectPoly } from './projectFile';
import { lawnCommands } from './wizard';

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (x: number, y: number): Vec2 => [r3(x), r3(y)];

/** An ellipse outline centred on (cx, cy). */
function ellipse(cx: number, cy: number, rx: number, ry: number, n = 28): Vec2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return pt(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  });
}

/** A soft kidney-shaped border inside a w x d box at (x, y). */
function kidney(x: number, y: number, w: number, d: number, n = 32): Vec2[] {
  const cx = x + w / 2;
  const cy = y + d / 2;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    // pull the back (north) edge in a little in the middle, so it reads as a curved border
    const dent = Math.sin(a) < 0 ? 1 - 0.16 * Math.exp(-2 * (a - 1.5 * Math.PI) ** 2) : 1;
    const rx = (w / 2) * (0.96 + 0.04 * Math.cos(3 * a));
    const ry = (d / 2) * dent;
    // squared-off ellipse (superellipse) so the bed uses most of its box
    const c = Math.cos(a);
    const s = Math.sin(a);
    const e = 2.6;
    const k = Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(s), e), -1 / e);
    return pt(cx + rx * c * k, cy + ry * s * k);
  });
}

/**
 * A ring around an inner ellipse, cut at the top by a thin slot so it is one simple polygon
 * (the edge bed of a rain garden).
 */
function ringPoly(cx: number, cy: number, rx: number, ry: number, ix: number, iy: number): Vec2[] {
  const n = 30;
  const gap = 0.012;
  const a0 = -Math.PI / 2 + gap;
  const a1 = (3 * Math.PI) / 2 - gap;
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push(pt(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  for (let i = n; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push(pt(cx + ix * Math.cos(a), cy + iy * Math.sin(a)));
  }
  return out;
}

export interface StarterSize {
  /** Bed width and depth in metres; defaults to the plan's own size. */
  width?: number;
  depth?: number;
  /**
   * Curb strips: leave 2 ft step-out gaps (gravel or stepping stones) across the strip
   * every 8-10 ft, so people can get out of parked cars without trampling plants.
   * Defaults to on.
   */
  carGaps?: boolean;
}

/** Width of a step-out gap across a curb strip (2 ft). */
export const CAR_GAP = 0.6096;

/** Step-out spacing along a curb strip: 9 ft, inside the 8-10 ft a car door needs. */
export const CAR_GAP_STEP = 2.7432;

/**
 * Where the step-out gaps go along a strip w metres long: one every 9 ft, centred, with at
 * least 4 ft of planting at each end (a 30 ft strip gets 3, at 6, 15 and 24 ft).
 */
export function carGapCentres(w: number): number[] {
  const end = 1.2192;
  if (w < 2 * end) return [];
  const n = Math.floor((w - 2 * end) / CAR_GAP_STEP + 1e-9) + 1;
  const x0 = (w - (n - 1) * CAR_GAP_STEP) / 2;
  return Array.from({ length: n }, (_, i) => r3(x0 + i * CAR_GAP_STEP));
}

export interface StarterOpen {
  /** The made-up site with its beds and lawn (no planting yet). */
  site: Project;
  /** The one planting step: applyStarter on the plan's beds. */
  planting: Command[];
  bedIds: string[];
}

/** Clamp a bed size to something the plan can fill (1 m to 60 m a side). */
export function clampSize(st: Starter, size: StarterSize = {}): { w: number; d: number } {
  const c = (v: number | undefined, dflt: number) =>
    r3(Math.max(1, Math.min(60, v && v > 0 ? v : dflt)));
  return { w: c(size.width, st.bed.width), d: c(size.depth, st.bed.depth) };
}

/**
 * Site commands for a starter opened on its own: a made-up lot around the bed, with the
 * house, walk, street, trees or basin the plan is meant for. Street is to the south.
 */
export function starterSiteCommands(
  st: Starter,
  size: StarterSize = {},
): { lot: { w: number; d: number }; cmds: Command[]; bedIds: string[] } {
  const { w, d } = clampSize(st, size);
  const s = st.site;
  const defaults: Record<string, unknown> = {
    sunHours: s.sunHours,
    texture: s.texture,
    drainage: s.drainage,
    moisture: s.moisture,
  };
  if (s.roadSalt) defaults.roadSalt = true;
  const cmds: Command[] = [];
  const bedIds: string[] = [];
  const bed = (id: string, polygon: Vec2[], label: string) => {
    bedIds.push(id);
    cmds.push({ type: 'addBed', bed: { id, polygon, label } });
  };
  let W: number;
  let D: number;
  const m = 2.5;
  switch (st.bed.shape) {
    case 'strip': {
      if (st.salt) {
        // curb strip: front lawn, sidewalk, the strip, then the street
        W = r3(w + 0.6);
        const y0 = 6 + 1.5;
        const curb = r3(y0 + d);
        D = r3(curb + 3);
        cmds.push({
          type: 'setSiteFact',
          fact: 'hardscape',
          value: [
            { id: 'sidewalk', kind: 'walk', polygon: rectPoly(0, 6, W, 1.5) },
            { id: 'street', kind: 'street', polygon: rectPoly(0, curb, W, 3) },
          ],
        });
        cmds.push({ type: 'setSiteFact', fact: 'roadEdge', value: [pt(0, curb), pt(W, curb)] });
        bed('strip', rectPoly(0.3, r3(y0 + 0.1), w, r3(d - 0.2)), st.bed.label);
        if (size.carGaps !== false)
          carGapCentres(w).forEach((x, i) =>
            cmds.push({
              type: 'placeObject',
              object: {
                id: `step-out-${i + 1}`,
                typeId: 'gravel-path',
                at: pt(0.3 + x, y0 + d / 2),
                rotation: Math.PI / 2,
                params: { length: r3(d + 0.1), depth: CAR_GAP },
                label: 'Step-out gap',
              },
            }),
          );
      } else if (st.maxHeight !== undefined || st.layout.fractions.woody > 0) {
        // foundation bed along the house wall
        W = w + 2 * m;
        D = 7 + 0.3 + d + 4;
        cmds.push({
          type: 'setSiteFact',
          fact: 'house',
          value: {
            footprint: rectPoly(1, 1, W - 2, 6),
            doors: [],
            windows: [
              { id: 'w1', at: pt(m + w * 0.25, 7), width: 1.2, sill: 0.9 },
              { id: 'w2', at: pt(m + w * 0.75, 7), width: 1.2, sill: 0.9 },
            ],
          },
        });
        bed('foundation', rectPoly(m, 7.3, w, d), st.bed.label);
      } else {
        // shady side yard under two old trees
        W = w + 2 * m;
        D = d + 2 * m + 3;
        cmds.push({
          type: 'setSiteFact',
          fact: 'existingTrees',
          value: [
            { id: 'oak', at: pt(m + w * 0.25, m + 1), crownDiameter: 11, height: 18 },
            { id: 'maple', at: pt(m + w * 0.8, m + 0.6), crownDiameter: 10, height: 16 },
          ],
        });
        bed('shade', rectPoly(m, m + 2.2, w, d), st.bed.label);
      }
      break;
    }
    case 'basin': {
      W = w + 2 * m;
      D = d + 2 * m + 2;
      const cx = W / 2;
      const cy = m + d / 2;
      const ix = (w / 2) * 0.55;
      const iy = (d / 2) * 0.5;
      cmds.push({
        type: 'setSiteFact',
        fact: 'moisture',
        value: [{ id: 'basin-wet', polygon: ellipse(cx, cy, ix, iy), moisture: 'wet' }],
      });
      bed('basin', ellipse(cx, cy, ix, iy), `${st.bed.label} basin`);
      bed('rim', ringPoly(cx, cy, w / 2, d / 2, ix + 0.02, iy + 0.02), `${st.bed.label} edge`);
      break;
    }
    case 'kidney': {
      // front border between the house and the street
      W = w + 2 * m;
      D = 6 + 1.5 + d + 3;
      cmds.push({
        type: 'setSiteFact',
        fact: 'house',
        value: {
          footprint: rectPoly(m, 0.5, Math.min(w, 12), 5.5),
          doors: [{ id: 'door', at: pt(m + Math.min(w, 12) / 2, 6), width: 0.9 }],
          windows: [],
        },
      });
      cmds.push({
        type: 'setSiteFact',
        fact: 'hardscape',
        value: [{ id: 'walk', kind: 'walk', polygon: rectPoly(r3(m + w + 0.6), 6, 1.2, D - 6) }],
      });
      bed('border', kidney(m, 7.5, w, d), st.bed.label);
      break;
    }
    default: {
      W = Math.max(w + 2 * m, 8);
      D = Math.max(d + 2 * m, 6);
      bed('patch', rectPoly(r3((W - w) / 2), r3((D - d) / 2), w, d), st.bed.label);
    }
  }
  cmds.unshift({ type: 'setSiteFact', fact: 'defaults', value: defaults });
  return { lot: { w: r3(W), d: r3(D) }, cmds, bedIds };
}

/** A new project showing a starter plan on its own made-up spot. */
export function openStarter(
  st: Starter,
  ctx: EngineContext,
  size: StarterSize = {},
  o: { id?: string; seed?: number; name?: string } = {},
): StarterOpen {
  const { lot, cmds, bedIds } = starterSiteCommands(st, size);
  const base = newProject({
    name: o.name ?? st.name,
    width: lot.w,
    depth: lot.d,
    seed: o.seed ?? 1,
    ...(o.id ? { id: o.id } : {}),
  });
  const r = executeAll(base, cmds, ctx);
  if (!r.ok) throw new Error(`starter site failed: ${r.error}`);
  const beds = r.project.planting.beds.map((b) => b.polygon);
  const lawn = executeAll(r.project, lawnCommands(r.project, beds), ctx);
  const site = lawn.ok ? lawn.project : r.project;
  return {
    site,
    planting: [{ type: 'applyStarter', starterId: st.id, beds: bedIds }],
    bedIds,
  };
}

/** The starter project with its planting applied (for previews and tests). */
export function plantedStarter(
  st: Starter,
  ctx: EngineContext,
  size: StarterSize = {},
  o: { seed?: number } = {},
): Project {
  const s = openStarter(st, ctx, size, { id: `starter-${st.id}`, ...o });
  const r = executeAll(s.site, s.planting, ctx);
  if (!r.ok) throw new Error(`starter planting failed: ${r.error}`);
  return r.project;
}

// ---------------------------------------------------------------- summary

export const SEASONS = ['spring', 'summer', 'fall', 'winter'] as const;
export type Season = (typeof SEASONS)[number];
const SEASON_MONTHS: Record<Exclude<Season, 'winter'>, number[]> = {
  spring: [3, 4, 5],
  summer: [6, 7, 8],
  fall: [9, 10, 11],
};
const MONTH = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const listWords = (xs: string[]) =>
  xs.length <= 1
    ? (xs[0] ?? '')
    : xs.length === 2
      ? `${xs[0]} and ${xs[1]}`
      : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/** Species ids planted in a project, in a stable order. */
export function plantedIds(p: Project): string[] {
  const pl = p.planting;
  const ids = new Set<string>([
    ...pl.matrix.map((x) => x.speciesId),
    ...pl.woody.map((x) => x.speciesId),
    ...pl.drifts.map((x) => x.speciesId),
    ...pl.scatter.map((x) => x.speciesId),
    ...pl.plants.map((x) => x.speciesId),
  ]);
  return [...ids];
}

/** Season-by-season highlights computed from what is actually planted. */
export function seasonHighlights(
  ids: readonly string[],
  species: Map<string, Species>,
): Record<Season, string> {
  const sp = ids.map((id) => species.get(id)).filter((s): s is Species => !!s);
  const out = {} as Record<Season, string>;
  for (const season of ['spring', 'summer', 'fall'] as const) {
    const months = SEASON_MONTHS[season];
    const inBloom = sp
      .filter((s) => s.bloom.months.some((m) => months.includes(m)))
      .sort(
        (a, b) =>
          Number(a.form.role === 'matrix') - Number(b.form.role === 'matrix') ||
          Math.min(...a.bloom.months) - Math.min(...b.bloom.months) ||
          a.commonName.localeCompare(b.commonName),
      );
    if (!inBloom.length) {
      out[season] =
        season === 'spring'
          ? 'Fresh green leaves; nothing in this plan flowers yet.'
          : `No flowers in the plan this season.`;
      continue;
    }
    const first = Math.min(
      ...inBloom.flatMap((s) => s.bloom.months.filter((m) => months.includes(m))),
    );
    const last = Math.max(
      ...inBloom.flatMap((s) => s.bloom.months.filter((m) => months.includes(m))),
    );
    const names = inBloom.slice(0, 4).map((s) => s.commonName);
    const more = inBloom.length > 4 ? ` and ${inBloom.length - 4} more` : '';
    out[season] =
      `${listWords(names)}${more} in flower (${MONTH[first - 1]}${last !== first ? ` to ${MONTH[last - 1]}` : ''}).`;
  }
  const winter = sp
    .filter(
      (s) =>
        s.form.evergreen ||
        !!s.appearance.winterInterest ||
        s.seasons.some(
          (x) => (x.month === 1 || x.month === 12) && /standing|evergreen|berries/.test(x.look),
        ),
    )
    .map((s) => s.commonName)
    .sort((a, b) => a.localeCompare(b));
  out.winter = winter.length
    ? `${listWords(winter.slice(0, 4))}${winter.length > 4 ? ` and ${winter.length - 4} more` : ''} keep${winter.length === 1 ? 's' : ''} shape or seed heads into winter.`
    : 'Cut back in spring; little stands above the snow.';
  return out;
}

export interface StarterRow {
  id: string;
  name: string;
  count: number;
  low: number;
  high: number;
  reason: string;
  /** Plain label for salt tolerance when the site is near a salted road. */
  salt: string | null;
}

/** Why a plant is in a starter, from the plan's own reasons or its role. */
export function reasonFor(st: Starter, s: Species): string {
  const own = st.reasons[s.id];
  if (own) return own;
  const pool = st.layout.pools.find((x) => x.species.includes(s.id));
  if (pool) return `Part of the ${pool.role} layer.`;
  return `Added because it suits this bed's light, water and soil and fills a gap in bloom.`;
}

export const saltLabel = (s: Species): string =>
  s.soil.salt === null
    ? 'salt tolerance not checked yet'
    : s.soil.salt === 'low'
      ? 'low salt tolerance'
      : `${s.soil.salt} salt tolerance`;

/** Plant list for a starter: counts and cost from the engine's totals, plus why. */
export function starterRows(
  p: Project,
  st: Starter,
  totals: Totals,
  species: Map<string, Species>,
): StarterRow[] {
  const salty = !!p.site.defaults.roadSalt;
  return plantedIds(p)
    .map((id) => {
      const s = species.get(id)!;
      const count = totals.quantities[id] ?? 0;
      const buy = s.form.unit === 'bulb' && p.options.bulbTrios ? count * 3 : count;
      return {
        id,
        name: s.commonName,
        count,
        low: buy * s.cost.low,
        high: buy * s.cost.high,
        reason: reasonFor(st, s),
        salt: salty ? saltLabel(s) : null,
      };
    })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Plants the plan lists but left out here, with the plain reason. */
export function leftOut(
  p: Project,
  st: Starter,
  ctx: EngineContext,
  species: Map<string, Species>,
): { name: string; why: string }[] {
  const used = new Set(plantedIds(p));
  const opts = starterOptions(p, st, { maxHeight: p.starter?.maxHeight });
  const listed = [
    ...st.layout.matrixSpecies,
    ...st.layout.pools.flatMap((x) => x.species),
    ...st.layout.scatterSpecies,
  ];
  const fitting = new Set(
    (p.starter?.beds ?? []).flatMap((b) => starterFits(p, ctx, st, b, p.starter?.maxHeight)),
  );
  const out: { name: string; why: string }[] = [];
  for (const id of [...new Set(listed)]) {
    if (used.has(id)) continue;
    const t = ctx.species[id];
    const s = species.get(id);
    if (!t || !s) continue;
    let why = "doesn't suit this bed's light, water or soil";
    if (!allowedBy({ maxHeight: opts.maxHeight }, t)) why = 'too tall for the height limit';
    else if (opts.avoidLowSalt && t.salt === 'low') why = 'listed as having low salt tolerance';
    else if (opts.avoidToxic && t.toxic === true) why = 'flagged as toxic';
    else if (fitting.has(id)) why = 'suits the bed, but there was no room for more kinds';
    out.push({ name: s.commonName, why });
  }
  return out;
}

/** True when an item id belongs to a starter bed. */
export const inStarterBed = (p: Project, id: string): boolean =>
  !!p.starter?.beds.some((b) => id.startsWith(`${b}.`)) && !!findItem(p, id);

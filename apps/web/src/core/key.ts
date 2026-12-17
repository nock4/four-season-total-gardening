/**
 * The plant key: one number and one colour per species in the plan, shared by the plan
 * drawing (number circles), the plant list and the printed sheet so they always agree.
 * Ground layer first (#1 is the matrix you fill the rest of a bed with), then drifts
 * (most plants first), then plants dotted through, single plants, shrubs and trees.
 * Colours start from the flower colour and are pushed apart when two look alike
 * (wild bergamot vs nodding onion), so every number reads on the plan.
 */
import type { Project, Species, Totals } from '@fstg/schemas';

export type KeyLayer = 'matrix' | 'drift' | 'scatter' | 'single' | 'woody';

export interface KeyEntry {
  n: number;
  id: string;
  name: string;
  layer: KeyLayer;
  /** Plant colour on the plan (drift fill, dot colour, matrix tint). */
  colour: string;
  /** Darker edge / text colour for the same plant. */
  edge: string;
  /** Plants (spots for bulbs) on the plan. */
  count: number;
  /** Plants to buy: bulbs go in as clusters of 3, so each spot needs 3. */
  buy: number;
  bulb: boolean;
}

type RGB = [number, number, number];
const hex = (c: string): RGB => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB;
const toHex = (c: RGB) =>
  `#${c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] * (1 - t) + b[0] * t,
  a[1] * (1 - t) + b[1] * t,
  a[2] * (1 - t) + b[2] * t,
];
const lum = (c: RGB) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
/** Rough perceptual distance (weighted RGB). */
export function colourDistance(a: string, b: string): number {
  const x = hex(a);
  const y = hex(b);
  const r = (x[0] + y[0]) / 2;
  const dr = x[0] - y[0];
  const dg = x[1] - y[1];
  const db = x[2] - y[2];
  return Math.sqrt((2 + r / 256) * dr * dr + 4 * dg * dg + (2 + (255 - r) / 256) * db * db);
}

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h =
    mx === r
      ? ((g - b) / d + (g < b ? 6 : 0)) / 6
      : mx === g
        ? ((b - r) / d + 2) / 6
        : ((r - g) / d + 4) / 6;
  return [h, s, l];
}
function hslToRgb([h, s, l]: [number, number, number]): RGB {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** Drift fill: the flower colour, pulled toward the leaf colour when it is too pale to see. */
export function baseColour(s: Species | undefined): string {
  const b = hex(s?.bloom.colour ?? '#7a8f5a');
  const l = hex(s?.render.summerColour ?? '#6f8f4e');
  const L = lum(b);
  return toHex(mix(b, l, L > 0.72 ? 0.55 : L > 0.6 ? 0.3 : 0));
}

/** Pale straw ground tint for a matrix grass or sedge (warm, so it never reads as lawn). */
export function groundColour(s: Species | undefined): string {
  const l = hex(s?.render.summerColour ?? '#a9b46e');
  return toHex(mix(mix(l, [226, 206, 150], 0.6), [252, 247, 232], 0.45));
}

/**
 * Plan colours: clearly different hues in the range flowers come in. Each plant takes the
 * free one nearest its own flower colour, so the plan stays truthful but never shows two
 * plants in the same colour.
 */
export const PLAN_PALETTE = [
  '#8e5cc2', // violet
  '#d06bb0', // magenta
  '#f2a7c6', // pink
  '#d9564a', // red
  '#ee9440', // orange
  '#e6c234', // gold
  '#5f8fdc', // blue
  '#a6d3f2', // sky
  '#c2a8e6', // lilac
  '#5faf9e', // teal
  '#9cbc6a', // leaf green
  '#fbfaf5', // white
  '#3f7d5a', // deep green
];

export const darker = (c: string, t = 0.4) => toHex(mix(hex(c), [30, 30, 30], t));

/** Shift a colour's hue until it stands apart from the ones already used. */
function distinct(c: string, used: string[], minD = 95): string {
  const far = (x: string) => Math.min(Infinity, ...used.map((u) => colourDistance(x, u)));
  if (far(c) >= minD) return c;
  const [h, s, l] = rgbToHsl(hex(c));
  let best = c;
  let bestD = far(c);
  for (let i = 1; i <= 8; i++) {
    const dh = (Math.ceil(i / 2) * (i % 2 ? 1 : -1) * 0.09) % 1;
    const cand = toHex(
      hslToRgb([(h + dh + 1) % 1, Math.max(0.35, s), Math.min(0.7, Math.max(0.35, l))]),
    );
    const d = far(cand);
    if (d > bestD) {
      best = cand;
      bestD = d;
    }
    if (d >= minD) break;
  }
  return best;
}

function nearestFree(c: string, used: string[]): string {
  const free = PLAN_PALETTE.filter((x) => !used.includes(x));
  if (!free.length) return distinct(c, used);
  return free.reduce((a, b) => (colourDistance(b, c) < colourDistance(a, c) ? b : a));
}

export function plantKey(
  p: Project,
  t: Totals | null | undefined,
  species: Map<string, Species>,
): KeyEntry[] {
  const pl = p.planting;
  const q = t?.quantities ?? {};
  const layerOf = new Map<string, KeyLayer>();
  const order: string[] = [];
  const add = (id: string, layer: KeyLayer) => {
    if (layerOf.has(id)) return;
    layerOf.set(id, layer);
    order.push(id);
  };
  for (const m of pl.matrix) add(m.speciesId, 'matrix');
  const driftCount = new Map<string, number>();
  for (const d of pl.drifts)
    driftCount.set(d.speciesId, (driftCount.get(d.speciesId) ?? 0) + d.count);
  [...driftCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .forEach(([id]) => add(id, 'drift'));
  for (const s of pl.scatter) add(s.speciesId, 'scatter');
  for (const x of pl.plants) add(x.speciesId, 'single');
  for (const w of pl.woody) add(w.speciesId, 'woody');
  const used: string[] = [];
  return order.map((id, i) => {
    const s = species.get(id);
    const layer = layerOf.get(id)!;
    const colour =
      layer === 'matrix'
        ? groundColour(s)
        : layer === 'woody'
          ? baseColour(s)
          : nearestFree(baseColour(s), used);
    if (layer !== 'matrix' && layer !== 'woody') used.push(colour);
    const count = q[id] ?? 0;
    const bulb = s?.form.unit === 'bulb';
    return {
      n: i + 1,
      id,
      name: s?.commonName ?? id,
      layer,
      colour,
      edge: darker(colour, layer === 'matrix' ? 0.5 : 0.35),
      count,
      buy: bulb && p.options.bulbTrios ? count * 3 : count,
      bulb: !!bulb && !!p.options.bulbTrios,
    };
  });
}

/**
 * How far apart the ground layer (matrix) goes in, in plain words: the plug-meadow 12 in, or
 * the species' own spacing (starter plans use it, up to 18 in).
 */
export function matrixSpacingText(p: Project, species: Map<string, Species>): string {
  const inches = [
    ...new Set(
      p.planting.matrix.map((m) => {
        const s = species.get(m.speciesId);
        const d = m.density ?? (s ? 1 / (s.size.spacing * s.size.spacing) : 0);
        return d > 0 ? Math.round(1 / Math.sqrt(d) / 0.0254) : 0;
      }),
    ),
  ]
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  if (!inches.length) return 'about 12 in apart, roughly one per sq ft';
  const lo = inches[0]!;
  const hi = inches[inches.length - 1]!;
  const perSqFt = (n: number) => 144 / (n * n);
  const fmt = (v: number) => (v >= 0.95 ? 'about one' : `about ${Math.round(v * 10) / 10}`);
  return lo === hi
    ? `about ${lo} in apart, ${fmt(perSqFt(lo))} per sq ft`
    : `${lo} to ${hi} in apart, by plant`;
}

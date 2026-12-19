/**
 * Plan label placement in screen space. Each label tries a few spots near its anchor,
 * keeps inside its own bed/drift if it can, never overlaps a label already placed or an
 * obstacle (crowns, overlays), and gets a leader line when it had to move away.
 */
export type Box = [number, number, number, number]; // x0, y0, x1, y1

export interface LabelSpec {
  key: string;
  text: string;
  cls: string;
  /** Font size, px. */
  fs: number;
  /** Anchor point, screen px. */
  at: [number, number];
  /** Lower = placed first. */
  priority: number;
  /** Prefer to stay inside this box (screen px), e.g. the drift or bed. */
  inside?: Box | undefined;
  /** Allow a leader line when moved away from the anchor. */
  leader?: boolean;
  /** Text anchor: centred labels by default, 'start' for corner tags. */
  align?: 'middle' | 'start';
  /** Only accept spots fully inside `inside` (no leader, never outside the item). */
  strict?: boolean;
  /** Text / ring colour for key numbers. */
  colour?: string | undefined;
  /** May sit on a wall box (the house label itself). */
  onWalls?: boolean;
  /** Extra test for strict labels: is this screen point inside the item (not just its box)? */
  test?: ((x: number, y: number) => boolean) | undefined;
  /** A strict label that finds no room inside may sit just outside with a leader line. */
  leaderFallback?: boolean;
  /** Shorter texts to try (in order) when the full text finds no room inside a strict item. */
  alts?: readonly string[];
}

/** Clear space kept between two labels, px. */
export const LABEL_GAP = 3;

/**
 * Which labels a zoom level can carry (k = screen px per metre; 20 is 100%). Zoomed far
 * out only bed and house names stay; then plant numbers and tree names come back; small
 * notes (things, wires, condition tags) only from about 70%.
 */
export function declutterLabels<T extends Pick<LabelSpec, 'cls'>>(
  specs: readonly T[],
  k: number,
): T[] {
  return specs.filter((s) => {
    const c = s.cls;
    if (c.includes('lbl-bed') || c.includes('lbl-site')) return true;
    if (c.includes('lbl-num') || c.includes('lbl-woody')) return k >= 9;
    return k >= 14;
  });
}

/** Below this zoom (k, px per metre; 9 = 45%) bed names shrink, abbreviate and stay inside. */
export const FAR_K = 9;

/** "Front meadow" -> "Front m."; a one-word name has no shorter form. */
export function abbreviate(text: string): string | null {
  const w = text.trim().split(/\s+/);
  if (w.length < 2) return null;
  return `${w[0]} ${w
    .slice(1)
    .map((x) => `${x[0]!.toLowerCase()}.`)
    .join(' ')}`;
}

/**
 * How a bed name is set at a zoom level. Close up: full size, and a name that doesn't fit
 * inside may sit just outside with a leader. Zoomed out (k < FAR_K): smaller, an
 * abbreviated form is tried next, and the name never leaves its own bed (it is dropped
 * instead), so neighbouring names can't stack up outside the lot.
 */
export function bedLabelRule(
  text: string,
  k: number,
): Pick<LabelSpec, 'fs' | 'alts' | 'leaderFallback'> {
  if (k >= FAR_K) return { fs: 11.5, leaderFallback: true };
  const a = abbreviate(text);
  return { fs: 10, alts: a ? [a] : [], leaderFallback: false };
}

/** Site detail marks (doors, windows) read as edit handles when the plan is small. */
export const showSiteMarks = (k: number, houseSelected: boolean) => houseSelected || k >= FAR_K;

export interface PlacedLabel extends LabelSpec {
  /** Centre of the text box, screen px. */
  x: number;
  y: number;
  w: number;
  h: number;
  leaderFrom?: [number, number];
}

/** Text width estimate (no DOM): serif at ~0.5 em per character, small caps wider. */
export function textWidth(text: string, fs: number, cls: string): number {
  // small caps with letter spacing run wide; the sans condition tags a little wider than serif
  const per =
    cls.includes('lbl-bed') || cls.includes('lbl-site')
      ? 0.7
      : cls.includes('lbl-zone')
        ? 0.56
        : 0.52;
  return Math.ceil(text.length * fs * per) + 8;
}

const overlaps = (a: Box, b: Box, m = 1) =>
  a[0] < b[2] - m && a[2] > b[0] + m && a[1] < b[3] - m && a[3] > b[1] + m;
const within = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

export function layoutLabels(
  specs: readonly LabelSpec[],
  opts: {
    viewport: Box;
    bounds?: Box;
    obstacles?: readonly Box[];
    walls?: readonly Box[];
    drifts?: readonly Box[];
  },
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const taken: Box[] = [...(opts.obstacles ?? [])];
  const nObs = taken.length;
  const sorted = [...specs].sort((a, b) => a.priority - b.priority);
  for (const s0 of sorted) {
    const alts = s0.strict && s0.inside ? (s0.alts ?? []) : [];
    if (!alts.length) {
      place(s0, false);
      continue;
    }
    // the full text, then each shorter form, inside the item; only then outside
    const inside = [s0.text, ...alts].some((text) => place({ ...s0, text }, true));
    if (!inside && s0.leaderFallback && !place(s0, false)) place({ ...s0, text: alts[0]! }, false);
  }
  return placed;

  /** Place one label; `insideOnly` skips the outside fallback. True when it was placed. */
  function place(s: LabelSpec, insideOnly: boolean): boolean {
    const num = s.cls.includes('lbl-num');
    const annotation = /lbl-(bed|zone|woody)/.test(s.cls);
    const h = Math.ceil(s.fs * (num ? 1.7 : 1.35));
    const w = num
      ? Math.max(h, textWidth(s.text, s.fs, s.cls) - 2)
      : textWidth(s.text, s.fs, s.cls);
    const start = s.align === 'start';
    const cands: [number, number][] = [
      [0, 0],
      [0, -1.15 * h],
      [0, 1.15 * h],
      [w / 2 + 6, 0],
      [-w / 2 - 6, 0],
      [0, -2.3 * h],
      [0, 2.3 * h],
      [w / 2 + 6, -1.15 * h],
      [-w / 2 - 6, 1.15 * h],
      [0, -3.4 * h],
      [0, 3.4 * h],
    ];
    const boxAt = (dx: number, dy: number): Box => {
      const cx = s.at[0] + dx + (start ? w / 2 : 0);
      const cy = s.at[1] + dy;
      return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    };
    const free = (b: Box, loose = false) =>
      within(b, opts.viewport) &&
      (loose || !opts.bounds || within(b, opts.bounds)) &&
      !taken.some((t, i) => overlaps(b, t, i < nObs ? 1 : num ? -6 : -LABEL_GAP)) &&
      (!annotation || !opts.drifts?.some((t) => overlaps(b, t, -3))) &&
      (s.onWalls || !(opts.walls ?? []).some((t) => overlaps(b, t)));
    let pick: [number, number] | null = null;
    // first try spots inside the item's own outline, then anywhere near (with a leader)
    const fitsIn = (b: Box) => {
      if (!s.inside || !within(b, s.inside)) return false;
      if (!s.test) return true;
      const cx = (b[0] + b[2]) / 2;
      const cy = (b[1] + b[3]) / 2;
      const rx = (b[2] - b[0]) * 0.42;
      const ry = (b[3] - b[1]) * 0.42;
      return [
        [cx, cy],
        [cx - rx, cy - ry],
        [cx + rx, cy - ry],
        [cx - rx, cy + ry],
        [cx + rx, cy + ry],
      ].every(([x, y]) => s.test!(x!, y!));
    };
    if (s.inside)
      pick = cands.find(([dx, dy]) => fitsIn(boxAt(dx, dy)) && free(boxAt(dx, dy))) ?? null;
    if (!pick && s.strict && s.inside) {
      // scan a small grid inside the item for a free spot
      const [x0, y0, x1, y1] = s.inside;
      for (let gy = 0; gy <= 10 && !pick; gy++)
        for (let gx = 0; gx <= 10 && !pick; gx++) {
          const dx = x0 + ((x1 - x0) * gx) / 10 - s.at[0];
          const dy = y0 + ((y1 - y0) * gy) / 10 - s.at[1];
          if (fitsIn(boxAt(dx, dy)) && free(boxAt(dx, dy))) pick = [dx, dy];
        }
    }
    let fellBack = false;
    if (!pick && !insideOnly && (!s.strict || s.leaderFallback)) {
      if (annotation) {
        for (const radius of [24, 40, 60, 80, 100, 120, 140])
          for (let i = 0; i < 12; i++) {
            const angle = (i * Math.PI) / 6;
            cands.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
          }
      }
      const near = s.leader === false && !s.leaderFallback ? cands.slice(0, 3) : cands;
      pick = near.find(([dx, dy]) => free(boxAt(dx, dy))) ?? null;
      // a fallback may leave the lot (zoomed out, a name can sit just outside it)
      if (!pick && s.leaderFallback)
        pick = near.find(([dx, dy]) => free(boxAt(dx, dy), true)) ?? null;
      fellBack = !!pick && !!s.strict && Math.hypot(pick[0], pick[1]) > 0;
    }
    if (!pick) return false;
    const b = boxAt(pick[0], pick[1]);
    taken.push(b);
    const moved = Math.hypot(pick[0], pick[1]) > h * 0.9;
    placed.push({
      ...s,
      x: (b[0] + b[2]) / 2,
      y: (b[1] + b[3]) / 2,
      w,
      h,
      ...((moved && s.leader !== false && !s.strict) || fellBack ? { leaderFrom: s.at } : {}),
    });
    return true;
  }
}

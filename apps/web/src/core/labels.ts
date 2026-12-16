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
}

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
  const per = cls.includes('lbl-bed') || cls.includes('lbl-site') ? 0.62 : 0.5;
  return Math.ceil(text.length * fs * per) + 8;
}

const overlaps = (a: Box, b: Box, m = 1) =>
  a[0] < b[2] - m && a[2] > b[0] + m && a[1] < b[3] - m && a[3] > b[1] + m;
const within = (a: Box, b: Box) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

export function layoutLabels(
  specs: readonly LabelSpec[],
  opts: { viewport: Box; bounds?: Box; obstacles?: readonly Box[] },
): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const taken: Box[] = [...(opts.obstacles ?? [])];
  const sorted = [...specs].sort((a, b) => a.priority - b.priority);
  for (const s of sorted) {
    const w = textWidth(s.text, s.fs, s.cls);
    const h = Math.ceil(s.fs * 1.35);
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
    const free = (b: Box) =>
      within(b, opts.viewport) &&
      (!opts.bounds || within(b, opts.bounds)) &&
      !taken.some((t) => overlaps(b, t));
    let pick: [number, number] | null = null;
    // first try spots inside the item's own outline, then anywhere near (with a leader)
    if (s.inside)
      pick =
        cands.find(([dx, dy]) => within(boxAt(dx, dy), s.inside!) && free(boxAt(dx, dy))) ?? null;
    if (!pick) {
      const near = s.leader === false ? cands.slice(0, 3) : cands;
      pick = near.find(([dx, dy]) => free(boxAt(dx, dy))) ?? null;
    }
    if (!pick) continue;
    const b = boxAt(pick[0], pick[1]);
    taken.push(b);
    const moved = Math.hypot(pick[0], pick[1]) > h * 0.9;
    placed.push({
      ...s,
      x: (b[0] + b[2]) / 2,
      y: (b[1] + b[3]) / 2,
      w,
      h,
      ...(moved && s.leader !== false ? { leaderFrom: s.at } : {}),
    });
  }
  return placed;
}

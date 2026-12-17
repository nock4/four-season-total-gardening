/**
 * Desktop shell logic kept free of the DOM, so it can be unit tested: zoom limits and
 * maths, fitting a box into the stage clear of floating UI, telling a mouse wheel from a
 * trackpad, the keyboard shortcut table, panel sizes and which layers a tool can pick.
 */

/** Plan view: screen px = t + metres * k. */
export interface PlanView {
  tx: number;
  ty: number;
  k: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Insets {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** 100% zoom: 20 screen px per metre (about 6 px per foot), a typical lot on a laptop. */
export const BASE_K = 20;
/** Zoom limits, 10% to 800%. */
export const MIN_K = BASE_K * 0.1;
export const MAX_K = BASE_K * 8;

export const clampK = (k: number): number => Math.max(MIN_K, Math.min(MAX_K, k));
export const zoomPercent = (k: number): number => Math.round((k / BASE_K) * 100);

/** Zoom by `factor` keeping the plan point under (sx, sy) where it is. */
export function zoomAround(
  v: PlanView,
  sx: number,
  sy: number,
  factor: number,
  lim: readonly [number, number] = [MIN_K, MAX_K],
): PlanView {
  const k = Math.max(lim[0], Math.min(lim[1], v.k * factor));
  const f = k / v.k;
  return { k, tx: sx - (sx - v.tx) * f, ty: sy - (sy - v.ty) * f };
}

/** Zoom to an exact scale around a screen point. */
export function zoomTo(v: PlanView, sx: number, sy: number, k: number): PlanView {
  return zoomAround(v, sx, sy, clampK(k) / v.k);
}

/**
 * Fit a plan box into a stage of `w` x `h` px, inside the given insets (the room taken by
 * the floating toolbar, zoom buttons, tool hint...). Returns null when the clear area is
 * too small to be useful (a phone sheet squeezing the stage): fit again later.
 */
export function fitView(
  b: Box,
  w: number,
  h: number,
  pad: Insets,
  opts: { minSide?: number; maxK?: number; minSpan?: number } = {},
): PlanView | null {
  const aw = w - pad.l - pad.r;
  const ah = h - pad.t - pad.b;
  const min = opts.minSide ?? 120;
  if (aw < min || ah < min) return null;
  const bw = Math.max(b.w, opts.minSpan ?? 0) || 1;
  const bh = Math.max(b.h, opts.minSpan ?? 0) || 1;
  const k = Math.max(MIN_K, Math.min(aw / bw, ah / bh, opts.maxK ?? MAX_K));
  return {
    k,
    tx: pad.l + aw / 2 - (b.x + b.w / 2) * k,
    ty: pad.t + ah / 2 - (b.y + b.h / 2) * k,
  };
}

/** Where a box lands on screen under a view. */
export function screenBox(b: Box, v: PlanView): Box {
  return { x: v.tx + b.x * v.k, y: v.ty + b.y * v.k, w: b.w * v.k, h: b.h * v.k };
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey?: boolean;
}

/**
 * Mouse wheel zooms, a trackpad's two-finger drag pans and its pinch zooms (browsers send
 * a pinch as a wheel event with ctrlKey set). A mouse notch is a whole, large delta in
 * pixel or line mode with no sideways part; a trackpad sends small, often fractional,
 * deltas and sideways movement. `lastPan` keeps a trackpad swipe that starts with big
 * deltas from flipping to zoom half way (pass the time of the previous 'pan' in ms).
 */
export function classifyWheel(e: WheelLike, now = 0, lastPan = -Infinity): 'zoom' | 'pan' {
  if (e.ctrlKey || e.metaKey) return 'zoom';
  if (e.deltaMode !== 0) return 'zoom';
  if (now - lastPan < 160) return 'pan';
  if (e.deltaX !== 0) return 'pan';
  const d = Math.abs(e.deltaY);
  if (Number.isInteger(d) && d >= 40) return 'zoom';
  // Chrome on a Mac scales notches by 4.000244...
  if (d >= 40 && Math.abs(d / 4.000244 - Math.round(d / 4.000244)) < 0.01) return 'zoom';
  return 'pan';
}

/** Zoom factor for a wheel event (pinch deltas are small, so they get a bigger gain). */
export function wheelZoomFactor(e: WheelLike): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  return Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0015));
}

export type ShortcutAction =
  | { kind: 'tool'; tool: string }
  | { kind: 'fit'; to: 'lot' | 'selection' }
  | { kind: 'togglePanels' }
  | { kind: 'zoom'; dir: 1 | -1 | 0 };

export interface KeyLike {
  key: string;
  code?: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
}

/** One letter per tool on desktop (tooltips show these). */
export const TOOL_KEYS: Record<string, string> = {
  select: 'V',
  hand: 'H',
  bed: 'B',
  drift: 'D',
  matrix: 'M',
  scatter: 'S',
  plant: 'P',
  object: 'T',
};

/**
 * Keyboard shortcuts of the desktop shell. Undo/redo, Esc, Enter, Delete and the arrow
 * nudges stay with the editor's own handler; this only maps the shell's keys. Returns
 * null for anything else, so the browser keeps its own shortcuts.
 */
export function shortcutFor(e: KeyLike, desktop: boolean): ShortcutAction | null {
  const mod = !!(e.metaKey || e.ctrlKey);
  if (mod && !e.altKey && (e.key === '\\' || e.code === 'Backslash'))
    return desktop ? { kind: 'togglePanels' } : null;
  if (mod || e.altKey) return null;
  if (e.shiftKey && (e.code === 'Digit1' || e.key === '!')) return { kind: 'fit', to: 'lot' };
  if (e.shiftKey && (e.code === 'Digit2' || e.key === '@')) return { kind: 'fit', to: 'selection' };
  if (e.shiftKey && (e.code === 'Digit0' || e.key === ')')) return { kind: 'zoom', dir: 0 };
  if (!desktop) return e.key.toLowerCase() === 'v' && !e.shiftKey ? tool('select') : null;
  if (e.key === '+' || e.key === '=') return { kind: 'zoom', dir: 1 };
  if (e.key === '-' || e.key === '_') return { kind: 'zoom', dir: -1 };
  if (e.shiftKey) return null;
  const k = e.key.toUpperCase();
  for (const [t, letter] of Object.entries(TOOL_KEYS)) if (letter === k) return tool(t);
  return null;
}
const tool = (t: string): ShortcutAction => ({ kind: 'tool', tool: t });

/** Which plan layers a click can pick: on desktop the tool decides, on phones the mode. */
export type PickLayers = 'site' | 'plant' | 'all';

const SITE_TOOL_IDS = new Set([
  'lot',
  'house',
  'door',
  'window',
  'hardscape',
  'tree',
  'wire',
  'sun',
  'soil',
  'moisture',
]);
export const isSiteTool = (t: string): boolean => SITE_TOOL_IDS.has(t);

export function pickLayers(tool: string, mode: 'site' | 'plant', desktop: boolean): PickLayers {
  if (!desktop) return mode;
  if (tool === 'select' || tool === 'hand') return 'all';
  return isSiteTool(tool) ? 'site' : 'plant';
}

/** Side panel sizes (px), remembered per device. */
export interface PanelPrefs {
  lw: number;
  rw: number;
  lOpen: boolean;
  rOpen: boolean;
  labels: boolean;
  minimap: boolean;
  /** Plant key numbers on the plan (desktop; off by default, names show on hover). */
  numbers: boolean;
  /** Check pins on the plan (desktop; on by default). */
  pins: boolean;
}
export const PANEL_LIMITS = { l: [180, 420], r: [300, 560] } as const;
export const PANEL_DEFAULTS: PanelPrefs = {
  lw: 264,
  rw: 360,
  lOpen: true,
  rOpen: true,
  labels: false,
  minimap: false,
  numbers: false,
  pins: true,
};

export function clampPanel(side: 'l' | 'r', w: number): number {
  const [lo, hi] = PANEL_LIMITS[side];
  return Math.round(Math.max(lo, Math.min(hi, w)));
}

/** Read saved panel prefs, tolerating anything malformed. */
export function parsePanelPrefs(raw: string | null | undefined, winW = 1440): PanelPrefs {
  // narrow laptops start with the Layers panel tucked away, so the plan keeps its room
  const base = { ...PANEL_DEFAULTS, lOpen: winW >= 1180 };
  if (!raw) return base;
  try {
    const o = JSON.parse(raw) as Partial<PanelPrefs>;
    return {
      lw: clampPanel('l', typeof o.lw === 'number' ? o.lw : base.lw),
      rw: clampPanel('r', typeof o.rw === 'number' ? o.rw : base.rw),
      lOpen: typeof o.lOpen === 'boolean' ? o.lOpen : base.lOpen,
      rOpen: typeof o.rOpen === 'boolean' ? o.rOpen : base.rOpen,
      labels: typeof o.labels === 'boolean' ? o.labels : base.labels,
      minimap: typeof o.minimap === 'boolean' ? o.minimap : base.minimap,
      numbers: typeof o.numbers === 'boolean' ? o.numbers : base.numbers,
      pins: typeof o.pins === 'boolean' ? o.pins : base.pins,
    };
  } catch {
    return base;
  }
}

/** Cmd+\: hide both panels when any is showing, else show both. */
export function togglePanels(p: PanelPrefs): PanelPrefs {
  const any = p.lOpen || p.rOpen;
  return { ...p, lOpen: !any, rOpen: !any };
}

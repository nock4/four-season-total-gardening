import { folio } from './Catalogue';
/** The 2D plan: SVG drawing of the site and planting, with pan/zoom and the drawing tools. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Project, Vec2 } from '@fstg/schemas';
import {
  compute,
  contains,
  objectFootprint,
  objectSize,
  pointOnSurface,
  ringToVecs,
  shapeOf,
  type Shape,
} from '@fstg/engine';
import type { PlacedObject } from '@fstg/schemas';
import { bounds, dist, pointInPoly, selfIntersects, simplify, snapPoint } from '../core/geo';
import {
  expandMove,
  hitKind,
  insertVertex,
  itemBox,
  marqueeHits,
  moveManyCommands,
  orderHits,
  pickFrom,
  removeVertex,
  carriedBy,
  repPoint,
  reshapeCommands,
  resizeFromCorner,
  rotateAngle,
  selectableIds,
  snapMove,
  snapTargets,
  toggleIn,
  unionBox,
  type SnapTargets,
} from '../core/selection';
import { LOOKUPS, duplicateSelected, planCursor } from './actions';
import { PlanOverlay, outlinePoints, type OverlayApi } from './PlanOverlay';
import { getSelectionAnchor, publishSelectionAnchor } from './anchor';
import { rotateCommands } from '../core/edit';
import { toast } from './store';
import { plantKey, baseColour, type KeyEntry } from '../core/key';
import {
  bedLabelRule,
  declutterLabels,
  FAR_K,
  layoutLabels,
  showSiteMarks,
  type Box,
  type LabelSpec,
  type PlacedLabel,
} from '../core/labels';
import { HOUSE_ID, itemPoints, locate } from '../core/edit';
import { blobPath, crownPath, driftPath, polyPath, sketchPath } from '../core/sketch';
import { fmtFtIn, snapStep } from '../core/units';
import { Icon } from './icons';
import { CheckPins } from './Pins';
import { seasonalKey } from './Seasons';
import { monthState } from '../core/seasons';
import { checkPins, clusterPins, type PxBox, yieldToSelection } from '../core/pins';
import { lightLevelOf, LIGHT_LABEL, SOIL_LABEL, WATER_LABEL } from '../core/plants';
import { finishDraft, LINE_TOOLS, POLY_TOOLS, tapPoint, addPolygon } from './actions';
import { moveCommands } from '../core/edit';
import { ctx, getState, objectTypeById, run, setState, speciesById, useStore } from './store';
import { useDesktop } from './desktop';
import { expandLayerIds, pickable, withoutIds } from '../core/layers';
import { planApi, publishPlanHover } from './planBus';
import { PlanTip } from './PlanTip';
import { ActionBar } from './ActionBar';
import { BackdropLayer, BackdropTools } from './Backdrop';
import { MeasureTools } from './Measure';
import { SunLayer, SunStudyPanel } from './SunStudy';
import {
  BASE_K,
  classifyWheel,
  fitView,
  pickLayers,
  shortcutFor,
  wheelZoomFactor,
  zoomAround,
  zoomPercent,
  zoomTo,
  type Box as PBox,
} from '../core/shell';

interface View {
  tx: number;
  ty: number;
  k: number;
}

/** A desktop Select-tool gesture in progress (pick/move, marquee or a shaping handle). */
interface DeskGesture {
  kind: 'move' | 'marquee' | 'handle';
  pickId: string | null;
  ordered: string[];
  cycling: boolean;
  deep: boolean;
  shift: boolean;
  alt: boolean;
  started: boolean;
  /** Pressed on an unselected zone: a drag draws a marquee, a click selects the zone. */
  zoneClick?: boolean;
  /** Selection being moved, its elements (or Alt-drag copies) and its bounds at the start. */
  ids: string[];
  els: SVGElement[];
  layer?: SVGSVGElement;
  box: PBox | null;
  targets: SnapTargets;
  constrained: { q: Vec2; bed: Vec2[] }[];
  by: Vec2;
  handle?: string;
  basePoly?: Vec2[];
  preview?: Vec2[];
  angle?: number;
  resize?: { w: number; d: number; at: Vec2 };
}
const NEW_DG: DeskGesture = {
  kind: 'move',
  pickId: null,
  ordered: [],
  cycling: false,
  deep: false,
  shift: false,
  alt: false,
  started: false,
  ids: [],
  els: [],
  box: null,
  targets: { xs: [], ys: [] },
  constrained: [],
  by: [0, 0],
};

const TAP_SLOP = 7;
/** Phones keep their original zoom range; desktop uses the shell's 10-800%. */
const PHONE_ZOOM: readonly [number, number] = [1.5, 400];

/** Plan bounds of one item (for Shift+2, zoom to selection). */
export function selectionBounds(p: Project, id: string | null): PBox | null {
  if (!id) return null;
  const loc = locate(p, id);
  if (!loc) return null;
  let pts: Vec2[];
  if (loc.where === 'house') pts = p.site.house!.footprint;
  else if (loc.where === 'lot') pts = p.site.lot;
  else if (loc.where === 'planting' && loc.collection === 'objects') {
    const o = loc.item as unknown as PlacedObject;
    pts = objectFootprint(o, objectTypeById.get(o.typeId));
  } else pts = itemPoints(loc.item);
  if (!pts.length) return null;
  const b = bounds(pts);
  const raw = 'item' in loc ? (loc.item as Record<string, unknown>) : {};
  const item = raw as { crownDiameter?: number; speciesId?: string; at?: Vec2 };
  const r =
    item.at && !('polygon' in raw)
      ? (item.crownDiameter ?? speciesById.get(item.speciesId ?? '')?.size.spread ?? 0.6) / 2
      : 0;
  const m = 0.5 + r;
  return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
}

function labelFor(id: string): string {
  return speciesById.get(id)?.commonName ?? id;
}

/** Drift fill: the flower colour, pulled toward the leaf colour when it is too pale to see. */
export function driftColour(sid: string): string {
  return baseColour(speciesById.get(sid));
}
const leafOf = (sid: string) => speciesById.get(sid)?.render.summerColour ?? '#6f8f4e';

/**
 * What a fit frames: a planted project's beds with a margin round them (so a small plan,
 * like a curb strip or a patch, fills the screen instead of sitting tiny in its lot), or the
 * whole lot when nothing is planted yet or the gardener asked for the lot.
 */
/** Plug spots for a matrix: a staggered grid at the given spacing inside the shape. */
export function matrixPlugs(shape: Shape, spacing: number): Vec2[] {
  const pts: Vec2[] = [];
  if (!shape.length || !(spacing > 0)) return pts;
  const all = shape.flatMap(ringToVecs);
  const xs = all.map((q) => q[0]);
  const ys = all.map((q) => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const dy = spacing * 0.866;
  for (let row = 0, y = y0 + dy / 2; y < y1; row++, y += dy)
    for (let x = x0 + (row % 2 ? spacing : spacing / 2); x < x1; x += spacing)
      if (contains(shape, [x, y])) pts.push([x, y]);
  return pts;
}

/** The word "Street" along a street's long side, sized to the plan. */
function streetLabel(poly: Vec2[], px: (v: number) => number) {
  const b = bounds(poly);
  if (b.h < px(16) || b.w < px(60)) return null;
  return (
    <text
      class="street-label"
      x={b.x + b.w / 2}
      y={b.y + b.h / 2 + px(5)}
      font-size={px(14)}
      text-anchor="middle"
      pointer-events="none"
    >
      Street
    </text>
  );
}

export function fitBounds(
  p: Project,
  to: 'auto' | 'lot',
  /** A small margin round the beds (the calm editor's first look). */
  snug = false,
): { x: number; y: number; w: number; h: number } {
  const lot = bounds(p.site.lot);
  const pl = p.planting;
  const planted =
    pl.drifts.length + pl.matrix.length + pl.plants.length + pl.scatter.length + pl.woody.length >
    0;
  if (to === 'lot' || !planted || !pl.beds.length || !lot.w) return lot;
  const b = bounds(pl.beds.flatMap((x) => x.polygon));
  const m = snug ? 0.4 : Math.max(1.5, 0.12 * Math.max(b.w, b.h));
  const x0 = Math.max(lot.x, b.x - m);
  const y0 = Math.max(lot.y, b.y - m);
  const x1 = Math.min(lot.x + lot.w, b.x + b.w + m);
  const y1 = Math.min(lot.y + lot.h, b.y + b.h + m);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : lot;
}

export function PlanCanvas({ month }: { month: number }) {
  const st = useStore();
  const desk = useDesktop();
  const deskRef = useRef(desk);
  deskRef.current = desk;
  // while an AI reply is being previewed the plan shows the proposed version (read-only)
  const fullProject = st.aiPreview?.project ?? st.session!.project;
  // Layers panel: hidden things are not drawn (nor picked); locked ones are drawn only
  const hiddenSet = useMemo(
    () => (desk ? expandLayerIds(fullProject, st.hidden) : new Set<string>()),
    [fullProject, st.hidden, desk],
  );
  const blocked = useMemo(
    () => (desk ? expandLayerIds(fullProject, [...st.hidden, ...st.locked]) : new Set<string>()),
    [fullProject, st.hidden, st.locked, desk],
  );
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const project = useMemo(() => withoutIds(fullProject, hiddenSet), [fullProject, hiddenSet]);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View>({ tx: 40, ty: 40, k: 20 });
  const [hover, setHover] = useState<Vec2 | null>(null);
  const [drag, setDrag] = useState<{ id: string; by: Vec2 } | null>(null);
  const [freehand, setFreehand] = useState<Vec2[] | null>(null);
  const gesture = useRef<{
    start: { x: number; y: number };
    world: Vec2;
    id: string | null;
    moved: boolean;
    kind: 'pan' | 'move' | 'draw' | 'none';
    view: View;
    panOnly?: boolean;
  } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mid: { x: number; y: number }; view: View } | null>(null);

  const computed = useMemo(() => compute(project, ctx), [project]);
  // the matrix drawn as its plugs (a staggered grid at its spacing), so a planted strip
  // reads as plants, not just a texture; skipped for very big meadows
  const plugTufts = useMemo(() => {
    const out = new Map<string, string>();
    let budget = 2500;
    for (const m of computed.matrix) {
      if (!m.density || m.count > budget || m.count === 0) continue;
      const pts = matrixPlugs(m.shape, 1 / Math.sqrt(m.density));
      budget -= pts.length;
      const r = 0.36 / Math.sqrt(m.density);
      out.set(
        m.id,
        pts
          .map(
            ([x, y]) =>
              `M${(x - r).toFixed(3)} ${y.toFixed(3)}q${r} 0 ${r} ${r}v${-2 * r}m0 ${2 * r}q0 ${-r} ${r} ${-1.4 * r}`,
          )
          .join(''),
      );
    }
    return out;
  }, [computed]);
  const report = st.aiPreview?.report ?? st.session!.report;
  const key = useMemo(
    () => plantKey(project, report.totals, speciesById).map((e) => seasonalKey(e, month)),
    [project, report, month],
  );
  const season = (id: string) => (month ? monthState(speciesById.get(id), month) : undefined);
  const keyOf = useMemo(() => new Map(key.map((e) => [e.id, e])), [key]);
  const kc = (sid: string) => keyOf.get(sid)?.colour ?? driftColour(sid);
  const ke = (sid: string) => keyOf.get(sid)?.edge ?? '#555';
  const [keyPref, setKeyPref] = useState<boolean | null>(null);
  // desktop: the plant key lives in the Layers panel, not on the plan
  const keyShown = key.length > 0 && st.tool === 'select' && !desk;
  const keyOpen = keyShown && (keyPref ?? size.w >= 700);

  // size tracking
  const lastFit = useRef(0);
  const lotRef = useRef(project.site.lot);
  lotRef.current = project.site.lot;
  const projRef = useRef(project);
  projRef.current = project;
  /** Set when a fit was skipped because the stage was too small (phone sheet open). */
  const fitPending = useRef(false);
  /** When a fit was last asked for (open, apply, Fit button). */
  const fitAsked = useRef(0);
  /** When the gardener last zoomed or panned by hand. */
  const userMoved = useRef(0);
  /** Fit the whole lot in view (on open, after the lot is redrawn, and from the Fit button). */
  const fitNow = () => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const g = getState();
    const sb = g.fitTo === 'selection' ? selectionBounds(projRef.current, g.selected) : null;
    // the calm editor frames a new bed tightly, clear of the plant key and the tour card
    const snug = g.beginner && g.fitTo === 'auto' && !sb;
    const b = sb ?? fitBounds(projRef.current, g.fitTo === 'selection' ? 'lot' : g.fitTo, snug);
    const phone = r.width < 700;
    // Desktop: the side panels are grid columns, so the stage is already clear of them;
    // leave room for the scale bar and north arrow (top), the tool hint while drawing,
    // and the bottom toolbar, plant chip and zoom controls.
    // Phone: room for the tool hint (top), zoom buttons (right; touch taps snap to nearby
    // buttons) and scale bar (bottom), so the lot corners stay tappable while drawing.
    const pad = deskRef.current
      ? { l: 32, r: 84, t: 120, b: 116 }
      : snug && phone
        ? { l: 16, r: 16, t: 64, b: 150 }
        : { l: phone ? 16 : 28, r: 70, t: phone ? 144 : 116, b: phone ? 76 : 48 };
    // A stage squeezed by the phone sheet gives a useless zoomed-out fit (and with it a
    // huge snapping reach in plan units). Fit later, once the stage is big enough again.
    const v = fitView(
      b,
      r.width,
      r.height,
      pad,
      deskRef.current ? { minSpan: sb ? 4 : 0 } : { maxK: 200 },
    );
    if (!v) {
      fitPending.current = true;
      return;
    }
    fitPending.current = false;
    lastFit.current = performance.now();
    setView(v);
  };
  useEffect(() => {
    const el = svgRef.current!;
    let last = el.getBoundingClientRect();
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: r.width, h: r.height });
      // keep the middle of the plan in the middle when the panel opens or closes
      const dx = (r.width - last.width) / 2;
      const dy = (r.height - last.height) / 2;
      last = r;
      if (!dx && !dy) return;
      // a fit asked for moments ago (a plan just opened, then its panel or sheet slid in)
      // is redone for the new stage size rather than shifted
      const settling = performance.now() - fitAsked.current < 900;
      if ((fitPending.current || settling) && getState().draft.length === 0) {
        queueMicrotask(fitNow);
        return;
      }
      setView((v) => {
        const next = { ...v, tx: v.tx + dx, ty: v.ty + dy };
        // if the shift would push the lot out of view, fit it again instead
        const b = bounds(lotRef.current);
        const x0 = next.tx + b.x * next.k;
        const y0 = next.ty + b.y * next.k;
        const x1 = x0 + b.w * next.k;
        const y1 = y0 + b.h * next.k;
        const wasIn = viewRef.current.inView;
        // never refit (change the zoom) while a shape is being drawn: only shift it
        if (
          getState().draft.length === 0 &&
          wasIn &&
          (x0 < 0 || y0 < 0 || x1 > r.width || y1 > r.height)
        ) {
          queueMicrotask(fitNow);
          return v;
        }
        return next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit lot in view when asked (project opened, lot redrawn, Fit button)
  useLayoutEffect(() => {
    fitAsked.current = performance.now();
    fitNow();
    const t = requestAnimationFrame(() => requestAnimationFrame(fitNow));
    // once more after the side panel / bottom sheet has settled
    const t2 = setTimeout(() => {
      // not if the gardener has already zoomed or panned since the fit was asked for
      if (userMoved.current > fitAsked.current) return;
      if (getState().draft.length === 0 && !getState().aiPreview) fitNow();
    }, 350);
    return () => {
      cancelAnimationFrame(t);
      clearTimeout(t2);
    };
  }, [st.fitRev, project.id]);

  // AI preview: pan/zoom so every changed item sits in the clear area above the preview
  // card (phone) or the whole stage (desktop), instead of under the card.
  const fitDiff = () => {
    const el = svgRef.current;
    const pv = getState().aiPreview;
    if (!el || !pv) return;
    const b = diffBounds(pv, getState().session!.project);
    if (!b) return;
    const r = el.getBoundingClientRect();
    const card = document.querySelector('.ai-float')?.getBoundingClientRect();
    const btn = document.querySelector('.ai-show-plan')?.getBoundingClientRect();
    // clear of the plant key chip (top-left) and the 'show the plan' button
    const top = Math.max(r.width < 700 ? 60 : 24, btn ? btn.bottom - r.top + 8 : 0);
    const bottom = card && card.height ? Math.max(48, r.bottom - card.top + 12) : 48;
    const pad = { l: 24, r: 64, t: top, b: bottom };
    const aw = r.width - pad.l - pad.r;
    const ah = r.height - pad.t - pad.b;
    if (aw < 80 || ah < 80) return;
    // at least 4 m across, so a single plant isn't blown up to fill the screen
    const w = Math.max(b.w, 4);
    const h = Math.max(b.h, 4);
    const k = Math.max(2, Math.min(aw / w, ah / h, 80));
    setView({
      k,
      tx: pad.l + aw / 2 - (b.x + b.w / 2) * k,
      ty: pad.t + ah / 2 - (b.y + b.h / 2) * k,
    });
  };
  const floatShown = !!st.aiPreview && !(st.panel === 'ai' && st.sheetOpen);
  useLayoutEffect(() => {
    if (!st.aiPreview) return;
    fitDiff();
    // the preview card renders in the same pass; measure it again once laid out
    const t = requestAnimationFrame(() => requestAnimationFrame(fitDiff));
    return () => cancelAnimationFrame(t);
  }, [st.aiPreview, floatShown]);

  // remember whether the whole lot is on screen (used when the stage resizes)
  const viewRef = useRef({ inView: true });
  {
    const b = bounds(project.site.lot);
    const x0 = view.tx + b.x * view.k;
    const y0 = view.ty + b.y * view.k;
    viewRef.current.inView =
      x0 >= -1 && y0 >= -1 && x0 + b.w * view.k <= size.w + 1 && y0 + b.h * view.k <= size.h + 1;
  }
  const toWorld = (sx: number, sy: number, v = view): Vec2 => [
    (sx - v.tx) / v.k,
    (sy - v.ty) / v.k,
  ];
  const local = (e: PointerEvent | WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const vertices = useMemo(() => {
    const v: Vec2[] = [...project.site.lot];
    if (project.site.house) v.push(...project.site.house.footprint);
    project.site.hardscape.forEach((h) => v.push(...h.polygon));
    project.planting.beds.forEach((b) => v.push(...b.polygon));
    return v;
  }, [project]);
  const snap = (w: Vec2): Vec2 =>
    snapPoint(w, {
      step: snapStep(st.units),
      enabled: st.snap,
      // the draft's own corners don't attract new taps (that collapsed shapes on small
      // screens); only its first corner does, so the outline can be closed on it
      vertices: st.draft.length ? [...vertices, st.draft[0]!] : vertices,
      // at most 0.6 m (2 ft), however far the plan is zoomed out
      reach: Math.min(10 / view.k, 0.6),
    });

  const drawing = POLY_TOOLS.includes(st.tool) || LINE_TOOLS.includes(st.tool);
  const freehandOn = st.tool === 'drift' && st.opts.freehand;

  function zoomAt(sx: number, sy: number, factor: number) {
    userMoved.current = performance.now();
    setView((v) =>
      deskRef.current ? zoomAround(v, sx, sy, factor) : zoomAround(v, sx, sy, factor, PHONE_ZOOM),
    );
  }
  const zoomCentre = (factor: number) => zoomAt(size.w / 2, size.h / 2, factor);

  // Space held (desktop) pans with any tool, like the Hand tool
  const spaceRef = useRef(false);
  const [spacePan, setSpacePan] = useState(false);
  useLayoutEffect(() => {
    if (!desk) return;
    const busy = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el || !el.closest) return false;
      return !!el.closest(
        'input, textarea, select, [contenteditable], [data-id], .side, .layers, .dialog, .menu, .modal-back, .site-menu',
      );
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !busy(e.target) && !getState().infoId) {
        e.preventDefault();
        if (!spaceRef.current) {
          spaceRef.current = true;
          setSpacePan(true);
        }
        return;
      }
      const sc =
        busy(e.target) && (e.target as HTMLElement).closest?.('input, textarea, select')
          ? null
          : shortcutFor(e, true);
      if (sc?.kind === 'zoom' && !getState().dialog && !getState().infoId) {
        e.preventDefault();
        const r = svgRef.current?.getBoundingClientRect();
        if (!r) return;
        if (sc.dir === 0) setView((v) => zoomTo(v, r.width / 2, r.height / 2, BASE_K));
        else zoomAt(r.width / 2, r.height / 2, sc.dir > 0 ? 1.25 : 0.8);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceRef.current) {
        e.preventDefault();
        spaceRef.current = false;
        setSpacePan(false);
      }
    };
    const blur = () => {
      spaceRef.current = false;
      setSpacePan(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [desk]);
  const panTool = st.tool === 'hand' || spacePan;

  // ---- desktop direct manipulation (Select tool): pick, marquee, drag, shape ----
  const ovl = useRef<OverlayApi | null>(null);
  const dg = useRef<DeskGesture | null>(null);
  const lastClick = useRef<{ x: number; y: number; t: number } | null>(null);
  const hoverRaf = useRef(0);
  const moveRaf = useRef(0);
  const pendingMove = useRef<{ pt: { x: number; y: number }; mod: boolean; shift: boolean } | null>(
    null,
  );
  /** Ids under a page point, top-most painted first (handles and overlays excluded). */
  const idsAt = (cx: number, cy: number): string[] => {
    const svg = svgRef.current;
    if (!svg) return [];
    const out: string[] = [];
    for (const el of document.elementsFromPoint(cx, cy)) {
      if (!svg.contains(el)) continue;
      const id = el.closest('[data-id]')?.getAttribute('data-id');
      if (id && !out.includes(id)) out.push(id);
    }
    // hidden and locked things (Layers panel) can't be picked
    return pickable(out, blockedRef.current);
  };
  const deskSelect = desk && st.tool === 'select' && !spacePan && !st.aiPreview;

  /** Start moving the selection: collect its elements and the snap targets once. */
  function beginMove(d: DeskGesture) {
    const svg = svgRef.current!;
    const p = getState().session!.project;
    const ids = getState().multi;
    const moved = expandMove(p, ids);
    if (moved.includes(HOUSE_ID))
      for (const o of [...(p.site.house?.doors ?? []), ...(p.site.house?.windows ?? [])])
        if (!moved.includes(o.id)) moved.push(o.id);
    const movedSet = new Set(moved);
    const els: SVGElement[] = moved.flatMap((id) => [
      ...svg.querySelectorAll<SVGElement>(`.world [data-id="${CSS.escape(id)}"]`),
    ]);
    // The moved things are copied into their own small SVG layer stacked on the plan, and
    // the drag only shifts that layer with a CSS transform (compositor work, no repaint of
    // the big plan). The originals are hidden, or stay put for an Alt-drag copy.
    const NS = 'http://www.w3.org/2000/svg';
    const layer = document.createElementNS(NS, 'svg');
    layer.setAttribute('class', `drag-layer${d.alt ? ' copy' : ''}`);
    layer.setAttribute('width', `${size.w}`);
    layer.setAttribute('height', `${size.h}`);
    const wg = document.createElementNS(NS, 'g');
    wg.setAttribute('transform', `translate(${view.tx} ${view.ty}) scale(${view.k})`);
    for (const el of els) {
      const c = el.cloneNode(true) as SVGElement;
      c.removeAttribute('data-id');
      c.removeAttribute('tabindex');
      // keep the layer opacity the original had from its parent group
      const op = (el.parentNode as SVGElement | null)?.getAttribute?.('opacity');
      if (op) c.setAttribute('opacity', op);
      wg.appendChild(c);
    }
    layer.appendChild(wg);
    svg.parentNode!.insertBefore(layer, svg.nextSibling);
    if (!d.alt) for (const el of els) el.style.visibility = 'hidden';
    d.els = els;
    d.layer = layer;
    d.ids = ids;
    d.box = unionBox(ids.map((id) => itemBox(p, id, LOOKUPS)));
    const others: PBox[] = [];
    for (const id of selectableIds(p)) {
      if (movedSet.has(id)) continue;
      const k = hitKind(p, id);
      if (k === 'zone' || k === 'patch' || k === 'plant') continue;
      const b = itemBox(p, id, LOOKUPS);
      if (b) others.push(b);
    }
    others.push(bounds(p.site.lot));
    d.targets = snapTargets(others);
    // planting that sits in a bed which isn't moving must stay in that bed
    d.constrained = [];
    if (!d.alt)
      for (const id of moved) {
        const loc = locate(p, id);
        if (!loc || loc.where !== 'planting') continue;
        const c = loc.collection;
        if (
          c !== 'planting.drifts' &&
          c !== 'planting.matrix' &&
          c !== 'planting.scatter' &&
          c !== 'planting.plants'
        )
          continue;
        const q = repPoint(loc.item);
        const bed = q && p.planting.beds.find((b) => pointInPoly(q, b.polygon));
        if (q && bed && !movedSet.has(bed.id)) d.constrained.push({ q, bed: bed.polygon });
      }
    svg.classList.add('dragging');
    if (d.alt) svg.classList.add('copying');
    ovl.current?.set({ hoverId: null });
  }

  /** One frame of a selection drag (pointer moves are batched to animation frames). */
  function dragFrame(d: DeskGesture, pt: { x: number; y: number }, noSnap: boolean) {
    const g = gesture.current;
    if (!g) return;
    const t0 = performance.now();
    const w = toWorld(pt.x, pt.y, g.view);
    const raw: Vec2 = [w[0] - g.world[0], w[1] - g.world[1]];
    const s = getState();
    const r =
      noSnap || !s.snap || !d.box
        ? {
            by: [Math.round(raw[0] * 1000) / 1000, Math.round(raw[1] * 1000) / 1000] as Vec2,
            guides: [],
          }
        : snapMove(d.box, raw, d.targets, { grid: snapStep(s.units), reach: 8 / g.view.k });
    d.by = r.by;
    if (d.layer)
      d.layer.style.transform = `translate3d(${r.by[0] * g.view.k}px, ${r.by[1] * g.view.k}px, 0)`;
    const bad = d.constrained.some(
      (c) => !pointInPoly([c.q[0] + r.by[0], c.q[1] + r.by[1]], c.bed),
    );
    ovl.current?.set({ dragBy: r.by, guides: r.guides, bad });
    if (d.box) publishAnchor(d.box, r.by);
    // drag performance probe: tests set window.__fstgDragMs = [] to collect frame costs
    (window as unknown as { __fstgDragMs?: number[] }).__fstgDragMs?.push(performance.now() - t0);
  }

  /** One frame of a handle drag: vertex, midpoint, corner or rotate. */
  function handleFrame(d: DeskGesture, w: Vec2, noSnap: boolean, shift: boolean) {
    const s = getState();
    const p = s.session!.project;
    const h = d.handle!;
    if (h.startsWith('v:') || h.startsWith('m:')) {
      const base = d.basePoly!;
      const others = vertices.filter((v) => !base.some((b) => b[0] === v[0] && b[1] === v[1]));
      const q = snapPoint(w, {
        step: snapStep(s.units),
        enabled: s.snap && !noSnap,
        vertices: others,
        reach: Math.min(10 / view.k, 0.6),
      });
      const i = Number(h.slice(2));
      const poly = h[0] === 'v' ? base.map((v, j) => (j === i ? q : v)) : insertVertex(base, i, q);
      d.preview = poly;
      ovl.current?.set({ preview: poly });
      return;
    }
    const loc = locate(p, d.pickId!);
    if (!loc || !('item' in loc)) return;
    const o = loc.item as unknown as PlacedObject;
    const t = objectTypeById.get(o.typeId);
    if (h === 'r') {
      const a = rotateAngle(o.at, w, shift);
      d.angle = a;
      d.preview = objectFootprint({ ...o, rotation: a }, t);
    } else {
      const c = h.slice(2).split(',').map(Number) as [number, number];
      const r = resizeFromCorner(o, objectSize(o, t), c, w);
      d.resize = r;
      const round = t?.footprint.shape === 'circle';
      d.preview = objectFootprint(
        {
          ...o,
          at: r.at,
          params: round
            ? { ...o.params, diameter: r.w }
            : { ...o.params, length: r.w, depth: r.d, width: r.w },
        },
        t,
      );
    }
    ovl.current?.set({ preview: d.preview });
  }

  function finishHandle(d: DeskGesture) {
    ovl.current?.set({ preview: null });
    const p = getState().session!.project;
    const id = d.pickId!;
    const h = d.handle!;
    if (!d.preview) return;
    if (h.startsWith('v:') || h.startsWith('m:')) {
      if (selfIntersects(d.preview)) return toast('The outline would cross itself.', 'error');
      run(reshapeCommands(p, id, d.preview), h[0] === 'm' ? 'Add corner' : 'Move corner');
    } else if (h === 'r' && d.angle !== undefined) {
      const o = (locate(p, id) as unknown as { item: PlacedObject }).item;
      const delta = d.angle - o.rotation;
      if (Math.abs(delta) > 1e-6) run(rotateCommands(p, id, delta), 'Rotate');
    } else if (d.resize)
      run(
        [{ type: 'resizeObject', id, width: d.resize.w, depth: d.resize.d, at: d.resize.at }],
        'Resize',
      );
  }

  function publishAnchor(b: PBox | null, by: Vec2 = [0, 0]) {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || !b) return publishSelectionAnchor(null);
    publishSelectionAnchor({
      x: r.left + view.tx + (b.x + by[0]) * view.k,
      y: r.top + view.ty + (b.y + by[1]) * view.k,
      w: b.w * view.k,
      h: b.h * view.k,
    });
  }

  function onDeskDown(e: PointerEvent, pt: { x: number; y: number }, world: Vec2) {
    const s = getState();
    const p = s.session!.project;
    const hEl = (e.target as Element).closest?.('[data-handle]');
    const handle = hEl?.getAttribute('data-handle') ?? null;
    if (handle && s.selected) {
      const id = s.selected;
      if (handle.startsWith('v:') && e.altKey) {
        const poly = removeVertex(outlinePoints(p, id), Number(handle.slice(2)));
        if (!poly) toast('An outline needs at least 3 corners.', 'error');
        else run(reshapeCommands(p, id, poly), 'Remove corner');
        return;
      }
      dg.current = {
        ...NEW_DG,
        kind: 'handle',
        handle,
        pickId: id,
        basePoly: outlinePoints(p, id),
      };
      gesture.current = { start: pt, world, id, moved: false, kind: 'none', view };
      return;
    }
    const ordered = orderHits(p, idsAt(e.clientX, e.clientY));
    const deep = e.metaKey || e.ctrlKey;
    const lc = lastClick.current;
    const cur = s.multi;
    // a repeat click on the same spot cycles through stacked things (on release)
    const cycling =
      !!lc &&
      Math.hypot(lc.x - pt.x, lc.y - pt.y) < 5 &&
      performance.now() - lc.t < 1500 &&
      cur.length === 1 &&
      ordered.length > 1 &&
      ordered.includes(cur[0]!);
    const id = cycling ? cur[0]! : pickFrom(ordered, { deep });
    // pressing where something already selected lies (under the top item) drags the
    // selection; a plain click there still picks the top item (on release)
    const held = !e.shiftKey && !cycling && ordered.some((x) => cur.includes(x));
    if (id && !e.shiftKey && !cur.includes(id) && !held)
      setState({ multi: [id], panel: 'details' });
    // sun, soil and wet zones cover big areas: a press-drag on one that isn't selected draws
    // a marquee (a plain click still selects it)
    const zone = !!id && !cur.includes(id) && !held && hitKind(p, id) === 'zone';
    dg.current = {
      ...NEW_DG,
      kind: id && !zone ? 'move' : 'marquee',
      zoneClick: zone,
      pickId: id,
      ordered,
      cycling,
      deep,
      shift: e.shiftKey,
      alt: e.altKey,
    };
    gesture.current = { start: pt, world, id, moved: false, kind: 'none', view };
  }

  function onDeskMove(d: DeskGesture, pt: { x: number; y: number }, mod: boolean, shift: boolean) {
    const g = gesture.current!;
    if (d.kind === 'marquee') {
      const a = g.world;
      const b = toWorld(pt.x, pt.y, g.view);
      ovl.current?.set({
        marquee: {
          x: Math.min(a[0], b[0]),
          y: Math.min(a[1], b[1]),
          w: Math.abs(a[0] - b[0]),
          h: Math.abs(a[1] - b[1]),
        },
      });
      return;
    }
    if (d.kind === 'handle') return handleFrame(d, toWorld(pt.x, pt.y, g.view), mod, shift);
    if (d.shift && !d.started) {
      // Shift-drag on an unselected item adds it first, then moves the lot
      const cur = getState().multi;
      if (d.pickId && !cur.includes(d.pickId)) setState({ multi: [...cur, d.pickId] });
    }
    if (!d.started) {
      d.started = true;
      beginMove(d);
    }
    dragFrame(d, pt, mod);
  }

  function onDeskUp(d: DeskGesture, moved: boolean, pt: { x: number; y: number }) {
    const svg = svgRef.current;
    if (d.kind === 'handle') {
      if (moved) finishHandle(d);
      return;
    }
    if (d.kind === 'marquee') {
      const m = ovl.current?.get().marquee ?? null;
      ovl.current?.set({ marquee: null });
      if (!moved || !m) {
        if (d.zoneClick && d.pickId)
          setState({
            multi: d.shift ? toggleIn(getState().multi, d.pickId) : [d.pickId],
            panel: 'details',
          });
        else if (!d.shift) setState({ selected: null });
        lastClick.current = d.zoneClick ? { x: pt.x, y: pt.y, t: performance.now() } : null;
        return;
      }
      const p = getState().session!.project;
      const hits = pickable(marqueeHits(p, m, LOOKUPS), blockedRef.current);
      const cur = getState().multi;
      setState({ multi: d.shift ? [...cur, ...hits.filter((x) => !cur.includes(x))] : hits });
      return;
    }
    if (!moved || !d.started) {
      // a click on an item
      const cur = getState().multi;
      if (d.shift && d.pickId) setState({ multi: toggleIn(cur, d.pickId) });
      else if (d.cycling && cur[0]) {
        const next = pickFrom(d.ordered, { cycle: true, current: cur[0], deep: d.deep });
        if (next) setState({ multi: [next], panel: 'details' });
      } else if (d.pickId) setState({ multi: [d.pickId], panel: 'details' });
      lastClick.current = { x: pt.x, y: pt.y, t: performance.now() };
      return;
    }
    lastClick.current = null;
    svg?.classList.remove('dragging', 'copying');
    ovl.current?.set({ dragBy: null, guides: [], bad: false });
    // drop the drag layer once the plan has redrawn the result (no flash of the old spot)
    const done = () => {
      d.layer?.remove();
      for (const el of d.els) el.style.visibility = '';
    };
    const by = d.by;
    const p = getState().session!.project;
    const bad = d.constrained.some((c) => !pointInPoly([c.q[0] + by[0], c.q[1] + by[1]], c.bed));
    if ((!by[0] && !by[1]) || bad) {
      done();
      if (bad)
        toast('Drifts and plants stay inside their bed. Move the bed to take them along.', 'error');
      return;
    }
    if (d.alt) duplicateSelected(by);
    else
      run(moveManyCommands(p, d.ids, by), d.ids.length > 1 ? `Move ${d.ids.length} items` : 'Move');
    requestAnimationFrame(done);
  }

  function onPointerDown(e: PointerEvent) {
    if (getState().aiPreview) return;
    const el = svgRef.current!;
    el.setPointerCapture?.(e.pointerId);
    const pt = local(e);
    // a new primary pointer means no other finger is down: drop any stale entries
    if (e.isPrimary) {
      pointers.current.clear();
      pinch.current = null;
    }
    pointers.current.set(e.pointerId, pt);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      pinch.current = {
        d: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        view,
      };
      gesture.current = null;
      setDrag(null);
      setFreehand(null);
      return;
    }
    const target = (e.target as Element).closest?.('[data-id]');
    const id = target?.getAttribute('data-id') ?? null;
    const world = toWorld(pt.x, pt.y);
    // the Hand tool, a held Space or the middle button only ever pan
    const panOnly = st.tool === 'hand' || spaceRef.current || e.button === 1;
    if (deskSelect && !panOnly && e.button === 0 && !freehandOn) {
      onDeskDown(e, pt, world);
      return;
    }
    let kind: 'pan' | 'move' | 'draw' | 'none' = 'pan';
    if (!panOnly && st.tool === 'select' && id && id === st.selected) kind = 'move';
    if (!panOnly && freehandOn) {
      kind = 'draw';
      setFreehand([world]);
    }
    if (panOnly) el.classList.add('panning');
    gesture.current = { start: pt, world, id, moved: false, kind, view, panOnly };
  }

  function onPointerMove(e: PointerEvent) {
    const pt = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, pt);
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const p0 = pinch.current;
      const k = Math.max(1.5, Math.min(400, (p0.view.k * d) / (p0.d || 1)));
      const wx = (p0.mid.x - p0.view.tx) / p0.view.k;
      const wy = (p0.mid.y - p0.view.ty) / p0.view.k;
      setView({ k, tx: mid.x - wx * k, ty: mid.y - wy * k });
      return;
    }
    const g = gesture.current;
    if (desk) planCursor.at = toWorld(pt.x, pt.y);
    if (!g) {
      if (drawing && e.pointerType === 'mouse') setHover(snap(toWorld(pt.x, pt.y)));
      if (deskSelect && e.pointerType === 'mouse' && e.buttons === 0) {
        const cx = e.clientX;
        const cy = e.clientY;
        const deep = e.metaKey || e.ctrlKey;
        cancelAnimationFrame(hoverRaf.current);
        hoverRaf.current = requestAnimationFrame(() => {
          const p = getState().session?.project;
          if (!p || !ovl.current) return;
          const onHandle = document.elementFromPoint(cx, cy)?.closest('[data-handle]');
          const id = onHandle ? null : pickFrom(orderHits(p, idsAt(cx, cy)), { deep });
          if (ovl.current.get().hoverId !== id) ovl.current.set({ hoverId: id });
          publishPlanHover({ id, x: cx, y: cy });
        });
      }
      return;
    }
    const dx = pt.x - g.start.x;
    const dy = pt.y - g.start.y;
    if (!g.moved && Math.hypot(dx, dy) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;
    const d = dg.current;
    if (d) {
      // batch pointer moves into animation frames: one transform write per frame
      const first = !pendingMove.current;
      pendingMove.current = { pt, mod: e.metaKey || e.ctrlKey, shift: e.shiftKey };
      if (first)
        moveRaf.current = requestAnimationFrame(() => {
          const m = pendingMove.current;
          pendingMove.current = null;
          if (m && dg.current === d) onDeskMove(d, m.pt, m.mod, m.shift);
        });
      return;
    }
    if (g.kind === 'pan') {
      userMoved.current = performance.now();
      setView({ k: g.view.k, tx: g.view.tx + dx, ty: g.view.ty + dy });
    } else if (g.kind === 'move' && g.id) {
      const w = toWorld(pt.x, pt.y, g.view);
      const raw: Vec2 = [w[0] - g.world[0], w[1] - g.world[1]];
      const s = st.snap ? snapStep(st.units) : 0.001;
      setDrag({ id: g.id, by: [Math.round(raw[0] / s) * s, Math.round(raw[1] / s) * s] });
    } else if (g.kind === 'draw') {
      const w = toWorld(pt.x, pt.y, g.view);
      setFreehand((f) => (f && dist(f[f.length - 1]!, w) > 3 / view.k ? [...f, w] : f));
    }
  }

  function onPointerUp(e: PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (pointers.current.size < 2) pinch.current = null;
      return;
    }
    const g = gesture.current;
    gesture.current = null;
    svgRef.current?.classList.remove('panning');
    if (!g || g.panOnly) return;
    const d = dg.current;
    dg.current = null;
    if (d) {
      cancelAnimationFrame(moveRaf.current);
      const m = pendingMove.current;
      pendingMove.current = null;
      if (m && g.moved) onDeskMove(d, m.pt, m.mod, m.shift);
      onDeskUp(d, g.moved, g.start);
      return;
    }
    if (g.kind === 'draw' && freehand) {
      const pts = simplify(freehand, 0.12);
      setFreehand(null);
      if (g.moved && pts.length >= 3) addPolygon('drift', pts);
      return;
    }
    if (g.kind === 'move' && drag) {
      const by = drag.by;
      setDrag(null);
      if (by[0] || by[1]) run(moveCommands(getState().session!.project, drag.id, by), 'Move');
      return;
    }
    if (g.moved) return;
    // a tap
    const w = toWorld(g.start.x, g.start.y);
    if (st.tool === 'select') {
      setState({ selected: g.id, panel: g.id ? 'details' : getState().panel });
      return;
    }
    if (drawing && st.draft.length >= 3 && POLY_TOOLS.includes(st.tool)) {
      const first = st.draft[0]!;
      if (dist(first, w) * view.k < 14) {
        finishDraft();
        return;
      }
    }
    tapPoint(snap(w));
  }

  // the wheel and a pinch zoom around the cursor; a trackpad's two-finger drag pans
  const lastPanAt = useRef(-Infinity);
  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const now = performance.now();
    userMoved.current = now;
    if (classifyWheel(e, now, lastPanAt.current) === 'pan') {
      lastPanAt.current = now;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      setView((v) => ({ ...v, tx: v.tx - dx, ty: v.ty - dy }));
      return;
    }
    const pt = local(e);
    zoomAt(pt.x, pt.y, wheelZoomFactor(e));
  }

  useEffect(() => {
    const el = svgRef.current!;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // test/automation hook: plan metres -> page pixels
  (window as unknown as { __fstgPlan: unknown }).__fstgPlan = {
    view: () => ({ ...view }),
    /** The selection's bounds on the page (see anchor.ts). */
    selectionBox: () => getSelectionAnchor(),
    /** The id a desktop click at page point (x, y) would pick (tests find spots with it). */
    pickAt: (x: number, y: number, deep = false) =>
      pickFrom(orderHits(project, idsAt(x, y)), { deep }),
    /** Every id stacked under a page point, in click-priority order. */
    stackAt: (x: number, y: number) => orderHits(project, idsAt(x, y)),
    toPage: (w: Vec2) => {
      const r = svgRef.current?.getBoundingClientRect();
      return r ? [r.left + view.tx + w[0] * view.k, r.top + view.ty + w[1] * view.k] : null;
    },
    // changes whenever the plan moves on screen (view, size or position), so tests can wait
    // for it to stop changing before they tap
    settleKey: () => {
      const r = svgRef.current?.getBoundingClientRect();
      return r
        ? [view.tx, view.ty, view.k, r.left, r.top, r.width, r.height]
            .map((v) => v.toFixed(2))
            .join('|')
        : '';
    },
  };
  // the panels around the plan (Layers rows, library drag) reach it through planBus
  planApi.setHover = (id) =>
    ovl.current?.set(
      Array.isArray(id)
        ? { hoverId: null, hiIds: [...id] }
        : { hoverId: id as string | null, hiIds: [] },
    );
  planApi.toWorld = (cx, cy) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || cx < r.left || cy < r.top || cx > r.right || cy > r.bottom) return null;
    return toWorld(cx - r.left, cy - r.top);
  };
  planApi.previewSwap = (id, colour) => {
    const svg = svgRef.current;
    if (!svg) return;
    svg.querySelectorAll<SVGElement>('[data-swap-preview]').forEach((el) => {
      el.setAttribute('fill', el.getAttribute('data-swap-preview')!);
      el.removeAttribute('data-swap-preview');
    });
    if (!id || !colour) return;
    const g = svg.querySelector(`.world [data-id="${CSS.escape(id)}"]`);
    g?.querySelectorAll<SVGElement>('path.drift, path.matrix-ground, circle.single, .dot').forEach(
      (el) => {
        el.setAttribute('data-swap-preview', el.getAttribute('fill') ?? '');
        el.setAttribute('fill', colour);
      },
    );
  };
  planApi.reveal = (id) => {
    const b = itemBox(projRef.current, id, LOOKUPS);
    if (!b) return;
    const x0 = view.tx + b.x * view.k;
    const y0 = view.ty + b.y * view.k;
    const x1 = x0 + b.w * view.k;
    const y1 = y0 + b.h * view.k;
    const m = 60;
    if (x0 >= m && y0 >= m && x1 <= size.w - m && y1 <= size.h - m) return;
    userMoved.current = performance.now();
    setView((v) => ({
      ...v,
      tx: size.w / 2 - (b.x + b.w / 2) * v.k,
      ty: size.h / 2 - (b.y + b.h / 2) * v.k,
    }));
  };
  // where the selection sits on the page, for UI anchored to it (UX-3's action bar)
  useLayoutEffect(() => {
    if (!desk || st.aiPreview) return publishSelectionAnchor(null);
    publishAnchor(unionBox(st.multi.map((id) => itemBox(project, id, LOOKUPS))));
  });
  const k = view.k;
  const px = (n: number) => n / k; // screen px -> metres
  // Select can cross modes; drawing still respects the phone's current tool set.
  const pick = pickLayers(st.tool, st.mode, desk || st.tool === 'select');
  const siteSel = pick !== 'plant' && st.tool === 'select';
  const plantSel = pick !== 'site' && st.tool === 'select';
  const sel = st.selected;
  const off = (id: string) =>
    drag && drag.id === id ? `translate(${drag.by[0]} ${drag.by[1]})` : undefined;
  const hit = (on: boolean) => ({ 'pointer-events': on ? 'visiblePainted' : 'none' }) as const;
  const a11y = (id: string, name: string, on: boolean) =>
    on
      ? {
          'data-id': id,
          tabindex: 0,
          role: 'button' as const,
          'aria-label': name,
          'aria-pressed': st.multi.includes(id),
          onKeyDown: (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setState({ selected: id, panel: 'details' });
            }
          },
        }
      : {};

  const site = project.site;
  const pl = project.planting;
  const S = (w: Vec2): [number, number] => [view.tx + w[0] * k, view.ty + w[1] * k];
  const sbox = (pts: readonly Vec2[]): Box => {
    const b = bounds(pts);
    return [
      view.tx + b.x * k,
      view.ty + b.y * k,
      view.tx + (b.x + b.w) * k,
      view.ty + (b.y + b.h) * k,
    ];
  };
  const shift = (id: string, q: [number, number]): [number, number] =>
    drag && drag.id === id ? [q[0] + drag.by[0] * k, q[1] + drag.by[1] * k] : q;
  const pavingKinds = [
    ...new Set([
      ...site.hardscape.map((h) => h.kind),
      ...(pl.lawn.length ? ['lawn'] : []),
      ...(project.objects.some((o) => objectTypeById.get(o.typeId)?.category === 'path')
        ? ['path']
        : []),
    ]),
  ];
  const showNums = !desk || st.shell.numbers;
  // Anchor warnings to the bed, but keep the affected items for click selection.
  const showPins = desk && !st.aiPreview && st.shell.pins;
  const pins = useMemo(() => {
    // none on the selection, none over its handles, none when zoomed far out; zoomed
    // out a little, pins that crowd each other merge into one
    if (!showPins || k < FAR_K) return [];
    const toPx = (w: Vec2) => [view.tx + w[0] * k, view.ty + w[1] * k] as const;
    const parent = new Map<string, string>();
    for (const bed of project.planting.beds)
      for (const id of carriedBy(project, bed.id)) parent.set(id, bed.id);
    const members = new Map<string, Set<string>>();
    const issues = report.issues.flatMap((issue) => {
      const id = issue.itemId;
      if (!id || issue.severity === 'info' || st.multi.includes(id) || hiddenSet.has(id)) return [];
      const anchor = parent.get(id) ?? id;
      const ids = members.get(anchor) ?? new Set<string>();
      ids.add(id);
      members.set(anchor, ids);
      return [{ ...issue, itemId: anchor }];
    });
    const all = checkPins(
      issues,
      (id) =>
        st.hidden.includes(id) || st.multi.includes(id) ? null : selectionBounds(project, id),
      26 / Math.max(k, 1),
    );
    let sel: PxBox | null = null;
    for (const id of st.multi) {
      // the box the handles are drawn on (outline + crown), as the selection overlay uses
      const b = itemBox(project, id, LOOKUPS);
      if (!b) continue;
      const [x0, y0] = toPx([b.x, b.y]);
      const [x1, y1] = toPx([b.x + b.w, b.y + b.h]);
      sel = sel
        ? [Math.min(sel[0], x0), Math.min(sel[1], y0), Math.max(sel[2], x1), Math.max(sel[3], y1)]
        : [x0, y0, x1, y1];
    }
    return clusterPins(yieldToSelection(all, sel, toPx), k, toPx).map((pin) => {
      const itemIds = pin.itemIds.flatMap((id) => Array.from(members.get(id) ?? [id]));
      return { ...pin, itemIds, itemId: itemIds[0]! };
    });
  }, [showPins, report, project, st.hidden, hiddenSet, st.multi, view]);
  const pavingLabels = site.hardscape.flatMap((h) => {
    if (h.kind !== 'drive' && h.kind !== 'walk') return [];
    const [x, y] = shift(h.id, S(pointOnSurface(shapeOf(h.polygon))));
    const [l, t, r, b] = sbox(h.polygon);
    const half = h.kind === 'drive' ? 30 : 17;
    if (Math.max(r - l, b - t) < 2 * half) return [];
    const vertical = b - t > r - l;
    return [
      {
        id: h.id,
        text: h.kind === 'drive' ? 'Driveway' : 'Walk',
        x,
        y,
        vertical,
        w: vertical ? 9 : half,
        h: vertical ? half : 9,
      },
    ];
  });
  const placed = useMemo(() => {
    const L: LabelSpec[] = [];
    const W = (x: number, y: number): Vec2 => [(x - view.tx) / k, (y - view.ty) / k];
    const inShape = (sh: Shape) => (x: number, y: number) => contains(sh, W(x, y));

    if (site.house)
      L.push({
        key: 'house',
        text: 'House',
        cls: 'lbl-site',
        fs: 12,
        at: shift(HOUSE_ID, S(centroidOf(site.house.footprint))),
        priority: 0,
        inside: sbox(site.house.footprint),
        leader: false,
        onWalls: true,
      });
    for (const b of pl.beds) {
      const number = folio(1 + fullProject.planting.beds.findIndex((x) => x.id === b.id));
      const name = b.label ? `${number} · ${b.label}` : number;
      const rule = bedLabelRule(name, k);
      const bb = sbox(b.polygon);
      L.push({
        key: b.id,
        text: name,
        cls: k < FAR_K ? 'lbl-bed lbl-far' : 'lbl-bed',
        at: shift(b.id, [(bb[0] + bb[2]) / 2, bb[1] + 11]),
        priority: 1,
        inside: bb,
        leader: false,
        strict: true,
        // close up a name that doesn't fit may sit beside with a leader; zoomed out it
        // shrinks, abbreviates ("Front m.") and stays inside its own bed or is dropped
        ...rule,
        fs: 12,
        alts: b.label ? [number] : [],
        test: bedTest(b.polygon),
      });
    }
    // a bed's name never sits on step-out gravel or stones placed in it
    function bedTest(poly: Vec2[]): ((x: number, y: number) => boolean) | undefined {
      const inBed = inShape(shapeOf(poly));
      const bb = bounds(poly);
      const gravel = project.objects
        .filter((o) => /path|gravel|stone/.test(o.typeId))
        .map((o) => objectFootprint(o, objectTypeById.get(o.typeId)))
        .filter((g) => {
          // overlaps the bed's box (a step-out runs right across the strip, so its
          // corners sit outside it)
          const o = bounds(g);
          return o.x < bb.x + bb.w && o.x + o.w > bb.x && o.y < bb.y + bb.h && o.y + o.h > bb.y;
        })
        .map((g) => shapeOf(g));
      if (!gravel.length) return k < FAR_K && !drag ? inBed : undefined;
      return (x, y) =>
        (!(k < FAR_K && !drag) || inBed(x, y)) && !gravel.some((g) => contains(g, W(x, y)));
    }
    for (const w of pl.woody)
      L.push({
        key: w.id,
        text: labelFor(w.speciesId),
        cls: 'lbl-woody',
        fs: 12,
        at: shift(w.id, S([w.at[0], w.at[1]])),
        priority: 2,
        leader: true,
        leaderFallback: true,
      });
    for (const t of site.existingTrees)
      L.push({
        key: t.id,
        text: `existing ${t.speciesId ? labelFor(t.speciesId).toLowerCase() : 'tree'}${t.remove ? ' (remove)' : ''}`,
        cls: 'lbl-woody',
        fs: 12,
        at: shift(t.id, S(t.at)),
        priority: 2,
        leader: true,
      });
    const drifts = computed.drifts
      .map((d) => ({ d, it: pl.drifts.find((x) => x.id === d.id)! }))
      .sort((a, b) => b.d.area - a.d.area);
    // every drift gets its key number in a circle, kept inside the drift itself (desktop:
    // only with "Show plant numbers"; names show on hover instead)
    if (showNums)
      drifts.forEach(({ d, it }, i) => {
        const e = keyOf.get(d.speciesId);
        L.push({
          key: d.id,
          text: `${e?.n ?? '?'}`,
          cls: i === 0 ? 'lbl-num lbl-first' : 'lbl-num',
          fs: i === 0 ? (st.beginner ? 16 : 12) : st.beginner ? 15 : 12,
          at: shift(d.id, S(pointOnSurface(shapeOf(it.polygon)))),
          priority: 3 + i / 1000,
          inside: sbox(it.polygon),
          strict: true,
          leaderFallback: true,
          test: drag ? undefined : inShape(d.shape),
          colour: e?.edge,
        });
      });
    for (const m of showNums ? computed.matrix : []) {
      const it = pl.matrix.find((x) => x.id === m.id)!;
      const e = keyOf.get(m.speciesId);
      if (!m.shape.length) continue;
      L.push({
        key: m.id,
        text: `${e?.n ?? '?'}`,
        cls: 'lbl-num lbl-num-ground',
        fs: 12,
        at: shift(m.id, S(pointOnSurface(m.shape))),
        priority: 4,
        inside: sbox(it.polygon),
        strict: true,
        test: drag ? undefined : inShape(m.shape),
        colour: e?.edge,
      });
    }
    for (const sc of showNums ? pl.scatter : [])
      if (sc.points.length) {
        const e = keyOf.get(sc.speciesId);
        const q = sc.points[Math.floor(sc.points.length / 2)]!;
        const bed = pl.beds.find((b) => sc.id.startsWith(`${b.id}.`));
        const ground = bed ? computed.matrix.find((m) => m.id === `${bed.id}.m`) : undefined;
        L.push({
          key: sc.id,
          text: `${e?.n ?? '?'}`,
          cls: 'lbl-num lbl-num-dot',
          fs: 12,
          at: shift(sc.id, S([q[0], q[1]])),
          priority: 5,
          inside: bed ? sbox(bed.polygon) : sbox(sc.points),
          strict: !!bed,
          test: ground && !drag ? inShape(ground.shape) : undefined,
          colour: e?.edge,
        });
      }
    for (const o of project.objects) {
      const t = objectTypeById.get(o.typeId);
      // a selected thing shows its handles and size instead of its name
      if (!t || (desk && st.multi.includes(o.id))) continue;
      // paths and step-out gaps read from their fill and the map key
      if (t.category === 'path') continue;
      L.push({
        key: o.id,
        text: t.name.toLowerCase(),
        cls: 'lbl-tiny',
        fs: 12,
        at: shift(o.id, S(o.at)),
        priority: 5.5,
        leader: true,
      });
    }
    for (const u of site.utilities)
      if (u.line)
        L.push({
          key: u.id,
          text: `overhead wire${u.height ? ' · ' + fmtFtIn(u.height, st.units) : ''}`,
          cls: 'lbl-tiny',
          fs: 12,
          at: (() => {
            const a = S(u.line[0]!);
            const b = S(u.line[u.line.length - 1]!);
            return shift(u.id, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 9]);
          })(),
          priority: 6,
          leader: false,
        });
    if (st.showZones) {
      const tag = (id: string, poly: Vec2[], text: string, row: number) => {
        const bb = sbox(poly);
        L.push({
          key: `tag-${id}`,
          text,
          cls: 'lbl-zone',
          fs: 12,
          at: shift(id, [bb[0] + 6, bb[1] + 10 + row * 15]),
          test: (x, y) =>
            site.existingTrees.every((t) => {
              const [cx, cy] = S(t.at);
              return Math.abs(Math.hypot(x - cx, y - cy) - (k * t.crownDiameter) / 2) > 9;
            }),
          priority: 7,
          inside: bb,
          leader: true,
          leaderFallback: true,
          align: 'start',
        });
      };
      site.sun.forEach((z) =>
        tag(z.id, z.polygon, `${LIGHT_LABEL[lightLevelOf(z.sunHours)]} · ${z.sunHours} h`, 0),
      );
      site.soil.forEach((z) => tag(z.id, z.polygon, `${SOIL_LABEL[z.texture]} soil`, 1));
      site.moisture.forEach((z) =>
        tag(
          z.id,
          z.polygon,
          z.moisture === 'medium' ? 'Average moisture' : `${WATER_LABEL[z.moisture]} spot`,
          2,
        ),
      );
    }
    const obstacles: Box[] = desk
      ? [
          [size.w - 52, 10, size.w - 8, 56], // north arrow
          [size.w - 58, size.h - 340, size.w, size.h], // zoom controls (a column, bottom right)
          [size.w / 2 - 340, size.h - 120, size.w / 2 + 340, size.h], // toolbar + plant chip
          [0, 0, 380, 48], // map key (top left on desktop)
        ]
      : [
          [size.w - 52, 10, size.w - 8, 56], // north arrow
          [size.w - 62, size.h - 170, size.w, size.h], // zoom buttons
          [0, size.h - 46, 360, size.h], // map key
        ];
    for (const { x, y, w, h } of pavingLabels) obstacles.push([x - w, y - h, x + w, y + h]);
    if (desk && st.shell.minimap) obstacles.push([size.w - 270, size.h - 170, size.w, size.h]);
    if (st.tool !== 'select' && st.tool !== 'hand') obstacles.push([0, 0, size.w, 118]); // tool hint
    for (const w of pl.woody) {
      const q = shift(w.id, S(w.at));
      obstacles.push([q[0] - 5, q[1] - 5, q[0] + 5, q[1] + 5]);
    }
    if (keyShown) obstacles.push([0, 0, keyOpen ? 262 : 120, keyOpen ? 48 + key.length * 19 : 42]); // plant key
    for (const pn of pins) {
      const q = S(pn.at);
      obstacles.push([q[0] - 16, q[1] - 30, q[0] + 16, q[1] + 7]);
    }
    // while something is selected, labels yield to the band between the action bar and
    // the selection (the bar sits ~20 px above the box and is up to ~320 px wide)
    if (desk && st.multi.length) {
      const sb = unionBox(st.multi.map((id) => itemBox(project, id, LOOKUPS)));
      if (sb) {
        const [x0, y0] = S([sb.x, sb.y]);
        const [x1] = S([sb.x + sb.w, sb.y]);
        const cx = (x0 + x1) / 2;
        obstacles.push([Math.min(x0, cx - 160) - 6, y0 - 72, Math.max(x1, cx + 160) + 6, y0 - 2]);
      }
    }
    const lot = sbox(site.lot);
    return layoutLabels(declutterLabels(L, k), {
      viewport: [4, 4, size.w - 4, size.h - 4],
      bounds: [lot[0] - 2, lot[1] - 2, lot[2] + 2, lot[3] + 2],
      obstacles,
      drifts: pl.drifts.map((d) => sbox(d.polygon)),
      // plant labels never sit on the house walls
      walls: site.house ? [sbox(site.house.footprint)] : [],
    });
  }, [
    project,
    computed,
    view,
    size,
    drag,
    st.showZones,
    st.tool,
    st.units,
    key,
    keyOpen,
    keyShown,
    desk,
    st.shell.minimap,
    st.multi,
    showNums,
    pins,
    st.beginner,
  ]);
  const placedKeys = new Set(placed.map((l) => l.key));
  // doors and windows look like edit handles on a small plan: only when close or selected
  const siteMarks = showSiteMarks(
    k,
    st.multi.some(
      (id) =>
        id === HOUSE_ID ||
        !!site.house?.doors.some((d) => d.id === id) ||
        !!site.house?.windows.some((w) => w.id === id),
    ),
  );
  const miniTaken: Vec2[] = [];
  const grid = snapStep(st.units) * (k < 8 ? 10 : k < 25 ? 5 : 1);

  return (
    <>
      <svg
        ref={svgRef}
        class={`plan tool-${st.tool}${st.beginner ? ' calm' : ''}${panTool ? ' pan-mode' : ''}${deskSelect ? ' desk-select' : ''}${site.backdrop && !site.backdrop.hidden ? ' has-backdrop' : ''}`}
        role="application"
        aria-label="Garden plan. Use the tools to draw; arrow keys move the selected item."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => {
          setHover(null);
          cancelAnimationFrame(hoverRaf.current);
          if (ovl.current?.get().hoverId) ovl.current.set({ hoverId: null });
          publishPlanHover({ id: null, x: 0, y: 0 });
        }}
      >
        <defs>
          <pattern id="grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
            <path d={`M${grid} 0H0V${grid}`} fill="none" stroke="#cdd1be" stroke-width={px(0.6)} />
          </pattern>
          <pattern
            id="hatch"
            width={px(7)}
            height={px(7)}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2={px(7)} stroke="#a89c88" stroke-width={px(0.8)} />
          </pattern>
          <pattern
            id="shade"
            width={px(9)}
            height={px(9)}
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-35)"
          >
            <line
              x1="0"
              y1="0"
              x2="0"
              y2={px(9)}
              stroke="#7f95a5"
              stroke-width={px(0.8)}
              opacity="0.22"
            />
          </pattern>
          <pattern id="stipple" width={px(6)} height={px(6)} patternUnits="userSpaceOnUse">
            <circle cx={px(1.5)} cy={px(1.5)} r={px(0.7)} fill="#cbbfa8" />
            <circle cx={px(4.5)} cy={px(4)} r={px(0.5)} fill="#d6cbb6" />
          </pattern>
          <pattern id="lawnp" width={px(9)} height={px(9)} patternUnits="userSpaceOnUse">
            <path
              d={`M${px(2)} ${px(3)}h${px(2)}M${px(6)} ${px(7.5)}h${px(2)}`}
              stroke="#95a68a"
              stroke-width={px(0.8)}
            />
          </pattern>
          {key
            .filter((e) => pl.drifts.some((d) => d.speciesId === e.id))
            .map((e) => (
              <pattern
                key={e.n}
                id={`floret-${e.n}`}
                width={px(18)}
                height={px(18)}
                patternUnits="userSpaceOnUse"
                viewBox="0 0 18 18"
              >
                <g fill={e.colour} stroke={e.edge} stroke-width=".6">
                  <path d="M5 4C2 0 8 0 6 4C10 1 10 8 6 6C9 10 2 10 4 6C0 9 0 2 5 4Z" />
                  <circle cx="14" cy="14" r="2.5" />
                </g>
                <circle cx="5" cy="5" r="1.2" fill={e.edge} />
              </pattern>
            ))}
          <pattern id="tufts" width={px(10)} height={px(10)} patternUnits="userSpaceOnUse">
            <path
              d={`M${px(2)} ${px(8)}l${px(1)} ${-px(4)}M${px(3)} ${px(8)}l${px(0.2)} ${-px(5)}M${px(4)} ${px(8)}l${-px(0.6)} ${-px(4)}`}
              stroke="#5b6e50"
              stroke-width={px(0.7)}
              fill="none"
              stroke-linecap="round"
            />
            <path
              d={`M${px(7)} ${px(4)}l${px(0.8)} ${-px(3)}M${px(8)} ${px(4)}l${-px(0.5)} ${-px(3.4)}`}
              stroke="#5b6e50"
              stroke-width={px(0.7)}
              fill="none"
              stroke-linecap="round"
            />
          </pattern>
        </defs>
        <rect class="paper" x="0" y="0" width={size.w} height={size.h} />
        <g class="world" transform={`translate(${view.tx} ${view.ty}) scale(${k})`}>
          <rect
            x={-500}
            y={-500}
            width={1000}
            height={1000}
            fill="url(#grid)"
            pointer-events="none"
          />
          <BackdropLayer />
          {/* lot */}
          <path
            class="lot"
            d={sketchPath(site.lot, 'lot', 0.03)}
            stroke-width={px(1.6)}
            pointer-events="none"
          />
          {/* desktop: the lot's edge can be picked (its inside is empty canvas, for the marquee) */}
          {deskSelect && (
            <path
              class="lot-hit"
              role="img"
              d={polyPath(site.lot)}
              stroke-width={px(10)}
              data-id="lot"
              aria-label="Lot outline"
            />
          )}

          {/* zones */}
          {st.showZones && (
            <g class="zones" opacity={pick === 'plant' ? 0.55 : 1}>
              {site.sun.map((z) => {
                const lvl = lightLevelOf(z.sunHours);
                return (
                  <g
                    key={z.id}
                    transform={off(z.id)}
                    {...a11y(z.id, `${LIGHT_LABEL[lvl]} zone`, siteSel)}
                    style={hit(siteSel)}
                  >
                    <path class={`zone sun-${lvl}`} d={polyPath(z.polygon)} stroke-width={px(1)} />
                    {lvl === 'shade' && <path d={polyPath(z.polygon)} fill="url(#shade)" />}
                  </g>
                );
              })}
              {site.soil.map((z) => (
                <g
                  key={z.id}
                  transform={off(z.id)}
                  {...a11y(z.id, `${SOIL_LABEL[z.texture]} soil zone`, siteSel)}
                  style={hit(siteSel)}
                >
                  <path class="zone soil" d={polyPath(z.polygon)} stroke-width={px(1)} />
                  <path d={polyPath(z.polygon)} fill="url(#stipple)" opacity="0.6" />
                </g>
              ))}
              {site.moisture.map((z) => (
                <g
                  key={z.id}
                  transform={off(z.id)}
                  {...a11y(z.id, `${WATER_LABEL[z.moisture]} spot`, siteSel)}
                  style={hit(siteSel)}
                >
                  <path
                    class={`zone water-${z.moisture}`}
                    d={blobPath(z.polygon, 0.3)}
                    stroke-width={px(1)}
                  />
                </g>
              ))}
            </g>
          )}

          {/* hardscape + house */}
          <g class="site" style={hit(siteSel)}>
            {site.hardscape.map((h) => (
              <g key={h.id} transform={off(h.id)} {...a11y(h.id, h.kind, siteSel)}>
                <path
                  class={`hard hard-${h.kind}`}
                  d={sketchPath(h.polygon, h.id, 0.02)}
                  stroke-width={px(1.1)}
                />
                <path
                  d={polyPath(h.polygon)}
                  fill="url(#stipple)"
                  opacity={h.kind === 'drive' ? 0.7 : h.kind === 'street' ? 0.2 : 0.35}
                  pointer-events="none"
                />
                {h.kind === 'street' && streetLabel(h.polygon, px)}
              </g>
            ))}
            {/* the curb: where the street meets the strip */}
            {site.roadEdge &&
              site.roadEdge.length > 1 &&
              site.hardscape.some((h) => h.kind === 'street') && (
                <path
                  class="curb"
                  d={`M${site.roadEdge.map((q) => q.join(' ')).join('L')}`}
                  stroke-width={px(4)}
                  pointer-events="none"
                />
              )}
            {site.house && (
              <g transform={off(HOUSE_ID)} {...a11y(HOUSE_ID, 'House', siteSel)}>
                <path
                  class="house"
                  d={sketchPath(site.house.footprint, 'house', 0.02)}
                  stroke-width={px(1.6)}
                />
                <path
                  d={polyPath(site.house.footprint)}
                  fill="url(#hatch)"
                  opacity="0.55"
                  pointer-events="none"
                />
              </g>
            )}
            {siteMarks &&
              site.house?.doors.map((d) => (
                <g key={d.id} transform={off(d.id)} {...a11y(d.id, 'Door', siteSel)}>
                  <circle
                    cx={d.at[0]}
                    cy={d.at[1]}
                    r={Math.max((d.width ?? 0.9) / 2, px(6))}
                    class="door"
                    stroke-width={px(1.2)}
                  />
                </g>
              ))}
            {siteMarks &&
              site.house?.windows.map((w) => (
                <g key={w.id} transform={off(w.id)} {...a11y(w.id, 'Window', siteSel)}>
                  <rect
                    x={w.at[0] - (w.width ?? 1.2) / 2}
                    y={w.at[1] - px(4)}
                    width={w.width ?? 1.2}
                    height={px(8)}
                    class="window"
                    stroke-width={px(1)}
                  />
                </g>
              ))}
          </g>

          {/* planting */}
          <g class="planting" opacity={pick === 'site' ? 0.8 : 1} style={hit(plantSel)}>
            {pl.lawn.map((l) => (
              <g key={l.id} transform={off(l.id)} {...a11y(l.id, 'Lawn', plantSel)}>
                <path class="lawn" d={polyPath(l.polygon)} />
              </g>
            ))}
            {pl.beds.map((b) => (
              <g key={b.id} transform={off(b.id)} {...a11y(b.id, b.label ?? 'Bed', plantSel)}>
                <path class="bed" d={sketchPath(b.polygon, b.id, 0.04)} stroke-width={px(1.4)} />
              </g>
            ))}
            {computed.matrix.map((m) => {
              const it = pl.matrix.find((x) => x.id === m.id)!;
              return (
                <g
                  key={m.id}
                  transform={off(m.id)}
                  data-season={season(m.speciesId)}
                  {...a11y(m.id, `${labelFor(m.speciesId)} matrix`, plantSel)}
                >
                  <path d={polyPath(it.polygon)} fill={kc(m.speciesId)} class="matrix-ground" />
                  {!plugTufts.has(m.id) && (
                    <path
                      d={polyPath(it.polygon)}
                      fill="url(#tufts)"
                      opacity="0.8"
                      pointer-events="none"
                    />
                  )}
                  {plugTufts.get(m.id) && (
                    <path
                      d={plugTufts.get(m.id)}
                      fill="none"
                      stroke={ke(m.speciesId)}
                      stroke-width={px(1.1)}
                      stroke-linecap="round"
                      class="matrix-plugs"
                      pointer-events="none"
                    />
                  )}
                </g>
              );
            })}
            {pl.drifts.map((d) => {
              const paint = driftPath(d.polygon, Math.min(0.85, px(16)));
              return (
                <g
                  key={d.id}
                  transform={off(d.id)}
                  data-season={season(d.speciesId)}
                  data-flower={d.speciesId}
                  {...a11y(
                    d.id,
                    `${keyOf.get(d.speciesId)?.n ?? ''} ${labelFor(d.speciesId)} drift, ${d.count} plants`,
                    plantSel,
                  )}
                >
                  <path d={polyPath(d.polygon)} fill="transparent" />
                  <path
                    class="drift"
                    d={paint}
                    fill={kc(d.speciesId)}
                    stroke={ke(d.speciesId)}
                    stroke-width={px(1.5)}
                  />
                  <path
                    d={paint}
                    fill={`url(#floret-${keyOf.get(d.speciesId)?.n})`}
                    pointer-events="none"
                  />
                  {season(d.speciesId) === 'bloom' && !showNums && (
                    <g
                      transform={`translate(${pointOnSurface(shapeOf(d.polygon)).join(' ')})`}
                      pointer-events="none"
                      aria-hidden="true"
                    >
                      <circle
                        r={px(10)}
                        fill="var(--field)"
                        stroke={kc(d.speciesId)}
                        stroke-width={px(4)}
                      />
                      <text text-anchor="middle" y={px(4)} font-size={px(12)} fill="var(--ink)">
                        {keyOf.get(d.speciesId)?.n}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
            {pl.scatter.map((s) => {
              const bulb = speciesById.get(s.speciesId)?.form.unit === 'bulb';
              const r = Math.max(0.07, px(2.3));
              return (
                <g
                  key={s.id}
                  transform={off(s.id)}
                  data-season={season(s.speciesId)}
                  {...a11y(
                    s.id,
                    `${keyOf.get(s.speciesId)?.n ?? ''} ${labelFor(s.speciesId)}, ${s.points.length} ${bulb ? 'clusters of 3' : 'sprinkled through'}`,
                    plantSel,
                  )}
                >
                  {s.points.map((q, i) =>
                    s.speciesId === 'rattlesnake-master' && season(s.speciesId) === 'bloom' ? (
                      <g key={i} class="flower-head" transform={`translate(${q.join(' ')})`}>
                        {[0, 60, 120].map((angle) => (
                          <ellipse
                            key={angle}
                            transform={`rotate(${angle})`}
                            rx={px(3)}
                            ry={px(6)}
                            fill={kc(s.speciesId)}
                            stroke="#943763"
                            stroke-width={px(1.4)}
                          />
                        ))}
                        <circle r={px(3)} fill="#fffdf4" />
                      </g>
                    ) : bulb ? (
                      <g key={i} class="dot" fill={kc(s.speciesId)} stroke={ke(s.speciesId)}>
                        <circle cx={q[0]} cy={q[1] - r * 1.1} r={r} stroke-width={px(0.7)} />
                        <circle
                          cx={q[0] - r * 1.05}
                          cy={q[1] + r * 0.65}
                          r={r}
                          stroke-width={px(0.7)}
                        />
                        <circle
                          cx={q[0] + r * 1.05}
                          cy={q[1] + r * 0.65}
                          r={r}
                          stroke-width={px(0.7)}
                        />
                      </g>
                    ) : (
                      <g key={i}>
                        <circle cx={q[0]} cy={q[1]} r={r * 2.2} fill="transparent" />
                        <path
                          d={`M${q[0] - r * 1.6} ${q[1] - r * 1.6}L${q[0] + r * 1.6} ${q[1] + r * 1.6}M${q[0] - r * 1.6} ${q[1] + r * 1.6}L${q[0] + r * 1.6} ${q[1] - r * 1.6}`}
                          stroke={ke(s.speciesId)}
                          stroke-width={px(2)}
                          stroke-linecap="round"
                        />
                      </g>
                    ),
                  )}
                </g>
              );
            })}
            {pl.plants.map((x) => (
              <g
                key={x.id}
                data-season={season(x.speciesId)}
                transform={off(x.id)}
                {...a11y(x.id, labelFor(x.speciesId), plantSel)}
              >
                <circle
                  cx={x.at[0]}
                  cy={x.at[1]}
                  r={Math.max((speciesById.get(x.speciesId)?.size.spread ?? 0.5) / 2, px(4))}
                  fill={kc(x.speciesId)}
                  class="single"
                  stroke-width={px(1)}
                />
              </g>
            ))}
          </g>

          {/* trees and shrubs (mature crowns) */}
          <g class="woody">
            {site.existingTrees.map((t) => (
              <g
                key={t.id}
                transform={off(t.id)}
                {...a11y(
                  t.id,
                  `Existing tree${t.speciesId ? ': ' + labelFor(t.speciesId) : ''}`,
                  siteSel,
                )}
                style={hit(siteSel)}
              >
                <path
                  class={`crown existing${t.remove ? ' remove' : ''}`}
                  d={crownPath(t.at, t.crownDiameter / 2, t.id)}
                  stroke-width={px(1.3)}
                />
                <circle cx={t.at[0]} cy={t.at[1]} r={px(2.5)} class="trunk" />
              </g>
            ))}
            {pl.woody.map((w) => {
              const sp = speciesById.get(w.speciesId);
              const r = (w.crownDiameter ?? sp?.size.spread ?? 2) / 2;
              return (
                <g
                  key={w.id}
                  transform={off(w.id)}
                  {...a11y(w.id, labelFor(w.speciesId), plantSel)}
                  data-season={season(w.speciesId)}
                  style={hit(plantSel)}
                  opacity={pick === 'site' ? 0.6 : 1}
                >
                  <path
                    class="crown"
                    d={crownPath(w.at, r, w.id)}
                    fill={month ? kc(w.speciesId) : leafOf(w.speciesId)}
                    stroke-width={px(1.2)}
                  />
                  <circle cx={w.at[0]} cy={w.at[1]} r={px(2)} class="trunk" />
                </g>
              );
            })}
          </g>

          {/* placed objects: benches, paths, fences, patios... */}
          <g class="objects" style={hit(plantSel)}>
            {project.objects.map((o) => (
              <g
                key={o.id}
                transform={off(o.id)}
                {...a11y(o.id, objectTypeById.get(o.typeId)?.name ?? o.typeId, plantSel)}
              >
                <ObjectShape o={o} k={k} />
              </g>
            ))}
          </g>

          {/* utilities */}
          <g style={hit(siteSel)}>
            {site.utilities.map((u) =>
              u.line ? (
                <g key={u.id} transform={off(u.id)} {...a11y(u.id, 'Overhead wire', siteSel)}>
                  <path d={polyPath(u.line, false)} class="wire-hit" stroke-width={px(14)} />
                  <path
                    d={polyPath(u.line, false)}
                    class="wire"
                    stroke-width={px(1.4)}
                    stroke-dasharray={`${px(8)} ${px(4)} ${px(2)} ${px(4)}`}
                  />
                </g>
              ) : null,
            )}
          </g>

          {/* selection */}
          {!desk && sel && !st.aiPreview && (
            <Selection project={project} id={sel} k={k} offset={off(sel)} />
          )}

          {/* AI preview: added (green), changed (amber), removed (red, dashed) */}
          {st.aiPreview && (
            <g class="diff-marks" pointer-events="none" data-testid="diff-marks">
              {st.aiPreview.diff.added.map((id) => (
                <DiffMark key={`a-${id}`} project={project} id={id} k={k} kind="add" />
              ))}
              {st.aiPreview.diff.changed.map((id) => (
                <DiffMark key={`c-${id}`} project={project} id={id} k={k} kind="chg" />
              ))}
              {st.aiPreview.diff.removed.map((id) => (
                <DiffMark key={`r-${id}`} project={st.session!.project} id={id} k={k} kind="del" />
              ))}
            </g>
          )}

          {/* draft shape */}
          {(st.draft.length > 0 || freehand) && (
            <g class="draft" pointer-events="none">
              <path
                d={polyPath(freehand ?? (hover ? [...st.draft, hover] : st.draft), false)}
                stroke-width={px(2)}
                stroke-dasharray={`${px(6)} ${px(4)}`}
              />
              {st.draft.map((q, i) => (
                <circle
                  key={i}
                  cx={q[0]}
                  cy={q[1]}
                  r={px(i === 0 ? 7 : 4.5)}
                  class={i === 0 ? 'first' : ''}
                  stroke-width={px(1.5)}
                />
              ))}
            </g>
          )}
          {hover && drawing && !st.draft.length && (
            <circle cx={hover[0]} cy={hover[1]} r={px(4)} class="hover-pt" pointer-events="none" />
          )}
          {st.sunStudy && <SunLayer lot={site.lot} />}
        </g>
        <g class="labels" pointer-events="none" aria-hidden="true">
          {pavingLabels.map(({ id, x, y, vertical, text }) => (
            <g
              key={id}
              class="lbl-site"
              transform={`translate(${x} ${y}) rotate(${vertical ? -90 : 0})`}
            >
              <text y="4" font-size="12" class="lbl halo">
                {text}
              </text>
            </g>
          ))}
          {/* a drift with no room for a full-size number still gets its number, in a small
            badge drawn under the other labels, so every drift is marked the same way */}
          {project.planting.drifts
            .filter((d) => showNums && !placedKeys.has(d.id))
            .map((d) => {
              const sh = shapeOf(d.polygon);
              const c0 = pointOnSurface(sh);
              // first spot inside the drift that is clear of the other labels and badges
              const cands: Vec2[] = [c0];
              for (const f of [0.35, 0.6])
                d.polygon.forEach((v, i) => {
                  if (i % 2 === 0)
                    cands.push([c0[0] + (v[0] - c0[0]) * f, c0[1] + (v[1] - c0[1]) * f]);
                });
              // then a finer grid over the drift, so a badge doesn't land on a bed title
              const db = bounds(d.polygon);
              for (let gy = 1; gy < 6; gy++)
                for (let gx = 1; gx < 8; gx++)
                  cands.push([db.x + (db.w * gx) / 8, db.y + (db.h * gy) / 6]);
              const free = (q: Vec2) => {
                const sx = view.tx + q[0] * k;
                const sy = view.ty + q[1] * k;
                return (
                  pavingLabels.every(
                    (l) => Math.abs(l.x - sx) > l.w + 10 || Math.abs(l.y - sy) > l.h + 10,
                  ) &&
                  placed.every(
                    (l) => Math.abs(l.x - sx) > l.w / 2 + 15 || Math.abs(l.y - sy) > l.h / 2 + 15,
                  ) &&
                  miniTaken.every((m) => Math.hypot(m[0] - sx, m[1] - sy) >= 25)
                );
              };
              let q = cands.find((c) => contains(sh, c) && free(c));
              const leader = !q;
              // Search in screen pixels so crowded ribbons can share a small bed even at lot zoom.
              for (let radius = 16; !q && radius <= 96; radius += 8) {
                for (let i = 0; i < 16; i++) {
                  const angle = (i * Math.PI) / 8;
                  const pt: Vec2 = [
                    c0[0] + (radius * Math.cos(angle)) / k,
                    c0[1] + (radius * Math.sin(angle)) / k,
                  ];
                  if (free(pt)) {
                    q = pt;
                    break;
                  }
                }
              }
              if (!q) return null;
              const e = keyOf.get(d.speciesId);
              const x = view.tx + q[0] * k;
              const y = view.ty + q[1] * k;
              miniTaken.push([x, y]);
              return (
                <g key={`dm-${d.id}`} class="drift-mini">
                  {leader && (
                    <line
                      x1={view.tx + c0[0] * k}
                      y1={view.ty + c0[1] * k}
                      x2={x}
                      y2={y}
                      stroke={e?.edge}
                    />
                  )}
                  <circle cx={x} cy={y} r={9} class="drift-dot" stroke={e?.edge ?? '#555'} />
                  <text x={x} y={y + 2.9} font-size={12} class="lbl lbl-num" fill={e?.edge}>
                    {e?.n ?? ''}
                  </text>
                </g>
              );
            })}
          {placed.map((l) => (l.leaderFrom ? <Leader key={`ld-${l.key}`} l={l} /> : null))}
          {placed.map((l) => (
            <ScreenLabel key={l.key} l={l} />
          ))}
        </g>
        <MapKey
          k={k}
          units={st.units}
          y={desk ? 10 : size.h - 38}
          maxWidth={size.w - 78}
          kinds={pavingKinds}
        />
        {keyShown && (
          <PlanKey
            entries={key}
            open={keyOpen}
            maxRows={Math.max(3, Math.floor((size.h - 140) / 19))}
            onToggle={() => setKeyPref(!keyOpen)}
          />
        )}
        <NorthArrow w={size.w} />
      </svg>
      {/* desktop selection layer: its own SVG over the plan, so hover, handles, guides and
          the marquee redraw only this small layer, never the whole plan */}
      {desk && !st.aiPreview && (
        <svg
          class="sel-svg"
          width={size.w}
          height={size.h}
          aria-hidden="true"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <g transform={`translate(${view.tx} ${view.ty}) scale(${k})`}>
            <PlanOverlay
              project={project}
              ids={st.multi}
              k={k}
              units={st.units}
              apiRef={ovl}
              handles={deskSelect}
              view={{ tx: view.tx, ty: view.ty, w: size.w, h: size.h }}
            />
          </g>
        </svg>
      )}
      {st.backdropMode && st.view === 'plan' && <BackdropTools view={view} size={size} />}
      {st.measure && st.view === 'plan' && !st.backdropMode && (
        <MeasureTools view={view} size={size} />
      )}
      {st.sunStudy && st.view === 'plan' && !st.measure && <SunStudyPanel />}
      {desk && st.multi.length > 1 && (
        <div class="sel-count" data-testid="sel-count" role="status">
          {st.multi.length} selected
        </div>
      )}
      {desk && !st.aiPreview && <PlanTip />}
      {showPins && <CheckPins pins={pins} view={view} size={size} />}
      {desk && !st.aiPreview && st.tool === 'select' && <ActionBar />}
      {desk && (
        <NavControls
          k={k}
          canSelect={!!sel}
          onZoom={(f) => zoomCentre(f)}
          onReset={() => setView((v) => zoomTo(v, size.w / 2, size.h / 2, BASE_K))}
        />
      )}
      {desk && st.shell.minimap && (
        <Minimap
          project={project}
          view={view}
          size={size}
          onJump={(w) =>
            setView((v) => ({ ...v, tx: size.w / 2 - w[0] * v.k, ty: size.h / 2 - w[1] * v.k }))
          }
        />
      )}
    </>
  );
}

/** Desktop zoom controls, bottom right: − % +, fit, zoom to selection, and view toggles. */
function NavControls(props: {
  k: number;
  canSelect: boolean;
  onZoom: (f: number) => void;
  onReset: () => void;
}) {
  const st = useStore();
  const fit = (to: 'lot' | 'selection') => setState({ fitRev: getState().fitRev + 1, fitTo: to });
  return (
    <div class="navctl" role="group" aria-label="Zoom and view">
      <button aria-label="Zoom out" title="Zoom out  −" onClick={() => props.onZoom(0.8)}>
        −
      </button>
      <button
        class="pct"
        aria-label={`Zoom ${zoomPercent(props.k)}%. Reset to 100%`}
        title="Zoom to 100%  ⇧0"
        data-testid="zoom-pct"
        onClick={props.onReset}
      >
        {zoomPercent(props.k)}%
      </button>
      <button aria-label="Zoom in" title="Zoom in  +" onClick={() => props.onZoom(1.25)}>
        +
      </button>
      <span class="nsep" aria-hidden="true" />
      <button aria-label="Fit the lot in view" title="Fit garden  ⇧1" onClick={() => fit('lot')}>
        <Icon name="fit" />
      </button>
      <button
        aria-label="Zoom to selection"
        title="Zoom to selection  ⇧2"
        disabled={!props.canSelect}
        onClick={() => fit('selection')}
      >
        <Icon name="target" />
      </button>
      <span class="nsep" aria-hidden="true" />
      <button
        aria-pressed={st.snap}
        onClick={() => setState({ snap: !st.snap })}
        title="Snap to grid (hold ⌘ while dragging to skip)"
        aria-label="Snap to grid"
      >
        <Icon name="grid" />
      </button>
      <button
        aria-pressed={st.showZones}
        onClick={() => setState({ showZones: !st.showZones })}
        title="Show sun, soil and wet zones"
        aria-label="Show zones"
      >
        <Icon name="zones" />
      </button>
      <button
        aria-pressed={st.shell.numbers}
        onClick={() => setState({ shell: { ...st.shell, numbers: !st.shell.numbers } })}
        title="Plant numbers (names show on hover)"
        aria-label="Show plant numbers"
        data-testid="numbers-toggle"
      >
        <Icon name="numbers" />
      </button>
      <button
        aria-pressed={st.shell.pins}
        onClick={() => setState({ shell: { ...st.shell, pins: !st.shell.pins } })}
        title="Problem pins on the plan"
        aria-label="Show problem pins"
        data-testid="pins-toggle"
      >
        <Icon name="pins" />
      </button>
      <button
        aria-pressed={st.shell.minimap}
        onClick={() => setState({ shell: { ...st.shell, minimap: !st.shell.minimap } })}
        title="Minimap"
        aria-label="Show minimap"
      >
        <Icon name="minimap" />
      </button>
    </div>
  );
}

/** A small overview of the lot with the visible area; click or drag to move there. */
function Minimap(props: {
  project: Project;
  view: View;
  size: { w: number; h: number };
  onJump: (w: Vec2) => void;
}) {
  const p = props.project;
  const lot = bounds(p.site.lot);
  if (!lot.w || !lot.h) return null;
  const s = Math.min(180 / lot.w, 130 / lot.h);
  const W = lot.w * s;
  const H = lot.h * s;
  const v = props.view;
  const vis = { x: -v.tx / v.k, y: -v.ty / v.k, w: props.size.w / v.k, h: props.size.h / v.k };
  const jump = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    props.onJump([
      lot.x + ((e.clientX - r.left) / r.width) * lot.w,
      lot.y + ((e.clientY - r.top) / r.height) * lot.h,
    ]);
  };
  return (
    <div class="minimap" data-testid="minimap">
      <svg
        width={W}
        height={H}
        viewBox={`${lot.x} ${lot.y} ${lot.w} ${lot.h}`}
        aria-label="Minimap: click to move the view"
        role="img"
        onPointerDown={(e) => {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => e.buttons && jump(e)}
      >
        <path d={polyPath(p.site.lot)} class="mm-lot" />
        {p.site.hardscape.map((h) => (
          <path key={h.id} d={polyPath(h.polygon)} class="mm-hard" />
        ))}
        {p.site.house && <path d={polyPath(p.site.house.footprint)} class="mm-house" />}
        {p.planting.beds.map((b) => (
          <path key={b.id} d={polyPath(b.polygon)} class="mm-bed" />
        ))}
        <rect
          x={vis.x}
          y={vis.y}
          width={vis.w}
          height={vis.h}
          class="mm-view"
          stroke-width={2 / s}
        />
      </svg>
    </div>
  );
}

export function ObjectShape({ o, k }: { o: PlacedObject; k: number }) {
  const t = objectTypeById.get(o.typeId);
  const poly = objectFootprint(o, t);
  const px = (n: number) => n / k;
  const cat = t?.category ?? 'other';
  const colour = t?.render.colour ?? '#8a8172';
  const { w } = objectSize(o, t);
  const ax: Vec2 = [Math.cos(o.rotation), -Math.sin(o.rotation)];
  const along = (f: number): Vec2 => [o.at[0] + ax[0] * f * w, o.at[1] + ax[1] * f * w];
  if (cat === 'fence' || cat === 'edging') {
    const a = along(-0.5);
    const b = along(0.5);
    const posts: Vec2[] = [];
    if (cat === 'fence') for (let f = 0; f <= w + 1e-6; f += 2.4) posts.push(along(f / w - 0.5));
    return (
      <g class={`obj obj-${cat}`}>
        <path d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`} class="obj-hit" stroke-width={px(14)} />
        <path
          d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}`}
          stroke={colour}
          stroke-width={Math.max(px(cat === 'fence' ? 3 : 2), 0.06)}
          stroke-linecap="round"
          fill="none"
        />
        {posts.map((q, i) => (
          <rect
            key={i}
            x={q[0] - px(2.5)}
            y={q[1] - px(2.5)}
            width={px(5)}
            height={px(5)}
            fill={colour}
          />
        ))}
      </g>
    );
  }
  if (o.typeId === 'stepping-stones') {
    const n = Math.max(2, Math.round(w / 0.6));
    return (
      <g class="obj obj-stones">
        <path d={polyPath(poly)} class="obj-hit" />
        {Array.from({ length: n }, (_, i) => {
          const q = along((i + 0.5) / n - 0.5);
          return (
            <ellipse
              key={i}
              cx={q[0]}
              cy={q[1]}
              rx={0.24}
              ry={0.19}
              fill={colour}
              stroke="#6e675c"
              stroke-width={px(0.8)}
              transform={`rotate(${(-o.rotation * 180) / Math.PI + (i % 2 ? 12 : -8)} ${q[0]} ${q[1]})`}
            />
          );
        })}
      </g>
    );
  }
  const circle = t?.footprint.shape === 'circle';
  return (
    <g class={`obj obj-${cat}`}>
      <path
        d={circle && cat === 'boulder' ? blobPath(poly, 0.35) : polyPath(poly)}
        fill={colour}
        fill-opacity={cat === 'path' || cat === 'patio' ? 0.55 : 0.85}
        stroke="#3a3530"
        stroke-width={px(1.1)}
      />
      {(cat === 'path' || cat === 'patio') && (
        <path d={polyPath(poly)} fill={cat === 'patio' ? 'url(#hatch)' : 'url(#stipple)'} />
      )}
      {cat === 'birdbath' && (
        <circle
          cx={o.at[0]}
          cy={o.at[1]}
          r={0.16}
          fill="#b9c8d3"
          stroke="#3a3530"
          stroke-width={px(0.8)}
        />
      )}
      {cat === 'raisedbed' && (
        <path d={polyPath(insetRect(o, t))} fill="#7a5a3a" fill-opacity="0.5" />
      )}
    </g>
  );
}

function insetRect(o: PlacedObject, t: ReturnType<typeof objectTypeById.get>): Vec2[] {
  const { w, d } = objectSize(o, t);
  const m = 0.12;
  return objectFootprint(
    {
      ...o,
      params: { ...o.params, length: Math.max(0.1, w - 2 * m), depth: Math.max(0.1, d - 2 * m) },
    },
    t,
  );
}

function centroidOf(poly: Vec2[]): Vec2 {
  return pointOnSurface(shapeOf(poly));
}

/** Bounds (plan metres) of everything an AI preview adds, changes or removes. */
export function diffBounds(
  pv: { project: Project; diff: { added: string[]; changed: string[]; removed: string[] } },
  before: Project,
): { x: number; y: number; w: number; h: number } | null {
  const pts: Vec2[] = [];
  const add = (proj: Project, id: string) => {
    const loc = locate(proj, id);
    if (!loc || loc.where !== 'planting') return;
    const ps =
      loc.collection === 'objects'
        ? objectFootprint(
            loc.item as unknown as PlacedObject,
            objectTypeById.get((loc.item as unknown as PlacedObject).typeId),
          )
        : itemPoints(loc.item);
    pts.push(...ps);
  };
  pv.diff.added.forEach((id) => add(pv.project, id));
  pv.diff.changed.forEach((id) => add(pv.project, id));
  pv.diff.removed.forEach((id) => add(before, id));
  if (!pts.length) return null;
  const b = bounds(pts);
  const m = 1; // a metre of margin round the changes
  return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
}

function DiffMark(props: { project: Project; id: string; k: number; kind: 'add' | 'chg' | 'del' }) {
  const loc = locate(props.project, props.id);
  if (!loc || loc.where !== 'planting') return null;
  const pts =
    loc.collection === 'objects'
      ? objectFootprint(
          loc.item as unknown as PlacedObject,
          objectTypeById.get((loc.item as unknown as PlacedObject).typeId),
        )
      : itemPoints(loc.item);
  if (!pts.length) return null;
  const b = bounds(pts);
  const item = loc.item as { at?: Vec2; speciesId?: string };
  const pad =
    item.at && !('polygon' in loc.item)
      ? Math.max(8 / props.k, (speciesById.get(item.speciesId ?? '')?.size.spread ?? 0.6) / 2)
      : 4 / props.k;
  return (
    <rect
      class={`diff diff-${props.kind}`}
      data-diff={props.kind}
      x={b.x - pad}
      y={b.y - pad}
      width={b.w + pad * 2}
      height={b.h + pad * 2}
      rx={4 / props.k}
      stroke-width={3 / props.k}
      stroke-dasharray={props.kind === 'del' ? `${6 / props.k} ${4 / props.k}` : undefined}
    />
  );
}

function Selection(props: {
  project: Project;
  id: string;
  k: number;
  offset?: string | undefined;
}) {
  const loc = locate(props.project, props.id);
  if (!loc) return null;
  let pts: Vec2[];
  if (loc.where === 'house') pts = props.project.site.house!.footprint;
  else if (loc.where === 'lot') pts = props.project.site.lot;
  else if (loc.where === 'planting' && loc.collection === 'objects') {
    const o = loc.item as unknown as PlacedObject;
    pts = objectFootprint(o, objectTypeById.get(o.typeId));
  } else pts = itemPoints(loc.item);
  const isObject = loc.where === 'planting' && loc.collection === 'objects';
  if (!pts.length) return null;
  const b = bounds(pts);
  let pad = 6 / props.k;
  if (loc.where !== 'house' && loc.where !== 'lot' && !isObject) {
    const item = loc.item as { crownDiameter?: number; speciesId?: string; at?: Vec2 };
    if (item.at && !('polygon' in loc.item)) {
      const r =
        item.crownDiameter !== undefined
          ? item.crownDiameter / 2
          : item.speciesId
            ? (speciesById.get(item.speciesId)?.size.spread ?? 0.5) / 2
            : 0.4;
      pad = Math.max(pad, r + 4 / props.k);
    }
  }
  return (
    <g pointer-events="none" transform={props.offset}>
      <rect
        class="sel"
        x={b.x - pad}
        y={b.y - pad}
        width={b.w + pad * 2}
        height={b.h + pad * 2}
        stroke-width={2 / props.k}
        stroke-dasharray={`${6 / props.k} ${4 / props.k}`}
        rx={4 / props.k}
      />
    </g>
  );
}

const PAVING: Record<string, [string, string]> = {
  street: ['Street', 'hard-street'],
  drive: ['Driveway', 'hard-drive'],
  walk: ['Walk', 'hard-walk'],
  patio: ['Patio', 'hard-patio'],
  stoop: ['Stoop', 'hard-stoop'],
  gravel: ['Gravel', 'hard-gravel'],
  deck: ['Deck', 'hard-deck'],
  path: ['Path', 'obj-path'],
  lawn: ['Lawn', 'lawn-sw'],
};

/** Scale bar plus a paving key, in one box at the bottom left (kept clear of the plan). */
function MapKey({
  maxWidth,
  k,
  units,
  y,
  kinds,
}: {
  k: number;
  units: 'ft' | 'm';
  y: number;
  kinds: string[];
  maxWidth: number;
}) {
  const unitM = units === 'm' ? 1 : 0.3048;
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200];
  const target = (maxWidth < 420 ? 60 : 120) / (k * unitM);
  const n = nice.filter((x) => x <= target).pop() ?? 1;
  const len = n * unitM * k;
  const scaleW = len + 46;
  let x = scaleW + 8;
  const items = kinds.flatMap((kd) => {
    const [name, cls] = PAVING[kd] ?? [kd, 'hard-other'];
    const width = 32 + name.length * 6.6;
    if (x + width > maxWidth) return [];
    const it = { x, name, cls };
    x += width;
    return [it];
  });
  return (
    <g class="mapkey" transform={`translate(10 ${y})`} aria-hidden="true" pointer-events="none">
      <rect x="0" y="0" width={x + 2} height="30" rx="8" class="scale-bg" />
      <g transform="translate(10 19)" class="scalebar">
        <path d={`M0 0H${len}M0 -5V0M${len} -5V0M${len / 2} -3V0`} />
        <text x={len + 6} y="4">
          {n} {units === 'm' ? 'm' : 'ft'}
        </text>
      </g>
      {items.map((it) => (
        <g key={it.name} transform={`translate(${it.x} 8)`}>
          <rect width="16" height="14" rx="2" class={`key-swatch ${it.cls}`} />
          <text x="21" y="11" class="key-text">
            {it.name}
          </text>
        </g>
      ))}
    </g>
  );
}

function Leader({ l }: { l: PlacedLabel }) {
  const lf = l.leaderFrom!;
  const x0 = l.x - l.w / 2;
  const y0 = l.y - l.h / 2;
  const ex = Math.max(x0, Math.min(x0 + l.w, lf[0]));
  const ey = Math.max(y0, Math.min(y0 + l.h, lf[1]));
  return (
    <g>
      <line x1={lf[0]} y1={lf[1]} x2={ex} y2={ey} class="leader" />
      <circle cx={lf[0]} cy={lf[1]} r="2" class="leader-dot" />
    </g>
  );
}

function ScreenLabel({ l }: { l: PlacedLabel }) {
  if (l.cls.includes('lbl-num'))
    return (
      <g class={`lblg ${l.cls}`} data-key={l.key}>
        {l.cls.includes('lbl-first') && (
          <circle cx={l.x} cy={l.y} r={l.h * 1.1} class="spot-ring" stroke={l.colour} />
        )}
        <rect
          x={l.x - l.w / 2}
          y={l.y - l.h / 2}
          width={l.w}
          height={l.h}
          rx={l.h / 2}
          class="num-ring"
          stroke={l.colour}
        />
        <text x={l.x} y={l.y + l.fs * 0.36} font-size={l.fs} class="lbl lbl-num" fill={l.colour}>
          {l.text}
        </text>
      </g>
    );
  // Bed keys use paper tags so they stand apart from the round plant pins.
  return (
    <g class={`lblg ${l.cls}`} data-key={l.key}>
      {l.cls.includes('lbl-bed') && (
        <rect class="plate-tag" x={l.x - l.w / 2} y={l.y - l.h / 2} width={l.w} height={l.h} />
      )}
      <text x={l.x} y={l.y + l.fs * 0.36} font-size={l.fs} class={`lbl halo ${l.cls}`}>
        {l.text}
      </text>
    </g>
  );
}

function NorthArrow({ w }: { w: number }) {
  return (
    <g class="north" transform={`translate(${w - 30} 34)`} aria-hidden="true" pointer-events="none">
      <circle r="16" class="scale-bg" />
      <path d="M0 -11L5 5L0 2L-5 5Z" />
      <text y="-17" text-anchor="middle">
        N
      </text>
    </g>
  );
}

/** The plant key drawn on the plan: number, colour and name for every plant. */
function PlanKey({
  entries,
  open,
  maxRows,
  onToggle,
}: {
  entries: KeyEntry[];
  open: boolean;
  maxRows: number;
  onToggle: () => void;
}) {
  const rows = entries.slice(0, maxRows);
  const W = 254;
  const note = (e: KeyEntry) =>
    e.layer === 'matrix'
      ? 'ground cover'
      : e.layer === 'scatter'
        ? e.bulb
          ? `${e.count} groups of 3`
          : 'sprinkled'
        : e.layer === 'single'
          ? 'single'
          : e.layer === 'woody'
            ? 'shrub/tree'
            : '';
  return (
    <g class="plankey" transform="translate(8 8)">
      <g
        class="plankey-toggle"
        role="button"
        tabindex={0}
        aria-expanded={open}
        aria-label={open ? 'Hide plant key' : 'Show plant key'}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        }}
      >
        <rect width={open ? W : 112} height="34" rx="9" class="scale-bg" />
        <text x="12" y="22" class="plankey-title">
          Plant key {open ? '▴' : `(${entries.length}) ▾`}
        </text>
      </g>
      {open && (
        <g transform="translate(0 38)" aria-label="Plant key" role="list">
          <rect width={W} height={rows.length * 19 + 10} rx="9" class="scale-bg" />
          {rows.map((e, i) => (
            <g key={e.id} transform={`translate(0 ${14 + i * 19})`} role="listitem">
              <rect
                x="8"
                y="-7"
                width="14"
                height="14"
                rx={e.layer === 'drift' ? 3 : 7}
                fill={e.colour}
                stroke={e.edge}
              />
              <text x="34" y="4" text-anchor="middle" class="plankey-n" fill={e.edge}>
                {e.n}
              </text>
              <text x="46" y="4" class="plankey-name">
                {e.name.length > 22 ? `${e.name.slice(0, 21)}…` : e.name}
                {note(e) && <tspan class="plankey-note"> {note(e)}</tspan>}
              </text>
              <text x={W - 8} y="4" text-anchor="end" class="plankey-count">
                {e.buy}
              </text>
            </g>
          ))}
        </g>
      )}
    </g>
  );
}

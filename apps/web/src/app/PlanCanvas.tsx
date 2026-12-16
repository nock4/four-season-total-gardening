/** The 2D plan: SVG drawing of the site and planting, with pan/zoom and the drawing tools. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Project, Vec2 } from '@fstg/schemas';
import { compute, pointOnSurface, shapeOf } from '@fstg/engine';
import { bounds, dist, simplify, snapPoint } from '../core/geo';
import { HOUSE_ID, itemPoints, locate } from '../core/edit';
import { blobPath, crownPath, polyPath, sketchPath } from '../core/sketch';
import { fmtLen, snapStep } from '../core/units';
import { lightLevelOf, LIGHT_LABEL, SOIL_LABEL, WATER_LABEL } from '../core/plants';
import { finishDraft, LINE_TOOLS, POLY_TOOLS, tapPoint, addPolygon } from './actions';
import { moveCommands } from '../core/edit';
import { ctx, getState, run, setState, speciesById, useStore } from './store';

interface View {
  tx: number;
  ty: number;
  k: number;
}

const TAP_SLOP = 7;

function labelFor(id: string): string {
  return speciesById.get(id)?.commonName ?? id;
}

const colourOf = (sid: string) => speciesById.get(sid)?.bloom.colour ?? '#7a8f5a';
const leafOf = (sid: string) => speciesById.get(sid)?.render.summerColour ?? '#6f8f4e';

export function PlanCanvas() {
  const st = useStore();
  const project = st.session!.project;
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
  } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; mid: { x: number; y: number }; view: View } | null>(null);

  const computed = useMemo(() => compute(project, ctx), [project]);

  // size tracking
  useEffect(() => {
    const el = svgRef.current!;
    let last = el.getBoundingClientRect();
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      // keep the middle of the plan in the middle when the panel opens or closes
      const dx = (r.width - last.width) / 2;
      const dy = (r.height - last.height) / 2;
      last = r;
      if (dx || dy) setView((v) => ({ ...v, tx: v.tx + dx, ty: v.ty + dy }));
      setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit lot in view when asked (project opened, lot redrawn, Fit button)
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const b = bounds(project.site.lot);
    // leave room for the tool hint (top) and the zoom buttons (right)
    const pad = { l: 24, r: 68, t: r.width < 700 ? 132 : 112, b: 36 };
    const aw = r.width - pad.l - pad.r;
    const ah = r.height - pad.t - pad.b;
    const k = Math.max(2, Math.min(aw / (b.w || 1), ah / (b.h || 1), 200));
    setView({
      k,
      tx: pad.l + aw / 2 - (b.x + b.w / 2) * k,
      ty: pad.t + ah / 2 - (b.y + b.h / 2) * k,
    });
  }, [st.fitRev, project.id]);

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
      vertices: [...vertices, ...st.draft],
      reach: 10 / view.k,
    });

  const drawing = POLY_TOOLS.includes(st.tool) || LINE_TOOLS.includes(st.tool);
  const freehandOn = st.tool === 'drift' && st.opts.freehand;

  function zoomAt(sx: number, sy: number, factor: number) {
    setView((v) => {
      const k = Math.max(1.5, Math.min(400, v.k * factor));
      const f = k / v.k;
      return { k, tx: sx - (sx - v.tx) * f, ty: sy - (sy - v.ty) * f };
    });
  }

  function onPointerDown(e: PointerEvent) {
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
    let kind: 'pan' | 'move' | 'draw' | 'none' = 'pan';
    if (st.tool === 'select' && id && id === st.selected) kind = 'move';
    if (freehandOn) {
      kind = 'draw';
      setFreehand([world]);
    }
    gesture.current = { start: pt, world, id, moved: false, kind, view };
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
    if (!g) {
      if (drawing && e.pointerType === 'mouse') setHover(snap(toWorld(pt.x, pt.y)));
      return;
    }
    const dx = pt.x - g.start.x;
    const dy = pt.y - g.start.y;
    if (!g.moved && Math.hypot(dx, dy) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;
    if (g.kind === 'pan') setView({ k: g.view.k, tx: g.view.tx + dx, ty: g.view.ty + dy });
    else if (g.kind === 'move' && g.id) {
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
    if (!g) return;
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

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const pt = local(e);
    zoomAt(pt.x, pt.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }

  useEffect(() => {
    const el = svgRef.current!;
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // Hide labels that would collide with a more important one (keeps the plan readable).
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const order = [
      'lbl-site',
      'lbl-bed',
      'lbl-plant',
      'lbl-woody',
      'lbl-matrix',
      'lbl-tiny',
      'lbl-zone',
    ];
    const els = [...svg.querySelectorAll<SVGTextElement>('text.lbl')];
    const rank = (e: Element) => {
      const i = order.findIndex((c) => e.classList.contains(c));
      return i < 0 ? order.length : i;
    };
    els.sort((a, b) => rank(a) - rank(b));
    const placed: DOMRect[] = [];
    for (const e of els) {
      e.style.visibility = '';
      const r = e.getBoundingClientRect();
      const hit = placed.some(
        (q) =>
          r.left < q.right - 1 &&
          r.right > q.left + 1 &&
          r.top < q.bottom - 1 &&
          r.bottom > q.top + 1,
      );
      if (hit) e.style.visibility = 'hidden';
      else placed.push(r);
    }
  });

  // test/automation hook: plan metres -> page pixels
  (window as unknown as { __fstgPlan: unknown }).__fstgPlan = {
    toPage: (w: Vec2) => {
      const r = svgRef.current?.getBoundingClientRect();
      return r ? [r.left + view.tx + w[0] * view.k, r.top + view.ty + w[1] * view.k] : null;
    },
  };
  const k = view.k;
  const px = (n: number) => n / k; // screen px -> metres
  const siteSel = st.mode === 'site' && st.tool === 'select';
  const plantSel = st.mode === 'plant' && st.tool === 'select';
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
          'aria-pressed': sel === id,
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
  const grid = snapStep(st.units) * (k < 8 ? 10 : k < 25 ? 5 : 1);

  return (
    <svg
      ref={svgRef}
      class={`plan tool-${st.tool}`}
      role="application"
      aria-label="Garden plan. Use the tools to draw; arrow keys move the selected item."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => setHover(null)}
    >
      <defs>
        <pattern id="grid" width={grid} height={grid} patternUnits="userSpaceOnUse">
          <path d={`M${grid} 0H0V${grid}`} fill="none" stroke="#d9d2c0" stroke-width={px(0.6)} />
        </pattern>
        <pattern
          id="hatch"
          width={px(7)}
          height={px(7)}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2={px(7)} stroke="#a39a88" stroke-width={px(0.8)} />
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
            stroke="#6f86a3"
            stroke-width={px(0.8)}
            opacity="0.5"
          />
        </pattern>
        <pattern id="stipple" width={px(6)} height={px(6)} patternUnits="userSpaceOnUse">
          <circle cx={px(1.5)} cy={px(1.5)} r={px(0.7)} fill="#b8ad99" />
          <circle cx={px(4.5)} cy={px(4)} r={px(0.5)} fill="#c7bda9" />
        </pattern>
        <pattern id="tufts" width={px(10)} height={px(10)} patternUnits="userSpaceOnUse">
          <path
            d={`M${px(2)} ${px(8)}l${px(1)} ${-px(4)}M${px(3)} ${px(8)}l${px(0.2)} ${-px(5)}M${px(4)} ${px(8)}l${-px(0.6)} ${-px(4)}`}
            stroke="#4f6b3a"
            stroke-width={px(0.7)}
            fill="none"
            stroke-linecap="round"
          />
          <path
            d={`M${px(7)} ${px(4)}l${px(0.8)} ${-px(3)}M${px(8)} ${px(4)}l${-px(0.5)} ${-px(3.4)}`}
            stroke="#4f6b3a"
            stroke-width={px(0.7)}
            fill="none"
            stroke-linecap="round"
          />
        </pattern>
      </defs>
      <rect class="paper" x="0" y="0" width={size.w} height={size.h} />
      <g transform={`translate(${view.tx} ${view.ty}) scale(${k})`}>
        <rect
          x={-500}
          y={-500}
          width={1000}
          height={1000}
          fill="url(#grid)"
          pointer-events="none"
        />
        {st.underlay?.visible && (
          <image
            href={st.underlay.url}
            x={st.underlay.x}
            y={st.underlay.y}
            width={st.underlay.width}
            opacity={st.underlay.opacity}
            preserveAspectRatio="xMinYMin meet"
            pointer-events="none"
          />
        )}
        {/* lot */}
        <path
          class="lot"
          d={sketchPath(site.lot, 'lot', 0.03)}
          stroke-width={px(1.6)}
          pointer-events="none"
        />

        {/* zones */}
        {st.showZones && (
          <g class="zones" opacity={st.mode === 'site' ? 1 : 0.55}>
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
                  <ZoneLabel
                    poly={z.polygon}
                    k={k}
                    text={`${LIGHT_LABEL[lvl]} · ${z.sunHours} h`}
                    cls="zl-sun"
                  />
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
                <ZoneLabel
                  poly={z.polygon}
                  k={k}
                  text={`${SOIL_LABEL[z.texture]} soil`}
                  cls="zl-soil"
                  dy={14}
                />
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
                <ZoneLabel
                  poly={z.polygon}
                  k={k}
                  text={
                    z.moisture === 'medium' ? 'Average moisture' : `${WATER_LABEL[z.moisture]} spot`
                  }
                  cls="zl-water"
                  dy={-14}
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
                opacity={h.kind === 'drive' ? 0.7 : 0.35}
                pointer-events="none"
              />
            </g>
          ))}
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
              <Label at={centroidOf(site.house.footprint)} k={k} text="House" cls="lbl-site" />
            </g>
          )}
          {site.house?.doors.map((d) => (
            <g key={d.id} transform={off(d.id)} {...a11y(d.id, 'Door', siteSel)}>
              <circle
                cx={d.at[0]}
                cy={d.at[1]}
                r={Math.max((d.width ?? 0.9) / 2, px(6))}
                class="door"
                stroke-width={px(1.2)}
              />
              <Label at={[d.at[0], d.at[1] + px(16)]} k={k} text="door" cls="lbl-tiny" />
            </g>
          ))}
          {site.house?.windows.map((w) => (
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
        <g class="planting" opacity={st.mode === 'site' ? 0.6 : 1} style={hit(plantSel)}>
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
                {...a11y(m.id, `${labelFor(m.speciesId)} matrix`, plantSel)}
              >
                <path d={polyPath(it.polygon)} fill={leafOf(m.speciesId)} opacity="0.18" />
                <path d={polyPath(it.polygon)} fill="url(#tufts)" opacity="0.8" />
              </g>
            );
          })}
          {pl.drifts.map((d) => (
            <g
              key={d.id}
              transform={off(d.id)}
              {...a11y(d.id, `${labelFor(d.speciesId)} drift`, plantSel)}
            >
              <path
                class="drift"
                d={blobPath(d.polygon, 0.45)}
                fill={colourOf(d.speciesId)}
                stroke={colourOf(d.speciesId)}
                stroke-width={px(1.3)}
              />
            </g>
          ))}
          {pl.scatter.map((s) => (
            <g
              key={s.id}
              transform={off(s.id)}
              {...a11y(s.id, `${labelFor(s.speciesId)} scatter`, plantSel)}
            >
              {s.points.map((q, i) => (
                <circle
                  key={i}
                  cx={q[0]}
                  cy={q[1]}
                  r={Math.max(0.12, px(3))}
                  fill={colourOf(s.speciesId)}
                  class="dot"
                  stroke-width={px(0.8)}
                />
              ))}
            </g>
          ))}
          {pl.plants.map((x) => (
            <g key={x.id} transform={off(x.id)} {...a11y(x.id, labelFor(x.speciesId), plantSel)}>
              <circle
                cx={x.at[0]}
                cy={x.at[1]}
                r={Math.max((speciesById.get(x.speciesId)?.size.spread ?? 0.5) / 2, px(4))}
                fill={colourOf(x.speciesId)}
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
                style={hit(plantSel)}
                opacity={st.mode === 'site' ? 0.6 : 1}
              >
                <path
                  class="crown"
                  d={crownPath(w.at, r, w.id)}
                  fill={leafOf(w.speciesId)}
                  stroke-width={px(1.2)}
                />
                <circle cx={w.at[0]} cy={w.at[1]} r={px(2)} class="trunk" />
              </g>
            );
          })}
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
                <Label
                  at={[u.line[0]![0] + px(40), u.line[0]![1] - px(8)]}
                  k={k}
                  text={`overhead wire${u.height ? ' · ' + fmtLen(u.height, st.units) : ''}`}
                  cls="lbl-tiny"
                />
              </g>
            ) : null,
          )}
        </g>

        {/* labels: common names with counts, Oudolf-plan style */}
        <g class="labels" pointer-events="none">
          {[
            ...pl.beds
              .filter((b) => b.label)
              .map((b) => (
                <Label
                  key={b.id}
                  at={[bounds(b.polygon).x + bounds(b.polygon).w / 2, bounds(b.polygon).y]}
                  k={k}
                  text={b.label!}
                  cls="lbl-bed"
                  dy={14}
                />
              )),
            ...computed.drifts.map((d) => {
              const it = pl.drifts.find((x) => x.id === d.id)!;
              return (
                <Label
                  key={d.id}
                  at={pointOnSurface(shapeOf(it.polygon))}
                  k={k}
                  text={`${labelFor(d.speciesId)} · ${it.count}`}
                  cls="lbl-plant"
                  offset={off(d.id)}
                />
              );
            }),
            ...computed.matrix.map((m) => {
              const it = pl.matrix.find((x) => x.id === m.id)!;
              const b = bounds(it.polygon);
              return (
                <Label
                  key={m.id}
                  at={[b.x + b.w / 2, b.y + b.h - px(10)]}
                  k={k}
                  text={`${labelFor(m.speciesId)} matrix · ${m.count}`}
                  cls="lbl-matrix"
                  offset={off(m.id)}
                />
              );
            }),
            ...pl.scatter.map((s) => {
              const b = bounds(s.points);
              return s.points.length ? (
                <Label
                  key={s.id}
                  at={[b.x + b.w / 2, b.y - px(6)]}
                  k={k}
                  text={`${labelFor(s.speciesId)} · ${s.points.length} scattered`}
                  cls="lbl-tiny"
                  offset={off(s.id)}
                />
              ) : null;
            }),
            ...pl.woody.map((w) => (
              <Label
                key={w.id}
                at={[w.at[0], w.at[1] + px(14)]}
                k={k}
                text={labelFor(w.speciesId)}
                cls="lbl-woody"
                offset={off(w.id)}
              />
            )),
            ...site.existingTrees.map((t) => (
              <Label
                key={t.id}
                at={[t.at[0], t.at[1] + px(14)]}
                k={k}
                text={`existing ${t.speciesId ? labelFor(t.speciesId).toLowerCase() : 'tree'}${t.remove ? ' (remove)' : ''}`}
                cls="lbl-woody"
                offset={off(t.id)}
              />
            )),
          ]}
        </g>

        {/* selection */}
        {sel && <Selection project={project} id={sel} k={k} offset={off(sel)} />}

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
      </g>
      <ScaleBar k={k} units={st.units} h={size.h} />
      <NorthArrow w={size.w} />
    </svg>
  );
}

function centroidOf(poly: Vec2[]): Vec2 {
  return pointOnSurface(shapeOf(poly));
}

function Label(props: {
  at: Vec2;
  k: number;
  text: string;
  cls: string;
  dy?: number;
  offset?: string | undefined;
}) {
  const fs = (props.cls === 'lbl-tiny' ? 10 : props.cls === 'lbl-bed' ? 13 : 12) / props.k;
  return (
    <text
      x={props.at[0]}
      y={props.at[1] + (props.dy ?? 0) / props.k}
      font-size={fs}
      class={`lbl ${props.cls}`}
      text-anchor="middle"
      dominant-baseline="middle"
      stroke-width={3 / props.k}
      transform={props.offset}
    >
      {props.text}
    </text>
  );
}

function ZoneLabel(props: { poly: Vec2[]; k: number; text: string; cls: string; dy?: number }) {
  const b = bounds(props.poly);
  return (
    <Label
      at={[
        b.x + 6 / props.k,
        b.y + 10 / props.k + (props.dy && props.dy > 0 ? props.dy / props.k : 0),
      ]}
      k={props.k}
      text={props.text}
      cls={`lbl-zone ${props.cls}`}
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
  else pts = itemPoints(loc.item);
  if (!pts.length) return null;
  const b = bounds(pts);
  let pad = 6 / props.k;
  if (loc.where !== 'house' && loc.where !== 'lot') {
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

function ScaleBar({ k, units, h }: { k: number; units: 'ft' | 'm'; h: number }) {
  const unitM = units === 'm' ? 1 : 0.3048;
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200];
  const target = 90 / (k * unitM);
  const n = nice.find((x) => x >= target) ?? 200;
  const len = n * unitM * k;
  return (
    <g class="scalebar" transform={`translate(14 ${h - 22})`} aria-hidden="true">
      <rect x="-6" y="-16" width={len + 12 + 50} height="28" rx="6" class="scale-bg" />
      <path d={`M0 0H${len}M0 -5V0M${len} -5V0M${len / 2} -3V0`} />
      <text x={len + 8} y="2">
        {n} {units === 'm' ? 'm' : 'ft'}
      </text>
    </g>
  );
}

function NorthArrow({ w }: { w: number }) {
  return (
    <g class="north" transform={`translate(${w - 30} 34)`} aria-hidden="true">
      <circle r="16" class="scale-bg" />
      <path d="M0 -11L5 5L0 2L-5 5Z" />
      <text y="-17" text-anchor="middle">
        N
      </text>
    </g>
  );
}

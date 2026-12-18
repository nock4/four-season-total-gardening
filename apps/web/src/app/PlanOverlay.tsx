/**
 * Desktop selection layer drawn over the plan (in plan metres): the hover outline, the
 * selection boxes and handles, the marquee, pink snap guides and the live dimensions.
 * It keeps its own small state, so a drag only redraws this layer, never the whole plan
 * (the moved items themselves are shifted by a transform; see PlanCanvas).
 */
import { useEffect, useState } from 'preact/hooks';
import type { PlacedObject, Project, Vec2 } from '@fstg/schemas';
import { objectFootprint, objectSize } from '@fstg/engine';
import { locate } from '../core/edit';
import { bounds, polyArea } from '../core/geo';
import { midpoints, itemBox, outlineOf, unionBox, type SnapLine } from '../core/selection';
import type { Box } from '../core/shell';
import { dimsText, fmtArea, type UnitSystem } from '../core/units';
import { polyPath } from '../core/sketch';
import { LOOKUPS } from './actions';
import { objectTypeById } from './store';

export interface OverlayLive {
  hoverId: string | null;
  /** Offset of the selection while it is dragged (plan metres). */
  dragBy: Vec2 | null;
  guides: SnapLine[];
  marquee: Box | null;
  /** Outline being reshaped (vertex drag) or an object being resized/rotated. */
  preview: Vec2[] | null;
  /** The drag would take planting out of its bed. */
  bad: boolean;
  /** Several ids outlined at once (a legend row: every instance of one plant). */
  hiIds: string[];
}
export const LIVE_NONE: OverlayLive = {
  hiIds: [],
  hoverId: null,
  dragBy: null,
  guides: [],
  marquee: null,
  preview: null,
  bad: false,
};

export interface OverlayApi {
  set: (patch: Partial<OverlayLive>) => void;
  get: () => OverlayLive;
}

/** What a selected item can be shaped with. */
export type Shaping = 'outline' | 'object' | null;
export function shapingOf(p: Project, id: string): Shaping {
  const loc = locate(p, id);
  if (!loc) return null;
  if (loc.where === 'lot' || loc.where === 'house') return 'outline';
  if (loc.where === 'site')
    return Array.isArray(loc.item.polygon) && loc.list !== 'utilities' ? 'outline' : null;
  if (loc.where === 'planting') {
    if (loc.collection === 'objects') return 'object';
    if (Array.isArray(loc.item.polygon)) return 'outline';
  }
  return null;
}

/** The outline vertices of an item that can be reshaped. */
export function outlinePoints(p: Project, id: string): Vec2[] {
  const loc = locate(p, id);
  if (!loc) return [];
  if (loc.where === 'lot') return p.site.lot;
  if (loc.where === 'house') return p.site.house!.footprint;
  if ('item' in loc && Array.isArray(loc.item.polygon)) return loc.item.polygon as Vec2[];
  return [];
}

/** Width, depth and area of what is selected, for the live readout. */
export function dimsOf(
  p: Project,
  ids: readonly string[],
  preview: Vec2[] | null,
): { w: number; d: number; area: number | null; rect?: boolean } | null {
  if (preview && preview.length >= 3) {
    const b = bounds(preview);
    return { w: b.w, d: b.h, area: polyArea(preview) };
  }
  if (ids.length === 1) {
    const id = ids[0]!;
    const loc = locate(p, id);
    if (loc?.where === 'planting' && loc.collection === 'objects') {
      const o = loc.item as unknown as PlacedObject;
      const t = objectTypeById.get(o.typeId);
      const s = objectSize(o, t);
      const round = t?.footprint.shape === 'circle';
      return round
        ? { w: s.w, d: s.d, area: (Math.PI * s.w * s.w) / 4 }
        : { w: s.w, d: s.d, area: s.w * s.d, rect: true };
    }
    const pts = outlinePoints(p, id);
    if (pts.length >= 3) {
      const b = bounds(pts);
      return { w: b.w, d: b.h, area: polyArea(pts) };
    }
  }
  const box = unionBox(ids.map((id) => itemBox(p, id, LOOKUPS)));
  return box ? { w: box.w, d: box.h, area: null } : null;
}

/**
 * Where the size readout goes (its text baseline centre, plan metres): 14 px below the
 * selection's box, so the plate clears the handles; beside it when
 * that would run off the bottom of the plan; and slid sideways to stay inside the plan.
 * `w` is the plate width in metres.
 */
export function dimsSpot(
  b: { x: number; y: number; w: number; h: number },
  w: number,
  k: number,
  view?: { tx: number; ty: number; w: number; h: number },
): { cx: number; cy: number } {
  const px = (n: number) => n / k;
  let cx = b.x + b.w / 2;
  let cy = b.y + b.h + px(27); // plate top 14 px below the box
  if (!view) return { cx, cy };
  const toY = (y: number) => view.ty + y * k;
  const toX = (x: number) => view.tx + x * k;
  const half = (w * k) / 2;
  // off the bottom of the plan: beside the box instead (the action bar has the space above)
  if (toY(cy) + 6 > view.h - 8) {
    cy = b.y + b.h / 2 + px(4);
    const rightX = toX(b.x + b.w) + 20 + half;
    cx = rightX + half <= view.w - 66 ? b.x + b.w + px(20) + w / 2 : b.x - px(20) - w / 2;
  }
  const left = toX(cx) - half;
  const right = toX(cx) + half;
  if (left < 8) cx += px(8 - left);
  else if (right > view.w - 66) cx -= px(right - (view.w - 66));
  return { cx, cy };
}

/**
 * Would the readout plate (centre cx/cy, width tw, plan metres) run over a bed that the
 * selection itself isn't in? `px` turns screen px into metres.
 */
export function spillsOnBeds(
  p: Project,
  sel: { x: number; y: number; w: number; h: number },
  r: { cx: number; cy: number; tw: number },
  px: (n: number) => number,
): boolean {
  const scx = sel.x + sel.w / 2;
  const scy = sel.y + sel.h / 2;
  const x0 = r.cx - r.tw / 2;
  const x1 = r.cx + r.tw / 2;
  const y0 = r.cy - px(13);
  const y1 = r.cy + px(5);
  return p.planting.beds.some((bed) => {
    const b = bounds(bed.polygon);
    const own = scx >= b.x && scx <= b.x + b.w && scy >= b.y && scy <= b.y + b.h;
    return !own && x1 > b.x && x0 < b.x + b.w && y1 > b.y && y0 < b.y + b.h;
  });
}

export function PlanOverlay(props: {
  project: Project;
  ids: readonly string[];
  k: number;
  units: UnitSystem;
  apiRef: { current: OverlayApi | null };
  /** Shaping handles only with the Select tool (other tools tap through to the plan). */
  handles: boolean;
  /** Where the plan sits and how big it is (the size readout stays inside it). */
  view?: { tx: number; ty: number; w: number; h: number };
}) {
  const [live, setLive] = useState<OverlayLive>(LIVE_NONE);
  let cur = live;
  props.apiRef.current = {
    set: (patch) => {
      cur = { ...cur, ...patch };
      setLive(cur);
    },
    get: () => cur,
  };
  useEffect(
    () => () => {
      props.apiRef.current = null;
    },
    [],
  );
  const { project: p, ids, k } = props;
  const px = (n: number) => n / k;
  const by = live.dragBy;
  const moving = !!by || !!live.preview;
  const boxes = ids.map((id) => itemBox(p, id, LOOKUPS));
  const group = unionBox(boxes);
  const single = ids.length === 1 ? ids[0]! : null;
  const shaping = single && !moving && props.handles ? shapingOf(p, single) : null;
  const pad = px(5);
  const dims = ids.length ? dimsOf(p, ids, live.preview) : null;

  // hover outline: what a click would pick (not while dragging or if already selected)
  const hovered = moving
    ? []
    : (live.hiIds.length ? live.hiIds : live.hoverId ? [live.hoverId] : []).filter(
        (h) => !ids.includes(h),
      );
  const hover = hovered.map((h) => hoverShape(h));
  function hoverShape(hid: string) {
    const pts = outlineOf(p, hid, LOOKUPS);
    const b = itemBox(p, hid, LOOKUPS);
    const loc = locate(p, hid);
    const poly =
      loc?.where === 'planting' && loc.collection === 'objects'
        ? pts
        : pts.length >= 3 && loc && (loc.where !== 'planting' || 'polygon' in loc.item)
          ? pts
          : null;
    return poly ? (
      <path
        key={hid}
        class="hover-ol"
        d={polyPath(poly)}
        stroke-width={px(2)}
        data-testid="hover-outline"
      />
    ) : b ? (
      <rect
        key={hid}
        class="hover-ol"
        x={b.x - pad}
        y={b.y - pad}
        width={b.w + 2 * pad}
        height={b.h + 2 * pad}
        rx={px(3)}
        stroke-width={px(2)}
        data-testid="hover-outline"
      />
    ) : null;
  }

  const t = by ? `translate(${by[0]} ${by[1]})` : undefined;
  const handle = (n: number) => px(n);
  return (
    <g class={`sel-layer${live.bad ? ' bad' : ''}`} data-testid="sel-layer">
      {hover}
      <g transform={t} pointer-events="none">
        {ids.length > 1 &&
          boxes.map((b, i) =>
            b ? (
              <rect
                key={ids[i]}
                class="sel sel-item"
                x={b.x - pad / 2}
                y={b.y - pad / 2}
                width={b.w + pad}
                height={b.h + pad}
                stroke-width={px(1)}
              />
            ) : null,
          )}
        {group && (
          <rect
            class={`sel ${ids.length > 1 ? 'sel-group' : 'sel-one'}`}
            data-testid="sel-box"
            x={group.x - pad}
            y={group.y - pad}
            width={group.w + 2 * pad}
            height={group.h + 2 * pad}
            stroke-width={px(1.5)}
          />
        )}
        {live.bad && group && (
          <text
            class="sel-bad-text"
            x={group.x + group.w / 2}
            y={group.y - px(10)}
            font-size={px(12)}
            text-anchor="middle"
          >
            outside its bed
          </text>
        )}
      </g>
      {live.preview && (
        <path
          class="sel-preview"
          d={polyPath(live.preview)}
          stroke-width={px(1.5)}
          data-testid="sel-preview"
        />
      )}
      {shaping === 'outline' && single && (
        <OutlineHandles pts={outlinePoints(p, single)} r={handle(4.5)} k={k} />
      )}
      {shaping === 'object' && single && <ObjectHandles p={p} id={single} k={k} />}
      {live.marquee && (
        <rect
          class="marquee"
          data-testid="marquee"
          x={live.marquee.x}
          y={live.marquee.y}
          width={live.marquee.w}
          height={live.marquee.h}
          stroke-width={px(1)}
        />
      )}
      {live.guides.map((g, i) =>
        g.axis === 'x' ? (
          <line
            key={i}
            class="guide"
            x1={g.at}
            x2={g.at}
            y1={g.from - px(8)}
            y2={g.to + px(8)}
            stroke-width={px(1)}
          />
        ) : (
          <line
            key={i}
            class="guide"
            y1={g.at}
            y2={g.at}
            x1={g.from - px(8)}
            x2={g.to + px(8)}
            stroke-width={px(1)}
          />
        ),
      )}
      {dims &&
        group &&
        (() => {
          const pb = live.preview ? bounds(live.preview) : null;
          const b = pb ? { x: pb.x, y: pb.y, w: pb.w, h: pb.h } : group;
          const off = by && !pb ? by : [0, 0];
          const sb = { x: b.x + off[0]!, y: b.y + off[1]!, w: b.w, h: b.h };
          // a white plate behind the readout, so it reads over any planting
          const plate = (text: string) => {
            const tw = px(text.length * 11.5 * 0.56 + 14);
            // below the selection, clear of its handles (they reach ~6 px out); beside it
            // near the bottom edge, and kept inside the plan
            return { text, tw, ...dimsSpot(sb, tw, k, props.view) };
          };
          let r = plate(dimsText(dims, props.units));
          // a plate much wider than the selection that would spill over a neighbouring
          // bed shows the area only
          if (dims.area !== null && r.tw > sb.w + px(24) && spillsOnBeds(p, sb, r, px))
            r = plate(fmtArea(dims.area, props.units));
          const { text, tw, cx, cy } = r;
          return (
            <g>
              <rect
                class="sel-dims-plate"
                x={cx - tw / 2}
                y={cy - px(13)}
                width={tw}
                height={px(18)}
                rx={px(9)}
                stroke-width={px(1)}
              />
              <text
                class="sel-dims"
                data-testid="sel-dims"
                x={cx}
                y={cy}
                font-size={px(11.5)}
                stroke-width={px(0)}
                text-anchor="middle"
              >
                {text}
              </text>
            </g>
          );
        })()}
    </g>
  );
}

function OutlineHandles({ pts, r, k }: { pts: Vec2[]; r: number; k: number }) {
  const mids = midpoints(pts);
  const px = (n: number) => n / k;
  return (
    <g class="handles">
      {mids.map((m, i) => (
        <g key={`m${i}`} class="h-mid" data-handle={`m:${i}`}>
          {/* 12 px across, with a 7 px "+" so it reads at any zoom */}
          <circle cx={m[0]} cy={m[1]} r={px(6)} stroke-width={px(1)} />
          <path
            d={`M${m[0] - px(3.5)} ${m[1]}H${m[0] + px(3.5)}M${m[0]} ${m[1] - px(3.5)}V${m[1] + px(3.5)}`}
            stroke-width={px(1.4)}
          />
        </g>
      ))}
      {pts.map((v, i) => (
        <rect
          key={`v${i}`}
          class="h-vertex"
          data-handle={`v:${i}`}
          x={v[0] - r}
          y={v[1] - r}
          width={2 * r}
          height={2 * r}
          stroke-width={px(1.2)}
        />
      ))}
    </g>
  );
}

function ObjectHandles({ p, id, k }: { p: Project; id: string; k: number }) {
  const loc = locate(p, id);
  if (!loc || !('item' in loc)) return null;
  const o = loc.item as unknown as PlacedObject;
  const t = objectTypeById.get(o.typeId);
  const { w, d } = objectSize(o, t);
  const px = (n: number) => n / k;
  const cos = Math.cos(o.rotation);
  const sin = Math.sin(o.rotation);
  const place = (dx: number, dy: number): Vec2 => [
    o.at[0] + dx * cos + dy * sin,
    o.at[1] - dx * sin + dy * cos,
  ];
  const corners: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const topMid = place(0, -d / 2);
  const rot = place(0, -d / 2 - px(26));
  const fp = objectFootprint(o, t);
  const r = px(4.5);
  return (
    <g class="handles">
      <path class="sel-obj" d={polyPath(fp)} stroke-width={px(1)} pointer-events="none" />
      <line
        class="h-stem"
        x1={topMid[0]}
        y1={topMid[1]}
        x2={rot[0]}
        y2={rot[1]}
        stroke-width={px(1)}
        pointer-events="none"
      />
      <circle
        class="h-rotate"
        data-handle="r"
        data-testid="rotate-handle"
        cx={rot[0]}
        cy={rot[1]}
        r={px(6)}
        stroke-width={px(1.2)}
      />
      {/* under ~30 px on screen the corners would crowd the thing: keep the box and rotate */}
      {Math.max(w, d) * k >= 30 &&
        corners.map((c) => {
          const q = place((c[0] * w) / 2, (c[1] * d) / 2);
          return (
            <rect
              key={c.join(',')}
              class={`h-corner h-c${c[0] * c[1] > 0 ? 'a' : 'b'}`}
              data-handle={`c:${c[0]},${c[1]}`}
              x={q[0] - r}
              y={q[1] - r}
              width={2 * r}
              height={2 * r}
              stroke-width={px(1.2)}
            />
          );
        })}
    </g>
  );
}

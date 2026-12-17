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
import { fmtArea, fmtLen, type UnitSystem } from '../core/units';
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
}
export const LIVE_NONE: OverlayLive = {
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
): { w: number; d: number; area: number | null } | null {
  if (preview && preview.length >= 3) {
    const b = bounds(preview);
    return { w: b.w, d: b.h, area: polyArea(preview) };
  }
  if (ids.length === 1) {
    const id = ids[0]!;
    const loc = locate(p, id);
    if (loc?.where === 'planting' && loc.collection === 'objects') {
      const o = loc.item as unknown as PlacedObject;
      const s = objectSize(o, objectTypeById.get(o.typeId));
      return { w: s.w, d: s.d, area: s.w * s.d };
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

export function PlanOverlay(props: {
  project: Project;
  ids: readonly string[];
  k: number;
  units: UnitSystem;
  apiRef: { current: OverlayApi | null };
  /** Shaping handles only with the Select tool (other tools tap through to the plan). */
  handles: boolean;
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
  let hover = null;
  if (live.hoverId && !moving && !ids.includes(live.hoverId)) {
    const pts = outlineOf(p, live.hoverId, LOOKUPS);
    const b = itemBox(p, live.hoverId, LOOKUPS);
    const loc = locate(p, live.hoverId);
    const poly =
      loc?.where === 'planting' && loc.collection === 'objects'
        ? pts
        : pts.length >= 3 && loc && (loc.where !== 'planting' || 'polygon' in loc.item)
          ? pts
          : null;
    hover = poly ? (
      <path class="hover-ol" d={polyPath(poly)} stroke-width={px(2)} data-testid="hover-outline" />
    ) : b ? (
      <rect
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
          const text = `${fmtLen(dims.w, props.units)} × ${fmtLen(dims.d, props.units)}${
            dims.area !== null ? ` · ${fmtArea(dims.area, props.units)}` : ''
          }`;
          return (
            <text
              class="sel-dims"
              data-testid="sel-dims"
              x={b.x + b.w / 2 + off[0]!}
              y={b.y + b.h + off[1]! + px(22)}
              font-size={px(11.5)}
              stroke-width={px(3.5)}
              text-anchor="middle"
            >
              {text}
            </text>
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
          <circle cx={m[0]} cy={m[1]} r={px(5)} stroke-width={px(1)} />
          <path
            d={`M${m[0] - px(2.5)} ${m[1]}H${m[0] + px(2.5)}M${m[0]} ${m[1] - px(2.5)}V${m[1] + px(2.5)}`}
            stroke-width={px(1.2)}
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
      {corners.map((c) => {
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

/**
 * Measure tool: drag for a distance, or click points around an area (click the first point
 * again to close it). Shows the length or area live in the current units, and for an area
 * how much mulch or gravel covers it. Readings are temporary; "Pin as a note" keeps one as
 * a site note, through the command layer like every other edit.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Vec2 } from '@fstg/schemas';
import {
  DEFAULT_DEPTH,
  DEPTHS,
  materials,
  measureText,
  pathLength,
  polygonArea,
  volumeText,
} from '../core/measure';
import { fmtArea, fmtFtIn } from '../core/units';
import { MeasurePill } from './Backdrop';
import { run, setState, toast, useStore } from './store';
import './measure.css';

const CLOSE_PX = 12;
const DRAG_PX = 6;

export function MeasureTools(props: {
  view: { tx: number; ty: number; k: number };
  size: { w: number; h: number };
}) {
  const st = useStore();
  const svg = useRef<SVGSVGElement>(null);
  const [pts, setPts] = useState<Vec2[]>([]);
  const [closed, setClosed] = useState(false);
  const [done, setDone] = useState(false);
  const [hover, setHover] = useState<Vec2 | null>(null);
  const [down, setDown] = useState<{ at: Vec2; sx: number; sy: number; drag: boolean } | null>(
    null,
  );
  const [what, setWhat] = useState<'mulch' | 'gravel'>('mulch');
  const [depth, setDepth] = useState<number>(DEFAULT_DEPTH[st.units]);
  const u = st.units;
  useEffect(() => setDepth(DEFAULT_DEPTH[u]), [u]);
  const finish = () => {
    if (pts.length >= 3) setClosed(true);
    setDone(true);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setState({ measure: false });
      } else if (e.key === 'Enter' && !done && pts.length >= 2) {
        e.stopPropagation();
        finish();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const { tx, ty, k } = props.view;
  const world = (e: PointerEvent | MouseEvent): Vec2 => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left - tx) / k, (e.clientY - r.top - ty) / k];
  };
  const reset = () => {
    setPts([]);
    setClosed(false);
    setDone(false);
  };
  const onDown = (e: PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDown({ at: world(e), sx: e.clientX, sy: e.clientY, drag: false });
  };
  const onMove = (e: PointerEvent) => {
    const q = world(e);
    setHover(q);
    if (down && !down.drag && Math.hypot(e.clientX - down.sx, e.clientY - down.sy) > DRAG_PX) {
      setDown({ ...down, drag: true });
      setPts([down.at]);
      setClosed(false);
      setDone(false);
    }
  };
  const onUp = (e: PointerEvent) => {
    if (!down) return;
    const q = world(e);
    setDown(null);
    if (down.drag) {
      setPts([down.at, q]);
      setDone(true);
      return;
    }
    if (done) {
      setPts([q]);
      setClosed(false);
      setDone(false);
      return;
    }
    const first = pts[0];
    if (first && pts.length >= 3 && Math.hypot(q[0] - first[0], q[1] - first[1]) * k < CLOSE_PX) {
      setClosed(true);
      setDone(true);
      return;
    }
    setPts([...pts, q]);
  };

  // what's drawn: the points so far, plus the rubber band to the pointer while drawing
  const live: Vec2[] =
    down?.drag && hover ? [down.at, hover] : !done && hover && pts.length ? [...pts, hover] : pts;
  const isArea = closed && pts.length >= 3;
  const len = pathLength(isArea ? [...pts, pts[0]!] : live);
  const a = isArea ? polygonArea(pts) : 0;
  const depthOpt = DEPTHS[u].find((d) => Math.abs(d.m - depth) < 1e-9) ?? DEPTHS[u][1]!;
  const vol = isArea ? materials(a, depth) : null;
  const text =
    pts.length >= 2 && done
      ? measureText(
          pts,
          isArea,
          u,
          isArea ? { what, depthLabel: depthOpt.label, depthM: depthOpt.m } : undefined,
        )
      : '';
  const mid = (q: Vec2[]): Vec2 => [
    q.reduce((s, x) => s + x[0], 0) / q.length,
    q.reduce((s, x) => s + x[1], 0) / q.length,
  ];
  const px = (n: number) => n / k;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied.');
    } catch {
      toast(`Couldn’t copy. ${text}`, 'error');
    }
  };
  const pin = () => {
    const at = mid(pts);
    const r = (n: number) => Math.round(n * 1000) / 1000;
    if (
      run(
        [
          {
            type: 'addNote',
            note: {
              id: `note-measure-${Date.now().toString(36)}`,
              text: `Measured: ${text}`,
              at: [r(at[0]), r(at[1])],
            },
          },
        ],
        'Pin a measurement',
      )
    )
      toast('Pinned as a site note.');
  };

  return (
    <>
      <svg
        ref={svg}
        class="m-svg"
        data-testid="measure-layer"
        width={props.size.w}
        height={props.size.h}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => setDown(null)}
        onDblClick={(e) => {
          e.preventDefault();
          if (!done && pts.length >= 2) finish();
        }}
      >
        <g transform={`translate(${tx} ${ty}) scale(${k})`}>
          {isArea && (
            <polygon
              class="m-area"
              points={pts.map((q) => q.join(',')).join(' ')}
              stroke-width={px(2)}
            />
          )}
          {!isArea && live.length >= 2 && (
            <polyline
              class="m-line"
              data-testid="measure-line"
              points={live.map((q) => q.join(',')).join(' ')}
              stroke-width={px(2.5)}
            />
          )}
          {(isArea ? pts : live).map((q, i) => (
            <circle
              key={i}
              class={`m-end${i === 0 && !done && pts.length >= 3 ? ' m-first' : ''}`}
              cx={q[0]}
              cy={q[1]}
              r={px(i === 0 && !done && pts.length >= 3 ? 7 : 4.5)}
              stroke-width={px(2)}
            />
          ))}
          {live.length >= 2 && (
            <MeasurePill
              at={isArea ? mid(pts) : [mid(live)[0], mid(live)[1] - px(18)]}
              k={k}
              text={isArea ? fmtArea(a, u) : fmtFtIn(len, u)}
              testid="measure-pill"
            />
          )}
          {isArea &&
            pts.map((q, i) => {
              const r = pts[(i + 1) % pts.length]!;
              const d = Math.hypot(r[0] - q[0], r[1] - q[1]);
              if (d * k < 48) return null; // too short to label without clutter
              // just outside the edge, away from the area's middle
              const c = mid(pts);
              const m: Vec2 = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2];
              let nx = -(r[1] - q[1]) / d;
              let ny = (r[0] - q[0]) / d;
              if (nx * (m[0] - c[0]) + ny * (m[1] - c[1]) < 0) [nx, ny] = [-nx, -ny];
              return (
                <MeasurePill
                  key={`e${i}`}
                  at={[m[0] + nx * px(16), m[1] + ny * px(16)]}
                  k={k}
                  text={fmtFtIn(d, u)}
                  testid="measure-edge"
                />
              );
            })}
        </g>
      </svg>
      <div class="m-bar" role="status" data-testid="measure-bar">
        {!pts.length || (!done && pts.length < 2 && !down?.drag) ? (
          <span>
            Drag to measure a distance, or click points around an area and click the first point to
            close it.
          </span>
        ) : !done ? (
          <span>
            {fmtFtIn(len, u)} so far ·{' '}
            {pts.length >= 3 ? 'click the first point to close the area' : 'double-click to stop'}
          </span>
        ) : (
          <>
            <strong data-testid="measure-result">
              {isArea ? `${fmtArea(a, u)} · perimeter ${fmtFtIn(len, u)}` : fmtFtIn(len, u)}
            </strong>
            {isArea && vol && (
              <span class="m-calc">
                <select
                  aria-label="Material"
                  value={what}
                  onChange={(e) => setWhat((e.target as HTMLSelectElement).value as 'mulch')}
                >
                  <option value="mulch">Mulch</option>
                  <option value="gravel">Gravel</option>
                </select>
                at
                <select
                  aria-label="Depth"
                  data-testid="measure-depth"
                  value={String(depthOpt.m)}
                  onChange={(e) => setDepth(Number((e.target as HTMLSelectElement).value))}
                >
                  {DEPTHS[u].map((d) => (
                    <option key={d.label} value={String(d.m)}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <span data-testid="measure-volume">{volumeText(vol, u)}</span>
              </span>
            )}
            <button onClick={() => void copy()}>Copy</button>
            <button onClick={pin} title="Keep this reading as a note on the site">
              Pin as a note
            </button>
            <button class="ghost" onClick={reset}>
              Clear
            </button>
          </>
        )}
        <button class="ghost" onClick={() => setState({ measure: false })}>
          Close
        </button>
      </div>
    </>
  );
}

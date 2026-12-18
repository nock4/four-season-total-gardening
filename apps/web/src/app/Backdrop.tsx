/**
 * The picture under the plan (Site → Aerial photo): find the yard by address, typed
 * coordinates or this device's location and load a free public-domain aerial photo, or use
 * your own photo or survey; then fade, hide, lock, move/turn/resize or calibrate it.
 *
 * Privacy: nothing is fetched until the owner presses Search or Load. The typed address is
 * kept only in this dialog's memory. The picture and where it was taken are stored only on
 * this device (IndexedDB); the project keeps the picture's size, position and look.
 * Every change to the project goes through the command layer (setBackdrop, updateBackdrop,
 * removeBackdrop), so undo works and there is no side door.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Backdrop, Command, Vec2 } from '@fstg/schemas';
import {
  NAIP_CREDIT,
  OSM_CREDIT,
  USGS_IMAGERY_CREDIT,
  backdropSize,
  calibrate,
  geocodeUrl,
  imageKeyFor,
  imageRequest,
  makeBackdrop,
  naipUrl,
  parseCoords,
  parseGeocode,
  sideForLot,
  throttleWait,
  usgsImageryUrl,
  type Place,
} from '../core/aerial';
import { bounds } from '../core/geo';
import {
  deleteUnderlay,
  loadBackdropImage,
  loadUnderlay,
  saveBackdropImage,
} from '../core/storage';
import { fmtFtIn, parseLen } from '../core/units';
import { getState, run, setState, toast, useStore } from './store';
import './backdrop.css';

// ---------- loading pictures ----------

let lastLookup: number | null = null;

/** Look an address up (on Search only; at most one request a second, per the usage policy). */
export async function lookUp(query: string): Promise<Place[]> {
  const wait = throttleWait(lastLookup, Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  lastLookup = Date.now();
  // the browser sends this app's address as the Referer, which identifies it to Nominatim
  const res = await fetch(geocodeUrl(query), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`lookup failed (${res.status})`);
  return parseGeocode(await res.json());
}

/** NAIP renders new areas slowly and sometimes times out: give up and fall back after this. */
const IMAGE_TIMEOUT_MS = 45_000;

async function fetchImage(url: string, ms = IMAGE_TIMEOUT_MS): Promise<Blob> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) throw new Error('no picture');
    return await res.blob();
  } finally {
    clearTimeout(timer);
  }
}

async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** True when the picture is one flat colour (no imagery there). */
function blank(img: HTMLImageElement): boolean {
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d');
  if (!g) return false;
  g.drawImage(img, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data;
  let sum = 0;
  let sq = 0;
  const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) {
    const v = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
    sum += v;
    sq += v * v;
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean)) < 2;
}

const lotCentre = (): Vec2 => {
  const b = bounds(getState().session!.project.site.lot);
  return [b.x + b.w / 2, b.y + b.h / 2];
};

/**
 * Fetch the aerial photo around a point and put it under the plan, centred on the lot, at
 * true scale, north up. Returns an error message, or null when it worked.
 */
export async function loadAerialAt(at: { lat: number; lon: number }): Promise<string | null> {
  const s = getState().session;
  if (!s) return 'Open a garden first.';
  const p = s.project;
  // NAIP is 0.3-0.6 m a pixel: ask for 0.2 m, smoothly resampled, so it scales up cleanly
  const req = imageRequest(at.lat, at.lon, sideForLot(p.site.lot), 0.2, 1024);
  let got: { blob: Blob; img: HTMLImageElement; credit: string } | null = null;
  for (const [url, credit] of [
    [naipUrl(req), NAIP_CREDIT],
    [usgsImageryUrl(req), USGS_IMAGERY_CREDIT],
  ] as const) {
    try {
      const blob = await fetchImage(url);
      const img = await decode(blob);
      if (!blank(img)) {
        got = { blob, img, credit };
        break;
      }
    } catch {
      /* try the next service */
    }
  }
  if (!got)
    return "Couldn't get an aerial photo for that spot. Check your connection, or use your own photo.";
  const key = imageKeyFor(p.id);
  await saveBackdropImage({ key, projectId: p.id, blob: got.blob, geo: at, credit: got.credit });
  const w = got.img.naturalWidth;
  const b = makeBackdrop({
    kind: 'aerial',
    imageKey: key,
    widthPx: w,
    heightPx: got.img.naturalHeight,
    mPerPx: req.sideM / w,
    centre: lotCentre(),
    credit: got.credit,
  });
  if (got.credit === USGS_IMAGERY_CREDIT)
    toast(
      "The detailed photo service didn't answer, so this photo is less sharp. Try again later for a clearer one.",
    );
  return run([{ type: 'setBackdrop', backdrop: b }], 'Add the aerial photo')
    ? null
    : "Couldn't add the photo.";
}

/** Put the owner's own photo or survey under the plan, about as wide as the lot. */
export async function loadOwnPhoto(file: File): Promise<string | null> {
  const s = getState().session;
  if (!s) return 'Open a garden first.';
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type))
    return 'Use a PNG, JPG or WebP picture. For a PDF survey, save the page as a picture first.';
  let img: HTMLImageElement;
  try {
    img = await decode(file);
  } catch {
    return "Couldn't read that picture.";
  }
  const p = s.project;
  const lot = bounds(p.site.lot);
  const key = imageKeyFor(p.id);
  await saveBackdropImage({ key, projectId: p.id, blob: file });
  const b = makeBackdrop({
    kind: 'photo',
    imageKey: key,
    widthPx: img.naturalWidth,
    heightPx: img.naturalHeight,
    mPerPx: (lot.w * 1.2) / img.naturalWidth,
    centre: lotCentre(),
  });
  return run([{ type: 'setBackdrop', backdrop: b }], 'Add your photo')
    ? null
    : "Couldn't add the picture.";
}

/**
 * Gardens made before the aerial photo kept a "trace over a picture" image outside the
 * project. Move it onto the picture layer once (same size, place, fade and visibility).
 */
export async function migrateUnderlay(projectId: string): Promise<void> {
  const u = await loadUnderlay(projectId);
  if (!u) return;
  const s = getState().session;
  if (!s || s.project.id !== projectId || s.project.site.backdrop) return;
  const img = await decode(u.blob);
  const key = imageKeyFor(projectId);
  await saveBackdropImage({ key, projectId, blob: u.blob });
  const mPerPx = u.width / img.naturalWidth;
  const b = makeBackdrop({
    kind: 'photo',
    imageKey: key,
    widthPx: img.naturalWidth,
    heightPx: img.naturalHeight,
    mPerPx,
    centre: [u.x + u.width / 2, u.y + (img.naturalHeight * mPerPx) / 2],
  });
  if (
    run(
      [{ type: 'setBackdrop', backdrop: { ...b, opacity: u.opacity, hidden: !u.visible } }],
      'Move your tracing picture under the plan',
    )
  )
    await deleteUnderlay(projectId);
}

/** The picture as a data: URL (for an export the owner opted into). */
export async function backdropDataUrl(key: string): Promise<{
  image: string;
  geo?: { lat: number; lon: number } | undefined;
} | null> {
  const rec = await loadBackdropImage(key).catch(() => null);
  if (!rec) return null;
  const image = await new Promise<string>((ok, bad) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => bad(r.error);
    r.readAsDataURL(rec.blob);
  });
  return { image, geo: rec.geo };
}

const update = (
  set: Extract<Command, { type: 'updateBackdrop' }>['set'],
  label: string,
  co?: string,
) => run([{ type: 'updateBackdrop', set }], label, co);

// ---------- live preview while dragging (only the picture redraws) ----------

let live: Partial<Backdrop> | null = null;
const liveSubs = new Set<() => void>();
function setLive(v: Partial<Backdrop> | null) {
  live = v;
  liveSubs.forEach((f) => f());
}
function useLive(): Partial<Backdrop> | null {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    liveSubs.add(f);
    return () => {
      liveSubs.delete(f);
    };
  }, []);
  return live;
}

// ---------- on the plan ----------

/** The picture, drawn under everything else on the plan (inside the world group). */
export function BackdropLayer() {
  const st = useStore();
  const lv = useLive();
  const b0 = st.session?.project.site.backdrop;
  if (!b0 || b0.hidden || st.backdropUrl?.key !== b0.imageKey) return null;
  const b = { ...b0, ...(lv ?? {}) };
  const { w, h } = backdropSize(b);
  return (
    <g
      class="backdrop"
      data-testid="backdrop"
      data-kind={b.kind}
      data-w={w.toFixed(3)}
      data-h={h.toFixed(3)}
      transform={`translate(${b.offset[0]} ${b.offset[1]}) rotate(${(-b.rotation * 180) / Math.PI})`}
      pointer-events="none"
    >
      <image
        href={st.backdropUrl.url}
        x={-w / 2}
        y={-h / 2}
        width={w}
        height={h}
        opacity={b.opacity}
        preserveAspectRatio="none"
      />
    </g>
  );
}

type Drag = { kind: 'move' | 'scale' | 'rotate'; at: Vec2; b: Backdrop; id: number } | null;

/** Corners of the picture on the plan (metres), clockwise from top left. */
function corners(b: Backdrop): Vec2[] {
  const { w, h } = backdropSize(b);
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  return (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ] as Vec2[]
  ).map(([dx, dy]) => [b.offset[0] + dx * c + dy * s, b.offset[1] - dx * s + dy * c]);
}

/**
 * Move/turn/resize handles, or the calibrate line, over the plan (its own layer, which
 * takes the pointer while a mode is on), with a bar that says what to do.
 */
export function BackdropTools(props: {
  view: { tx: number; ty: number; k: number };
  size: { w: number; h: number };
}) {
  const st = useStore();
  const lv = useLive();
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [pts, setPts] = useState<Vec2[]>([]);
  const [hover, setHover] = useState<Vec2 | null>(null);
  const [len, setLen] = useState('');
  const mode = st.backdropMode;
  const b0 = st.session?.project.site.backdrop;
  useEffect(() => {
    setPts([]);
    setLen('');
  }, [mode]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLive(null);
        setState({ backdropMode: null });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  if (!mode || !b0) return null;
  const { tx, ty, k } = props.view;
  const px = (n: number) => n / k;
  const world = (e: PointerEvent): Vec2 => {
    const r = svg.current!.getBoundingClientRect();
    return [(e.clientX - r.left - tx) / k, (e.clientY - r.top - ty) / k];
  };
  const b = { ...b0, ...(lv ?? {}) } as Backdrop;
  const cs = corners(b);
  const topMid: Vec2 = [(cs[0]![0] + cs[1]![0]) / 2, (cs[0]![1] + cs[1]![1]) / 2];
  // the rotate knob sits 28 px beyond the top edge, along the picture's up direction
  const up: Vec2 = [-Math.sin(b.rotation), -Math.cos(b.rotation)];
  const knob: Vec2 = [topMid[0] + up[0] * px(28), topMid[1] + up[1] * px(28)];
  const angle = (q: Vec2) => Math.atan2(-(q[1] - b0.offset[1]), q[0] - b0.offset[0]);

  const start = (kind: 'move' | 'scale' | 'rotate') => (e: PointerEvent) => {
    if (b0.locked) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    setDrag({ kind, at: world(e), b: b0, id: e.pointerId });
  };
  const onMove = (e: PointerEvent) => {
    const q = world(e);
    if (mode === 'calibrate') {
      setHover(q);
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const o = drag.b;
    if (drag.kind === 'move')
      setLive({ offset: [o.offset[0] + q[0] - drag.at[0], o.offset[1] + q[1] - drag.at[1]] });
    else if (drag.kind === 'scale') {
      const d0 = Math.hypot(drag.at[0] - o.offset[0], drag.at[1] - o.offset[1]);
      const d1 = Math.hypot(q[0] - o.offset[0], q[1] - o.offset[1]);
      if (d0 > 0.01 && d1 > 0.01) setLive({ mPerPx: Math.min(100, (o.mPerPx * d1) / d0) });
    } else {
      let rot = o.rotation + angle(q) - angle(drag.at);
      rot = Math.atan2(Math.sin(rot), Math.cos(rot));
      // Shift: 15° steps
      if (e.shiftKey) rot = Math.round(rot / (Math.PI / 12)) * (Math.PI / 12);
      setLive({ rotation: Math.round(rot * 1e5) / 1e5 });
    }
  };
  const onUp = () => {
    if (!drag) return;
    const set = live;
    setDrag(null);
    setLive(null);
    if (!set) return;
    const r = (n: number) => Math.round(n * 1e6) / 1e6;
    const clean: Record<string, unknown> = {};
    if (set.offset) clean.offset = [r(set.offset[0]), r(set.offset[1])];
    if (set.mPerPx) clean.mPerPx = r(set.mPerPx);
    if (set.rotation !== undefined) clean.rotation = set.rotation;
    update(
      clean,
      drag.kind === 'move'
        ? 'Move the photo'
        : drag.kind === 'scale'
          ? 'Resize the photo'
          : 'Turn the photo',
    );
  };
  const onDown = (e: PointerEvent) => {
    if (mode !== 'calibrate') return;
    const q = world(e);
    setPts(pts.length >= 2 ? [q] : [...pts, q]);
  };
  const line = pts.length === 2 ? pts : pts.length === 1 && hover ? [pts[0]!, hover] : null;
  const drawn = line ? Math.hypot(line[1]![0] - line[0]![0], line[1]![1] - line[0]![1]) : 0;
  const applyCal = () => {
    const real = parseLen(len, st.units);
    if (!real || pts.length < 2) return toast('Type how long that line really is.', 'error');
    const c = calibrate(b0, pts[0]!, pts[1]!, real);
    if (!c) return toast('Draw a longer line first.', 'error');
    if (update(c, 'Calibrate the photo')) {
      setState({ backdropMode: null });
      toast(
        `Photo rescaled. ${fmtFtIn(drawn, st.units)} on the photo is now ${fmtFtIn(real, st.units)}.`,
      );
    }
  };

  return (
    <>
      <svg
        ref={svg}
        class={`bd-svg bd-${mode}`}
        data-testid="backdrop-tools"
        width={props.size.w}
        height={props.size.h}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <g transform={`translate(${tx} ${ty}) scale(${k})`}>
          {mode === 'adjust' && (
            <>
              <polygon
                class="bd-body"
                data-testid="backdrop-body"
                points={cs.map((q) => q.join(',')).join(' ')}
                stroke-width={px(1.5)}
                onPointerDown={start('move')}
              />
              <line
                class="bd-stem"
                x1={topMid[0]}
                y1={topMid[1]}
                x2={knob[0]}
                y2={knob[1]}
                stroke-width={px(1.5)}
              />
              <circle
                class="bd-knob"
                data-testid="backdrop-rotate"
                cx={knob[0]}
                cy={knob[1]}
                r={px(7)}
                stroke-width={px(1.5)}
                onPointerDown={start('rotate')}
              />
              {cs.map((q, i) => (
                <rect
                  key={i}
                  class="bd-corner"
                  data-testid="backdrop-corner"
                  x={q[0] - px(6)}
                  y={q[1] - px(6)}
                  width={px(12)}
                  height={px(12)}
                  stroke-width={px(1.5)}
                  onPointerDown={start('scale')}
                />
              ))}
            </>
          )}
          {mode === 'calibrate' && line && (
            <>
              <line
                class="bd-cal"
                data-testid="calibrate-line"
                x1={line[0]![0]}
                y1={line[0]![1]}
                x2={line[1]![0]}
                y2={line[1]![1]}
                stroke-width={px(2.5)}
              />
              {line.map((q, i) => (
                <circle
                  key={i}
                  class="bd-cal-end"
                  cx={q[0]}
                  cy={q[1]}
                  r={px(5)}
                  stroke-width={px(2)}
                />
              ))}
              <text
                class="bd-cal-len"
                x={(line[0]![0] + line[1]![0]) / 2}
                y={(line[0]![1] + line[1]![1]) / 2 - px(10)}
                font-size={px(13)}
                stroke-width={px(4)}
                text-anchor="middle"
              >
                {fmtFtIn(drawn, st.units)} on the photo
              </text>
            </>
          )}
        </g>
      </svg>
      <div class="bd-bar" role="status" data-testid="backdrop-bar">
        {mode === 'adjust' ? (
          <span>Drag the photo to move it, a corner to resize it, the round knob to turn it.</span>
        ) : pts.length < 2 ? (
          <span>
            Calibrate: click both ends of something you know the length of, like the driveway’s
            width.
          </span>
        ) : (
          <form
            class="bd-cal-form"
            onSubmit={(e) => {
              e.preventDefault();
              applyCal();
            }}
          >
            <label>
              That line is really
              <input
                autoFocus
                inputMode="decimal"
                aria-label={`Real length (${st.units})`}
                data-testid="calibrate-length"
                value={len}
                placeholder={st.units === 'ft' ? '12' : '3.6'}
                onInput={(e) => setLen((e.target as HTMLInputElement).value)}
              />
              {st.units}
            </label>
            <button class="primary" type="submit">
              Rescale photo
            </button>
            <button type="button" class="ghost" onClick={() => setPts([])}>
              Draw again
            </button>
          </form>
        )}
        <button
          class="ghost"
          onClick={() => {
            setLive(null);
            setState({ backdropMode: null });
          }}
        >
          {mode === 'adjust' ? 'Done' : 'Cancel'}
        </button>
      </div>
    </>
  );
}

// ---------- the dialog ----------

export function AerialDialog() {
  const st = useStore();
  const b = st.session!.project.site.backdrop;
  const [q, setQ] = useState('');
  const [coords, setCoords] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Place[] | null>(null);
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const close = () => setState({ dialog: null });
  const work = async (label: string, f: () => Promise<string | null>) => {
    setBusy(label);
    setErr('');
    try {
      const e = await f();
      if (e) setErr(e);
      else {
        // keep the address only as long as the dialog is open
        setQ('');
        setResults(null);
        // a fresh lot's hint already says to trace; otherwise say where the photo went
        const p = getState().session?.project;
        if (p && (p.site.house || p.site.hardscape.length || p.planting.beds.length))
          toast('Photo added under your plan.');
      }
    } catch {
      setErr("That didn't work. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };
  const search = async () => {
    if (q.trim().length < 4) return setErr('Type a street address with the town.');
    setBusy('Searching…');
    setErr('');
    try {
      const r = await lookUp(q);
      setResults(r);
      if (!r.length) setErr('No match. Try adding the town and state, or type coordinates.');
    } catch {
      setErr("Couldn't search right now. Check your connection, or type coordinates.");
    } finally {
      setBusy(null);
    }
  };
  const useLocation = () => {
    if (!navigator.geolocation) return setErr("This browser can't share its location.");
    setBusy('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        void work('Loading the photo… the free imagery service can take up to a minute.', () =>
          loadAerialAt({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        ),
      () => {
        setBusy(null);
        setErr('Location is off or was refused. Search an address instead.');
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  return (
    <div class="modal-back" onClick={(e) => e.target === e.currentTarget && close()}>
      <div
        class="dialog aerial-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aerial-h"
        data-testid="aerial-dialog"
      >
        <h2 id="aerial-h">Aerial photo</h2>
        <p class="muted small">
          Find your yard on a free aerial photo and trace your lot, house and paving over it. Your
          address is sent only to OpenStreetMap’s search, to find it; this app doesn’t save it.
        </p>
        <form
          class="aerial-search"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <label class="field">
            Address
            <input
              value={q}
              autoComplete="off"
              placeholder="Street, town, state"
              data-testid="aerial-address"
              onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            />
          </label>
          <button class="primary" type="submit" disabled={!!busy}>
            Search
          </button>
        </form>
        {results && results.length > 0 && (
          <ul class="aerial-results" aria-label="Matches">
            {results.map((r, i) => (
              <li key={i}>
                <span>{r.label}</span>
                <button
                  disabled={!!busy}
                  data-testid="aerial-use"
                  onClick={() =>
                    void work(
                      'Loading the photo… the free imagery service can take up to a minute.',
                      () => loadAerialAt(r),
                    )
                  }
                >
                  Use this
                </button>
              </li>
            ))}
          </ul>
        )}
        <details class="aerial-more">
          <summary>Other ways: coordinates, my location, my own photo</summary>
          <form
            class="aerial-search"
            onSubmit={(e) => {
              e.preventDefault();
              const c = parseCoords(coords);
              if (!c) return setErr('Type coordinates like 42.7336, -84.5555.');
              void work(
                'Loading the photo… the free imagery service can take up to a minute.',
                () => loadAerialAt(c),
              );
            }}
          >
            <label class="field">
              Coordinates
              <input
                value={coords}
                placeholder="42.7336, -84.5555"
                data-testid="aerial-coords"
                onInput={(e) => setCoords((e.target as HTMLInputElement).value)}
              />
            </label>
            <button type="submit" disabled={!!busy}>
              Load
            </button>
          </form>
          <div class="row">
            <button disabled={!!busy} onClick={useLocation}>
              Use my location
            </button>
            <button disabled={!!busy} onClick={() => fileRef.current?.click()}>
              Use my own photo or survey…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              data-testid="aerial-file"
              onChange={(e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                (e.target as HTMLInputElement).value = '';
                if (f)
                  void work('Adding your photo…', async () => {
                    const r = await loadOwnPhoto(f);
                    if (!r) {
                      setState({ dialog: null, backdropMode: 'calibrate' });
                    }
                    return r;
                  });
              }}
            />
          </div>
        </details>
        {busy && (
          <p class="small" role="status">
            {busy}
          </p>
        )}
        {err && (
          <p class="error small" role="alert">
            {err}
          </p>
        )}
        {b && (
          <section class="aerial-controls" aria-label="The photo under your plan">
            <h3>The photo under your plan</h3>
            <label class="field">
              Fade
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={b.opacity}
                data-testid="backdrop-opacity"
                onInput={(e) =>
                  void update(
                    { opacity: Number((e.target as HTMLInputElement).value) },
                    'Fade the photo',
                    'backdrop-opacity',
                  )
                }
              />
            </label>
            <div class="row wrap">
              <button
                aria-pressed={b.hidden}
                data-testid="backdrop-hide"
                onClick={() =>
                  update({ hidden: !b.hidden }, b.hidden ? 'Show the photo' : 'Hide the photo')
                }
              >
                {b.hidden ? 'Show photo' : 'Hide photo'}
              </button>
              <button
                aria-pressed={b.locked}
                data-testid="backdrop-lock"
                onClick={() =>
                  update({ locked: !b.locked }, b.locked ? 'Unlock the photo' : 'Lock the photo')
                }
              >
                {b.locked ? 'Unlock' : 'Lock in place'}
              </button>
              <button
                disabled={b.locked}
                title={b.locked ? 'Unlock the photo first' : undefined}
                data-testid="backdrop-adjust"
                onClick={() => setState({ dialog: null, backdropMode: 'adjust', view: 'plan' })}
              >
                Move, turn or resize
              </button>
              <button
                disabled={b.locked}
                title={b.locked ? 'Unlock the photo first' : undefined}
                data-testid="backdrop-calibrate"
                onClick={() => setState({ dialog: null, backdropMode: 'calibrate', view: 'plan' })}
              >
                Calibrate scale
              </button>
              <button
                class="danger"
                data-testid="backdrop-remove"
                onClick={() => run([{ type: 'removeBackdrop' }], 'Remove the photo')}
              >
                Remove photo
              </button>
            </div>
            <p class="muted small">
              {b.kind === 'aerial'
                ? 'Calibrate if your lot looks a little off: aerial photos can be a few feet out.'
                : 'Calibrate to set the scale: draw a line over something you know.'}{' '}
              1 photo pixel = {fmtFtIn(b.mPerPx, st.units)}.
            </p>
          </section>
        )}
        <p class="muted small aerial-credit">
          {b?.credit ?? 'Imagery: USDA NAIP via USGS The National Map (public domain)'}.{' '}
          {OSM_CREDIT}.
        </p>
        <div class="dialog-actions">
          <button class="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

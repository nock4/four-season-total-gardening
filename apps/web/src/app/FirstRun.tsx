import { Label } from './Catalogue';
/**
 * "Design my yard": find the house on an aerial photo (or pick a lot drawing), tap a spot
 * for one bed and drag its corners, answer 4 questions, then see the plan's summary.
 *
 * Privacy: the address is only in this screen's memory and goes only to OpenStreetMap's
 * search; the photo and its location are stored on this device only (see Backdrop.tsx).
 * The garden is made with commands in one undoable step.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Command, Vec2 } from '@fstg/schemas';
import type { Level } from '@fstg/engine';
import { photoCredits } from '@fstg/region-us-mi-se';
import { USGS_IMAGERY_CREDIT, imageKeyFor, makeBackdrop, type Place } from '../core/aerial';
import { photoCreditText, photoUrl } from '../core/card';
import {
  AERIAL_SIDE_M,
  FT,
  LOT_DRAWINGS,
  styleChoicesFor,
  bedPolygon,
  bedDims,
  bedSizeText,
  dragCorner,
  drawingHouseCommand,
  drawingSite,
  firstRunCommands,
  moveBed,
  placeBed,
  sunOf,
  type Box,
  type Corner,
  type LotSize,
  type QuizAnswers,
  type SoilPick,
  type StylePick,
  type SunPick,
} from '../core/firstrun';
import { makeProjectId, newProject } from '../core/projectFile';
import { saveBackdropImage } from '../core/storage';
import type { AerialPicture } from './Backdrop';
import { flushSave, openProject, run, setState } from './store';
import { rememberWork } from './Summary';
import './firstrun.css';

type Step = 'where' | 'loading' | 'drawings' | 'place' | 'sun' | 'soil' | 'style' | 'work';
const QUIZ: Step[] = ['sun', 'soil', 'style', 'work'];

interface Photo extends AerialPicture {
  url: string;
  geo: { lat: number; lon: number };
}

export function FirstRun() {
  const [step, setStep] = useState<Step>('where');
  const [q, setQ] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [drawing, setDrawing] = useState<LotSize | null>(null);
  const [bed, setBed] = useState<Box | null>(null);
  /** The bed before a tap moved it elsewhere (for "Undo move"). */
  const [prevBed, setPrevBed] = useState<Box | null>(null);
  const [ans, setAns] = useState<Partial<QuizAnswers>>({});
  const loadRun = useRef(0);
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);

  const lot = drawing
    ? (() => {
        const s = drawingSite(drawing);
        return { w: s.w, d: s.d, house: s.house };
      })()
    : { w: AERIAL_SIDE_M, d: AERIAL_SIDE_M, house: null };

  const loadPhoto = async (at: { lat: number; lon: number }) => {
    const me = ++loadRun.current;
    setStep('loading');
    setErr('');
    setBusy('Loading the aerial photo…');
    const got = await import('./Backdrop')
      .then(({ fetchAerial }) => fetchAerial(at, AERIAL_SIDE_M, setBusy))
      .catch(() => null);
    if (me !== loadRun.current) return; // they moved on (picked a drawing)
    setBusy('');
    if (!got) {
      setErr('The aerial photo didn’t load. Pick the lot size closest to yours instead.');
      setStep('drawings');
      return;
    }
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto({ ...got, url: URL.createObjectURL(got.blob), geo: at });
    setDrawing(null);
    setBed(null);
    setPrevBed(null);
    setStep('place');
  };

  const search = async () => {
    if (q.trim().length < 4) return setErr('Type your street address and town.');
    setErr('');
    setBusy('Finding your address…');
    try {
      const { lookUp } = await import('./Backdrop');
      const r = await lookUp(q);
      setBusy('');
      if (!r.length) return setErr('No match. Add the town and state, or pick a lot drawing.');
      setPlaces(r);
      await loadPhoto(r[0]!);
    } catch {
      setBusy('');
      setErr('Couldn’t search right now (are you offline?). Pick a lot drawing instead.');
    }
  };

  const useLocation = () => {
    if (!navigator.geolocation) return setErr('This browser can’t share its location.');
    setBusy('Finding you…');
    navigator.geolocation.getCurrentPosition(
      (pos) => void loadPhoto({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => {
        setBusy('');
        setErr('Location is off. Type your address instead.');
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const toDrawings = () => {
    loadRun.current++;
    setBusy('');
    setStep('drawings');
  };

  const finish = async (a: QuizAnswers) => {
    if (!bed) return;
    const id = makeProjectId();
    const base = newProject({ id, name: 'My garden', width: lot.w, depth: lot.d });
    const cmds: Command[] = [];
    if (drawing) cmds.push(drawingHouseCommand(drawing));
    if (photo) {
      const key = imageKeyFor(id);
      await saveBackdropImage({
        key,
        projectId: id,
        blob: photo.blob,
        geo: photo.geo,
        credit: photo.credit,
      });
      const b = makeBackdrop({
        kind: 'aerial',
        imageKey: key,
        widthPx: photo.img.naturalWidth,
        heightPx: photo.img.naturalHeight,
        mPerPx: photo.req.sideM / photo.img.naturalWidth,
        centre: [lot.w / 2, lot.d / 2],
        credit: photo.credit,
      });
      cmds.push({ type: 'setBackdrop', backdrop: { ...b, opacity: 0.9, locked: true } });
    }
    cmds.push(...firstRunCommands(bed, a));
    openProject(base);
    if (!run(cmds, 'Plant your first bed')) return;
    rememberWork(id, a.work);
    // frame the new bed (the open fit ran before it existed)
    setState((st) => ({
      screen: 'summary',
      mode: 'plant',
      beginner: true,
      fitRev: st.fitRev + 1,
      fitTo: 'auto',
    }));
    void flushSave();
  };

  const pick = <K extends keyof QuizAnswers>(k: K, v: QuizAnswers[K]) => {
    const next = { ...ans, [k]: v };
    setAns(next);
    const i = QUIZ.indexOf(step);
    if (i < QUIZ.length - 1) setStep(QUIZ[i + 1]!);
    else void finish(next as QuizAnswers);
  };

  const back = () => {
    if (step === 'where') return setState({ screen: 'start' });
    if (step === 'loading' || step === 'drawings') return toWhere();
    if (step === 'place') return photo ? toWhere() : setStep('drawings');
    const i = QUIZ.indexOf(step);
    setStep(i === 0 ? 'place' : QUIZ[i - 1]!);
  };
  const toWhere = () => {
    loadRun.current++;
    setBusy('');
    setStep('where');
  };

  const qi = QUIZ.indexOf(step);
  return (
    <div class="start firstrun" data-testid="firstrun">
      <div class="start-inner fr-inner packet">
        <header class="fr-head">
          <Label title={qi >= 0 ? 'Planting' : 'Your yard'} />
          <button class="ghost fr-back" onClick={back}>
            ← Back
          </button>
          {qi >= 0 && (
            <p class="muted small" aria-live="polite">
              Question {qi + 1} of 4
            </p>
          )}
        </header>
        {qi >= 0 && (
          <ol class="wiz-dots" aria-hidden="true">
            {QUIZ.map((s, i) => (
              <li key={s} class={i === qi ? 'on' : i < qi ? 'done' : ''} />
            ))}
          </ol>
        )}

        {step === 'where' && (
          <section class="fr-where">
            <h1 class="fr-title">Where’s your yard?</h1>
            <p class="fr-lede">We’ll show it on an aerial photo so you can pick a spot.</p>
            <form
              class="fr-search"
              onSubmit={(e) => {
                e.preventDefault();
                void search();
              }}
            >
              <label class="field">
                Your address
                <input
                  value={q}
                  type="text"
                  autoComplete="street-address"
                  enterKeyHint="search"
                  placeholder="Street, town, state"
                  data-testid="fr-address"
                  onInput={(e) => setQ((e.target as HTMLInputElement).value)}
                />
              </label>
              <button class="primary big" type="submit" disabled={!!busy}>
                Show my yard
              </button>
            </form>
            <div class="fr-alt">
              <button class="link" disabled={!!busy} onClick={useLocation}>
                Use my location
              </button>
              <button class="link" onClick={toDrawings} data-testid="fr-to-drawings">
                Pick a lot size instead
              </button>
            </div>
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
            <p class="muted small fr-privacy">
              Your address is only used to find the photo. It isn’t saved.
            </p>
          </section>
        )}

        {step === 'loading' && (
          <section class="fr-loading" aria-busy="true">
            <h1 class="fr-title">Finding your yard…</h1>
            <div class="fr-spinner" aria-hidden="true" />
            <p role="status">{busy || 'Loading the aerial photo…'}</p>
            <button onClick={toDrawings}>Pick a lot size instead</button>
          </section>
        )}

        {step === 'drawings' && (
          <section class="fr-drawings">
            <h1 class="fr-title">Which lot is closest to yours?</h1>
            {err && (
              <p class="small fr-note" role="status">
                {err}
              </p>
            )}
            <div class="fr-lots">
              {(Object.keys(LOT_DRAWINGS) as LotSize[]).map((k) => (
                <button
                  key={k}

                  class="fr-lot"
                  data-testid={`fr-lot-${k}`}
                  onClick={() => {
                    setDrawing(k);
                    setPhoto(null);
                    setBed(null);
                    setPrevBed(null);
                    setErr('');
                    setStep('place');
                  }}
                >
                  <LotSketch size={k} />
                  <strong>{LOT_DRAWINGS[k].label}</strong>
                  <span>
                    {LOT_DRAWINGS[k].wFt} × {LOT_DRAWINGS[k].dFt} ft
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {step === 'place' && (
          <section class="fr-place">
            <h1 class="fr-title">
              {bed ? 'Here’s your new bed' : 'Tap where you’d like a flower bed'}
            </h1>
            {bed ? (
              <p class="fr-lede small">
                <strong class="fr-size" data-testid="fr-size">
                  {bedSizeText(bed)}
                </strong>
                <br />
                Drag the bed to move it, or a corner dot to resize it.
              </p>
            ) : (
              <p class="fr-lede small">
                {photo
                  ? 'Pick a sunny or open spot you can see from the house or the street.'
                  : 'Your house is the grey box; the street is at the bottom.'}
              </p>
            )}
            <PlaceMap
              lot={lot}
              photo={photo}
              drawing={drawing}
              bed={bed}
              onBed={(b) => {
                setPrevBed(null);
                setBed(b);
              }}
              onReplace={(b) => {
                setPrevBed(bed);
                setBed(b);
              }}
            />
            {prevBed && (
              <button
                class="ghost fr-undo"
                data-testid="fr-undo"
                onClick={() => {
                  setBed(prevBed);
                  setPrevBed(null);
                }}
              >
                ↶ Undo move
              </button>
            )}
            {photo?.credit === USGS_IMAGERY_CREDIT && (
              <p class="small fr-note" data-testid="fr-lowres">
                The detailed photo didn’t load, so this is a blurrier backup photo.
              </p>
            )}
            {photo && (
              <p class="muted small fr-credit">
                {photo.credit}. Address search © OpenStreetMap contributors.
              </p>
            )}
            {photo && places.length > 1 && <OtherMatches places={places} onPick={loadPhoto} />}
            <div class="fr-next">
              <button
                class="primary big"
                disabled={!bed}
                data-testid="fr-next"
                onClick={() => setStep('sun')}
              >
                Next
              </button>
            </div>
            {photo && bed && (
              <p class="muted small">You can trace your house and add more beds later.</p>
            )}
          </section>
        )}

        {step === 'sun' && (
          <Quiz
            title="How much sun does that spot get?"
            label="Sun"
            value={ans.sun}
            onPick={(v: SunPick) => pick('sun', v)}
            choices={[
              { value: 'full', title: 'Full sun', text: '6 or more hours of direct sun' },
              { value: 'part', title: 'Part sun', text: '3 to 6 hours, or bright dappled light' },
              { value: 'shade', title: 'Shade', text: 'Less than 3 hours; under big trees' },
              { value: 'unsure', title: 'Not sure', text: 'We’ll plan for part sun' },
            ]}
          />
        )}
        {step === 'soil' && (
          <Quiz
            title="What’s the soil like?"
            label="Soil"
            value={ans.soil}
            onPick={(v: SoilPick) => pick('soil', v)}
            choices={[
              { value: 'sandy', title: 'Sandy', text: 'Dries fast; water runs straight through' },
              { value: 'loam', title: 'Ordinary garden soil', text: 'Crumbly and dark' },
              { value: 'clay', title: 'Heavy clay', text: 'Sticky when wet, cracks when dry' },
              { value: 'unknown', title: 'I don’t know', text: 'We’ll plan for ordinary soil' },
            ]}
          />
        )}
        {step === 'style' && (
          <StyleQuiz
            sun={sunOf(ans.sun ?? 'unsure')}
            soil={ans.soil ?? 'unknown'}
            value={ans.style}
            onPick={(v) => pick('style', v)}
          />
        )}
        {step === 'work' && (
          <Quiz
            title="How much work do you want?"
            label="Work"
            value={ans.work}
            onPick={(v: Level) => pick('work', v)}
            choices={[
              { value: 'low', title: 'A little', text: 'A spring cut-back and some weeding' },
              { value: 'medium', title: 'Some', text: 'An hour or two a month in summer' },
              {
                value: 'high',
                title: 'Plenty',
                text: 'A few hours a month, with more kinds of plants',
              },
            ]}
          />
        )}
      </div>
    </div>
  );
}

function OtherMatches(props: { places: Place[]; onPick: (p: Place) => void }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button class="link small" onClick={() => setOpen(true)}>
        Not your house? See other matches
      </button>
    );
  return (
    <ul class="fr-matches">
      {props.places.slice(1).map((p, i) => (
        <li key={i}>
          <button class="link" onClick={() => props.onPick(p)}>
            {p.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Quiz<T extends string>(props: {
  title: string;
  label: string;
  value: T | undefined;
  choices: { value: T; title: string; text: string }[];
  onPick: (v: T) => void;
}) {
  const [flash, choose] = useFlash(props.onPick);
  const on = flash ?? props.value;
  return (
    <section class="fr-quiz">
      <h1 class="fr-title">{props.title}</h1>
      <div class="cards fr-cards" role="radiogroup" aria-label={props.label}>
        {props.choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on === c.value}
            class={`choice${flash === c.value ? ' flash' : ''}`}
            onClick={() => choose(c.value)}
          >
            <strong>{c.title}</strong>
            <span>{c.text}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Style choices with a photo each: the ones that suit the sun first; rain garden for clay. */
function StyleQuiz(props: {
  sun: 'full' | 'part' | 'shade';
  soil: SoilPick;
  value: StylePick | undefined;
  onPick: (v: StylePick) => void;
}) {
  const order = styleChoicesFor(props.sun, props.soil);
  const [flash, choose] = useFlash<StylePick | 'none'>((v) =>
    props.onPick(v === 'none' ? order[0]!.id : v),
  );
  const on = flash ?? props.value;
  return (
    <section class="fr-quiz">
      <h1 class="fr-title">Which look do you like?</h1>
      <div class="fr-styles" role="radiogroup" aria-label="Style">
        {order.map((s) => {
          const all = photoCredits.photos[s.photo] ?? [];
          const ph = all[s.photoIndex ?? 0] ?? all[0];
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on === s.id}
              class={`fr-style${flash === s.id ? ' flash' : ''}`}
              onClick={() => choose(s.id)}
            >
              {ph && (
                <img
                  src={photoUrl(ph.file)}
                  alt=""
                  width={ph.width}
                  height={ph.height}
                  loading="lazy"
                  sizes="auto, 45vw"
                  srcset={
                    ph.thumb
                      ? `${photoUrl(ph.thumb)} 160w, ${photoUrl(ph.file)} ${ph.width}w`
                      : undefined
                  }
                  decoding="async"
                />
              )}
              <strong>{s.label}</strong>
              <span>{s.blurb}</span>
              {ph && <small class="fr-cr">{photoCreditText(ph)}</small>}
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={on === 'none'}
          class={`choice fr-nopref${flash === 'none' ? ' flash' : ''}`}
          onClick={() => choose('none')}
        >
          <strong>No preference</strong>
          <span>We’ll pick the best fit for your spot</span>
        </button>
      </div>
    </section>
  );
}

/** How long a picked answer shows as chosen before the next question. */
const FLASH_MS = 260;

/** Show the tapped answer as chosen for a moment, then move on (one pick only). */
function useFlash<T>(onPick: (v: T) => void): [T | null, (v: T) => void] {
  const [flash, setFlash] = useState<T | null>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const choose = (v: T) => {
    if (flash !== null) return;
    setFlash(v);
    timer.current = window.setTimeout(() => onPick(v), FLASH_MS);
  };
  return [flash, choose];
}

/** A simple lot drawing: lawn, house, street along the bottom. */
function LotSketch({ size }: { size: LotSize }) {
  const s = drawingSite(size);
  const h = s.house;
  return (
    <svg class="fr-sketch" viewBox={`-1 -1 ${s.w + 2} ${s.d + 6}`} aria-hidden="true">
      <rect x={0} y={0} width={s.w} height={s.d} class="fr-lawn" />
      <rect x={h.x0} y={h.y0} width={h.x1 - h.x0} height={h.y1 - h.y0} class="fr-house" />
      <rect x={-1} y={s.d + 1} width={s.w + 2} height={4} class="fr-street" />
    </svg>
  );
}

const HANDLE_PX = 23; // radius of the touch target: 46 px across
const DOT_PX = 8; // radius of the visible dot: 16 px across

/** A 20 ft bar so the photo has a sense of size. */
function ScaleBar({ pxPerM }: { pxPerM: number }) {
  const ft = 20;
  return (
    <div class="fr-scale" aria-hidden="true">
      <span class="bar" style={{ width: `${Math.round(ft * FT * pxPerM)}px` }} />
      <span>{ft} ft</span>
    </div>
  );
}

function PlaceMap(props: {
  lot: { w: number; d: number; house: Box | null };
  photo: Photo | null;
  drawing: LotSize | null;
  bed: Box | null;
  onBed: (b: Box) => void;
  /** A tap away from the bed placed it somewhere else. */
  onReplace: (b: Box) => void;
}) {
  const { lot, photo, bed } = props;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<null | { kind: 'move' | Corner; from: Vec2; start: Box; id: number }>(null);
  const [pxW, setPxW] = useState(0); // the map's width on screen
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const measure = () => setPxW(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // drawings show the street below the lot
  const street = photo ? 0 : 3;
  const vbH = lot.d + street;
  // on the photo, once a bed is down, look closer: half the photo around where it went
  const [focus, setFocus] = useState<Vec2 | null>(null);
  const zoomed = !!(photo && bed && focus);
  const vw = zoomed ? lot.w / 2 : lot.w;
  const vh = zoomed ? vbH / 2 : vbH;
  const vx = zoomed ? Math.max(0, Math.min(lot.w - vw, focus![0] - vw / 2)) : 0;
  const vy = zoomed ? Math.max(0, Math.min(vbH - vh, focus![1] - vh / 2)) : 0;
  const view = { x: vx, y: vy, w: vw, h: vh };
  const scale = pxW / view.w || 10; // px per metre
  const viewRef = useRef(view);
  viewRef.current = view;
  const toPlan = (e: PointerEvent): Vec2 => {
    const r = svg.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [
      v.x + ((e.clientX - r.left) / r.width) * v.w,
      v.y + ((e.clientY - r.top) / r.height) * v.h,
    ];
  };
  const inView = (b: Box) =>
    b.x0 >= view.x && b.x1 <= view.x + view.w && b.y0 >= view.y && b.y1 <= view.y + view.h;
  const down = (e: PointerEvent, kind: 'move' | Corner | 'tap') => {
    e.stopPropagation();
    e.preventDefault();
    const at = toPlan(e);
    if (kind === 'tap' || !bed) {
      const b = placeBed(at, lot, lot.house);
      if (!zoomed || !inView(b)) setFocus([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
      if (bed) props.onReplace(b);
      else props.onBed(b);
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind, from: at, start: bed, id: e.pointerId };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const at = toPlan(e);
    props.onBed(
      d.kind === 'move'
        ? moveBed(d.start, [at[0] - d.from[0], at[1] - d.from[1]], lot)
        : dragCorner(d.start, d.kind, at, lot),
    );
  };
  // keep the bed on screen (after Undo move, or a drag past the edge)
  useEffect(() => {
    if (zoomed && bed && !drag.current && !inView(bed))
      setFocus([(bed.x0 + bed.x1) / 2, (bed.y0 + bed.y1) / 2]);
  });
  const up = () => {
    drag.current = null;
    if (zoomed && bed && !inView(bed)) setFocus([(bed.x0 + bed.x1) / 2, (bed.y0 + bed.y1) / 2]);
  };
  const r = HANDLE_PX / scale;
  const corners: [Corner, number, number][] = bed
    ? [
        ['nw', bed.x0, bed.y0],
        ['ne', bed.x1, bed.y0],
        ['sw', bed.x0, bed.y1],
        ['se', bed.x1, bed.y1],
      ]
    : [];
  const h = lot.house;
  const bedPath = bed
    ? `M${bedPolygon(bed)
        .map((p) => p.join(' '))
        .join('L')}Z`
    : '';
  return (
    <div class={`fr-map${photo ? ' photo' : ' drawing'}`}>
      <button
        type="button"
        class="fr-keyboard"
        data-testid="fr-keyboard"
        onClick={() => {
          const b = placeBed([lot.w / 2, lot.d * 0.15], lot, lot.house);
          if (bed) props.onReplace(b);
          else props.onBed(b);
        }}
        onKeyDown={(e) => {
          if (bed && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
            e.preventDefault();
            const dx = e.key === 'ArrowLeft' ? -0.3 : e.key === 'ArrowRight' ? 0.3 : 0;
            const dy = e.key === 'ArrowUp' ? -0.3 : e.key === 'ArrowDown' ? 0.3 : 0;
            props.onReplace(moveBed(bed, [dx, dy], lot));
          }
        }}
      >
        {bed ? 'Reset bed. Use arrow keys to move it.' : 'Place a bed'}
      </button>
      <svg
        ref={svg}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        class="fr-svg"
        data-testid="fr-map"
        role="img"
        aria-label={bed ? 'Your yard with the new bed' : 'Your yard: tap to place a bed'}
        onPointerDown={(e) => down(e, 'tap')}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {photo ? (
          <image
            href={photo.url}
            x={0}
            y={0}
            width={lot.w}
            height={lot.d}
            preserveAspectRatio="none"
          />
        ) : (
          <>
            <rect x={0} y={0} width={lot.w} height={lot.d} class="fr-lawn" />
            {h && (
              <>
                <rect x={h.x0} y={h.y0} width={h.x1 - h.x0} height={h.y1 - h.y0} class="fr-house" />
                <text x={(h.x0 + h.x1) / 2} y={(h.y0 + h.y1) / 2} class="fr-label">
                  House
                </text>
              </>
            )}
            <rect x={0} y={lot.d} width={lot.w} height={street} class="fr-street" />
            <text x={lot.w / 2} y={lot.d + street / 2} class="fr-label">
              Street
            </text>
          </>
        )}
        {bed && (
          <g data-testid="fr-bed">
            <path d={bedPath} class="fr-bed-halo" style={{ strokeWidth: 6 / scale }} />
            <path
              d={bedPath}
              class="fr-bed"
              style={{ strokeWidth: 3 / scale }}
              onPointerDown={(e) => down(e, 'move')}
            />
            {(bed.x1 - bed.x0) * scale > 96 && (bed.y1 - bed.y0) * scale > 40 && (
              <text
                x={(bed.x0 + bed.x1) / 2}
                y={(bed.y0 + bed.y1) / 2}
                class="fr-bed-label"
                style={{ fontSize: `${13 / scale}px`, strokeWidth: 3 / scale }}
              >
                {bedDims(bed)}
              </text>
            )}
            {corners.map(([c, x, y]) => (
              <g
                key={c}
                class="fr-handle"
                data-testid={`fr-corner-${c}`}
                onPointerDown={(e) => down(e, c)}
              >
                <circle cx={x} cy={y} r={r} class="hit" />
                <circle
                  cx={x}
                  cy={y}
                  r={DOT_PX / scale}
                  class="dot"
                  style={{ strokeWidth: 2 / scale }}
                />
              </g>
            ))}
          </g>
        )}
      </svg>
      <ScaleBar pxPerM={scale} />
      {zoomed && (
        <button type="button" class="fr-whole" onClick={() => setFocus(null)}>
          Show whole photo
        </button>
      )}
    </div>
  );
}

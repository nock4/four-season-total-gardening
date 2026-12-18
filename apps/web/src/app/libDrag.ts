/**
 * Drag a plant from the library onto the plan (desktop, mouse). Over a drift, matrix or
 * plant it previews the swap (the patch takes the new colour); over a bare bed it shows
 * "Place one"; on release it runs ONE command (swapSpecies or placePlant), so a single
 * undo takes it back. Esc cancels. Pointer events, not HTML drag and drop, so the ghost
 * and preview stay under our control.
 */
import { photoCredits } from '@fstg/region-us-mi-se';
import { expandLayerIds, pickable } from '../core/layers';
import { dropCommand, hitsAtPoint, resolveDrop, type DropTarget } from '../core/inspect';
import { orderHits } from '../core/selection';
import { photoUrl } from '../core/card';
import { planApi } from './planBus';
import { getState, run, setState, speciesById, toast } from './store';
import { driftColour } from './PlanCanvas';

const START_PX = 6;

export function thumbUrl(speciesId: string): string | null {
  const t = photoCredits.photos[speciesId]?.[0]?.thumb;
  return t ? photoUrl(t) : null;
}

/** Where a drop at page point (cx, cy) would go, or null when off the plan. */
export function dropTargetAt(cx: number, cy: number, speciesId: string): DropTarget | null {
  const g = getState();
  const p = g.session?.project;
  const w = planApi.toWorld?.(cx, cy);
  if (!p || !w) return null;
  const blocked = expandLayerIds(p, [...g.hidden, ...g.locked]);
  const k = (window as unknown as { __fstgPlan?: { view: () => { k: number } } }).__fstgPlan?.view()
    .k;
  const r = 6 / (k || 20);
  const stack = pickable(
    orderHits(
      p,
      hitsAtPoint(p, w, r, (id) => speciesById.get(id)?.size.spread),
    ),
    blocked,
  );
  return resolveDrop(p, stack, speciesId, w);
}

/** Run the drop; returns true when something changed. */
export function dropAt(cx: number, cy: number, speciesId: string): boolean {
  const p = getState().session?.project;
  const t = dropTargetAt(cx, cy, speciesId);
  const name = speciesById.get(speciesId)?.commonName ?? speciesId;
  if (!p || !t) return false;
  const c = dropCommand(p, t, speciesId, name);
  if (!c) {
    if (t.kind === 'none') toast(`Drop ${name} on a bed (adds one) or on a drift (swaps it).`);
    return false;
  }
  if (!run(c.cmds, c.label)) return false;
  setState({ multi: [c.select], panel: 'details', tool: 'select' });
  toast(t.kind === 'swap' ? `Swapped to ${name}.` : `Placed one ${name}.`);
  return true;
}

/** A bed's shown name ("Front meadow", or "Bed 4" when it has none). */
function bedName(id: string): string {
  const beds = getState().session?.project.planting.beds ?? [];
  const i = beds.findIndex((b) => b.id === id);
  return beds[i]?.label?.trim() || `Bed ${i + 1}`;
}

let active: {
  sid: string;
  x0: number;
  y0: number;
  started: boolean;
  ghost: HTMLDivElement | null;
  /** The plant's spread drawn to scale under the pointer while over the plan. */
  foot: HTMLDivElement | null;
  /** The library row being dragged (lifted and dimmed meanwhile). */
  src: HTMLElement | null;
  target: DropTarget | null;
  preview: string | null;
} | null = null;

function clearPreview() {
  if (!active) return;
  if (active.preview) planApi.previewSwap?.(null, null);
  planApi.setHover?.(null);
  active.preview = null;
}

function end(commit: boolean, cx = 0, cy = 0) {
  const a = active;
  if (!a) return;
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('keydown', onKey, true);
  clearPreview();
  a.ghost?.remove();
  a.foot?.remove();
  a.src?.classList.remove('lib-src');
  document.body.classList.remove('lib-dragging');
  active = null;
  if (getState().dropBed) setState({ dropBed: null });
  if (commit && a.started) {
    dropAt(cx, cy, a.sid);
    // swallow the click that follows the pointerup on the row
    const stop = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 0);
  }
}

function onMove(e: PointerEvent) {
  const a = active;
  if (!a) return;
  if (!a.started) {
    if (Math.hypot(e.clientX - a.x0, e.clientY - a.y0) < START_PX) return;
    a.started = true;
    document.body.classList.add('lib-dragging');
    const s = speciesById.get(a.sid);
    const g = document.createElement('div');
    g.className = 'lib-ghost';
    g.setAttribute('data-testid', 'lib-ghost');
    const url = thumbUrl(a.sid);
    if (url) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      g.appendChild(img);
    }
    const t = document.createElement('span');
    t.className = 'lg-text';
    g.appendChild(t);
    t.textContent = s?.commonName ?? a.sid;
    document.body.appendChild(g);
    a.ghost = g;
    const f = document.createElement('div');
    f.className = 'lib-foot';
    f.setAttribute('data-testid', 'lib-foot');
    f.style.setProperty('--c', s?.bloom.colour ?? '#6f8f4e');
    document.body.appendChild(f);
    a.foot = f;
    a.src?.classList.add('lib-src');
  }
  e.preventDefault();
  const g = a.ghost!;
  g.style.transform = `translate3d(${e.clientX + 14}px, ${e.clientY + 12}px, 0)`;
  const t = dropTargetAt(e.clientX, e.clientY, a.sid);
  a.target = t;
  // footprint: the plant's spread at the plan's scale, centred on the pointer
  const k = (window as unknown as { __fstgPlan?: { view: () => { k: number } } }).__fstgPlan?.view()
    .k;
  const d = Math.max(12, (speciesById.get(a.sid)?.size.spread ?? 0.5) * (k ?? 0));
  const f = a.foot!;
  f.hidden = !t;
  f.style.width = f.style.height = `${Math.round(d)}px`;
  f.style.transform = `translate3d(${e.clientX - d / 2}px, ${e.clientY - d / 2}px, 0)`;
  const name = speciesById.get(a.sid)?.commonName ?? a.sid;
  const text = g.querySelector('.lg-text') as HTMLElement;
  g.classList.toggle('ok', !!t && t.kind !== 'none');
  if (!t) text.textContent = name;
  else if (t.kind === 'swap')
    text.textContent = `Swap ${speciesById.get(t.from)?.commonName ?? 'it'} → ${name}`;
  else if (t.kind === 'place') text.textContent = `Place one ${name} in ${bedName(t.bedId)}`;
  else text.textContent = `${name}: drop on a bed or drift`;
  // the swap preview: the patch under the pointer takes the new plant's colour
  const pid = t?.kind === 'swap' ? t.id : null;
  if (pid !== a.preview) {
    if (a.preview) planApi.previewSwap?.(null, null);
    if (pid) planApi.previewSwap?.(pid, driftColour(a.sid));
    a.preview = pid;
  }
  planApi.setHover?.(t?.kind === 'swap' ? t.id : t?.kind === 'place' ? t.bedId : null);
  const bed = t?.kind === 'place' ? t.bedId : null;
  if (getState().dropBed !== bed) setState({ dropBed: bed });
}

function onUp(e: PointerEvent) {
  end(true, e.clientX, e.clientY);
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    end(false);
  }
}

/** Start watching a press on a library row; the drag begins after a few px of movement. */
export function startLibDrag(e: PointerEvent, speciesId: string): void {
  if (e.button !== 0 || e.pointerType !== 'mouse') return;
  if ((e.target as HTMLElement).closest('button, input, select, a')) return;
  end(false);
  active = {
    sid: speciesId,
    x0: e.clientX,
    y0: e.clientY,
    started: false,
    ghost: null,
    foot: null,
    src: (e.currentTarget as HTMLElement | null) ?? null,
    target: null,
    preview: null,
  };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('keydown', onKey, true);
}

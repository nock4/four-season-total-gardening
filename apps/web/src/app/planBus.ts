/**
 * A small link between the plan and the desktop panels around it, so they can talk
 * without re-rendering the whole plan: the plan registers a few calls here (hover outline,
 * a drop preview, page px -> plan metres) and publishes what the pointer is over.
 */
import type { Vec2 } from '@fstg/schemas';

export interface PlanApi {
  /** Show (or clear) the hover outline for an id (or several), as if the pointer were over it. */
  setHover: (id: string | readonly string[] | null) => void;
  /** Page px -> plan metres, or null when the point is off the plan. */
  toWorld: (cx: number, cy: number) => Vec2 | null;
  /** Recolour a drift/matrix/plant while a library plant is dragged over it (null clears). */
  previewSwap: (id: string | null, colour: string | null) => void;
  /** Scroll the plan so an id is in view (Layers row clicks). */
  reveal: (id: string) => void;
}

export const planApi: Partial<PlanApi> = {};

/** What the pointer is over on the plan (an id), for tooltips and the legend highlight. */
export interface PlanHover {
  id: string | null;
  x: number;
  y: number;
}
let hover: PlanHover = { id: null, x: 0, y: 0 };
const subs = new Set<(h: PlanHover) => void>();
export const getPlanHover = (): PlanHover => hover;
export function onPlanHover(f: (h: PlanHover) => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}
export function publishPlanHover(h: PlanHover): void {
  if (h.id === hover.id && h.x === hover.x && h.y === hover.y) return;
  hover = h;
  subs.forEach((f) => f(h));
}

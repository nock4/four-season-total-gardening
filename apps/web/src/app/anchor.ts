/**
 * Where the selection sits on screen (page px), for UI that floats next to it (the action
 * bar in UX-3). The plan publishes it after every draw and while a selection is dragged.
 */
import type { Box } from '../core/shell';

let current: Box | null = null;
const subs = new Set<(b: Box | null) => void>();

/** The selection's bounds on the page, or null when nothing is selected. */
export const getSelectionAnchor = (): Box | null => current;

/** Call `f` whenever the selection's bounds on the page change; returns an unsubscribe. */
export function onSelectionAnchor(f: (b: Box | null) => void): () => void {
  subs.add(f);
  return () => subs.delete(f);
}

const same = (a: Box | null, b: Box | null) =>
  a === b ||
  (!!a &&
    !!b &&
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.w - b.w) < 0.5 &&
    Math.abs(a.h - b.h) < 0.5);

export function publishSelectionAnchor(b: Box | null): void {
  if (same(current, b)) return;
  current = b;
  subs.forEach((f) => f(b));
}

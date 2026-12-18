/**
 * Check pins: the problems in Checks shown as small warning pins on the plan, at the bed or
 * plant they are about. DOM-free: issues are grouped per item (one pin per item, with a
 * count and the worst severity), anchored at the top-right corner of the item's bounds,
 * and pins that would land on top of each other are fanned out sideways.
 */
import type { Vec2 } from '@fstg/schemas';

export interface PinIssue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  itemId?: string | undefined;
}

export interface CheckPin {
  itemId: string;
  /** Plan metres. */
  at: Vec2;
  severity: 'error' | 'warning';
  messages: string[];
}

/**
 * One pin per item that has errors or warnings (info notes get no pin). `boundsOf` gives an
 * item's bounds in plan metres, or null when it isn't on the plan (then it gets no pin).
 * `spread` is how far apart (metres) two pins must be; closer ones are fanned out.
 */
/** At most this many pins (errors first): a plan with hundreds of problems shows the worst. */
export const MAX_PINS = 40;

export function checkPins(
  issues: readonly PinIssue[],
  boundsOf: (id: string) => { x: number; y: number; w: number; h: number } | null,
  spread = 0.6,
  max = MAX_PINS,
): CheckPin[] {
  const by = new Map<string, PinIssue[]>();
  for (const i of issues) {
    if (!i.itemId || i.severity === 'info') continue;
    const list = by.get(i.itemId) ?? [];
    list.push(i);
    by.set(i.itemId, list);
  }
  const pins: CheckPin[] = [];
  for (const [id, list] of by) {
    const b = boundsOf(id);
    if (!b) continue;
    pins.push({
      itemId: id,
      at: [b.x + b.w, b.y],
      severity: list.some((x) => x.severity === 'error') ? 'error' : 'warning',
      messages: [...new Set(list.map((x) => x.message))],
    });
  }
  // errors first, then the items with the most problems; keep the first `max`
  const kept = pins
    .map((p, i) => ({ p, i }))
    .sort(
      (a, b) =>
        Number(b.p.severity === 'error') - Number(a.p.severity === 'error') ||
        b.p.messages.length - a.p.messages.length ||
        a.i - b.i,
    )
    .slice(0, max)
    .map((x) => x.p);
  // fan out pins that would sit on each other (step left along the top edge)
  const placed: CheckPin[] = [];
  for (const p of kept) {
    let at = p.at;
    for (
      let n = 0;
      n < 12 && placed.some((q) => Math.hypot(q.at[0] - at[0], q.at[1] - at[1]) < spread);
      n++
    )
      at = [at[0] - spread, at[1]];
    placed.push({ ...p, at });
  }
  return placed;
}

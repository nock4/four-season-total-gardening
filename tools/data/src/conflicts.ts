/**
 * Conflict rules from the Michigan data-source survey (nightly runbook step 5).
 * Never average: a conflict holds the claim for a human.
 */
export type ConflictKind =
  | 'disjoint-range'
  | 'midpoint-25pct'
  | 'ph-limit-0.5'
  | 'bloom-endpoint-1mo'
  | 'opposing-category'
  | 'different-category'
  | 'out-of-region'
  | 'regional-ratings-differ'
  | 'human-gate';

export interface Conflict {
  kind: ConflictKind;
  detail: string;
}

export type Range = [number, number];

function norm(r: Range): Range {
  return r[0] <= r[1] ? r : [r[1], r[0]];
}

/** Ranges: disjoint, or comparable midpoints differing by >25% of the smaller positive value. */
export function compareRanges(a: Range, b: Range, label = 'range'): Conflict[] {
  const [a0, a1] = norm(a);
  const [b0, b1] = norm(b);
  const out: Conflict[] = [];
  if (a1 < b0 || b1 < a0)
    out.push({ kind: 'disjoint-range', detail: `${label} ${a0}-${a1} vs ${b0}-${b1}` });
  const ma = (a0 + a1) / 2;
  const mb = (b0 + b1) / 2;
  const smaller = Math.min(ma, mb);
  if (smaller > 0 && Math.abs(ma - mb) / smaller > 0.25) {
    out.push({
      kind: 'midpoint-25pct',
      detail: `${label} midpoints ${round(ma)} vs ${round(mb)} differ by ${Math.round((Math.abs(ma - mb) / smaller) * 100)}%`,
    });
  }
  return out;
}

/** pH: either limit differing by more than 0.5. */
export function comparePh(a: Range, b: Range): Conflict[] {
  const [a0, a1] = norm(a);
  const [b0, b1] = norm(b);
  const out: Conflict[] = [];
  if (Math.abs(a0 - b0) > 0.5)
    out.push({ kind: 'ph-limit-0.5', detail: `pH minimum ${a0} vs ${b0}` });
  if (Math.abs(a1 - b1) > 0.5)
    out.push({ kind: 'ph-limit-0.5', detail: `pH maximum ${a1} vs ${b1}` });
  return out;
}

/** Bloom months (1-12, contiguous within a year): endpoints more than one month apart. */
export function compareBloom(a: number[], b: number[]): Conflict[] {
  if (!a.length || !b.length) return [];
  const out: Conflict[] = [];
  const [as, ae] = [Math.min(...a), Math.max(...a)];
  const [bs, be] = [Math.min(...b), Math.max(...b)];
  if (Math.abs(as - bs) > 1)
    out.push({ kind: 'bloom-endpoint-1mo', detail: `bloom start month ${as} vs ${bs}` });
  if (Math.abs(ae - be) > 1)
    out.push({ kind: 'bloom-endpoint-1mo', detail: `bloom end month ${ae} vs ${be}` });
  return out;
}

/** Ordered categories: two or more steps apart is opposing; one step is different. Both hold. */
export function compareCategory(
  a: string,
  b: string,
  scale: readonly string[],
  label: string,
): Conflict[] {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  if (x === y) return [];
  const ia = scale.indexOf(x);
  const ib = scale.indexOf(y);
  if (ia < 0 || ib < 0 || Math.abs(ia - ib) >= 2) {
    return [{ kind: 'opposing-category', detail: `${label} ${a} vs ${b}` }];
  }
  return [{ kind: 'different-category', detail: `${label} ${a} vs ${b}` }];
}

export const TOLERANCE_SCALE = ['none', 'low', 'medium', 'high'] as const;
export const WETLAND_SCALE = ['upl', 'facu', 'fac', 'facw', 'obl'] as const;

/** Fields where any machine claim needs a named human regardless of agreement. */
export const HUMAN_GATE_FIELDS = [
  /^nativity/,
  /^legal/,
  /^conservation/,
  /^toxic/,
  /^edible/,
  /^newSpecies/,
];

export function humanGate(field: string): Conflict[] {
  return HUMAN_GATE_FIELDS.some((r) => r.test(field))
    ? [{ kind: 'human-gate', detail: `${field} always needs a named reviewer` }]
    : [];
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

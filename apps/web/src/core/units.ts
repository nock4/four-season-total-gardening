/** Display units. Everything inside the app is metres; this only formats and parses. */
import { M_PER_FT, mToFt, sqmToSqft } from '@fstg/schemas';

export type UnitSystem = 'ft' | 'm';

const num = (n: number, digits: number) =>
  n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/** "12 ft", "3.5 ft", "2.4 m". Short lengths keep one decimal. */
export function fmtLen(m: number, u: UnitSystem): string {
  if (u === 'm') return `${num(m, Math.abs(m) < 10 ? 1 : 0)} m`;
  const ft = mToFt(m);
  if (Math.abs(ft) < 3) {
    const inches = Math.round(ft * 12);
    return inches % 12 === 0 ? `${inches / 12} ft` : `${inches} in`;
  }
  return `${num(ft, Math.abs(ft) < 10 ? 1 : 0)} ft`;
}

/** "1,240 sq ft" or "115 m²". */
export function fmtArea(m2: number, u: UnitSystem): string {
  if (u === 'm') return `${num(m2, m2 < 10 ? 1 : 0)} m²`;
  const sqft = sqmToSqft(m2);
  return `${num(sqft, sqft < 10 ? 1 : 0)} sq ft`;
}

/**
 * Parse a typed length into metres. Plain numbers use the current unit.
 * Accepts: 12, 12.5, 12ft, 12 ft, 12', 12'6", 12 ft 6 in, 6in, 3.5m, 350cm.
 * Returns null when it can't be read or is negative.
 */
export function parseLen(input: string, u: UnitSystem): number | null {
  const s = input.trim().toLowerCase().replace(/,/g, '.');
  if (!s) return null;
  const plain = /^\d+(\.\d+)?$/;
  if (plain.test(s)) return u === 'm' ? Number(s) : Number(s) * M_PER_FT;
  const ftIn = s.match(
    /^(?:(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot))?\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches))?$/,
  );
  if (ftIn && (ftIn[1] || ftIn[2])) {
    const ft = Number(ftIn[1] ?? 0) + Number(ftIn[2] ?? 0) / 12;
    return ft * M_PER_FT;
  }
  const metric = s.match(/^(\d+(?:\.\d+)?)\s*(m|metres|meters|metre|meter|cm)$/);
  if (metric) return metric[2] === 'cm' ? Number(metric[1]) / 100 : Number(metric[1]);
  return null;
}

/** Length as a plain number in the display unit (for input boxes). */
export function toDisplay(m: number, u: UnitSystem): number {
  const v = u === 'm' ? m : mToFt(m);
  return Math.round(v * 100) / 100;
}

/** Grid / snap step in metres for the current unit (1 ft or 0.25 m). */
export const snapStep = (u: UnitSystem): number => (u === 'm' ? 0.25 : M_PER_FT);

/**
 * Engine messages are written in metres. Show them in the chosen units, and swap the
 * item ids in brackets for the bed name: "Fox sedge 13 (front.d2)" -> "... in Front bed".
 */
export function localizeMessage(
  msg: string,
  u: UnitSystem,
  bedLabel: (id: string) => string | undefined = () => undefined,
): string {
  return msg
    .replace(/(\d+(?:\.\d+)?) m²/g, (_, n: string) => fmtArea(Number(n), u))
    .replace(/(\d+(?:\.\d+)?) m\b/g, (_, n: string) => fmtLen(Number(n), u))
    .replace(/ \(([A-Za-z0-9_-]+)\.[A-Za-z]+\d*\)/g, (_, bed: string) => {
      const l = bedLabel(bed);
      return l ? ` in ${l}` : '';
    });
}

/** Install-sheet lengths: "12 ft 3 in", "12 ft", "8 in" (never decimal feet), or "3.7 m". */
export function fmtFtIn(m: number, u: UnitSystem): string {
  if (u === 'm') return `${num(m, Math.abs(m) < 10 ? 1 : 0)} m`;
  const total = Math.round(Math.abs(mToFt(m)) * 12);
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  const sign = m < 0 ? '-' : '';
  if (!ft) return inch ? `${sign}${inch} in` : '0 ft';
  return inch ? `${sign}${ft} ft ${inch} in` : `${sign}${ft} ft`;
}

/** Compact lengths for tight readouts: 18′7″, 4′, 8″ (or "3.7 m"). */
export function fmtPrime(m: number, u: UnitSystem): string {
  if (u === 'm') return fmtFtIn(m, u);
  const total = Math.round(Math.abs(mToFt(m)) * 12);
  const ft = Math.floor(total / 12);
  const inch = total % 12;
  if (!ft) return `${inch}″`;
  return inch ? `${ft}′${inch}″` : `${ft}′`;
}

/**
 * The selection size readout: "4 ft 11 in × 1 ft 8 in · 8.2 sq ft" (never decimal feet
 * next to inches) or "1.5 m × 0.5 m · 0.8 m²". A rectangle's area is worked out from the
 * rounded sizes it shows, so the numbers agree; an outline shows its true area, and one
 * that doesn't fill its box reads "about W × D (box)".
 */
export function dimsText(
  d: { w: number; d: number; area: number | null; rect?: boolean },
  u: UnitSystem,
): string {
  const len = `${fmtFtIn(d.w, u)} × ${fmtFtIn(d.d, u)}`;
  if (d.area === null) return len;
  // a skewed or curved outline: its width and depth are only roughly its size
  if (!d.rect && d.area < 0.97 * d.w * d.d)
    return `about ${fmtPrime(d.w, u)} × ${fmtPrime(d.d, u)} · ${fmtArea(d.area, u)}`;
  let a = d.area;
  if (d.rect) {
    if (u === 'ft') {
      const inch = (m: number) => Math.round(Math.abs(m) / 0.0254);
      a = inch(d.w) * inch(d.d) * 0.0254 * 0.0254;
    } else {
      const r1 = (m: number) => Math.round(m * 10) / 10;
      a = r1(d.w) * r1(d.d);
    }
  }
  return `${len} · ${fmtArea(a, u)}`;
}

/** "1 shrub", "2 shrubs", "1,013 plugs"; `many` for irregular plurals. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** The counts that aren't zero, as a sentence part: "1,013 plugs, 1 shrub and 1 new tree". */
export function countList(parts: readonly [number, string, string?][]): string {
  const xs = parts.filter(([n]) => n > 0).map(([n, one, many]) => plural(n, one, many));
  if (xs.length < 2) return xs[0] ?? '';
  return `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
}

/** A plant-cost range in dollars: "$0", "$40", or "$120–$180". */
export function costRange(low: number, high: number): string {
  const a = Math.round(low);
  const b = Math.round(high);
  const f = (n: number) => n.toLocaleString('en-US');
  return a === b ? `$${f(a)}` : `$${f(a)}–$${f(b)}`;
}

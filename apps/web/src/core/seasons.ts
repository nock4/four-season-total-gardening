import type { Species } from '@fstg/schemas';
import { plantFit, type SpotConditions } from './plants';

export const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export const stateNames = {
  bloom: 'In bloom',
  green: 'Green',
  resting: 'Resting',
  unknown: 'Not known',
  standing: 'Winter interest',
};
export type MonthState = keyof typeof stateNames;

/** One-based months. A summer palette is not evidence of leaf-out. */
export function monthState(s: Species | undefined, month: number): MonthState {
  if (!s) return 'unknown';
  if (s.bloom.months.includes(month)) return 'bloom';
  const look = s.seasons.find((x) => x.month === month)?.look;
  if (look === 'bare' || look === 'collapsed') return 'resting';
  if (look === 'seedheads' || look === 'dormant-standing') return 'standing';
  if (look === 'leafy' || look === 'evergreen' || s.form.evergreen) return 'green';
  if ([12, 1, 2].includes(month)) {
    if (s.appearance.winterInterest === 'standing stems and seed heads') return 'standing';
    if (s.appearance.winterInterest === 'evergreen foliage') return 'green';
  }
  return 'unknown';
}

export function bloomCalendar(plants: readonly Species[]) {
  const kinds = [...new Map(plants.map((s) => [s.id, s])).values()];
  const counts = months.map((_, i) => kinds.filter((s) => s.bloom.months.includes(i + 1)).length);
  const peak = Math.max(...counts);
  const numbers = counts.map((_, i) => i + 1);
  return {
    best: numbers.filter((m) => peak > 0 && counts[m - 1] === peak),
    gaps: numbers.filter((m) => m >= 4 && m <= 10 && !counts[m - 1]),
  };
}

export function gapSuggestions(pack: readonly Species[], month: number, spot: SpotConditions) {
  if (spot.sunHours === undefined || !spot.texture) return [];
  return pack
    .filter(
      (s) =>
        s.bloom.months.includes(month) &&
        s.toxic.toxic !== true &&
        !s.cautions?.length &&
        plantFit(s, spot).level === 'good',
    )
    .slice(0, 3);
}

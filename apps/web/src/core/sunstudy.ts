/**
 * The sun study's per-bed rows and its one write: "Use this" marks a bed's sun hours
 * through the ordinary site command (one undo step). Nothing here runs by itself; the
 * gardener clicks to apply, because a model of shade is a guess until someone has looked.
 */
import type { Command, Project, Vec2 } from '@fstg/schemas';
import { pointInPoly, polyCentroid } from './geo';
import { spotConditions } from './plants';
import { bedSunHours, roundHalf, type BedSun, type Caster } from './shadow';
import { lightClassOf, type GardenPlace } from './sun';

/** The growing season the bed's figure averages over: April to September. */
export const STUDY_MONTHS = [4, 5, 6, 7, 8, 9] as const;
/** Months listed on each bed's line besides June: spring and early autumn. */
export const LISTED_MONTHS = [4, 9] as const;

/** The hours "Use this" sets: the growing-season average, to the nearest hour. */
export const seasonHours = (months: readonly { hours: number }[]) =>
  Math.round(months.reduce((s, m) => s + m.hours, 0) / Math.max(1, months.length));
export const MONTH_NAMES = [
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

export interface MonthHours {
  month: number;
  hours: number;
  rounded: number;
  cls: 'full' | 'part' | 'shade';
}

export interface SunStudyRow {
  bedId: string;
  name: string;
  months: MonthHours[];
  june: MonthHours;
  /** Growing-season (April–September) average, exact and to the nearest hour. */
  season: { hours: number; rounded: number; cls: 'full' | 'part' | 'shade' };
  /** What the plan says now, and where that came from. */
  current?: { hours: number; from: 'zone' | 'study' | 'default' };
  /** The June sample grid, for the heat map. */
  grid: BedSun;
}

/** The zone "Use this" keeps for a bed. */
export const studyZoneId = (bedId: string) => `sunstudy-${bedId}`;

const bedName = (p: Project, id: string) => {
  const i = p.planting.beds.findIndex((b) => b.id === id);
  return p.planting.beds[i]?.label?.trim() || `Bed ${i + 1}`;
};

function currentOf(p: Project, bedId: string, at: Vec2): SunStudyRow['current'] {
  const c = spotConditions(p, at);
  if (c.sunHours === undefined) return undefined;
  // spotConditions uses the first zone containing the point
  const first = p.site.sun.find((q) => pointInPoly(at, q.polygon));
  return {
    hours: c.sunHours,
    from: !first ? 'default' : first.id === studyZoneId(bedId) ? 'study' : 'zone',
  };
}

/** Sun hours for every bed, April to September, with the plan's current value. */
export function sunStudyRows(
  p: Project,
  casters: readonly Caster[],
  place: GardenPlace,
): SunStudyRow[] {
  const per = STUDY_MONTHS.map((m) => bedSunHours(p, casters, place, m));
  return p.planting.beds.map((b, i) => {
    const months = STUDY_MONTHS.map((m, k) => {
      const hours = per[k]![i]!.hours;
      const rounded = roundHalf(hours);
      return { month: m, hours, rounded, cls: lightClassOf(rounded) };
    });
    const cur = currentOf(p, b.id, polyCentroid(b.polygon));
    const juneAt = STUDY_MONTHS.indexOf(6);
    const avg = months.reduce((s, m) => s + m.hours, 0) / months.length;
    const rounded = seasonHours(months);
    return {
      bedId: b.id,
      name: bedName(p, b.id),
      months,
      june: months[juneAt]!,
      // the class reads the exact average, so 2.9 h stays shade even though it rounds to 3
      season: { hours: avg, rounded, cls: lightClassOf(avg) },
      ...(cur ? { current: cur } : {}),
      grid: per[juneAt]![i]!,
    };
  });
}

/**
 * The command behind "Use this": a sun zone over the bed with the study's hours, put first
 * so it wins over any zone drawn underneath (or the one added before, updated in place).
 */
export function bedSunCommand(p: Project, bedId: string, hours: number): Command {
  const bed = p.planting.beds.find((b) => b.id === bedId);
  if (!bed) throw new Error(`no bed ${bedId}`);
  const id = studyZoneId(bedId);
  const zone = { id, polygon: bed.polygon.map((v) => [v[0], v[1]] as Vec2), sunHours: hours };
  const rest = p.site.sun.filter((z) => z.id !== id);
  return { type: 'setSiteFact', fact: 'sun', value: [zone, ...rest] } as Command;
}

/**
 * The care calendar as an .ics file (RFC 5545): one all-day event on the 1st of each month
 * for two years, listing that month's jobs. Made on this device; no server, no reminders.
 */
import { yearsLabel, type CarePlan } from './care';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const dateOnly = (y: number, m: number, d: number) => `${y}${pad(m)}${pad(d)}`;

/** Escape a TEXT value (backslash, semicolon, comma, newline). */
export function escapeText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Fold a content line at 75 octets (UTF-8), continuation lines start with one space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length ? 74 : 75; // the leading space counts on continuation lines
    if (bytes + n > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export interface IcsOptions {
  /** First month of the calendar (1-12) and its year. */
  startYear: number;
  startMonth: number;
  /** How many months (default 24: the first two growing seasons). */
  months?: number;
  /** Garden name for the event titles. */
  garden: string;
  /** Stable id for the UIDs (the project id). */
  uid: string;
  /** DTSTAMP (now), as a Date. */
  now: Date;
}

/**
 * Year 1 is the first growing season counted from the start: a calendar started in
 * October calls the next spring and summer year 1 too.
 */
function seasonYear(o: IcsOptions, y: number): number {
  const first = o.startMonth <= 9 ? o.startYear : o.startYear + 1;
  return y - first + 1; // 0 for the late fall before the first season
}

export function careIcs(plan: CarePlan, o: IcsOptions): string {
  const n = o.months ?? 24;
  const stamp = o.now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Four Seasons Total Gardening//Care calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(`${o.garden}: garden care`)}`,
  ];
  for (let i = 0; i < n; i++) {
    const m0 = o.startMonth - 1 + i;
    const y = o.startYear + Math.floor(m0 / 12);
    const m = (m0 % 12) + 1;
    const mc = plan.months[m - 1]!;
    const yr = seasonYear(o, y);
    const tasks = mc.tasks.filter(
      (t) =>
        !t.years ||
        (t.years === '1' && yr === 1) ||
        (t.years === '2' && yr === 2) ||
        (t.years === '1-2' && (yr === 1 || yr === 2)),
    );
    if (!tasks.length && !mc.blooming.length) continue;
    const body = [
      ...tasks.map((t) => {
        const who = t.plants.length ? ` (${t.plants.join(', ')})` : '';
        const yl = yearsLabel(t);
        return `- ${yl ? `${yl}: ` : ''}${t.title}${who}. ${t.detail}`;
      }),
      ...(mc.blooming.length ? [`In bloom: ${mc.blooming.join(', ')}.`] : []),
    ].join('\n');
    const next = dateOnly(y, m, 2); // all-day: DTEND is the day after, exclusive
    lines.push(
      'BEGIN:VEVENT',
      `UID:${o.uid}-${y}${pad(m)}@care.fstg`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dateOnly(y, m, 1)}`,
      `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${escapeText(`Garden care, ${mc.name}: ${tasks.map((t) => t.title).join('; ') || 'in bloom'}`)}`,
      `DESCRIPTION:${escapeText(body)}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

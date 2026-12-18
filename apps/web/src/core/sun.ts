/**
 * Where the sun is: NOAA's solar position algorithm (the "General Solar Position"
 * spreadsheet / solar calculator maths, accurate to well under a degree for 1950–2050),
 * plus the local clock for a garden. Everything here is pure and offline.
 *
 * Plan convention: x grows east, y grows south (north is up on the plan). Azimuth is
 * degrees clockwise from north; elevation is degrees above the horizon, corrected for
 * atmospheric refraction as NOAA does.
 */

const RAD = Math.PI / 180;
const sin = (d: number) => Math.sin(d * RAD);
const cos = (d: number) => Math.cos(d * RAD);
const tan = (d: number) => Math.tan(d * RAD);
const deg = (r: number) => r / RAD;

export interface SunPos {
  /** Degrees clockwise from north (90 = east, 180 = south). */
  azimuth: number;
  /** Degrees above the horizon (negative = below), refraction-corrected. */
  elevation: number;
}

/** Sun position for a moment (a UTC instant) at a latitude/longitude (east positive). */
export function solarPosition(at: Date, lat: number, lon: number): SunPos {
  const jd = at.getTime() / 86400000 + 2440587.5;
  const jc = (jd - 2451545) / 36525;
  const l0 = (((280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360) + 360) % 360;
  const m = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const c =
    sin(m) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    sin(2 * m) * (0.019993 - 0.000101 * jc) +
    sin(3 * m) * 0.000289;
  const trueLong = l0 + c;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * sin(omega);
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * cos(omega);
  const decl = deg(Math.asin(sin(obliq) * sin(appLong)));
  const y = tan(obliq / 2) ** 2;
  const eqTime =
    4 *
    deg(
      y * sin(2 * l0) -
        2 * e * sin(m) +
        4 * e * y * sin(m) * cos(2 * l0) -
        0.5 * y * y * sin(4 * l0) -
        1.25 * e * e * sin(2 * m),
    );
  const utcMin = (((at.getTime() / 60000) % 1440) + 1440) % 1440;
  const tst = (((utcMin + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const ha = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180;
  const cosZen = Math.min(1, Math.max(-1, sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(ha)));
  const zen = deg(Math.acos(cosZen));
  const el0 = 90 - zen;
  // NOAA's refraction approximation (degrees)
  let refr = 0;
  if (el0 <= 85) {
    const te = tan(el0);
    if (el0 > 5) refr = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
    else if (el0 > -0.575)
      refr = 1735 + el0 * (-518.2 + el0 * (103.4 + el0 * (-12.79 + el0 * 0.711)));
    else refr = -20.772 / te;
    refr /= 3600;
  }
  const sz = sin(zen);
  let az: number;
  if (Math.abs(sz) < 1e-9) az = 180;
  else {
    const ca = Math.min(1, Math.max(-1, (sin(lat) * cosZen - sin(decl)) / (cos(lat) * sz)));
    az = ha > 0 ? (deg(Math.acos(ca)) + 180) % 360 : (540 - deg(Math.acos(ca))) % 360;
  }
  return { azimuth: az, elevation: el0 + refr };
}

/** Where a garden is on Earth, and whether that came from the owner's aerial photo. */
export interface GardenPlace {
  lat: number;
  lon: number;
  /** 'aerial' = the aerial photo's spot kept on this device; 'region' = a region default. */
  from: 'aerial' | 'region';
}

/** South-east Michigan, used when the garden has no aerial photo spot on this device. */
export const REGION_DEFAULT_PLACE: GardenPlace = { lat: 42.5, lon: -83.2, from: 'region' };

/** The study's year: a fixed year keeps every result repeatable. */
export const STUDY_YEAR = 2026;

/** nth Sunday (1-based) of a month, as a day of the month. */
function nthSunday(year: number, month: number, n: number): number {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((7 - first) % 7) + 7 * (n - 1);
}

/**
 * Hours the local clock is ahead of UTC (negative in the Americas), for a date, using the
 * standard zone of the longitude and US daylight time (second Sunday of March to the first
 * Sunday of November). Michigan: −5 in winter, −4 in summer.
 */
export function utcOffsetHours(
  year: number,
  month: number,
  day: number,
  lon: number,
  lat = 44,
): number {
  // Michigan keeps Eastern time although most of it lies west of 82.5° W
  const michigan = lat > 41.6 && lat < 48.4 && lon > -90.5 && lon < -82;
  const std = michigan ? -5 : Math.round(lon / 15);
  const after = (m: number, d: number) => month > m || (month === m && day >= d);
  const dst = after(3, nthSunday(year, 3, 2)) && !after(11, nthSunday(year, 11, 1));
  return std + (dst ? 1 : 0);
}

/** The UTC instant for a local clock time (minutes after midnight) on a date at a place. */
export function localToUtc(
  year: number,
  month: number,
  day: number,
  minutes: number,
  lon: number,
  lat = 44,
): Date {
  const off = utcOffsetHours(year, month, day, lon, lat);
  return new Date(Date.UTC(year, month - 1, day, 0, 0) + (minutes - off * 60) * 60000);
}

/** The study day for a month: the 21st (solstices and equinoxes fall near it). */
export const studyDay = (month: number) => ({ year: STUDY_YEAR, month, day: 21 });

/** Sun position at a local clock time on the study day of a month. */
export function sunAt(place: GardenPlace, month: number, minutes: number): SunPos {
  const d = studyDay(month);
  return solarPosition(
    localToUtc(d.year, d.month, d.day, minutes, place.lon, place.lat),
    place.lat,
    place.lon,
  );
}

/** Sunrise and sunset (local clock minutes) on the study day of a month, to the minute. */
export function sunriseSunset(
  place: GardenPlace,
  month: number,
): { rise: number; set: number } | null {
  const up = (t: number) => sunAt(place, month, t).elevation > -0.833;
  // find the highest sun of the day (coarse), then search both ways
  let noon = 0;
  let best = -90;
  for (let t = 0; t < 1440; t += 10) {
    const el = sunAt(place, month, t).elevation;
    if (el > best) [best, noon] = [el, t];
  }
  if (best <= -0.833) return null;
  const edge = (from: number, step: number) => {
    let t = from;
    while (t + step >= 0 && t + step <= 1440 && up(t + step)) t += step;
    return t;
  };
  let rise = edge(noon, -10);
  rise = edge(rise, -1);
  let set = edge(noon, 10);
  set = edge(set, 1);
  return { rise, set };
}

/**
 * Where a shadow falls, per metre of height, on the plan (x east, y south). Null when the
 * sun is down (everything is in shade). Length is capped so a low sun stays drawable.
 */
export function shadowVector(sun: SunPos, cap = 12): [number, number] | null {
  if (sun.elevation <= 0.5) return null;
  const len = Math.min(cap, 1 / tan(sun.elevation));
  // the sun is at (sin az, −cos az) on the plan; shadows point the other way
  return [-sin(sun.azimuth) * len, cos(sun.azimuth) * len];
}

/** "9:15 am" from local minutes. */
export function clockText(minutes: number): string {
  const m = Math.round(minutes) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  return `${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`;
}

/** Light class from direct-sun hours: full ≥ 6, part 3–6, shade < 3. */
export const lightClassOf = (hours: number): 'full' | 'part' | 'shade' =>
  hours >= 6 ? 'full' : hours >= 3 ? 'part' : 'shade';

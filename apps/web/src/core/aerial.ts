/**
 * Aerial photos to trace over. DOM-free maths and service details:
 * - address lookup with OpenStreetMap Nominatim (the US Census geocoder has no CORS, so a
 *   browser app can't use it), only when the owner presses Search, at most 1 a second;
 * - USDA NAIP imagery from the USGS National Map image service (public domain), with the
 *   USGS Imagery Only map service as a fallback (also public domain);
 * - Web Mercator (EPSG:3857) requests: a mercator metre is 1 / cos(latitude) ground
 *   metres, so a square of S ground metres spans S / cos(lat) mercator metres;
 * - calibrating the picture's scale from a line of known length;
 * - keeping the picture and its location out of exports unless the owner opts in.
 */
import type { Backdrop, Project, Vec2 } from '@fstg/schemas';

export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
export const NAIP_URL =
  'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage';
export const USGS_IMAGERY_URL =
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/export';

export const NAIP_CREDIT = 'USDA NAIP imagery via USGS The National Map (public domain)';
export const USGS_IMAGERY_CREDIT = 'USGS The National Map: Imagery Only (public domain)';
export const OSM_CREDIT = 'Address search: Data © OpenStreetMap contributors, ODbL';

/** Earth radius used by Web Mercator, metres. */
const R = 6378137;
export const M_PER_FT = 0.3048;

/** Latitude/longitude (degrees) to Web Mercator metres (EPSG:3857). */
export function toMercator(lat: number, lon: number): Vec2 {
  const x = (R * lon * Math.PI) / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [x, y];
}

/** Web Mercator metres back to latitude/longitude (degrees). */
export function fromMercator(x: number, y: number): { lat: number; lon: number } {
  return {
    lon: (x / R) * (180 / Math.PI),
    lat: (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
  };
}

/** Ground metres per mercator metre at a latitude (the mercator stretch is 1 / cos lat). */
export const groundPerMercator = (lat: number): number => Math.cos((lat * Math.PI) / 180);

export interface ImageRequest {
  /** xmin, ymin, xmax, ymax in EPSG:3857 metres. */
  bbox: [number, number, number, number];
  /** Picture size, px (square). */
  px: number;
  /** Ground metres per picture pixel. */
  mPerPx: number;
  /** Ground size of the square, metres. */
  sideM: number;
}

/**
 * The picture to ask for: a north-up square of `sideM` ground metres centred on the point,
 * at about `targetMPerPx` (NAIP is 0.3-0.6 m a pixel), at most `maxPx` pixels a side.
 */
export function imageRequest(
  lat: number,
  lon: number,
  sideM: number,
  targetMPerPx = 0.3,
  maxPx = 1024,
): ImageRequest {
  const px = Math.max(64, Math.min(maxPx, Math.round(sideM / targetMPerPx)));
  const [cx, cy] = toMercator(lat, lon);
  const half = sideM / 2 / groundPerMercator(lat);
  return {
    bbox: [cx - half, cy - half, cx + half, cy + half],
    px,
    mPerPx: sideM / px,
    sideM,
  };
}

/**
 * How much ground the aerial covers: the lot with a margin, 100-500 ft a side (500 ft at
 * 0.2 m a pixel is 762 px, inside the 1024 px cap, so big lots stay sharp).
 */
export function sideForLot(lot: readonly Vec2[]): number {
  const xs = lot.map((q) => q[0]);
  const ys = lot.map((q) => q[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return Math.max(100 * M_PER_FT, Math.min(500 * M_PER_FT, span * 1.4));
}

/**
 * The same square as four smaller requests (top left, top right, bottom left, bottom
 * right), each half the side and half the pixels. Smaller pictures come back from the
 * imagery service faster and fail less often; they are stitched back into one.
 */
export function quadrants(r: ImageRequest): ImageRequest[] {
  const [x0, y0, x1, y1] = r.bbox;
  const xm = (x0 + x1) / 2;
  const ym = (y0 + y1) / 2;
  const px = Math.ceil(r.px / 2);
  const sideM = r.sideM / 2;
  const q = (bbox: ImageRequest['bbox']): ImageRequest => ({ bbox, px, mPerPx: sideM / px, sideM });
  // mercator y grows northward: the top of the picture is the larger y
  return [q([x0, ym, xm, y1]), q([xm, ym, x1, y1]), q([x0, y0, xm, ym]), q([xm, y0, x1, ym])];
}

const bboxParam = (b: readonly number[]) => b.map((n) => n.toFixed(2)).join(',');

/** NAIP exportImage URL for a request (a JPEG straight back). */
export function naipUrl(r: ImageRequest): string {
  const q = new URLSearchParams({
    bbox: bboxParam(r.bbox),
    bboxSR: '3857',
    imageSR: '3857',
    size: `${r.px},${r.px}`,
    format: 'jpg',
    // smooth resampling on the server (the default is nearest neighbour: blocky)
    interpolation: 'RSP_BilinearInterpolation',
    f: 'image',
  });
  return `${NAIP_URL}?${q}`;
}

/** The fallback map service's export URL for the same square. */
export function usgsImageryUrl(r: ImageRequest): string {
  // its cache stops near 1:9,000 (about 2.4 m a pixel): asking for more pixels than about
  // 0.6 m each only gets the same blur, bigger
  const px = Math.min(r.px, Math.max(64, Math.round(r.sideM / 0.6)));
  const q = new URLSearchParams({
    bbox: bboxParam(r.bbox),
    bboxSR: '3857',
    imageSR: '3857',
    size: `${px},${px}`,
    format: 'jpg',
    f: 'image',
  });
  return `${USGS_IMAGERY_URL}?${q}`;
}

export interface Place {
  lat: number;
  lon: number;
  /** What the lookup called it (shown to pick from; never saved). */
  label: string;
}

/** Nominatim search URL (US only, a few results). */
export function geocodeUrl(query: string): string {
  const q = new URLSearchParams({
    q: query.trim(),
    format: 'jsonv2',
    limit: '3',
    countrycodes: 'us',
  });
  return `${NOMINATIM_URL}?${q}`;
}

/** Read a Nominatim reply; anything malformed is dropped. */
export function parseGeocode(data: unknown): Place[] {
  if (!Array.isArray(data)) return [];
  const out: Place[] = [];
  for (const r of data as Record<string, unknown>[]) {
    const lat = Number(r?.lat);
    const lon = Number(r?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) continue;
    if (Math.abs(lon) > 180) continue;
    out.push({ lat, lon, label: String(r.display_name ?? `${lat}, ${lon}`).slice(0, 200) });
  }
  return out;
}

/**
 * Typed coordinates: "42.7336, -84.5555", "42.7336 -84.5555" or "42.7336 N 84.5555 W".
 * Null when it isn't a plausible point.
 */
export function parseCoords(text: string): { lat: number; lon: number } | null {
  const m = text
    .trim()
    .match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NS])?\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i);
  if (!m) return null;
  let lat = Number(m[1]);
  let lon = Number(m[3]);
  if (m[2]?.toUpperCase() === 'S') lat = -Math.abs(lat);
  if (m[4]?.toUpperCase() === 'W') lon = -Math.abs(lon);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  return { lat, lon };
}

/** Nominatim asks for at most one request a second: how long to wait before the next. */
export function throttleWait(lastAt: number | null, now: number, gapMs = 1100): number {
  return lastAt === null ? 0 : Math.max(0, lastAt + gapMs - now);
}

/** Picture size on the plan, metres. */
export const backdropSize = (b: Pick<Backdrop, 'widthPx' | 'heightPx' | 'mPerPx'>) => ({
  w: b.widthPx * b.mPerPx,
  h: b.heightPx * b.mPerPx,
});

/** Plan point (metres) of a picture pixel (x right, y down from its top left). */
export function pixelToPlan(
  b: Pick<Backdrop, 'widthPx' | 'heightPx' | 'mPerPx' | 'rotation' | 'offset'>,
  px: Vec2,
): Vec2 {
  const dx = (px[0] - b.widthPx / 2) * b.mPerPx;
  const dy = (px[1] - b.heightPx / 2) * b.mPerPx;
  // counter-clockwise on the plan, whose y runs down the screen
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  return [b.offset[0] + dx * c + dy * s, b.offset[1] - dx * s + dy * c];
}

/** Picture pixel under a plan point (the inverse of pixelToPlan). */
export function planToPixel(
  b: Pick<Backdrop, 'widthPx' | 'heightPx' | 'mPerPx' | 'rotation' | 'offset'>,
  at: Vec2,
): Vec2 {
  const x = at[0] - b.offset[0];
  const y = at[1] - b.offset[1];
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  const dx = x * c - y * s;
  const dy = x * s + y * c;
  return [dx / b.mPerPx + b.widthPx / 2, dy / b.mPerPx + b.heightPx / 2];
}

/**
 * Calibrate: the owner drew a line from `a` to `b` (plan metres) over something they know
 * and says it is really `realM` long. The picture is rescaled about the line's middle, so
 * the thing they measured stays where it is. Null for a line too short to trust.
 */
export function calibrate(
  bd: Pick<Backdrop, 'mPerPx' | 'offset'>,
  a: Vec2,
  b: Vec2,
  realM: number,
): { mPerPx: number; offset: Vec2 } | null {
  const drawn = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!(drawn > 0.05) || !(realM > 0)) return null;
  const f = realM / drawn;
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    mPerPx: r(bd.mPerPx * f),
    offset: [r(mid[0] + (bd.offset[0] - mid[0]) * f), r(mid[1] + (bd.offset[1] - mid[1]) * f)],
  };
}

/** A fresh backdrop record for the project (no location in it). */
export function makeBackdrop(o: {
  id?: string;
  kind: Backdrop['kind'];
  imageKey: string;
  widthPx: number;
  heightPx: number;
  mPerPx: number;
  centre: Vec2;
  credit?: string;
}): Backdrop {
  return {
    id: o.id ?? 'backdrop',
    kind: o.kind,
    imageKey: o.imageKey,
    widthPx: Math.round(o.widthPx),
    heightPx: Math.round(o.heightPx),
    mPerPx: o.mPerPx,
    rotation: 0,
    offset: [o.centre[0], o.centre[1]],
    opacity: 0.7,
    locked: false,
    hidden: false,
    ...(o.credit ? { credit: o.credit } : {}),
  };
}

/**
 * The project as it goes into a file, a copy or an AI prompt. By default the picture
 * under the plan is left out entirely (no picture, no location, not even that there was
 * one). With `include`, the picture travels as a data: URL with its centre on Earth.
 */
export function projectForExport(
  p: Project,
  include?: { image: string; geo?: { lat: number; lon: number } | undefined } | null,
): Project {
  const { backdrop, ...site } = p.site;
  if (!backdrop || !include) return { ...p, site };
  const { geo: _g, image: _i, ...rest } = backdrop;
  return {
    ...p,
    site: {
      ...site,
      backdrop: { ...rest, image: include.image, ...(include.geo ? { geo: include.geo } : {}) },
    },
  };
}

/** A project as it is kept on the device: never the picture data or its location. */
export function projectForDevice(p: Project): Project {
  const b = p.site.backdrop;
  if (!b || (b.geo === undefined && b.image === undefined)) return p;
  const { geo: _g, image: _i, ...rest } = b;
  return { ...p, site: { ...p.site, backdrop: rest } };
}

/** A new storage key for a picture. */
export function imageKeyFor(projectId: string, now = Date.now()): string {
  return `${projectId}:${now.toString(36)}`;
}

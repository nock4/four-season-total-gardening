/**
 * Overnight N2: aerial photos. Projection maths at Michigan latitudes, the image request,
 * typed coordinates, calibrating from a known length, the backdrop commands' exact
 * inverses, and the privacy rule: no picture, location or address in exports or the Ask AI
 * copy unless the owner opts in.
 */
import { describe, expect, it } from 'vitest';
import { contextFromPack, execute } from '@fstg/engine';
import { objects, rules, species, starters, styles } from '@fstg/region-us-mi-se';
import type { Command, Project } from '@fstg/schemas';
import {
  M_PER_FT,
  calibrate,
  fromMercator,
  geocodeUrl,
  groundPerMercator,
  imageRequest,
  makeBackdrop,
  naipUrl,
  parseCoords,
  parseGeocode,
  pixelToPlan,
  planToPixel,
  projectForDevice,
  projectForExport,
  sideForLot,
  throttleWait,
  toMercator,
  usgsImageryUrl,
} from '../src/core/aerial';
import { newProject } from '../src/core/projectFile';
import { buildBrief, type AiData } from '../src/core/ai';
import { openSession } from '../src/core/session';

const ctx = contextFromPack(species, rules, styles, objects, starters);
// public landmarks only: the Michigan State Capitol (Lansing) and Fort Wilkins (Copper Harbor)
const CAPITOL = { lat: 42.7336, lon: -84.5555 };
const COPPER_HARBOR = { lat: 47.4667, lon: -87.8667 };

describe('Web Mercator at Michigan latitudes', () => {
  it('round-trips a point', () => {
    const [x, y] = toMercator(CAPITOL.lat, CAPITOL.lon);
    const back = fromMercator(x, y);
    expect(back.lat).toBeCloseTo(CAPITOL.lat, 9);
    expect(back.lon).toBeCloseTo(CAPITOL.lon, 9);
  });

  it('a mercator metre is cos(lat) ground metres (about 0.73 in Lansing, 0.68 in the UP)', () => {
    expect(groundPerMercator(CAPITOL.lat)).toBeCloseTo(0.7343, 3);
    expect(groundPerMercator(COPPER_HARBOR.lat)).toBeCloseTo(0.6758, 3);
    // check against the projection itself: 100 ground metres north of the Capitol
    const dLat = 100 / 111_132.954; // metres per degree of latitude near 42.7 N (approx.)
    const [, y0] = toMercator(CAPITOL.lat, CAPITOL.lon);
    const [, y1] = toMercator(CAPITOL.lat + dLat, CAPITOL.lon);
    expect((y1 - y0) * groundPerMercator(CAPITOL.lat)).toBeCloseTo(100, 0);
  });

  it('asks for a square of ground at a known size, so 1 px is a known length', () => {
    const r = imageRequest(CAPITOL.lat, CAPITOL.lon, 200 * M_PER_FT, 0.3);
    expect(r.px).toBe(203);
    expect(r.mPerPx * r.px).toBeCloseTo(200 * M_PER_FT, 9);
    expect(r.mPerPx / M_PER_FT).toBeCloseTo(200 / 203, 6); // ft per px
    // the bbox spans the ground size stretched by 1 / cos(lat)
    const spanX = r.bbox[2] - r.bbox[0];
    expect(spanX * groundPerMercator(CAPITOL.lat)).toBeCloseTo(200 * M_PER_FT, 6);
    expect(r.bbox[3] - r.bbox[1]).toBeCloseTo(spanX, 6);
    // further north the same ground needs more mercator metres
    const up = imageRequest(COPPER_HARBOR.lat, COPPER_HARBOR.lon, 200 * M_PER_FT, 0.3);
    expect(up.bbox[2] - up.bbox[0]).toBeGreaterThan(spanX);
    expect(naipUrl(r)).toContain('bboxSR=3857');
    expect(naipUrl(r)).toContain('size=203%2C203');
    expect(usgsImageryUrl(r)).toContain('USGSImageryOnly/MapServer/export');
  });

  it('covers the lot with a margin, 100 to 500 ft a side', () => {
    expect(sideForLot(newProject().site.lot) / M_PER_FT).toBeCloseTo(168, 0);
    expect(sideForLot(newProject({ width: 10, depth: 10 }).site.lot) / M_PER_FT).toBe(100);
    expect(sideForLot(newProject({ width: 80, depth: 90 }).site.lot) / M_PER_FT).toBeCloseTo(
      413.4,
      1,
    );
    expect(sideForLot(newProject({ width: 200, depth: 200 }).site.lot) / M_PER_FT).toBe(500);
  });
});

describe('finding the place', () => {
  it('reads typed coordinates', () => {
    expect(parseCoords('42.7336, -84.5555')).toEqual({ lat: 42.7336, lon: -84.5555 });
    expect(parseCoords('42.7336 N 84.5555 W')).toEqual({ lat: 42.7336, lon: -84.5555 });
    expect(parseCoords('42.7336 -84.5555')).toEqual({ lat: 42.7336, lon: -84.5555 });
    expect(parseCoords('100 Main St')).toBeNull();
    expect(parseCoords('142, 10')).toBeNull();
  });

  it('builds a US-only lookup and reads its reply safely', () => {
    const u = new URL(geocodeUrl('  100 N Capitol Ave, Lansing, MI '));
    expect(u.hostname).toBe('nominatim.openstreetmap.org');
    expect(u.searchParams.get('countrycodes')).toBe('us');
    expect(u.searchParams.get('q')).toBe('100 N Capitol Ave, Lansing, MI');
    expect(
      parseGeocode([
        { lat: '42.7336', lon: '-84.5555', display_name: 'Michigan State Capitol' },
        { lat: 'x', lon: '1' },
        null,
      ]),
    ).toEqual([{ lat: 42.7336, lon: -84.5555, label: 'Michigan State Capitol' }]);
    expect(parseGeocode({ error: 'x' })).toEqual([]);
  });

  it('waits so lookups stay at most one a second', () => {
    expect(throttleWait(null, 5000)).toBe(0);
    expect(throttleWait(5000, 5300)).toBe(800);
    expect(throttleWait(5000, 7000)).toBe(0);
  });
});

const bd = (over: Partial<ReturnType<typeof makeBackdrop>> = {}) => ({
  ...makeBackdrop({
    kind: 'aerial',
    imageKey: 'p-test:1',
    widthPx: 400,
    heightPx: 400,
    mPerPx: 0.128,
    centre: [7.62, 18.29],
    credit: 'USDA NAIP imagery via USGS The National Map (public domain)',
  }),
  ...over,
});

describe('placing and calibrating', () => {
  it('maps picture pixels to the plan and back, turned or not', () => {
    for (const rotation of [0, 0.4, -1.2]) {
      const b = bd({ rotation });
      const q = pixelToPlan(b, [37, 311]);
      const back = planToPixel(b, q);
      expect(back[0]).toBeCloseTo(37, 6);
      expect(back[1]).toBeCloseTo(311, 6);
    }
    // north up: the picture's centre pixel sits on its offset, east is +x, south is +y
    const b = bd();
    expect(pixelToPlan(b, [200, 200])).toEqual([7.62, 18.29]);
    const east = pixelToPlan(b, [300, 200]);
    expect(east[0] - 7.62).toBeCloseTo(12.8, 6);
    // a quarter turn counter-clockwise: the picture's east now points north (up, -y)
    const q = pixelToPlan(bd({ rotation: Math.PI / 2 }), [300, 200]);
    expect(q[1] - 18.29).toBeCloseTo(-12.8, 6);
  });

  it('rescales from a line of known length, keeping the measured thing in place', () => {
    const b = bd();
    // a driveway drawn 2.5 m wide that is really 12 ft (3.6576 m)
    const c = calibrate(b, [10, 5], [12.5, 5], 12 * M_PER_FT)!;
    expect(c.mPerPx / b.mPerPx).toBeCloseTo(3.6576 / 2.5, 5);
    // the line's middle is a fixed point of the rescale
    const mid: [number, number] = [11.25, 5];
    const px = planToPixel(b, mid);
    const after = pixelToPlan({ ...b, ...c }, px);
    expect(after[0]).toBeCloseTo(11.25, 4);
    expect(after[1]).toBeCloseTo(5, 4);
    expect(calibrate(b, [1, 1], [1.01, 1], 3)).toBeNull();
    expect(calibrate(b, [1, 1], [4, 1], 0)).toBeNull();
  });
});

describe('backdrop commands', () => {
  const run = (p: Project, cmd: Command) => {
    const r = execute(p, cmd, ctx);
    expect(r.ok, r.ok ? '' : r.error).toBe(true);
    return r;
  };
  it('set, update and remove each have an exact inverse', () => {
    const p0 = newProject({ id: 'p-test', name: 'Capitol test' });
    const a = run(p0, { type: 'setBackdrop', backdrop: bd() });
    expect(a.project.site.backdrop?.mPerPx).toBe(0.128);
    expect(execute(a.project, a.inverse[0]!, ctx).project).toEqual(p0);

    const u = run(a.project, {
      type: 'updateBackdrop',
      set: { opacity: 0.5, mPerPx: 0.2, rotation: 0.1, offset: [1, 2], locked: true },
    });
    expect(u.project.site.backdrop).toMatchObject({ opacity: 0.5, mPerPx: 0.2, locked: true });
    expect(execute(u.project, u.inverse[0]!, ctx).project).toEqual(a.project);

    const swap = run(u.project, { type: 'setBackdrop', backdrop: bd({ kind: 'photo' }) });
    expect(execute(swap.project, swap.inverse[0]!, ctx).project).toEqual(u.project);

    const rm = run(u.project, { type: 'removeBackdrop' });
    expect(rm.project.site.backdrop).toBeUndefined();
    expect(execute(rm.project, rm.inverse[0]!, ctx).project).toEqual(u.project);
  });

  it('rejects bad values and updates with nothing under the plan', () => {
    const p0 = newProject();
    expect(execute(p0, { type: 'updateBackdrop', set: { opacity: 0.5 } }, ctx).ok).toBe(false);
    expect(execute(p0, { type: 'removeBackdrop' }, ctx).ok).toBe(false);
    const a = execute(p0, { type: 'setBackdrop', backdrop: bd() }, ctx).project;
    expect(execute(a, { type: 'updateBackdrop', set: { opacity: 2 } }, ctx).ok).toBe(false);
    expect(execute(a, { type: 'updateBackdrop', set: { mPerPx: 0 } }, ctx).ok).toBe(false);
    expect(execute(a, { type: 'updateBackdrop', set: {} }, ctx).ok).toBe(false);
    expect(execute(p0, { type: 'setBackdrop', backdrop: { ...bd(), widthPx: 0 } }, ctx).ok).toBe(
      false,
    );
  });
});

describe('privacy', () => {
  const withBd = (): Project => {
    const p = newProject({ id: 'p-test', name: 'Capitol test' });
    return execute(p, { type: 'setBackdrop', backdrop: bd() }, ctx).project;
  };
  it('the project itself never carries a location', () => {
    expect(JSON.stringify(withBd())).not.toMatch(/geo|lat|lon"|data:image/);
  });

  it('exports leave the picture out by default and carry it only when asked', () => {
    const p = withBd();
    const plain = projectForExport(p);
    expect(plain.site.backdrop).toBeUndefined();
    expect(JSON.stringify(plain)).not.toMatch(/backdrop|p-test:1/);
    const full = projectForExport(p, { image: 'data:image/png;base64,AAAA', geo: CAPITOL });
    expect(full.site.backdrop?.geo).toEqual(CAPITOL);
    expect(full.site.backdrop?.image).toBe('data:image/png;base64,AAAA');
    // the export is a valid project, and on the device the extras come off again
    expect(execute(full, { type: 'query', what: 'validate' }, ctx).ok).toBe(true);
    expect(projectForDevice(full)).toEqual(p);
  });

  it('the Ask AI copy never mentions the picture or where it is', () => {
    const p = projectForExport(withBd(), { image: 'data:image/png;base64,AAAA', geo: CAPITOL });
    const s = openSession(p, ctx);
    const data: AiData = { species, objectTypes: objects, styles, ctx };
    const brief = buildBrief('add a bed', p, s.report, data);
    expect(brief).not.toMatch(/42\.73|84\.55|data:image|backdrop|NAIP/);
  });
});

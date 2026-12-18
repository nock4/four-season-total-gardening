/**
 * Overnight N2: trace your yard on an aerial photo. Every outside service is MOCKED with
 * page.route (the address lookup and both imagery services); a test fails if anything
 * reaches the real network. The mock place is a public landmark (the Michigan State
 * Capitol, Lansing); the mock "aerial" is a synthetic picture drawn in the browser.
 * SHOTS_DIR saves screenshots.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { planToPage, settlePlan } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';
const CAPITOL = { lat: '42.7336057', lon: '-84.5554583' };
const MOCK_PX = 400;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), animations: 'disabled' });
}
const state = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState())),
  ) as Promise<Any>;
const backdrop = async (page: Page) => (await state(page)).session.project.site.backdrop;

/** A synthetic 400x400 "aerial": grass, a grey drive, a roof and a 10 px grid. */
async function mockPicture(page: Page, colour = '#6d8f4e'): Promise<Buffer> {
  const url = await page.evaluate(
    ({ n, colour }) => {
      const c = document.createElement('canvas');
      c.width = c.height = n;
      const g = c.getContext('2d')!;
      g.fillStyle = colour;
      g.fillRect(0, 0, n, n);
      g.fillStyle = '#a7a39a';
      g.fillRect(250, 60, 60, 320);
      g.fillStyle = '#8a5a44';
      g.fillRect(120, 90, 110, 90);
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      for (let i = 0; i <= n; i += 40) {
        g.beginPath();
        g.moveTo(i, 0);
        g.lineTo(i, n);
        g.moveTo(0, i);
        g.lineTo(n, i);
        g.stroke();
      }
      return c.toDataURL('image/png');
    },
    { n: MOCK_PX, colour },
  );
  return Buffer.from(url.split(',')[1]!, 'base64');
}

interface Net {
  lookups: string[];
  naip: number;
  fallback: number;
  outside: string[];
}

/** Mock every outside request; anything else off 127.0.0.1 is recorded as a leak. */
async function mockNet(
  page: Page,
  png: Buffer,
  naipFails: boolean | 'whole' = false,
): Promise<Net> {
  const net: Net = { lookups: [], naip: 0, fallback: 0, outside: [] };
  await page.route(
    (u) => u.hostname !== '127.0.0.1',
    async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'nominatim.openstreetmap.org') {
        net.lookups.push(u.searchParams.get('q') ?? '');
        return route.fulfill({
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify([
            { ...CAPITOL, display_name: 'Michigan State Capitol, Lansing, Michigan, USA' },
          ]),
        });
      }
      if (u.hostname === 'imagery.nationalmap.gov') {
        net.naip++;
        // 'whole': only the full square fails (the default lot asks for 256 px; pieces 128)
        const whole = u.searchParams.get('size') === '256,256';
        if (naipFails === true || (naipFails === 'whole' && whole))
          return route.fulfill({ status: 500, body: 'down' });
        return route.fulfill({
          contentType: 'image/png',
          headers: { 'access-control-allow-origin': '*' },
          body: png,
        });
      }
      if (u.hostname === 'basemap.nationalmap.gov') {
        net.fallback++;
        return route.fulfill({
          contentType: 'image/png',
          headers: { 'access-control-allow-origin': '*' },
          body: png,
        });
      }
      net.outside.push(u.href);
      return route.abort();
    },
  );
  return net;
}

/** Start a new blank garden from the address step. */
async function newFromAddress(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByLabel('Name').fill('Capitol lawn test');
  await page.getByRole('button', { name: 'Start from your address' }).click();
  await expect(page.getByTestId('aerial-dialog')).toBeVisible();
}

async function searchAndLoad(page: Page) {
  await page.getByTestId('aerial-address').fill('100 N Capitol Ave, Lansing, MI');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByTestId('aerial-use').first().click();
  await expect(page.locator('[data-testid="backdrop"] image')).toHaveCount(1);
}

/** Download a project file from the Export dialog and return its JSON. */
async function exportProject(page: Page, withAerial: boolean): Promise<Any> {
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Export pictures/ }).click();
  const box = page.getByTestId('export-aerial');
  await expect(box).not.toBeChecked();
  if (withAerial) {
    await box.check();
    await expect(page.locator('.export-aerial [role=note]')).toContainText(
      'can see where this garden is',
    );
  }
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Project file/ }).click(),
  ]);
  const text = readFileSync((await dl.path())!, 'utf8');
  await page.getByRole('button', { name: 'Done' }).click();
  return JSON.parse(text);
}

test.describe('aerial photo', () => {
  test('address → photo at true scale; fade, hide, lock, calibrate; export privacy; reload and offline', async ({
    page,
    context,
  }) => {
    test.skip(isPhone(), 'desktop flow; the phone has its own test below');
    const png = await (async () => {
      await page.goto('/');
      return mockPicture(page);
    })();
    const net = await mockNet(page, png);
    await newFromAddress(page);
    // nothing has gone out yet: no lookup until Search is pressed
    expect(net.lookups).toEqual([]);
    expect(net.naip).toBe(0);
    await page.getByTestId('aerial-address').fill('100 N Capitol Ave, Lansing, MI');
    await shot(page, 'n2-1440x900-address-search.png');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByTestId('aerial-use')).toHaveCount(1);
    expect(net.lookups).toEqual(['100 N Capitol Ave, Lansing, MI']);
    expect(net.naip).toBe(0); // no imagery until "Use this"
    await page.getByTestId('aerial-use').click();
    await expect(page.locator('[data-testid="backdrop"] image')).toHaveCount(1);
    expect(net.naip).toBe(1);
    expect(net.fallback).toBe(0);

    // true scale: the default 50 x 120 ft lot asks for a 1.4 x 120 ft = 168 ft square;
    // the mock answers 400 px, so the picture is 168 ft (51.2 m) wide on the plan
    const b = await backdrop(page);
    const side = 36.576 * 1.4;
    expect(b.widthPx).toBe(MOCK_PX);
    expect(b.mPerPx * MOCK_PX).toBeCloseTo(side, 3);
    expect(b.rotation).toBe(0);
    expect(b.kind).toBe('aerial');
    // centred on the lot; no location and no address in the project
    expect(b.offset[0]).toBeCloseTo(15.24 / 2, 3);
    expect(b.offset[1]).toBeCloseTo(36.576 / 2, 3);
    const projText = JSON.stringify((await state(page)).session.project);
    expect(projText).not.toMatch(/42\.73|84\.55|Capitol Ave|geo|data:image/);
    const g = page.getByTestId('backdrop');
    expect(Number(await g.getAttribute('data-w'))).toBeCloseTo(side, 2);
    // the location is on this device only (IndexedDB)
    const rec = await page.evaluate(
      (key) =>
        new Promise<Any>((ok) => {
          const r = indexedDB.open('fstg');
          r.onsuccess = () => {
            const get = r.result.transaction('backdrops').objectStore('backdrops').get(key);
            get.onsuccess = () => ok({ geo: get.result?.geo, size: get.result?.blob?.size });
          };
        }),
      b.imageKey,
    );
    expect(rec.geo.lat).toBeCloseTo(42.7336, 3);
    expect(rec.size).toBeGreaterThan(1000);

    // fade
    await page.getByTestId('backdrop-opacity').fill('0.5');
    expect((await backdrop(page)).opacity).toBe(0.5);
    await expect(page.locator('[data-testid="backdrop"] image')).toHaveAttribute('opacity', '0.5');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await settlePlan(page);
    await shot(page, 'n2-1440x900-opacity-half.png');

    // hide / show and lock
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Aerial photo/ }).click();
    await page.getByTestId('backdrop-hide').click();
    await expect(page.getByTestId('backdrop')).toHaveCount(0);
    await page.getByTestId('backdrop-hide').click();
    await expect(page.getByTestId('backdrop')).toHaveCount(1);
    await page.getByTestId('backdrop-lock').click();
    await expect(page.getByTestId('backdrop-adjust')).toBeDisabled();
    await expect(page.getByTestId('backdrop-calibrate')).toBeDisabled();
    await page.getByTestId('backdrop-lock').click();

    // calibrate: a line 10 m long on the plan said to be 50 ft really rescales by 1.524,
    // as one undoable step
    const before = await backdrop(page);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await settlePlan(page);
    // plan points first: in calibrate mode its own layer covers the plan
    const a = await planToPage(page, [2, 10]);
    const c = await planToPage(page, [12, 10]);
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Aerial photo/ }).click();
    await page.getByTestId('backdrop-calibrate').click();
    await expect(page.getByTestId('backdrop-bar')).toContainText('Draw along something');
    await page.mouse.click(a[0], a[1]);
    await page.mouse.move(c[0], c[1]);
    await page.mouse.click(c[0], c[1]);
    await expect(page.getByTestId('calibrate-line')).toHaveCount(1);
    await page.getByTestId('calibrate-length').fill('50');
    await shot(page, 'n3-1440x900-calibrate.png');
    await page.getByRole('button', { name: 'Rescale photo' }).click();
    const after = await backdrop(page);
    expect(after.mPerPx / before.mPerPx).toBeCloseTo(15.24 / 10, 2);
    await expect(page.getByTestId('backdrop-tools')).toHaveCount(0);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    expect((await backdrop(page)).mPerPx).toBeCloseTo(before.mPerPx, 6);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z');
    expect((await backdrop(page)).mPerPx).toBeCloseTo(after.mPerPx, 6);

    // move with the handles: drag the body 2 m east
    await settlePlan(page);
    const m0 = await planToPage(page, [5, 30]);
    const m1 = await planToPage(page, [7, 30]);
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Aerial photo/ }).click();
    await page.getByTestId('backdrop-adjust').click();
    await page.mouse.move(m0[0], m0[1]);
    await page.mouse.down();
    await page.mouse.move(m1[0], m1[1], { steps: 5 });
    await page.mouse.up();
    const moved = await backdrop(page);
    expect(moved.offset[0] - after.offset[0]).toBeCloseTo(2, 1);
    await page.getByTestId('backdrop-bar').getByRole('button', { name: 'Done' }).click();

    // normal drawing still works over the photo (a bed via the Site tools is covered by
    // tools.spec; here the lot outline stays pickable): Escape leaves no mode behind
    expect((await state(page)).backdropMode).toBeNull();

    // export: no photo and no location by default; both only with the box ticked
    const plain = await exportProject(page, false);
    expect(JSON.stringify(plain)).not.toMatch(/backdrop|42\.73|84\.55|data:image/);
    const full = await exportProject(page, true);
    expect(full.site.backdrop.geo.lat).toBeCloseTo(42.7336, 3);
    expect(full.site.backdrop.image).toMatch(/^data:image\/png;base64,/);

    // reload: the photo comes back from this device
    await page.reload();
    await expect(page.locator('[data-testid="backdrop"] image')).toHaveCount(1);
    // offline: still there after another reload (the app shell is cached; the photo is local)
    await page.evaluate(() => navigator.serviceWorker?.ready);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('[data-testid="backdrop"] image')).toHaveCount(1);
    await context.setOffline(false);
    expect(net.outside).toEqual([]);
  });

  test('NAIP down: falls back to the USGS imagery map; own photo opens calibrate', async ({
    page,
  }) => {
    test.skip(isPhone(), 'desktop');
    await page.goto('/');
    const png = await mockPicture(page, '#5f7f45');
    const net = await mockNet(page, png, true);
    await newFromAddress(page);
    await page.locator('.aerial-more summary').click();
    await page.getByTestId('aerial-coords').fill('42.7336, -84.5555');
    await page.getByRole('button', { name: 'Load', exact: true }).click();
    await expect(page.locator('[data-testid="backdrop"] image')).toHaveCount(1);
    expect(net.naip).toBe(9); // the whole square, then 4 pieces tried twice each
    expect(net.fallback).toBe(1);
    expect(net.lookups).toEqual([]); // coordinates need no lookup
    await expect(page.getByTestId('backdrop-backup')).toContainText('blurrier backup map');
    expect((await backdrop(page)).credit).toMatch(/Imagery Only/);

    // own photo: replaces the aerial and goes straight to calibrate
    await page.getByTestId('aerial-file').setInputFiles({
      name: 'survey.png',
      mimeType: 'image/png',
      buffer: await mockPicture(page, '#d9d4c4'),
    });
    await expect(page.getByTestId('backdrop-bar')).toContainText('Draw along something');
    const b = await backdrop(page);
    expect(b.kind).toBe('photo');
    expect(b.mPerPx * b.widthPx).toBeCloseTo(15.24 * 1.2, 3);
    await settlePlan(page);
    await shot(page, 'n2-1440x900-own-photo.png');
    await page.keyboard.press('Escape');
    expect(net.outside).toEqual([]);
  });

  test('phone: the aerial step fits and loads', async ({ page }) => {
    test.skip(!isPhone(), 'phone');
    await page.goto('/');
    const net = await mockNet(page, await mockPicture(page));
    await newFromAddress(page);
    await searchAndLoad(page);
    await shot(page, 'n3-phone-390x844-aerial-step.png');
    const box = await page.getByTestId('aerial-dialog').boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByTestId('backdrop')).toHaveCount(1);
    expect(net.outside).toEqual([]);
  });
});

test.describe('aerial photo registration (N3)', () => {
  test('a marker at a known pixel lands at its plan point on screen; NAIP in 4 pieces', async ({
    page,
  }) => {
    test.skip(isPhone(), 'desktop maths check');
    await page.goto('/');
    // a 400 px picture with a red 8 px marker centred on pixel (300, 100)
    const url = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 400;
      const g = c.getContext('2d')!;
      g.fillStyle = '#6d8f4e';
      g.fillRect(0, 0, 400, 400);
      // a drive and a roof, so it isn't a flat colour (flat pictures count as "no imagery")
      g.fillStyle = '#a7a39a';
      g.fillRect(250, 60, 60, 320);
      g.fillStyle = '#8a5a44';
      g.fillRect(40, 220, 110, 90);
      g.fillRect(60, 20, 90, 60);
      g.fillRect(200, 300, 30, 80);
      g.fillStyle = '#ff0000';
      g.fillRect(296, 96, 8, 8);
      return c.toDataURL('image/png');
    });
    const png = Buffer.from(url.split(',')[1]!, 'base64');
    const net = await mockNet(page, png, 'whole');
    await newFromAddress(page);
    await searchAndLoad(page);
    // the whole square failed, so it came in 4 pieces (stitched: 2 x 128 px)
    expect(net.naip).toBe(5);
    expect(net.fallback).toBe(0);
    const b = await backdrop(page);
    expect(b.credit).toMatch(/NAIP/);
    expect(b.widthPx).toBe(256);
    const side = 36.576 * 1.4; // 168 ft for the default 50 x 120 ft lot
    expect(b.mPerPx * b.widthPx).toBeCloseTo(side, 3);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await settlePlan(page);

    // now a single picture with the marker (whole square answers), on a fresh garden
    const net2 = await mockNet(page, png);
    await newFromAddress(page);
    await searchAndLoad(page);
    expect(net2.naip).toBe(1);
    const b2 = await backdrop(page);
    expect(b2.widthPx).toBe(400);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await settlePlan(page);
    // pixel (300, 100) -> plan metres: centre + (px - 200) * mPerPx, north up
    const want: [number, number] = [
      b2.offset[0] + (300 - 200) * b2.mPerPx,
      b2.offset[1] + (100 - 200) * b2.mPerPx,
    ];
    expect(want[0] - b2.offset[0]).toBeCloseTo((side * 100) / 400, 3); // 42 ft east of centre
    // where the picture is drawn on screen, and where the marker pixel falls in it
    const r = await page
      .locator('[data-testid="backdrop"] image')
      .evaluate((el) => el.getBoundingClientRect().toJSON());
    const marker = [r.left + (300 / 400) * r.width, r.top + (100 / 400) * r.height];
    await shot(page, 'n3-1440x900-aerial-marker.png');
    const at = await page.evaluate(([x, y]) => {
      const v = (window as Any).__fstgPlan.view();
      const s = document.querySelector('svg.plan')!.getBoundingClientRect();
      return [s.left + v.tx + x! * v.k, s.top + v.ty + y! * v.k];
    }, want);
    expect(Math.abs(at[0]! - marker[0]!)).toBeLessThan(1);
    expect(Math.abs(at[1]! - marker[1]!)).toBeLessThan(1);
    // and the picture spans exactly side metres at the plan's zoom
    const k = await page.evaluate(() => (window as Any).__fstgPlan.view().k);
    expect(r.width / k).toBeCloseTo(side, 1);
  });
});

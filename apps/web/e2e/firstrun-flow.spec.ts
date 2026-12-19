/**
 * First run: "Design my yard" from a cold load to the plan summary, counting every tap.
 * Every outside service is MOCKED with page.route (address lookup and both imagery
 * services); the mock place is a public landmark (Michigan State Capitol, Lansing) and the
 * mock "aerial" is a synthetic picture drawn in the browser. SHOTS_DIR saves screenshots.
 */
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { planToPage, settlePlan } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const SHOTS = process.env.SHOTS_DIR;
const CAPITOL = { lat: '42.7336057', lon: '-84.5554583' };

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // settled: the images on screen decoded (bounded, a lazy one may never start)
  await page.evaluate(() =>
    Promise.race([
      new Promise((ok) => setTimeout(ok, 8000)),
      Promise.all(
        [...document.images]
          .filter((i) => {
            const r = i.getBoundingClientRect();
            return r.height > 0 && r.top < innerHeight && r.bottom > 0;
          })
          .map((i) => i.decode().catch(() => null)),
      ),
    ]),
  );
  await page.screenshot({
    path: join(SHOTS, `${test.info().project.name}-${name}.png`),
    animations: 'disabled',
  });
}

/** FR_METRICS=<file> records the tap counts and timings. */
const metric = (line: string) => {
  if (process.env.FR_METRICS)
    appendFileSync(process.env.FR_METRICS, `${test.info().project.name} ${line}\n`);
};

/** A brand-new visitor: nothing in localStorage. Phones at 390 x 844 (an iPhone 14). */
test.use({ storageState: { cookies: [], origins: [] } });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 390, height: 844 });
});

async function mockPicture(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const n = 400;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d')!;
    g.fillStyle = '#6d8f4e';
    g.fillRect(0, 0, n, n);
    g.fillStyle = '#a7a39a';
    g.fillRect(250, 60, 60, 320);
    g.fillStyle = '#8a5a44';
    g.fillRect(120, 90, 110, 90);
    g.fillStyle = '#5b7a3e';
    for (let i = 0; i < 30; i++) g.fillRect((i * 97) % n, (i * 53) % n, 18, 18);
    return c.toDataURL('image/png');
  });
  return Buffer.from(url.split(',')[1]!, 'base64');
}

/** Mock the outside world; anything else off 127.0.0.1 is recorded as a leak. */
async function mockNet(page: Page, aerial: 'ok' | 'fail') {
  const net = { outside: [] as string[], lookups: 0 };
  let png: Buffer | null = null;
  await page.route(
    (u) => u.hostname !== '127.0.0.1',
    async (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === 'nominatim.openstreetmap.org') {
        net.lookups++;
        return route.fulfill({
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify([
            { ...CAPITOL, display_name: 'Michigan State Capitol, Lansing, Michigan, USA' },
          ]),
        });
      }
      if (u.hostname === 'imagery.nationalmap.gov' || u.hostname === 'basemap.nationalmap.gov') {
        if (aerial === 'fail') return route.fulfill({ status: 502, body: 'down' });
        png ??= await mockPicture(page);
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

/** Counts every tap/click (and typing the address as one step). */
function counter() {
  const c = { n: 0, log: [] as string[] };
  return {
    c,
    tap: async (l: Locator, why: string, pos?: { x: number; y: number }) => {
      c.n++;
      c.log.push(why);
      await l.click(pos ? { position: pos } : undefined);
    },
    type: async (l: Locator, text: string) => {
      c.n++;
      c.log.push('type address');
      await l.fill(text);
    },
  };
}

async function quiz(tap: ReturnType<typeof counter>['tap'], page: Page, shots = false) {
  await expect(
    page.getByRole('heading', { name: 'How much sun does that spot get?' }),
  ).toBeVisible();
  if (shots) await shot(page, 'quiz-1-sun');
  await tap(page.getByRole('radio', { name: /Full sun/ }), 'sun');
  await expect(page.getByRole('heading', { name: 'What’s the soil like?' })).toBeVisible();
  if (shots) await shot(page, 'quiz-2-soil');
  await tap(page.getByRole('radio', { name: /I don’t know/ }), 'soil');
  await expect(page.getByRole('heading', { name: 'Which look do you like?' })).toBeVisible();
  if (shots) await shot(page, 'quiz-3-style');
  await tap(page.getByRole('radio', { name: /Meadow/ }), 'style');
  await expect(page.getByRole('heading', { name: 'How much work do you want?' })).toBeVisible();
  if (shots) await shot(page, 'quiz-4-work');
  await tap(page.getByRole('radio', { name: /A little/ }), 'work');
}

const state = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState())),
  ) as Promise<Any>;

async function placeOnMap(tap: ReturnType<typeof counter>['tap'], page: Page) {
  const map = page.getByTestId('fr-map');
  await expect(map).toBeVisible();
  const box = (await map.boundingBox())!;
  await tap(map, 'tap a spot', { x: box.width * 0.35, y: box.height * 0.75 });
  await expect(page.getByTestId('fr-bed')).toBeVisible();
}

test('Design my yard: address -> photo -> one bed -> 4 questions -> summary in <= 10 taps', async ({
  page,
}) => {
  const net = await mockNet(page, 'ok');
  const t0 = Date.now();
  const { c, tap, type } = counter();
  await page.goto('/');
  // no welcome pop-up: one start screen with two big buttons
  await expect(page.getByRole('heading', { name: 'Four Seasons Total Gardening' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Pick a ready-made plan/ })).toBeVisible();
  // one row of small links; the rarer ways in sit behind "More options"
  const links = page.getByRole('navigation', { name: 'Other ways to start' });
  await expect(links).toHaveText(/Explore the demo yard.*How it works.*More options/);
  await expect(page.getByRole('button', { name: 'Open a file' })).toHaveCount(0);
  await expect(page.getByText('Free. No account, no ads.')).toBeVisible();
  await expect(page.getByText(/TreeGen/)).toHaveCount(0); // credits live on the About page
  await expect(page.getByRole('heading', { name: 'Gardens on this device' })).toHaveCount(0);
  await shot(page, '01-start');
  await tap(page.getByRole('button', { name: /Design my yard/ }), 'design my yard');
  await expect(page.getByRole('heading', { name: 'Where’s your yard?' })).toBeVisible();
  await type(page.getByLabel('Your address'), '100 N Capitol Ave, Lansing, MI');
  await shot(page, '02-address');
  await tap(page.getByRole('button', { name: 'Show my yard' }), 'show my yard');
  await expect(page.getByRole('heading', { name: /Tap where/ })).toBeVisible();
  await expect(page.locator('[data-testid="fr-map"] image')).toHaveCount(1);
  await shot(page, '03-photo');
  await placeOnMap(tap, page);
  await expect(page.getByTestId('fr-size')).toHaveText('10 × 15 ft · 150 sq ft');
  await shot(page, '04-photo-bed');
  await tap(page.getByTestId('fr-next'), 'next');
  await quiz(tap, page, true);
  await expect(page.getByTestId('summary')).toBeVisible();
  const secs = (Date.now() - t0) / 1000;
  await expect(page.getByTestId('summary-line')).toContainText(/^A sunny pollinator meadow bed/);
  await expect(page.locator('.sum-plants li')).toHaveCount(
    await page.locator('.sum-plants li').count(),
  );
  expect(await page.locator('.sum-plants li').count()).toBeGreaterThanOrEqual(3);
  await expect(page.getByTestId('summary-work')).toHaveText('Low');
  await expect(page.getByTestId('summary')).toContainText('First summer: water weekly');
  await expect(page.getByTestId('summary-saved')).toContainText('Saved on this');
  for (const n of ['Edit the plan', 'See it in 3D', 'Shopping list'])
    await expect(page.getByRole('button', { name: n })).toBeVisible();
  await shot(page, '05-summary');
  const st = await state(page);
  const p = st.session.project;
  expect(p.planting.beds).toHaveLength(1);
  expect(p.site.backdrop.kind).toBe('aerial');
  expect(JSON.stringify(p)).not.toMatch(/Capitol|42\.73|84\.55/); // address and spot never kept
  const t = st.session.report.totals;
  const count = Object.values(t.quantities as Record<string, number>).reduce((a, b) => a + b, 0);
  metric(
    `aerial taps=${c.n} secs=${secs.toFixed(1)} plants=${count} cost=$${Math.round(t.cost.low)}-${Math.round(t.cost.high)} log=${c.log.join('|')}`,
  );
  expect(c.n).toBeLessThanOrEqual(10);
  expect(secs).toBeLessThan(120);
  expect(net.outside).toEqual([]);
  // one undoable step made all of it
  expect(st.session.past).toHaveLength(1);
});

test('photo fails -> lot drawing path also reaches the summary in <= 10 taps', async ({ page }) => {
  const net = await mockNet(page, 'fail');
  const t0 = Date.now();
  const { c, tap, type } = counter();
  await page.goto('/');
  await tap(page.getByRole('button', { name: /Design my yard/ }), 'design my yard');
  await type(page.getByLabel('Your address'), '100 N Capitol Ave, Lansing, MI');
  await tap(page.getByRole('button', { name: 'Show my yard' }), 'show my yard');
  await expect(page.getByRole('heading', { name: 'Which lot is closest to yours?' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(/aerial photo didn’t load/)).toBeVisible();
  await shot(page, '06-lot-drawings');
  await tap(page.getByTestId('fr-lot-medium'), 'medium lot');
  // a tap on the house moves the bed off it
  const map = page.getByTestId('fr-map');
  const box = (await map.boundingBox())!;
  await tap(map, 'tap the house', { x: box.width * 0.5, y: box.height * 0.6 });
  await expect(page.getByTestId('fr-bed')).toBeVisible();
  await shot(page, '07-drawing-bed');
  await tap(page.getByTestId('fr-next'), 'next');
  await quiz(tap, page);
  await expect(page.getByTestId('summary')).toBeVisible();
  const secs = (Date.now() - t0) / 1000;
  const p = (await state(page)).session.project;
  expect(p.site.house).toBeTruthy();
  expect(p.site.backdrop).toBeUndefined();
  metric(`drawing taps=${c.n} secs=${secs.toFixed(1)} log=${c.log.join('|')}`);
  expect(c.n).toBeLessThanOrEqual(10);
  expect(secs).toBeLessThan(120);
  expect(net.outside).toEqual([]);
});

test('bed corners drag to resize; Back returns through the steps', async ({ page }) => {
  await mockNet(page, 'ok');
  await page.goto('/');
  await page.getByRole('button', { name: /Design my yard/ }).click();
  await page.getByRole('button', { name: 'Pick a lot size instead' }).click();
  await page.getByTestId('fr-lot-large').click();
  const map = page.getByTestId('fr-map');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.3, y: box.height * 0.88 } });
  const corner = page.getByTestId('fr-corner-se').locator('.hit');
  const cb = (await corner.boundingBox())!;
  expect(cb.width).toBeGreaterThanOrEqual(44); // phone-sized touch target
  const area = async () =>
    Number((await page.getByTestId('fr-size').innerText()).match(/(\d+) sq ft/)![1]);
  expect(await area()).toBe(150);
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2 + 25, cb.y + cb.height / 2 + 6, { steps: 4 });
  await page.mouse.up();
  expect(await area()).toBeGreaterThan(150);
  // a tap elsewhere re-places the bed; Undo move puts it back
  const before = await page.getByTestId('fr-bed').boundingBox();
  await map.click({ position: { x: box.width * 0.75, y: box.height * 0.1 } });
  expect((await page.getByTestId('fr-bed').boundingBox())!.y).toBeLessThan(before!.y);
  await page.getByTestId('fr-undo').click();
  await expect(page.getByTestId('fr-undo')).toHaveCount(0);
  expect((await page.getByTestId('fr-bed').boundingBox())!.y).toBeCloseTo(before!.y, 0);
  await page.getByTestId('fr-next').click();
  await page.getByRole('radio', { name: /Part sun/ }).click();
  await expect(page.getByRole('heading', { name: 'What’s the soil like?' })).toBeVisible();
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(page.getByRole('radio', { name: /Part sun/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(page.getByTestId('fr-bed')).toBeVisible();
});

test('summary buttons, Save a copy, and a returning visitor sees their gardens first', async ({
  page,
}) => {
  // FR_METRICS runs also time 3D on a phone with a slowed CPU
  const phone3d = !!process.env.FR_METRICS && test.info().project.name === 'phone';
  await mockNet(page, 'ok');
  await page.goto('/');
  await page.getByRole('button', { name: /Design my yard/ }).click();
  await page.getByRole('button', { name: 'Pick a lot size instead' }).click();
  await page.getByTestId('fr-lot-small').click();
  const map = page.getByTestId('fr-map');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.5, y: box.height * 0.15 } });
  await page.getByTestId('fr-next').click();
  await page.getByRole('radio', { name: /Shade/ }).click();
  await page.getByRole('radio', { name: /Heavy clay/ }).click();
  await expect(page.getByRole('radio', { name: /Rain garden/ })).toBeVisible();
  await expect(page.locator('.fr-style').first()).toContainText('Woodland'); // shade: woodland first
  await page.getByRole('radio', { name: /Woodland/ }).click();
  await page.getByRole('radio', { name: /Some/ }).click();
  await expect(page.getByTestId('summary-line')).toContainText('A shady woodland bed');
  // Save a copy downloads the garden file
  const dl = page.waitForEvent('download');
  await page.getByTestId('save-copy').click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^my-garden-\d{4}-\d\d-\d\d\.fstg\.json$/);
  const json = JSON.parse(readFileSync((await file.path())!, 'utf8'));
  expect(json.planting.beds).toHaveLength(1);
  await expect(page.getByTestId('save-copy-done')).toContainText(file.suggestedFilename());
  await page.getByTestId('save-copy-done').scrollIntoViewIfNeeded();
  await shot(page, '08-save-copy');
  // Shopping list -> the plant list sheet; back -> the plan
  await page.getByRole('button', { name: 'Shopping list' }).click();
  await expect(page.getByRole('heading', { name: 'Plant list' }).first()).toBeVisible();
  await page
    .getByRole('button', { name: /Back to the plan/ })
    .first()
    .click();
  await expect(page.getByTestId('save-status')).toBeVisible();
  // See it in 3D, via the menu's Plan summary
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: 'Plan summary' }).click();
  // how long 3D takes to be ready (phone: with the CPU slowed 4x, like a mid-range phone)
  const cdp = phone3d ? await page.context().newCDPSession(page) : null;
  await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const t3 = Date.now();
  await page.getByRole('button', { name: 'See it in 3D' }).click();
  expect((await state(page)).view).toBe('3d');
  await page.waitForFunction(() => (window as Any).__fstg3d?.ready?.(), null, {
    timeout: 120_000,
  });
  metric(`3d-ready secs=${((Date.now() - t3) / 1000).toFixed(1)}${cdp ? ' cpu=4x' : ''}`);
  await cdp?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  // a returning visitor sees the list first, then the two ways in
  await page.goto('/');
  await page.reload();
  const list = page.getByRole('heading', { name: 'Gardens on this device' });
  await expect(list).toBeVisible();
  const yListY = (await list.boundingBox())!.y;
  const btnY = (await page.getByRole('button', { name: /Design my yard/ }).boundingBox())!.y;
  expect(yListY).toBeLessThan(btnY);
  await expect(page.getByRole('button', { name: 'My garden', exact: true })).toBeVisible();
});

test('Edit the plan: the calmer editor, its 3-step tour, and Show all tools', async ({ page }) => {
  const phone = test.info().project.name === 'phone';
  await mockNet(page, 'ok');
  await page.goto('/');
  await page.getByRole('button', { name: /Design my yard/ }).click();
  await page.getByRole('button', { name: 'Pick a lot size instead' }).click();
  await page.getByTestId('fr-lot-medium').click();
  const map = page.getByTestId('fr-map');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width * 0.5, y: box.height * 0.15 } });
  await page.getByTestId('fr-next').click();
  for (const n of [/Full sun/, /Ordinary/, /No preference/, /Some/])
    await page.getByRole('radio', { name: n }).click();
  // no preference: the best fit for a sunny spot (the meadow)
  await expect(page.getByTestId('summary-line')).toContainText('pollinator meadow');
  await page.getByRole('button', { name: 'Edit the plan' }).click();
  await expect(page.getByTestId('save-status')).toHaveText(
    phone ? 'Saved on this phone' : 'Saved on this computer',
  );
  const tour = page.getByTestId('tour');
  await expect(tour).toContainText('1 of 3');
  await expect(tour).toContainText(phone ? 'Tap a plant' : 'Click a plant');
  await settlePlan(page);
  await shot(page, '09-editor-tour');
  if (phone) {
    // no Site/Plant switch; four plain tools; checks read as tips
    // step 1 points at one plant: its number pulses; Undo has a word on it
    await expect(page.locator('.lblg.lbl-first .spot-ring')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toContainText('Undo');
    await expect(page.getByRole('radiogroup', { name: 'Mode' })).toBeHidden();
    await expect(page.locator('.toolbar .tool')).toHaveCount(4);
    await expect(page.locator('.toolbar')).toContainText('Plant patch');
    await expect(page.locator('.toolbar')).not.toContainText(/Matrix|Scatter|Ground cover/);
    await expect(page.getByRole('tab', { name: /Tips/ })).toBeVisible();
  } else {
    await expect(page.locator('.desk-bar [data-tool="matrix"]')).toHaveCount(0);
    await expect(page.locator('.desk-bar .site-btn')).toBeHidden();
    await expect(page.getByRole('button', { name: 'More tools' })).toBeVisible();
    await expect(page.locator('.checks-badge')).toContainText('Tips');
  }
  // step 1: tap a plant in the bed -> step 2
  const p = (await state(page)).session.project;
  const d = p.planting.drifts[0] ?? p.planting.matrix[0];
  const xs = d.polygon.map((v: number[]) => v[0]);
  const ys = d.polygon.map((v: number[]) => v[1]);
  const at = await planToPage(page, [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ]);
  await page.mouse.click(at[0], at[1]);
  await expect(tour).toContainText('2 of 3');
  await page.getByRole('button', { name: 'Skip this step' }).click();
  await expect(tour).toContainText('3 of 3');
  await page.getByRole('button', { name: 'End tour' }).click();
  await expect(tour).toHaveCount(0);
  // Show all tools brings the rest back (and stays off after a reload)
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitemcheckbox', { name: /Show all tools/ }).click();
  if (phone) await expect(page.getByRole('radiogroup', { name: 'Mode' })).toBeVisible();
  else await expect(page.locator('.desk-bar [data-tool="matrix"]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId('save-status')).toBeVisible();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('fstg.beginner'))).toBe('0');
});

/**
 * Desktop shell (UX-1) at 1440x900 and 1280x800: the page never scrolls, the canvas owns
 * the wheel, Space/Hand pan, Shift+1 fits clear of the panels and toolbar, panels resize,
 * collapse and are remembered, every tool is reachable by click and key, Esc returns to
 * Select, and the Site/Plant switch is gone. A phone check proves the phone layout kept
 * its switch and strip. SHOTS_DIR saves screenshots.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { settlePlan } from './plan';

type Vec2 = [number, number];
interface View {
  tx: number;
  ty: number;
  k: number;
}
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}
const view = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { __fstgPlan: { view: () => View } }).__fstgPlan.view(),
  );
const toPage = (page: Page, w: Vec2) =>
  page.evaluate(
    (w) =>
      (window as unknown as { __fstgPlan: { toPage: (w: Vec2) => Vec2 } }).__fstgPlan.toPage(w),
    w,
  );
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const state = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(
      JSON.stringify(
        (window as unknown as { __fstgApp: { getState: () => unknown } }).__fstgApp.getState(),
      ),
    ),
  ) as Promise<Any>;
const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;
const noPageScroll = (page: Page) =>
  page.evaluate(() => document.scrollingElement!.scrollHeight <= innerHeight && scrollY === 0);

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await settlePlan(page);
}

/** The lot's corners on screen. */
async function lotBox(page: Page) {
  const lot = (await state(page)).session.project.site.lot as Vec2[];
  const pts = await Promise.all(lot.map((q) => toPage(page, q)));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

for (const vp of [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
]) {
  test.describe(`desktop ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp });
    test.beforeEach(() => test.skip(isPhone(), 'desktop shell only'));
    const tag = `${vp.width}x${vp.height}`;

    test('locked shell: no page scroll, panels resize, collapse and are remembered', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      expect(await noPageScroll(page)).toBe(true);
      // the Site/Plant mode switch is gone on desktop; the tools decide
      await expect(page.getByRole('radiogroup', { name: 'Mode' })).toHaveCount(0);
      await expect(page.getByRole('toolbar', { name: 'Tools' })).toBeVisible();
      // the plant key moved off the plan into the Layers panel
      await expect(page.locator('.plankey')).toHaveCount(0);
      await expect(page.getByRole('list', { name: 'Plants in this garden' })).toBeVisible();
      // Inspector tabs that fit, nothing truncated: Garden (the selection, or the summary when
      // nothing is selected), the plant library and Ask AI
      const tabs = page.getByRole('tab');
      await expect(tabs).toHaveText(['Garden', 'Plants', 'Ask AI']);
      for (const t of await tabs.all())
        expect(await t.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      // scrolling over a panel scrolls the panel, never the page
      const side = await box(page, '.side');
      await page.mouse.move(side.x + side.width / 2, side.y + side.height / 2);
      await page.mouse.wheel(0, 800);
      await expect
        .poll(() => page.locator('.side .panel-body').evaluate((e) => e.scrollTop))
        .toBeGreaterThan(0);
      expect(await noPageScroll(page)).toBe(true);
      await shot(page, `desktop-${tag}-demo-yard.png`);

      // the plan sits between the panels
      const plan = await box(page, 'svg.plan');
      const layers = await box(page, '.layers');
      expect(plan.x).toBeGreaterThanOrEqual(layers.x + layers.width - 1);
      expect(plan.x + plan.width).toBeLessThanOrEqual(side.x + 1);

      // drag the Inspector's edge 80px left: it widens, and the width survives a reload
      const r = await box(page, '.resizer-r');
      await page.mouse.move(r.x + r.width / 2, r.y + 200);
      await page.mouse.down();
      await page.mouse.move(r.x + r.width / 2 - 40, r.y + 200, { steps: 3 });
      await page.mouse.move(r.x + r.width / 2 - 80, r.y + 200, { steps: 3 });
      await page.mouse.up();
      const wide = (await box(page, '.side')).width;
      expect(wide).toBeGreaterThan(side.width + 70);
      await page.reload();
      await expect(page.locator('svg.plan')).toBeVisible();
      expect(Math.abs((await box(page, '.side')).width - wide)).toBeLessThan(2);

      // Cmd/Ctrl+\ hides both panels (the plan takes the window), and again shows them
      await page
        .locator('svg.plan')
        .click({ position: { x: 5, y: 5 } })
        .catch(() => undefined);
      await page.keyboard.press('ControlOrMeta+Backslash');
      await expect(page.locator('.layers')).toHaveCount(0);
      await expect(page.locator('.side')).toBeHidden();
      await settlePlan(page);
      expect((await box(page, 'svg.plan')).width).toBeGreaterThan(vp.width - 2);
      expect(await noPageScroll(page)).toBe(true);
      await shot(page, `desktop-${tag}-panels-collapsed.png`);
      await page.reload();
      await expect(page.locator('svg.plan')).toBeVisible();
      await expect(page.locator('.side')).toBeHidden();
      await page.keyboard.press('ControlOrMeta+Backslash');
      await expect(page.locator('.layers')).toBeVisible();
      await expect(page.locator('.side')).toBeVisible();
      // a top bar toggle collapses one panel on its own
      await page.getByRole('button', { name: 'Hide the layers panel' }).first().click();
      await expect(page.locator('.layers')).toHaveCount(0);
      await page.getByRole('button', { name: 'Show the layers panel' }).click();
      await expect(page.locator('.layers')).toBeVisible();
      expect(errors).toEqual([]);
    });

    test('navigation: wheel zoom at the cursor, trackpad and Space pan, fits clear of the chrome', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      const plan = await box(page, 'svg.plan');
      const at = { x: plan.x + plan.width * 0.4, y: plan.y + plan.height * 0.45 };
      const world = (v: View): Vec2 => [(at.x - plan.x - v.tx) / v.k, (at.y - plan.y - v.ty) / v.k];

      // a mouse wheel notch zooms in around the cursor
      await page.mouse.move(at.x, at.y);
      const v0 = await view(page);
      await page.mouse.wheel(0, -300);
      await expect.poll(async () => (await view(page)).k).toBeGreaterThan(v0.k * 1.2);
      const v1 = await view(page);
      expect(world(v1)[0]).toBeCloseTo(world(v0)[0], 1);
      expect(world(v1)[1]).toBeCloseTo(world(v0)[1], 1);
      expect(await noPageScroll(page)).toBe(true);

      // a trackpad's small two-finger deltas pan instead
      await page.mouse.wheel(14, 9.5);
      await expect.poll(async () => (await view(page)).tx).toBeCloseTo(v1.tx - 14, 0);
      const v2 = await view(page);
      expect(v2.k).toBeCloseTo(v1.k, 6);

      // Space held + drag pans and changes nothing in the garden
      const past = (await state(page)).session.past.length;
      await page.keyboard.down('Space');
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 60, at.y + 30, { steps: 4 });
      await page.mouse.move(at.x + 100, at.y + 50, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.up('Space');
      const v3 = await view(page);
      expect(v3.tx - v2.tx).toBeCloseTo(100, 0);
      expect(v3.ty - v2.ty).toBeCloseTo(50, 0);
      const s3 = await state(page);
      expect(s3.session.past.length).toBe(past);
      expect(s3.selected).toBeNull();

      // the Hand tool (H) pans too
      await page.keyboard.press('h');
      expect((await state(page)).tool).toBe('hand');
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x - 70, at.y - 20, { steps: 5 });
      await page.mouse.up();
      expect((await view(page)).tx - v3.tx).toBeCloseTo(-70, 0);
      await page.keyboard.press('Escape');
      expect((await state(page)).tool).toBe('select');

      // zoom limits 10-800%, shown in the zoom control
      await page.mouse.move(at.x, at.y);
      for (let i = 0; i < 14; i++) await page.mouse.wheel(0, -600);
      await expect(page.getByTestId('zoom-pct')).toHaveText('800%');
      for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 600);
      await expect(page.getByTestId('zoom-pct')).toHaveText('10%');
      await page.getByRole('button', { name: /Reset to 100%/ }).click();
      await expect(page.getByTestId('zoom-pct')).toHaveText('100%');
      await page.getByRole('button', { name: 'Zoom in' }).click();
      await expect(page.getByTestId('zoom-pct')).toHaveText('125%');

      // Shift+1 fits the whole garden between the panels, above the toolbar
      await page.keyboard.press('Shift+Digit1');
      await settlePlan(page);
      const lot = await lotBox(page);
      const p2 = await box(page, 'svg.plan');
      const bar = await box(page, '.desk-bar');
      const nav = await box(page, '.navctl');
      expect(lot.x0).toBeGreaterThanOrEqual(p2.x);
      expect(lot.x1).toBeLessThanOrEqual(p2.x + p2.width);
      expect(lot.y0).toBeGreaterThanOrEqual(p2.y);
      expect(lot.y1).toBeLessThanOrEqual(bar.y);
      expect(lot.x1).toBeLessThanOrEqual(nav.x);
      // and it fills the clear area in one direction
      expect(Math.max((lot.x1 - lot.x0) / p2.width, (lot.y1 - lot.y0) / p2.height)).toBeGreaterThan(
        0.6,
      );

      // Shift+2 zooms to the selection
      await page.locator('svg.plan [data-id="front-bed"]').focus();
      await page.keyboard.press('Enter');
      expect((await state(page)).selected).toBe('front-bed');
      const before = await box(page, 'svg.plan [data-id="front-bed"]');
      await page.keyboard.press('Shift+Digit2');
      await settlePlan(page);
      const after = await box(page, 'svg.plan [data-id="front-bed"]');
      expect(after.width).toBeGreaterThan(before.width * 1.1);
      const cx = after.x + after.width / 2;
      expect(Math.abs(cx - (p2.x + (p2.width - 32) / 2 + 0))).toBeLessThan(60);
      expect(after.y + after.height).toBeLessThanOrEqual(bar.y);

      // the minimap can be turned on and off
      await page.getByRole('button', { name: 'Show minimap' }).click();
      await expect(page.getByTestId('minimap')).toBeVisible();
      await page.getByRole('button', { name: 'Show minimap' }).click();
      await expect(page.getByTestId('minimap')).toHaveCount(0);
      expect(await noPageScroll(page)).toBe(true);
      expect(errors).toEqual([]);
    });

    test('every tool by click and key; Site fly-out; Esc returns to Select', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const tool = async () => (await state(page)).tool as string;
      const keys: [string, string][] = [
        ['hand', 'h'],
        ['bed', 'b'],
        ['drift', 'd'],
        ['matrix', 'm'],
        ['scatter', 's'],
        ['plant', 'p'],
        ['object', 't'],
        ['select', 'v'],
      ];
      for (const [t, k] of keys) {
        await page.locator('svg.plan').hover({ position: { x: 20, y: 200 } });
        await page.keyboard.press(k);
        expect(await tool()).toBe(t);
        await page.keyboard.press('Escape');
        expect(await tool()).toBe('select');
        const b = page.locator(`.desk-bar [data-tool="${t}"]`);
        await expect(b).toHaveAttribute('data-key', k.toUpperCase());
        await b.click();
        expect(await tool()).toBe(t);
        await expect(b).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Escape');
        expect(await tool()).toBe('select');
      }
      // tooltips show the name and the shortcut
      await page.locator('.desk-bar [data-tool="bed"]').hover();
      await expect
        .poll(() =>
          page
            .locator('.desk-bar [data-tool="bed"]')
            .evaluate((e) => getComputedStyle(e, '::after').opacity),
        )
        .toBe('1');
      expect(
        await page
          .locator('.desk-bar [data-tool="bed"]')
          .evaluate((e) => getComputedStyle(e, '::after').content),
      ).toContain('Bed');
      await page.waitForTimeout(200);
      await shot(page, `desktop-${tag}-tooltip.png`);

      // the Site fly-out holds the site tools and the condition painters
      const site = [
        'lot',
        'house',
        'door',
        'window',
        'hardscape',
        'tree',
        'wire',
        'sun',
        'soil',
        'moisture',
      ];
      await page.locator('.site-btn').click();
      await expect(page.getByRole('menu', { name: 'Site tools' })).toBeVisible();
      await expect(page.locator('.site-menu [data-tool]')).toHaveCount(site.length);
      await page.waitForTimeout(300); // let the menu finish fading in
      await shot(page, `desktop-${tag}-site-flyout.png`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu', { name: 'Site tools' })).toHaveCount(0);
      for (const t of site) {
        await page.locator('.site-btn').click();
        await page.locator(`.site-menu [data-tool="${t}"]`).click();
        expect(await tool()).toBe(t);
        await expect(page.locator('.site-btn')).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('Escape');
        expect(await tool()).toBe('select');
      }

      // arming a plant shows the chip by the toolbar; ✕ disarms it
      await page.getByRole('tab', { name: 'Plants' }).click();
      await page.getByLabel('Search plants').fill('fox sedge');
      await page.getByRole('button', { name: 'Use Fox sedge' }).click();
      await expect(page.getByTestId('plant-chip')).toContainText('Planting: Fox sedge');
      expect(await tool()).toBe('drift');
      await page.getByRole('button', { name: 'Stop planting' }).click();
      await expect(page.getByTestId('plant-chip')).toHaveCount(0);
      expect(await tool()).toBe('select');

      // ✨ Ask opens Ask AI in the Inspector; the Checks badge opens Checks
      await page.getByRole('button', { name: 'Hide the inspector' }).click();
      await expect(page.locator('.side')).toBeHidden();
      await page.getByRole('button', { name: 'Ask AI' }).click();
      await expect(page.locator('.side')).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Ask AI' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await page.locator('.checks-badge').click();
      await expect(page.locator('.side .pane-title')).toHaveText('Checks');
      expect(await noPageScroll(page)).toBe(true);
      expect(errors).toEqual([]);
    });

    test('a starter plan opens framed between the panels', async ({ page }) => {
      const errors = watch(page);
      await page.goto('/');
      await page.getByRole('button', { name: /Pick a ready-made plan/ }).click();
      await page.locator('[data-starter="sunny-front-border"]').click();
      await page.getByRole('button', { name: 'Open this plan' }).click();
      await expect(page.locator('svg.plan')).toBeVisible();
      await settlePlan(page);
      const p = await box(page, 'svg.plan');
      const bar = await box(page, '.desk-bar');
      const beds = page.locator('svg.plan .bed');
      expect(await beds.count()).toBeGreaterThan(0);
      for (const b of await beds.all()) {
        const r = (await b.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(p.x - 1);
        expect(r.x + r.width).toBeLessThanOrEqual(p.x + p.width + 1);
        expect(r.y + r.height).toBeLessThanOrEqual(bar.y + 1);
      }
      expect(await noPageScroll(page)).toBe(true);
      await shot(page, `desktop-${tag}-sunny-border.png`);
      expect(errors).toEqual([]);
    });
  });
}

test('phone keeps its layout: Site/Plant switch and the tool strip', async ({ page }) => {
  test.skip(!isPhone(), 'phone only');
  await openDemo(page);
  await expect(page.getByRole('radiogroup', { name: 'Mode' })).toBeVisible();
  await expect(page.locator('nav.toolbar')).toBeVisible();
  await expect(page.locator('.desk-bar')).toHaveCount(0);
  await expect(page.locator('.layers')).toHaveCount(0);
  expect(await noPageScroll(page)).toBe(true);
  await shot(page, 'phone-390x844-demo-yard.png');
});

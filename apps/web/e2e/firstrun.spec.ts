/**
 * Launch polish (1E): the first-run welcome, the How-to and About sheets, empty states,
 * and offline use (service worker caches the app and the Michigan plant data).
 */
import { expect, test, type Page } from '@playwright/test';
import { setMode } from './plan';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const isPhone = () => test.info().project.name === 'phone';

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}
function watch(page: Page) {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !/^(data|blob):/.test(r.url()))
      outside.push(r.url());
  });
  return { errors, outside };
}

test.describe('first visit', () => {
  // a brand-new visitor: nothing in localStorage
  test.use({ storageState: { cookies: [], origins: [] } });

  test('no welcome pop-up: the start screen -> explore the demo yard', async ({ page }) => {
    const w = watch(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Four Seasons Total Gardening' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Design my yard/ })).toBeVisible();
    await shot(page, 'start');
    await page.getByRole('button', { name: 'Explore the demo yard' }).click();
    await expect(page.getByRole('heading', { name: 'Demo yard' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/synthetic|\btest\b/i);
    // look-alike cautions show in the plant list, not only on the card
    await setMode(page, 'Plant', isPhone());
    await page.getByRole('tab', { name: /Plants/ }).click();
    await page.getByLabel('Search plants').fill('virginia creeper');
    await expect(page.getByTestId('lookalike').first()).toContainText('poison ivy');
    if (test.info().project.name === 'phone')
      await page.getByRole('button', { name: 'Hide panel' }).click();
    await page.getByRole('button', { name: 'Back to start' }).click();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Four Seasons Total Gardening' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(w.errors).toEqual([]);
    expect(w.outside).toEqual([]);
  });

  test('Advanced setup still opens the measured questions', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /More options/ }).click();
    await page.getByRole('button', { name: 'Advanced setup' }).click();
    await expect(page.getByLabel('Name')).toBeVisible();
  });
});

test('How to, About and credits, empty states', async ({ page }) => {
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'About and credits' }).click();
  const about = page.getByRole('dialog', { name: 'About' });
  await expect(about).toContainText('TreeGen');
  await expect(about).toContainText('SamG-Coder');
  await expect(about).toContainText('WeedsJS');
  await expect(about).toContainText('Max Liebscher');
  await expect(about).toContainText('USDA PLANTS');
  await expect(about).toContainText('public domain');
  await expect(about).toContainText('CC BY 4.0');
  await expect(about).toContainText('no tracking');
  await expect(about).toContainText('marked “estimate” are still being checked');
  await expect(about.getByRole('link', { name: 'Source code on GitHub' })).toHaveAttribute(
    'href',
    /github\.com\/nock4\/four-seasons-total-gardening/,
  );
  await shot(page, 'about-credits');
  await page.keyboard.press('Escape');
  await expect(about).toHaveCount(0);

  await page.getByRole('button', { name: 'How it works' }).click();
  await expect(page.getByRole('dialog', { name: 'How to use it' })).toContainText('Draw your yard');
  await shot(page, 'how-to');
  await page.getByRole('button', { name: 'Got it' }).click();

  // a new, unnamed garden: title falls back to "My garden"; the plan and Totals say what next
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByRole('button', { name: 'Create garden' }).click();
  await expect(page.getByRole('heading', { name: 'My garden' })).toBeVisible();
  await expect(page.getByTestId('plan-empty')).toContainText('Nothing planted yet');
  // desktop: the totals are the Inspector's Garden view
  await page.getByRole('tab', { name: isPhone() ? /Totals/ : /Garden/ }).click();
  await expect(page.getByTestId('totals-empty')).toContainText('No plants yet');
  await shot(page, 'empty-garden');
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: 'About, credits and privacy' }).click();
  await expect(page.getByRole('dialog', { name: 'About' })).toBeVisible();
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('works offline once loaded: app, plant data and the demo yard', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  // wait for the service worker to install, cache everything and take control
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((done) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => done(), { once: true }),
      );
    return reg.active?.state;
  });
  const manifest = await page.evaluate(async () => {
    const r = await fetch('./manifest.webmanifest');
    return (await r.json()) as { name: string; icons: unknown[]; display: string };
  });
  expect(manifest.name).toBe('Four Seasons Total Gardening');
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Four Seasons Total Gardening' })).toBeVisible();
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.getByRole('heading', { name: 'Demo yard' })).toBeVisible();
  // the Michigan plant list (bundled region pack) is there
  await page.goto('/');
  await page.getByRole('button', { name: 'Demo yard (invented)', exact: true }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await setMode(page, 'Plant', isPhone());
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  await expect(page.locator('.palette')).toContainText('Wild bergamot');
  if (test.info().project.name === 'phone')
    await page.getByRole('button', { name: 'Hide panel' }).click();
  // 3D plants come from the cache too
  await page.getByRole('radio', { name: '3D' }).click();
  await page.waitForFunction(
    () => (window as unknown as { __fstg3d?: { ready(): boolean } }).__fstg3d?.ready(),
    null,
    { timeout: 90_000 },
  );
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 60_000 });
  await page.evaluate(() => {
    const b = document.createElement('div');
    b.textContent = 'OFFLINE (network off in the browser)';
    b.setAttribute(
      'style',
      'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:99;background:#a63a2a;color:#fff;padding:4px 10px;border-radius:8px;font:600 13px system-ui',
    );
    document.body.appendChild(b);
  });
  await shot(page, 'offline-proof');
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await context.setOffline(false);
});

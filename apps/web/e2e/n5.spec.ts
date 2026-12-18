/**
 * Overnight N5, desktop 1440x900 and phone 390x844: the sun and shade study. Shadows move
 * with the month and time sliders, every bed shows its hours of direct sun, nothing is
 * applied until "Use this" (one undo step), the heat map, Cmd+K, and the phone panel.
 * SHOTS_DIR saves screenshots.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { settlePlan } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, name), animations: 'disabled' });
}
const project = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState().session.project)),
  ) as Promise<Any>;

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

/** The shadow layer's size on screen (bounding box of the full-shade path). */
const shadowBox = (page: Page) =>
  page.getByTestId('sun-layer').evaluate((el) => {
    const b = (el as SVGGElement).getBBox();
    const d = el.querySelector('[data-testid="sun-shadow"]')?.getAttribute('data-d') ?? '';
    return { d, w: b.width, h: b.height, x: b.x, y: b.y };
  });

test.describe('N5 sun and shade study', () => {
  test('desktop: sliders move the shadows, beds show sun hours, Use this applies once and undoes', async ({
    page,
  }) => {
    test.skip(isPhone(), 'desktop flow; the phone has its own test');
    const errors = watch(page);
    await openDemo(page);
    const before = await project(page);

    await page.getByRole('button', { name: 'Site tools' }).click();
    await page.getByTestId('site-sunstudy').click();
    const panel = page.getByTestId('sun-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('sun-layer')).toBeAttached();
    await expect(panel.getByTestId('sun-place')).toContainText('south-east Michigan');

    // June 9 am (the default)
    await expect(panel).toContainText('June 21 · 9:00 am');
    await expect(panel.getByTestId('sun-now')).toContainText(/Sun \d+° up, from the east/);
    const am = await shadowBox(page);
    expect(am.d.length).toBeGreaterThan(20);
    await shot(page, 'n5-1440x900-june-9am.png');

    // June 3 pm: the shadows swing to the other side
    await panel.getByTestId('sun-time').fill('900');
    await expect(panel).toContainText('June 21 · 3:00 pm');
    const pm = await shadowBox(page);
    expect(pm.d).not.toBe(am.d);
    expect(pm.x + pm.w / 2).toBeGreaterThan(am.x + am.w / 2); // afternoon shadows fall east
    await shot(page, 'n5-1440x900-june-3pm.png');

    // June noon vs December noon: winter shadows are much longer
    await panel.getByTestId('sun-time').fill('720');
    const juneNoon = await shadowBox(page);
    await panel.getByRole('checkbox', { name: /All months/ }).check();
    await panel.getByTestId('sun-month').fill('12');
    await panel.getByTestId('sun-time').fill('720');
    await expect(panel).toContainText('December 21 · 12:00 pm');
    const decNoon = await shadowBox(page);
    // N6: crowns now shade their drip line at every angle, so compare how far north the
    // shadows reach (a 14 m maple at a 24° sun throws ~31 m) rather than the box area
    expect(decNoon.y).toBeLessThan(juneNoon.y - 10);
    expect(decNoon.h).toBeGreaterThan(juneNoon.h * 1.3);
    await shot(page, 'n5-1440x900-december-noon.png');

    // every bed has its June hours and a light class; computing them is quick
    const beds = panel.getByTestId('sun-bed');
    await expect(beds).toHaveCount(before.planting.beds.length);
    for (let i = 0; i < before.planting.beds.length; i++)
      await expect(beds.nth(i)).toContainText(
        /Growing-season average \(Apr–Sep\): about \d+½? hours? of direct sun a day · (full sun|part sun|shade)/i,
      );
    const ms = Number(await panel.getAttribute('data-ms'));
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(ms).toBeLessThan(300);
    test.info().annotations.push({ type: 'sun-hours-ms', description: String(ms) });

    // nothing was applied by opening the study or moving the sliders
    expect((await project(page)).site.sun).toEqual(before.site.sun);

    // Use this: one bed, one command, one undo
    await panel.getByTestId('sun-month').fill('6');
    const row = beds.filter({ has: page.getByTestId('sun-use') }).first();
    const bedId = await row.getAttribute('data-bed');
    const hours = Number(await row.getAttribute('data-hours'));
    await expect(row.getByTestId('sun-bed-current')).toContainText(
      /; the study(’s season average is .* (more|less)| agrees)/,
    );
    await row.scrollIntoViewIfNeeded();
    await shot(page, 'n5-1440x900-bed-sun-panel.png');
    await row.getByTestId('sun-use').click();
    const after = await project(page);
    expect(after.site.sun[0]).toMatchObject({ id: `sunstudy-${bedId}`, sunHours: hours });
    expect(after.site.sun.length).toBe(before.site.sun.length + 1);
    await expect(
      panel.locator(`[data-bed="${bedId}"]`).getByTestId('sun-bed-current'),
    ).toContainText('from this study');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(async () => (await project(page)).site.sun).toEqual(before.site.sun);

    // the heat map
    await panel.getByTestId('sun-heat-toggle').check();
    await expect(page.getByTestId('sun-heat')).toBeAttached();
    await expect(panel.getByTestId('sun-heat-key')).toBeVisible();
    expect(await page.getByTestId('sun-heat').locator('rect').count()).toBeGreaterThan(20);
    await shot(page, 'n5-1440x900-heatmap.png');

    // Cmd+K closes it (and opens it)
    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole('combobox', { name: 'Search actions' }).fill('sun and shade');
    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await page.keyboard.press(`${MOD}+k`);
    await page.getByRole('combobox', { name: 'Search actions' }).fill('sun and shade');
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Close the sun study' }).click();
    await expect(page.getByTestId('sun-layer')).toHaveCount(0);
    expect((await project(page)).site.sun).toEqual(before.site.sun);
    expect(errors).toEqual([]);
  });

  test('phone: the sun study opens and fits at 390x844', async ({ page }) => {
    test.skip(!isPhone(), 'phone layout');
    const errors = watch(page);
    await openDemo(page);
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Sun and shade study/ }).click();
    const panel = page.getByTestId('sun-panel');
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await expect(page.getByTestId('sun-layer')).toBeAttached();
    await panel.getByTestId('sun-time').fill('900');
    await expect(panel).toContainText('3:00 pm');
    // compact at first, so the house and its shadow stay in view
    const pb = (await panel.boundingBox())!;
    expect(pb.y + pb.height).toBeLessThan(844 * 0.5);
    await shot(page, 'n5-phone-390x844-sun-study.png');
    await panel.getByRole('button', { name: 'Show the beds' }).click();
    await expect(panel.getByTestId('sun-bed').first()).toContainText('Growing-season average');
    await shot(page, 'n5-phone-390x844-sun-study-beds.png');
    await panel.getByRole('button', { name: 'Close the sun study' }).click();
    await expect(panel).toBeHidden();
    expect(errors).toEqual([]);
  });
});

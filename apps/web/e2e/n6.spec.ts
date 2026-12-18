/**
 * Overnight N6, desktop 1440x900 and phone 390x844: the sun study's shade model. The demo
 * yard's shade garden under the red maple reads as shade; "Set this bed" applies the
 * April–September average (one undo step) and nothing is applied by itself; bare winter
 * trees draw dashed; hovering a bed row outlines the bed; the panel folds to its title.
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

test.describe('N6 sun study shade model', () => {
  test('desktop: the shade garden reads as shade; Set this bed applies the season average and undoes', async ({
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
    await expect(panel).toContainText('June 21 · 9:00 am');
    await shot(page, 'n6-1440x900-june-9am.png');

    // the shade garden under the maple: under 3 h on average, labelled shade
    const shade = panel.locator('[data-bed="shade-bed"]');
    await expect(shade).toBeVisible();
    expect(Number(await shade.getAttribute('data-season'))).toBeLessThan(3);
    await expect(shade.getByTestId('sun-bed-season')).toContainText(
      /Growing-season average \(Apr–Sep\): about \d+½? hours? of direct sun a day · shade/,
    );
    await expect(shade.getByTestId('sun-bed-june')).toContainText('June (longest days):');
    // a sunny bed stays full sun
    await expect(panel.locator('[data-bed="front-bed"]')).toContainText('full sun');

    // hovering a row outlines that bed on the plan
    await shade.hover();
    await expect(page.getByTestId('sun-hover')).toHaveAttribute('data-bed', 'shade-bed');
    await shade.scrollIntoViewIfNeeded();
    await shot(page, 'n6-1440x900-panel-shade-garden-hover.png');
    await page.mouse.move(700, 450);
    await expect(page.getByTestId('sun-hover')).toHaveCount(0);

    // another month on the slider shows that month's hours too
    await panel.getByTestId('sun-month').fill('4');
    await expect(shade.getByTestId('sun-bed-month')).toContainText('April (on the slider)');
    await panel.getByTestId('sun-month').fill('6');
    await expect(shade.getByTestId('sun-bed-month')).toHaveCount(0);

    // nothing applied by opening, sliding or hovering
    expect((await project(page)).site.sun).toEqual(before.site.sun);

    // the shade garden's season average (to the hour, kept in its class) matches the 2 h the
    // yard marks, so there is nothing to set
    expect(Number(await shade.getAttribute('data-hours'))).toBe(2);
    await expect(shade.getByTestId('sun-bed-current')).toContainText('the study agrees');
    await expect(shade.getByTestId('sun-use')).toHaveCount(0);

    // Set this bed: the season average to the nearest hour (not June), one command, one undo
    const front = panel.locator('[data-bed="front-bed"]');
    const hours = Number(await front.getAttribute('data-hours'));
    expect(Number.isInteger(hours)).toBe(true);
    expect(Math.abs(hours - Number(await front.getAttribute('data-season')))).toBeLessThanOrEqual(
      0.5,
    );
    const use = front.getByTestId('sun-use');
    await expect(use).toHaveText(`Set this bed to ${hours} h of sun`);
    await use.click();
    const after = await project(page);
    expect(after.site.sun[0]).toMatchObject({ id: 'sunstudy-front-bed', sunHours: hours });
    expect(after.site.sun.length).toBe(before.site.sun.length + 1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(`${MOD}+z`);
    await expect.poll(async () => (await project(page)).site.sun).toEqual(before.site.sun);

    // new trees and shrubs at mature size: on by default; turning it off gives more sun
    const toggle = panel.getByTestId('sun-planted');
    await expect(toggle).toBeChecked();
    const withNew = Number(await shade.getAttribute('data-season'));
    await toggle.uncheck();
    await expect
      .poll(async () => Number(await shade.getAttribute('data-season')))
      .toBeGreaterThan(withNew);
    await toggle.check();

    // December noon: bare trees are light, dashed shade; the note says what all months does
    await panel.getByRole('checkbox', { name: /All months/ }).check();
    await expect(panel.getByTestId('sun-allmonths-note')).toContainText('April to September');
    await panel.getByTestId('sun-month').fill('12');
    await panel.getByTestId('sun-time').fill('720');
    await expect(panel).toContainText('December 21 · 12:00 pm');
    await expect(panel.getByTestId('sun-now')).toContainText('Leafless trees');
    expect(
      await page.getByTestId('sun-shadow-bare-edge').locator('path').count(),
    ).toBeGreaterThanOrEqual(2);
    // the maple's bare shadow runs about 2.25 × its 14 m height north of the trunk (y = 4)
    const tipY = await page.getByTestId('sun-shadow-bare-edge').evaluate((el) => {
      return (el as SVGGElement).getBBox().y;
    });
    expect(tipY).toBeLessThan(4 - 14 * 2);
    await expect(shade.getByTestId('sun-bed-month')).toContainText('December (on the slider)');
    // fold the panel to its title so the plan shows, for the December capture
    await panel.getByTestId('sun-fold').click();
    await expect(panel.getByTestId('sun-folded-line')).toContainText('Dec 21');
    await expect(panel.getByTestId('sun-month')).toHaveCount(0);
    // zoom out so the long winter shadows past the lot line are in the picture
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
    await shot(page, 'n6-1440x900-december-noon.png');
    await panel.getByTestId('sun-fold').click();
    await expect(panel.getByTestId('sun-month')).toBeVisible();

    expect((await project(page)).site.sun).toEqual(before.site.sun);
    expect(errors).toEqual([]);
  });

  test('phone: the shade garden reads as shade in the study', async ({ page }) => {
    test.skip(!isPhone(), 'phone layout');
    const errors = watch(page);
    await openDemo(page);
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Sun and shade study/ }).click();
    const panel = page.getByTestId('sun-panel');
    await expect(panel).toBeVisible();
    await shot(page, 'n6-phone-390x844-sun-study.png');
    await panel.getByRole('button', { name: 'Show the beds' }).click();
    const shade = panel.locator('[data-bed="shade-bed"]');
    await expect(shade.getByTestId('sun-bed-season')).toContainText('shade');
    expect(Number(await shade.getAttribute('data-season'))).toBeLessThan(3);
    const box = (await panel.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await shade.scrollIntoViewIfNeeded();
    await shot(page, 'n6-phone-390x844-sun-study-beds.png');
    await panel.getByRole('button', { name: 'Close the sun study' }).click();
    await expect(panel).toBeHidden();
    expect(errors).toEqual([]);
  });
});

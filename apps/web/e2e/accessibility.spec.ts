import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { setMode } from './plan';

async function audit(page: Page, screen: string) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const issues = await page.evaluate(async () => {
    const results = await (window as Window & typeof globalThis & { axe: typeof axe }).axe.run();
    return results.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]);
  });
  expect.soft(issues, screen).toEqual([]);
}

test('start, first-run steps and summary have no serious or critical axe violations', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.addScriptTag({ content: axe.source });
  await audit(page, 'start');
  await page.getByRole('button', { name: /Design my yard/ }).click();
  await audit(page, 'address');
  await page.getByTestId('fr-to-drawings').click();
  await audit(page, 'lot sizes');
  await page.getByTestId('fr-lot-small').click();
  const map = page.getByTestId('fr-keyboard');
  await map.press('Enter');
  await expect(page.getByTestId('fr-bed')).toBeVisible();
  await map.press('ArrowRight');
  await audit(page, 'placement');
  await page.getByTestId('fr-next').click();
  for (const name of [/Shade/, /Heavy clay/, /Woodland/, /Some/]) {
    const option = page.getByRole('radio', { name });
    await expect(option).toBeVisible();
    await audit(page, String(name));
    await option.click();
  }
  await expect(page.getByTestId('summary-line')).toBeVisible();
  await audit(page, 'summary');
});

test('editor and plant card have no serious or critical axe violations', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/');
  await page.addScriptTag({ content: axe.source });
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await audit(page, 'editor');
  await setMode(page, 'Plant', test.info().project.name === 'phone');
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  await page.getByRole('button', { name: 'Info about Wild bergamot' }).click();
  await expect(page.getByTestId('card-photo')).toBeVisible();
  await audit(page, 'plant card');
});

import { expect, test } from '@playwright/test';

test('July shows wild bergamot and Off restores the plan', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore the demo yard' }).click();
  const legend = page.getByTestId('month-legend');
  await expect(legend).toBeVisible();
  const season = page.getByRole('region', { name: 'Four seasons' });
  if (info.project.name === 'phone') await season.getByLabel('Plan month').selectOption('7');
  else await season.getByRole('button', { name: 'July' }).click();
  await expect(legend).toContainText(/In bloom \([1-9]/);
  await expect(legend.locator('i[class^="swatch-"]')).toHaveCount(2);
  await expect(legend).not.toContainText('(0)');
  await expect(legend.locator('.swatch-bloom')).toHaveCSS('background-image', /conic-gradient/);
  if (info.project.name === 'phone') {
    const key = await page.locator('.mapkey').boundingBox();
    const rail = await page.locator('.zoom').boundingBox();
    expect(key!.x + key!.width).toBeLessThan(rail!.x - 6);
  }
  await expect(page.locator('[data-season="bloom"] .drift').first()).toHaveCSS(
    'stroke-width',
    '2.5px',
  );
  await expect(legend).toContainText(/wild bergamot/i);
  await expect(page.locator('[data-season="bloom"] .flower-head')).toHaveCount(7);
  await expect(
    page.locator('svg.plan [data-season="bloom"][aria-label*="bergamot" i]').first(),
  ).toBeVisible();
  if (info.project.name === 'desktop') {
    await expect(page.locator('.bb').nth(6)).toHaveAttribute('aria-current', 'true');
    await expect(page.getByTestId('care-section')).toContainText('Care in July');
  }
  if (process.env.O3_SHOTS)
    await page.screenshot({
      path: `${process.env.O3_SHOTS}/${info.project.name}-july.png`,
      animations: 'disabled',
      scale: 'css',
    });
  await season.getByRole('button', { name: 'Off', exact: true }).click();
  await expect(legend).toHaveCount(0);
  await expect(page.locator('svg.plan [data-season]')).toHaveCount(0);
});

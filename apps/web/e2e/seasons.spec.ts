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
  await expect(legend).toContainText(/wild bergamot/i);
  await expect(
    page.locator('svg.plan [data-season="bloom"][aria-label*="bergamot" i]').first(),
  ).toBeVisible();
  await season.getByRole('button', { name: 'Off', exact: true }).click();
  await expect(legend).toHaveCount(0);
  await expect(page.locator('svg.plan [data-season]')).toHaveCount(0);
});

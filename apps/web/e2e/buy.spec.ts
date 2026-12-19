import { test, expect } from '@playwright/test';
import { setMode } from './plan';

test('plant card links dated catalog evidence and the printable list has a statewide directory', async ({
  page,
}, info) => {
  const outside: string[] = [];
  await page.goto('/');
  const origin = new URL(page.url()).origin;
  page.on('request', (r) => {
    if (r.url().startsWith('http') && new URL(r.url()).origin !== origin) outside.push(r.url());
  });
  await page.getByRole('button', { name: 'Explore the demo yard' }).click();
  await setMode(page, 'Plant', info.project.name === 'phone');
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  await page.getByRole('button', { name: 'Info about Wild bergamot' }).click();
  const jump = page.getByRole('button', { name: 'Where to buy' });
  await jump.click();
  const directory = page.getByRole('region', { name: /Where to buy/ });
  await expect(directory.getByRole('heading')).toBeInViewport();
  await expect(directory.getByText('On their plant list').first()).toHaveCSS(
    'text-decoration-line',
    'none',
  );
  const badge = directory.getByRole('link', { name: /^Catalog for/ }).first();
  await expect(badge).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(badge).toHaveAttribute('target', '_blank');
  await expect(
    directory.getByText('Seen on their online list, checked Dec 2026. Call ahead.'),
  ).toHaveCount(1);
  const shot = async (name: string) => {
    if (process.env.O3_SHOTS)
      await page.screenshot({
        path: `${process.env.O3_SHOTS}/${info.project.name}-${name}.png`,
        animations: 'disabled',
        scale: 'css',
      });
  };
  await shot('card');
  await page.getByLabel('Show sellers near').selectOption('UP');
  await expect(directory.getByRole('listitem').first()).toContainText('Upper Peninsula');
  await page.getByRole('button', { name: 'Close plant info' }).click();
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Plan sheet/ }).click();
  await jump.click();
  await expect(directory.getByRole('heading')).toBeInViewport();
  await expect(directory.getByRole('link', { name: /Hidden Savanna/ })).toHaveAttribute(
    'target',
    '_blank',
  );
  await expect(directory).toContainText('Check stock before you go.');
  await shot('shopping');
  expect(outside).toEqual([]);
});

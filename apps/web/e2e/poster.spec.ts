import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
const shots = process.env.POSTER_SHOTS;
for (const garden of ['one-bed', 'demo'])
  test(`${garden} poster downloads a full-size PNG`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.goto('/');
    if (garden === 'demo') {
      await page.getByRole('button', { name: 'Explore the demo yard' }).click();
      if (shots) {
        await page.locator('.matrix-plugs, path[fill="url(#tufts)"]').first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: `${shots}/${info.project.name}-editor.png`,
          animations: 'disabled',
          scale: 'css',
        });
      }
      await page.getByRole('button', { name: 'Project menu' }).click();
      await page.getByRole('menuitem', { name: 'Make a poster' }).click();
    } else {
      await page.getByRole('button', { name: /Design my yard/ }).click();
      await page.getByRole('button', { name: 'Pick a lot size instead' }).click();
      await page.getByTestId('fr-lot-small').click();
      const map = page.getByTestId('fr-map');
      const box = (await map.boundingBox())!;
      await map.click({ position: { x: box.width * 0.5, y: box.height * 0.15 } });
      await page.getByTestId('fr-next').click();
      for (const name of [/Full sun/, /I don’t know/, /Meadow/, /A little/])
        await page.getByRole('radio', { name }).click();
      await page.getByTestId('summary').getByRole('button', { name: 'Make a poster' }).click();
    }
    const preview = page.locator('.poster img');
    // A cold preview loads the bundled fonts and encodes the full PNG before showing it.
    await expect(preview).toBeVisible({ timeout: 20_000 });
    await preview.evaluate((el: HTMLImageElement) => el.decode());
    if (shots)
      await page.screenshot({
        path: `${shots}/${info.project.name}-${garden}.png`,
        animations: 'disabled',
        scale: 'css',
      });
    if (phone) {
      const box = (await preview.boundingBox())!;
      await preview.tap({
        position: { x: box.width * (garden === 'demo' ? 0.76 : 0.24), y: box.height * 0.68 },
      });
      await expect(page.getByRole('button', { name: 'Fit poster' })).toBeVisible();
      expect((await preview.boundingBox())!.width).toBeGreaterThan(box.width * 2);
      await expect
        .poll(() => page.locator('.poster-window').evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
      if (shots)
        await page.screenshot({
          path: `${shots}/zoom-${garden}.png`,
          animations: 'disabled',
          scale: 'css',
        });
      await page.touchscreen.tap(190, 400);
      await expect(page.getByRole('button', { name: 'Enlarge poster' })).toBeVisible();
      expect((await preview.boundingBox())!.width).toBeCloseTo(box.width);
    }
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save image' }).click();
    const file = await download;
    if (shots && !phone) await file.saveAs(`${shots}/${garden}.png`);
    const png = readFileSync(await file.path());
    expect(png.length).toBeGreaterThan(50 * 1024);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350]);
    if (!phone)
      for (const format of ['A4', 'Letter']) {
        const pdf = await page.pdf({ format });
        expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
      }
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(preview).toHaveCount(0);
  });

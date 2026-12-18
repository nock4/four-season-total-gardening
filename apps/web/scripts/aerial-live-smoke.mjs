/* global fetch, setTimeout, URL, localStorage */
// Opt-in LIVE smoke test for the aerial photo (never run in CI): builds nothing, serves the
// built app (`pnpm --filter @fstg/web build` first), then searches a PUBLIC LANDMARK, the
// Michigan State Capitol in Lansing, with the real OpenStreetMap Nominatim lookup and loads
// the real USDA NAIP picture. Never put a private or home address here.
//
//   node scripts/aerial-live-smoke.mjs <screenshot.png> [capitol|turner-dodge] [trace.json]
//
// CHROMIUM_PATH can point at an installed Chromium. Exit code 0 = the photo loaded.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const out = process.argv[2] || 'aerial-live-smoke.png';
const PORT = 4319;
// public landmarks only (never a private or home address)
const LANDMARKS = {
  capitol: '100 N Capitol Ave, Lansing, MI', // Michigan State Capitol
  'turner-dodge': 'Turner-Dodge House, Lansing, MI', // city-owned historic house museum
};
const LANDMARK = LANDMARKS[process.argv[3] || 'capitol'];
// optional: a JSON file of plan commands to run after the photo loads (e.g. a traced lot)
const TRACE = process.argv[4];

const server = spawn('pnpm', ['exec', 'vite', 'preview', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
});
const stop = () => server.kill('SIGTERM');
process.on('exit', stop);

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('preview server did not start');
}

let code = 1;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  await waitUp();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => localStorage.setItem('fstg.welcomed', '1'));
  const calls = [];
  globalThis.__calls = calls;
  page.on('request', (r) => {
    const h = new URL(r.url()).hostname;
    if (h !== 'localhost') calls.push(`${r.method()} ${h}`);
  });
  page.on('response', (r) => {
    const h = new URL(r.url()).hostname;
    if (h !== 'localhost') calls.push(`${r.status()} ${h} ${r.headers()['content-type']}`);
  });
  await page.goto(`http://localhost:${PORT}/`);
  await page.getByRole('button', { name: /Start a new garden/ }).click();
  await page
    .getByLabel('Name')
    .fill(
      process.argv[3] === 'turner-dodge'
        ? 'Turner-Dodge House grounds (public landmark)'
        : 'Capitol grounds (live smoke)',
    );
  await page.getByLabel(/Lot width/).fill('150');
  await page.getByLabel(/Lot depth/).fill('150');
  await page.getByRole('button', { name: 'Start from your address' }).click();
  if (calls.length) throw new Error(`requests before Search: ${calls.join(', ')}`);
  await page.getByTestId('aerial-address').fill(LANDMARK);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByTestId('aerial-use').first().click({ timeout: 30_000 });
  await page.locator('[data-testid="backdrop"] image').waitFor({ timeout: 60_000 });
  const b = await page.evaluate(() => window.__fstgApp.getState().session.project.site.backdrop);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  if (TRACE) {
    const cmds = JSON.parse((await import('node:fs')).readFileSync(TRACE, 'utf8'));
    await page.evaluate((c) => window.__fstgApp.run(c, 'Trace the yard'), cmds);
    await page
      .getByRole('button', { name: 'Fit the lot in view' })
      .click()
      .catch(() => {});
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: out, animations: 'disabled' });
  console.log(
    JSON.stringify({
      ok: true,
      credit: b.credit,
      px: `${b.widthPx}x${b.heightPx}`,
      ftPerPx: +(b.mPerPx / 0.3048).toFixed(3),
      widthFt: +((b.widthPx * b.mPerPx) / 0.3048).toFixed(1),
      requests: [...new Set(calls)],
      shot: out,
    }),
  );
  code = 0;
} catch (e) {
  console.error('LIVE SMOKE FAILED:', e.message);
  try {
    const pg = browser.contexts()[0]?.pages()[0];
    console.error(
      'dialog says:',
      await pg
        ?.locator('.aerial-dialog [role=alert], .aerial-dialog [role=status]')
        .allTextContents(),
    );
    console.error('requests:', globalThis.__calls);
  } catch {
    /* ignore */
  }
} finally {
  await browser.close();
  stop();
  process.exit(code);
}

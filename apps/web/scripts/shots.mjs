// Serve the built app, open it in Chromium at phone and desktop sizes, save screenshots,
// and fail on any console error. Usage:
//   node apps/web/scripts/shots.mjs <outDir>      (after `pnpm --filter @fstg/web build`)
// Set CHROMIUM_PATH to use an already-installed Chromium instead of Playwright's default.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright';

const out = resolve(process.argv[2] ?? 'shots');
mkdirSync(out, { recursive: true });
const root = resolve(import.meta.dirname, '..');
const server = await preview({
  root,
  preview: { port: 4317, strictPort: true, host: '127.0.0.1' },
});
const url = 'http://127.0.0.1:4317/demo-3d.html';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const summary = { url, shots: [], consoleErrors: [], pageErrors: [] };
try {
  for (const [name, width, height] of [
    ['phone-390x844', 390, 844],
    ['desktop-1440x900', 1440, 900],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('console', (m) => {
      if (m.type() === 'error') summary.consoleErrors.push(`${name}: ${m.text()}`);
    });
    page.on('pageerror', (e) => summary.pageErrors.push(`${name}: ${e.message}`));
    const t0 = Date.now();
    await page.goto(url, { waitUntil: 'commit', timeout: 120000 });
    try {
      await page.waitForFunction(() => window.__fstg?.ready === true, null, { timeout: 180000 });
    } catch (e) {
      summary.pageErrors.push(`${name}: not ready: ${e.message.split('\n')[0]}`);
    }
    await page.waitForTimeout(500);
    const file = join(out, `${name}.png`);
    await page.screenshot({ path: file });
    const state = await page.evaluate(() => ({ fstg: window.__fstg, frames: window.__fstgFrames }));
    summary.shots.push({ name, file, ms: Date.now() - t0, state });
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(
  JSON.stringify({
    shots: summary.shots.map((s) => [s.name, s.ms]),
    consoleErrors: summary.consoleErrors,
    pageErrors: summary.pageErrors,
  }),
);
process.exit(summary.consoleErrors.length || summary.pageErrors.length ? 1 : 0);

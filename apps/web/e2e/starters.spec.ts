/**
 * Starter plans (phone 390x844 and desktop 1440x900): open each of the six plans in plan
 * view, the hellstrip in 3D and on the print sheet, "Goes well with" on a plant card, and
 * touch vs AI-paste parity for applyStarter. Zero console errors, no outside requests.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { planToPage, settlePlan, pickTool } from './plan';

const isPhone = () => test.info().project.name === 'phone';

type Vec2 = [number, number];
const STARTERS = [
  'sunny-front-border',
  'part-sun-foundation',
  'dry-shade-side-yard',
  'rain-garden',
  'salt-tolerant-hellstrip',
  'small-pollinator-patch',
];

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`), fullPage });
}
function watch(page: Page) {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const u = r.url();
    if (!/^(http:\/\/127\.0\.0\.1:4318\/|data:|blob:)/.test(u)) outside.push(u);
  });
  return { errors, outside };
}
const phone = () => test.info().project.name === 'phone';

interface Snap {
  starter: { id: string; beds: string[] } | null;
  totals: { quantities: Record<string, number>; cost: { low: number; high: number } } | null;
  issues: string[];
  drifts: { id: string; speciesId: string; polygon: Vec2[] }[];
  plants: { id: string; speciesId: string; at: Vec2 }[];
  matrix: number;
  past: number;
  selected: string | null;
  infoId: string | null;
}
const snap = (page: Page) =>
  page.evaluate(() => {
    const st = (
      window as unknown as { __fstgApp: { getState(): Record<string, unknown> } }
    ).__fstgApp.getState() as {
      selected: string | null;
      infoId: string | null;
      session: {
        project: {
          starter?: unknown;
          planting: { drifts: unknown[]; plants: unknown[]; matrix: unknown[] };
        };
        report: { totals: unknown; issues: { message: string }[] };
        past: unknown[];
      };
    };
    const s = st.session;
    return JSON.parse(
      JSON.stringify({
        starter: s.project.starter ?? null,
        totals: s.report.totals,
        issues: s.report.issues.map((i) => i.message),
        drifts: s.project.planting.drifts,
        plants: s.project.planting.plants,
        matrix: s.project.planting.matrix.length,
        past: s.past.length,
        selected: st.selected,
        infoId: st.infoId,
      }),
    ) as Snap;
  });

async function hideSheet(page: Page) {
  const hide = page.getByRole('button', { name: 'Hide panel' });
  if (phone() && (await hide.isVisible())) await hide.click();
}

async function openStarter(page: Page, id: string, shotDetail?: string) {
  await page.goto('/');
  await page.getByRole('button', { name: /Pick a ready-made plan/ }).click();
  await page.locator(`[data-starter="${id}"]`).click();
  await expect(page.getByTestId('starter-summary')).toBeVisible();
  await expect(page.getByTestId('starter-summary')).toContainText('Through the seasons');
  if (shotDetail) await shot(page, shotDetail);
  await page.getByRole('button', { name: 'Open this plan' }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await expect.poll(async () => (await snap(page)).starter?.id).toBe(id);
}

test('starter picker: each of the six plans opens in plan view', async ({ page }) => {
  test.setTimeout(240_000);
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Pick a ready-made plan/ }).click();
  await expect(page.getByRole('heading', { name: /Pick a ready-made plan/ })).toBeVisible();
  expect(await page.locator('.starter-card').count()).toBe(6);
  await shot(page, 'starter-picker');
  for (const id of STARTERS) {
    await openStarter(
      page,
      id,
      id === 'salt-tolerant-hellstrip' ? 'starter-detail-hellstrip' : undefined,
    );
    const s = await snap(page);
    expect(s.matrix, id).toBeGreaterThan(0);
    expect(s.past, id).toBe(1); // one undoable step
    // the Totals panel names the plan, its seasons and why each plant is there
    await expect(page.getByTestId('starter-summary').first()).toContainText('why');
    if (!phone()) await shot(page, `starter-${id}-totals`);
    await hideSheet(page);
    await settlePlan(page);
    await shot(page, `starter-${id}-plan`);
    // undo takes the whole planting away in one step
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await snap(page)).drifts.length).toBe(0);
    expect((await snap(page)).starter).toBeNull();
  }
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('hellstrip: low salt-aware plants, Checks, 3D and the print sheet with winter salt', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const w = watch(page);
  await openStarter(page, 'salt-tolerant-hellstrip');
  const s = await snap(page);
  expect(s.issues.some((m) => /Salt tolerance not checked yet/.test(m))).toBe(true);
  expect(s.issues.some((m) => /only \d+ Michigan natives/.test(m))).toBe(true);
  await expect(page.getByTestId('starter-summary').first()).toContainText(
    'salt tolerance not checked yet',
  );
  // 3D
  await page.getByRole('radio', { name: '3D' }).click();
  await page.waitForFunction(
    () => (window as unknown as { __fstg3d?: { ready(): boolean } }).__fstg3d?.ready(),
    null,
    { timeout: 180_000 },
  );
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 90_000 });
  await hideSheet(page);
  await shot(page, 'hellstrip-3d');
  await page.getByRole('radio', { name: 'Plan' }).click();
  // print sheet
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Plan sheet/ }).click();
  await expect(page.getByTestId('print-starter')).toBeVisible();
  await expect(page.getByTestId('print-starter')).toContainText(/Winter road salt/);
  await expect(page.getByTestId('print-starter')).toContainText(/Snow piles/);
  await shot(page, 'hellstrip-print');
  if (SHOTS) {
    await page.emulateMedia({ media: 'print' });
    await shot(page, 'hellstrip-print-full', true);
    await page.emulateMedia({ media: 'screen' });
  }
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('plant card: goes well with -> see its card, add one next to the plant', async ({ page }) => {
  test.setTimeout(180_000);
  const w = watch(page);
  await openStarter(page, 'sunny-front-border');
  await pickTool(page, 'select', isPhone());
  await hideSheet(page);
  const s0 = await snap(page);
  // tap the middle of the biggest drift to select it
  const area = (d: { polygon: Vec2[] }) => {
    let a = 0;
    const q = d.polygon;
    for (let i = 0; i < q.length; i++) {
      const [x1, y1] = q[i]!;
      const [x2, y2] = q[(i + 1) % q.length]!;
      a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a / 2);
  };
  const drift = [...s0.drifts].sort((a, b) => area(b) - area(a))[0]!;
  const n = drift.polygon.length;
  const c: Vec2 = [
    drift.polygon.reduce((a, p) => a + p[0], 0) / n,
    drift.polygon.reduce((a, p) => a + p[1], 0) / n,
  ];
  const at = await planToPage(page, c);
  if (phone()) await page.touchscreen.tap(at[0], at[1]);
  else await page.mouse.click(at[0], at[1]);
  await expect.poll(async () => (await snap(page)).selected).toBe(drift.id);
  await page.getByRole('button', { name: 'Plant info' }).click();
  const card = page.getByRole('dialog');
  await expect(card.getByTestId('goes-with')).toBeVisible();
  const items = card.getByTestId('goes-with').locator('li');
  expect(await items.count()).toBeGreaterThanOrEqual(3);
  expect(await items.count()).toBeLessThanOrEqual(5);
  await card.getByTestId('goes-with').scrollIntoViewIfNeeded();
  await shot(page, 'card-goes-well-with');
  // add the first suggestion next to the selected drift, through the command layer
  const before = (await snap(page)).plants.length;
  await card.getByTestId('goes-with').getByRole('button', { name: /^Add / }).first().click();
  await expect.poll(async () => (await snap(page)).plants.length).toBe(before + 1);
  const after = await snap(page);
  expect(after.past).toBe(s0.past + 1);
  // tap a suggestion's name to see its card
  await page.getByRole('button', { name: 'Plant info' }).click();
  const first = page
    .getByRole('dialog')
    .getByTestId('goes-with')
    .locator('li button.linkish')
    .first();
  const name = (await first.textContent())!.trim();
  await first.click();
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText(name);
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('applyStarter: a tap and a pasted AI reply plant the same thing', async ({ page }) => {
  test.setTimeout(180_000);
  const w = watch(page);
  await openStarter(page, 'rain-garden');
  // clear the planting, then plant the beds again from the menu (touch)
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await snap(page)).drifts.length).toBe(0);
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Plant beds in a style or plan/ }).click();
  await page.getByRole('radio', { name: 'A starter plan' }).click();
  await page.getByRole('radio', { name: /^Backyard rain garden/ }).click();
  await page.getByRole('button', { name: /^Plant 2 beds/ }).click();
  await expect.poll(async () => (await snap(page)).starter?.id).toBe('rain-garden');
  const touched = await snap(page);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await snap(page)).drifts.length).toBe(0);
  // the same change pasted from an AI (plan named in plain words)
  await page.getByRole('tab', { name: /Ask AI/ }).click();
  await page
    .getByLabel('Paste the AI reply')
    .fill(
      'Here you go:\n```json\n{"commands":[{"type":"applyStarter","starterId":"rain garden","beds":["basin","rim"],"upkeep":"medium","budget":"medium"}]}\n```',
    );
  await page.getByRole('button', { name: 'Check the changes' }).click();
  await expect(page.getByRole('region', { name: 'AI changes preview' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Apply changes' }).first().click();
  await expect.poll(async () => (await snap(page)).starter?.id).toBe('rain-garden');
  const pasted = await snap(page);
  expect(pasted.totals).toEqual(touched.totals);
  expect(pasted.issues).toEqual(touched.issues);
  expect(pasted.drifts).toEqual(touched.drifts);
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('returning user: a newly opened plan is framed on the planted beds', async ({ page }) => {
  test.setTimeout(150_000);
  const w = watch(page);
  // a returning gardener: older settings saved, and an older garden zoomed and panned away
  await page.addInitScript(() => {
    if (!localStorage.getItem('fstg.units')) localStorage.setItem('fstg.units', 'm');
    localStorage.setItem('fstg.quality3d', 'low');
  });
  if (!phone()) await page.setViewportSize({ width: 1200, height: 1279 });
  await openStarter(page, 'small-pollinator-patch');
  const box = (await page.locator('svg.plan').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -300);
  await page.getByRole('button', { name: 'Back to start' }).click();
  await page.reload();
  await openStarter(page, 'salt-tolerant-hellstrip');
  const framed = async () =>
    page.evaluate(() => {
      const svg = document.querySelector('svg.plan')!.getBoundingClientRect();
      const bed = document.querySelector('svg.plan [data-id="strip"]')!.getBoundingClientRect();
      const inside =
        bed.left >= svg.left - 1 &&
        bed.top >= svg.top - 1 &&
        bed.right <= svg.right + 1 &&
        bed.bottom <= svg.bottom + 1;
      return { inside, share: bed.width / svg.width };
    });
  await expect.poll(async () => (await framed()).inside, { timeout: 5000 }).toBe(true);
  // fitted to the strip, not the whole made-up lot: the strip spans most of the stage
  expect((await framed()).share).toBeGreaterThan(0.6);
  await shot(page, 'returning-user-fit');
  // and again once the phone sheet is hidden (the stage grows)
  await hideSheet(page);
  await settlePlan(page);
  await expect.poll(async () => (await framed()).inside, { timeout: 5000 }).toBe(true);
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

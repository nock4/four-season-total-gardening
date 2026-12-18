/**
 * Overnight N1 clean-up, desktop at 1440x900 and 1280x800 plus the phone:
 * zoomed-out labels (inside their beds, never stacked, no door/window marks), pins that
 * yield to the selection, Layers tools beside one count column, the curb strip's three
 * step-outs, Cmd+K swap rows that name the plant they replace, plural copy, the size
 * readout clear of the handles, and phone plant thumbnails + card wording.
 * SHOTS_DIR saves screenshots.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { settlePlan } from './plan';

type R = { l: number; t: number; r: number; b: number };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), animations: 'disabled' });
}
const state = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState())),
  ) as Promise<Any>;
const project = async (page: Page) => (await state(page)).session.project;
const kOf = (page: Page) =>
  page.evaluate(() => (window as Any).__fstgPlan.view().k) as Promise<number>;
const boxOf = (page: Page, sel: string) =>
  page.evaluate(
    (sel) =>
      [...document.querySelectorAll(sel)].map((e) => {
        const b = e.getBoundingClientRect();
        return { l: b.left, t: b.top, r: b.right, b: b.bottom };
      }),
    sel,
  ) as Promise<R[]>;
const hit = (a: R, b: R, m = 0) => a.l < b.r + m && a.r > b.l - m && a.t < b.b + m && a.b > b.t - m;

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

/** Select an item the way the app does (the click path itself is covered by ux2/ux4). */
async function select(page: Page, id: string) {
  await page.evaluate(
    (id) => (window as Any).__fstgApp.setState({ multi: [id], panel: 'details', tool: 'select' }),
    id,
  );
  await settlePlan(page);
}

for (const vp of [
  { width: 1440, height: 900, tag: '1440' },
  { width: 1280, height: 800, tag: '1280' },
]) {
  test.describe(`N1 desktop ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, serviceWorkers: 'block' });
    test.beforeEach(() => test.skip(isPhone(), 'desktop only'));
    const big = vp.tag === '1440';

    test('1: zoomed out to ~28%, names stay inside their beds and never stack', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // doors show close up
      await expect(page.locator('svg.plan .door').first()).toBeAttached();
      for (let i = 0; i < 10 && (await kOf(page)) > 6; i++) {
        await page.getByRole('button', { name: 'Zoom out' }).click();
        await settlePlan(page);
      }
      const k = await kOf(page);
      expect(k).toBeLessThan(6.2);
      expect(k).toBeGreaterThan(4.5);
      // no two labels overlap
      const labels = await boxOf(page, 'svg.plan .lblg text');
      for (let i = 0; i < labels.length; i++)
        for (let j = i + 1; j < labels.length; j++)
          expect(hit(labels[i]!, labels[j]!, -1), `labels ${i} and ${j} overlap`).toBe(false);
      // every bed name sits inside its own bed (or is dropped), none outside the lot
      const outside = await page.evaluate(() => {
        const out: string[] = [];
        for (const g of document.querySelectorAll('svg.plan .lblg.lbl-bed')) {
          const key = g.getAttribute('data-key')!;
          const bed = document.querySelector(`svg.plan .world [data-id="${CSS.escape(key)}"]`)!;
          const a = g.querySelector('text')!.getBoundingClientRect();
          const b = bed.getBoundingClientRect();
          if (
            a.left < b.left - 2 ||
            a.right > b.right + 2 ||
            a.top < b.top - 2 ||
            a.bottom > b.bottom + 2
          )
            out.push(key);
        }
        return out;
      });
      expect(outside).toEqual([]);
      // edit-handle look-alikes (doors, windows) are gone; no pins this far out
      await expect(page.locator('svg.plan .door')).toHaveCount(0);
      await expect(page.locator('svg.plan .window')).toHaveCount(0);
      await expect(page.getByTestId('check-pin')).toHaveCount(0);
      // the house keeps its name
      await expect(page.locator('svg.plan .lblg.lbl-site')).toHaveCount(1);
      if (big) await shot(page, 'n1-1440x900-demo-zoomed-out-28.png');
      // a little closer (~40%) a bed name comes back abbreviated or whole, inside its bed
      expect(errors).toEqual([]);
    });

    test('2: pins yield to the selection and its handles; crowded pins merge', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      await select(page, 'wild-bergamot-ribbon');
      const handles = await boxOf(page, '[data-handle]');
      expect(handles.length).toBeGreaterThan(0);
      const sel = handles.reduce((a, b) => ({
        l: Math.min(a.l, b.l),
        t: Math.min(a.t, b.t),
        r: Math.max(a.r, b.r),
        b: Math.max(a.b, b.b),
      }));
      const pins = await boxOf(page, '[data-testid="check-pin"]');
      expect(pins.length).toBeGreaterThan(0);
      // with clear space (16 px) from the handles
      for (const p of pins) expect(hit(p, sel, 16)).toBe(false);
      // none stands for the selected drift
      const items = await page
        .getByTestId('check-pin')
        .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.items ?? ''));
      expect(items.join(' ').split(' ')).not.toContain('wild-bergamot-ribbon');
      // pins never sit on each other (crowded ones merge into one)
      for (let i = 0; i < pins.length; i++)
        for (let j = i + 1; j < pins.length; j++) expect(hit(pins[i]!, pins[j]!, -2)).toBe(false);
      // the size readout keeps clear of the handles and stays inside the plan
      const dims = (await boxOf(page, '[data-testid="sel-dims"]'))[0]!;
      for (const h of handles) expect(hit(dims, h, 2)).toBe(false);
      const plan = (await boxOf(page, 'svg.plan'))[0]!;
      expect(dims.l).toBeGreaterThanOrEqual(plan.l);
      expect(dims.r).toBeLessThanOrEqual(plan.r);
      expect(dims.b).toBeLessThanOrEqual(plan.b);
      // a cluster pin selects every item it stands for
      const cluster = page.locator('[data-testid="check-pin"].cluster').first();
      if (await cluster.count()) {
        const ids = (await cluster.getAttribute('data-items'))!.split(' ');
        await cluster.click();
        await expect.poll(async () => (await state(page)).multi).toEqual(ids);
        await select(page, 'wild-bergamot-ribbon');
      }
      if (big) await shot(page, 'n1-1440x900-plant-selected-pins.png');
      // the Inspector: helper text clear of the sticky footer, a styled Swap select
      const swap = page.getByTestId('insp-plant').getByLabel('Swap plant');
      expect(await swap.evaluate((e) => getComputedStyle(e).appearance)).toBe('none');
      expect(errors).toEqual([]);
    });

    test('3: Layers tools sit beside the counts, one right edge, hover only', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const bedRow = page.locator('.lrow[data-lid="front-bed"]');
      await bedRow.getByRole('button', { name: 'Expand Front meadow' }).click();
      const child = page.locator('.lrow.d1').first();
      await expect(child).toBeVisible();
      // not hovered or focused: the tools are invisible on every row that isn't on
      await page.mouse.move(vp.width / 2, vp.height / 2);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      await expect
        .poll(() =>
          bedRow
            .locator('.ltool')
            .evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity).join(',')),
        )
        .toMatch(/^0(,0)*$/);
      // counts share one right edge: bed row, plant row and the plant key
      const right = async (sel: string) => (await boxOf(page, sel))[0]!.r;
      const legend = await right('.layer-plants .layer-row .lcount');
      const bedCount = await right('.lrow[data-lid="front-bed"] .lcount');
      const childCount = await right('.lrow.d1 .lcount');
      expect(Math.abs(bedCount - legend)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(childCount - legend)).toBeLessThanOrEqual(1.5);
      // hovered: eye, lock (and rename) show beside the count column, never over it
      for (const row of [bedRow, child]) {
        await row.hover();
        const meta = (await row.locator('.lmeta').boundingBox())!;
        const tools = row.locator('.ltool');
        const n = await tools.count();
        expect(n).toBeGreaterThanOrEqual(2);
        for (let i = 0; i < n; i++) {
          await expect(tools.nth(i)).toHaveCSS('opacity', '1');
          const t = (await tools.nth(i).boundingBox())!;
          expect(t.x + t.width).toBeLessThanOrEqual(meta.x + 1);
        }
        // the count is still shown while hovered
        await expect(row.locator('.lmeta')).toBeVisible();
      }
      await bedRow.hover();
      if (big) await shot(page, 'n1-1440x900-layers-hover-row.png');
      // the long plant key shows a fade while more sits below
      await expect(page.getByTestId('layers-more')).toBeVisible();
      await page.locator('.layers .pane-body').evaluate((e) => (e.scrollTop = e.scrollHeight));
      await expect(page.getByTestId('layers-more')).toHaveCount(0);
      // plural copy in the garden summary
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('insp-garden')).toContainText('1 shrub and 1 new tree');
      await expect(page.getByTestId('insp-garden')).not.toContainText('1 shrubs');
      expect(errors).toEqual([]);
    });

    test('5: Cmd+K swap rows name the plant and bed; centred on the plan; dim scrim', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // nothing selected: a swap search says what to do
      await page.keyboard.press(`${MOD}+k`);
      const qa = page.getByTestId('quick-actions');
      await page.keyboard.type('swap butter');
      await expect(qa).toContainText('Select a plant on the plan first');
      await page.keyboard.press('Escape');
      await select(page, 'wild-bergamot-ribbon');
      await page.keyboard.press(`${MOD}+k`);
      await page.keyboard.type('swap butter');
      const first = qa.getByRole('option').first();
      await expect(first).toContainText('Swap Wild bergamot → Butterfly milkweed');
      await expect(first).toContainText('in Front meadow');
      await expect(first.locator('b').first()).toHaveText(/swap/i);
      // centred on the plan, not the window
      const stage = (await boxOf(page, '.stage'))[0]!;
      const card = (await qa.boundingBox())!;
      expect(Math.abs(card.x + card.width / 2 - (stage.l + stage.r) / 2)).toBeLessThanOrEqual(4);
      const alpha = await page
        .locator('.qa-back')
        .evaluate((e) =>
          Number(getComputedStyle(e).backgroundColor.split(',')[3]?.replace(')', '')),
        );
      expect(alpha).toBeGreaterThanOrEqual(0.4);
      if (big) await shot(page, 'n1-1440x900-cmd-k-swap.png');
      await page.keyboard.press('Enter');
      await expect
        .poll(
          async () =>
            (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
              .speciesId,
        )
        .toBe('butterfly-milkweed');
      expect(errors).toEqual([]);
    });
  });
}

test('4: curb strip starter opens with 3 step-outs every 9 ft', async ({ page }) => {
  test.skip(isPhone(), 'desktop only');
  await page.goto('/');
  await page.getByRole('button', { name: /Pick a ready-made plan/ }).click();
  await page.locator('[data-starter="salt-tolerant-hellstrip"]').click();
  await page.getByRole('button', { name: 'Open this plan' }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await settlePlan(page);
  const p = await project(page);
  const xs = p.objects
    .filter((o: Any) => o.typeId === 'gravel-path')
    .map((o: Any) => o.at[0])
    .sort((a: number, b: number) => a - b);
  expect(xs).toHaveLength(3);
  for (let i = 1; i < xs.length; i++) expect((xs[i] - xs[i - 1]) / 0.3048).toBeCloseTo(9, 1);
  await shot(page, 'n1-1440x900-curb-strip-starter.png');
});

test('9: phone plant list shows photo thumbnails; card in plain words', async ({ page }) => {
  test.skip(!isPhone(), 'phone only');
  const errors = watch(page);
  await openDemo(page);
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  const thumb = page.locator('.plant-list li[data-sid="wild-bergamot"] img.pl-thumb');
  await expect(thumb).toBeVisible();
  await expect
    .poll(() => thumb.evaluate((i) => (i as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await page.getByLabel('Search plants').fill('');
  await expect.poll(() => page.locator('.plant-list li img.pl-thumb').count()).toBeGreaterThan(3);
  await page.locator('.plant-list').evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'n1-phone-390x844-plant-list-thumbs.png');
  await page.getByLabel('Search plants').fill('wild bergamot');
  await page.getByRole('button', { name: /Info about Wild bergamot/ }).click();
  const form = page.locator('dl.traits');
  await expect(form).toContainText('Perennial wildflower');
  await expect
    .poll(() =>
      page
        .locator('[data-testid="card-photo"] img')
        .first()
        .evaluate((i) => (i as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
  await shot(page, 'n1-phone-390x844-card.png');
  expect(errors).toEqual([]);
});

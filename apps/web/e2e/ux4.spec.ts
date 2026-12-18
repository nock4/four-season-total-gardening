/**
 * UX-4 polish and power, desktop at 1440x900 and 1280x800 (phones keep their layout):
 * the action bar (opaque, centred, never truncated), the Inspector photo actually loaded,
 * Layers hover toggles and count column, the sticky Inspector footer, the bed fit list,
 * the library drag footprint, plain card wording, the zoom rail, check pins (click selects),
 * Cmd+K quick actions, the "?" shortcut sheet, the first-run hint and label declutter.
 * SHOTS_DIR saves screenshots.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { settlePlan } from './plan';

type Vec2 = [number, number];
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
const lastLabel = async (page: Page) => (await state(page)).session.past.at(-1)?.label;
const run = (page: Page, cmds: unknown[], label: string) =>
  page.evaluate(([c, l]) => (window as Any).__fstgApp.run(c, l), [cmds, label] as const);
const toPage = async (page: Page, w: Vec2) => {
  await settlePlan(page);
  return page.evaluate((w) => (window as Any).__fstgPlan.toPage(w), w) as Promise<Vec2>;
};
const undo = (page: Page) => page.keyboard.press(`${MOD}+z`);

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** The most central page point where a click picks `id`, clear of bars, chips and panels. */
async function spotFor(page: Page, id: string): Promise<Vec2> {
  await settlePlan(page);
  const p = await page.evaluate((id) => {
    const plan = document.querySelector('svg.plan')!;
    const els = [...plan.querySelectorAll(`.world [data-id="${CSS.escape(id)}"]`)];
    if (!els.length) return null;
    const r = els
      .map((e) => {
        const b = e.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
      })
      .reduce((a, b) => ({
        left: Math.min(a.left, b.left),
        top: Math.min(a.top, b.top),
        right: Math.max(a.right, b.right),
        bottom: Math.max(a.bottom, b.bottom),
      }));
    const pr = plan.getBoundingClientRect();
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    let best: [number, number] | null = null;
    let bd = Infinity;
    for (let i = 0; i <= 24; i++)
      for (let j = 0; j <= 24; j++) {
        const x = r.left + ((r.right - r.left) * i) / 24;
        const y = r.top + ((r.bottom - r.top) * j) / 24;
        if (x < pr.left + 20 || x > pr.right - 90 || y < pr.top + 60 || y > pr.bottom - 140)
          continue;
        const top = document.elementFromPoint(x, y);
        if (!top || !top.closest('svg.plan') || top.closest('[data-handle]')) continue;
        if ((window as Any).__fstgPlan.pickAt(x, y) !== id) continue;
        const d = Math.hypot(x - cx, y - cy);
        if (d < bd) {
          bd = d;
          best = [x, y];
        }
      }
    return best;
  }, id);
  if (!p) throw new Error(`no clickable spot for ${id}`);
  return p as Vec2;
}

async function clickItem(page: Page, id: string, mods: string[] = []) {
  // a plain click starts from no selection, so a repeat click on the same spot doesn't
  // cycle down the stack (UX-2 click cycling)
  if (!mods.length) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('Escape');
  }
  const q = await spotFor(page, id);
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.click(q[0], q[1]);
  for (const m of mods) await page.keyboard.up(m);
  if (!mods.length) await expect.poll(async () => (await state(page)).multi).toEqual([id]);
}

/** The demo yard plus a bench and a bare bed in the back yard (for library drops). */
async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await run(
    page,
    [
      {
        type: 'addBed',
        bed: {
          id: 'side-bed',
          polygon: [
            [12.5, 2],
            [17, 2],
            [17, 7],
            [12.5, 7],
          ],
        },
      },
      {
        type: 'placeObject',
        object: { id: 'bench-t', typeId: 'bench', at: [16, 11], rotation: 0 },
      },
    ],
    'Test setup',
  );
  await page.keyboard.press('Escape');
  await settlePlan(page);
}

/** Press on a library row and drag it to a plan point (metres) in small steps. */
async function dragRow(
  page: Page,
  sid: string,
  to: Vec2,
  opts: { hold?: () => Promise<void> } = {},
) {
  const row = page.locator(`.plant-list li[data-sid="${sid}"] .pl-names strong`).first();
  await row.scrollIntoViewIfNeeded();
  const b = (await row.boundingBox())!;
  const target = await toPage(page, to);
  await page.mouse.move(b.x + 10, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + b.height / 2, { steps: 3 });
  await page.mouse.move(target[0], target[1], { steps: 12 });
  await opts.hold?.();
  await page.mouse.up();
}

/** Every bed name on the plan sits inside its own bed's box (no stacking outside the lot). */
async function expectBedNamesInside(page: Page) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const g of document.querySelectorAll('svg.plan .lblg.lbl-bed')) {
      const key = g.getAttribute('data-key');
      const bed = key && document.querySelector(`svg.plan .world [data-id="${CSS.escape(key)}"]`);
      if (!bed) continue;
      const a = g.querySelector('text')!.getBoundingClientRect();
      const b = bed.getBoundingClientRect();
      if (
        a.left < b.left - 2 ||
        a.right > b.right + 2 ||
        a.top < b.top - 2 ||
        a.bottom > b.bottom + 2
      )
        out.push(`${key}: ${g.textContent}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
}

/** Wait until an <img> has really decoded (naturalWidth > 0). */
async function imgLoaded(page: Page, sel: string) {
  const img = page.locator(sel).first();
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}

const rect = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
    });

for (const vp of [
  { width: 1440, height: 900, tag: '1440' },
  { width: 1280, height: 800, tag: '1280' },
]) {
  test.describe(`desktop ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, serviceWorkers: 'block' });
    test.beforeEach(() => test.skip(isPhone(), 'desktop only'));
    const big = vp.tag === '1440';

    test('A1 A2 A7 A8: plant selected: photo loaded, opaque centred action bar, plain card words, rail', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      if (!big) await shot(page, 'ux4-1280x800-demo-yard.png');
      await clickItem(page, 'wild-bergamot-ribbon');
      // A2: the Inspector photo has really loaded
      await imgLoaded(page, '[data-testid="insp-plant"] [data-testid="card-photo"] img');
      // A1: an opaque kinari pill (docs/design/THEME.md), centred on the selection, nothing truncated
      const bar = page.getByTestId('action-bar');
      await expect(bar).toBeVisible();
      await expect(bar).toHaveCSS('background-color', 'rgb(248, 243, 231)');
      await expect(bar).toHaveCSS('opacity', '1');
      const b = await rect(page, '[data-testid="action-bar"]');
      const sel = await page.evaluate(() => {
        const r = [...document.querySelectorAll('.sel-svg .sel')].map((e) =>
          e.getBoundingClientRect(),
        );
        const x0 = Math.min(...r.map((q) => q.left));
        const x1 = Math.max(...r.map((q) => q.right));
        const y0 = Math.min(...r.map((q) => q.top));
        return { cx: (x0 + x1) / 2, top: y0 };
      });
      expect(Math.abs(b.x + b.w / 2 - sel.cx)).toBeLessThan(4);
      expect(b.b).toBeLessThanOrEqual(sel.top);
      expect(b.w).toBeLessThan(320);
      const clipped = await bar.evaluate(
        (el) =>
          [...el.querySelectorAll('button, span')].filter((c) => c.scrollWidth > c.clientWidth + 1)
            .length,
      );
      expect(clipped).toBe(0);
      await expect(bar.getByRole('button', { name: 'Duplicate' })).toHaveAttribute('title', /⌘D/);
      // the bar stays clear of the zoom rail and inside the plan
      const plan = await rect(page, 'svg.plan');
      const rail = await rect(page, '.navctl');
      expect(b.x).toBeGreaterThanOrEqual(plan.x);
      expect(b.r <= rail.x || b.y > rail.b || b.b < rail.y).toBe(true);
      // A7: header sizes in ft+in, never decimal feet
      await expect(page.getByTestId('insp-plant')).not.toContainText(/\d\.\d ft/);
      if (big) await shot(page, 'ux4-1440x900-plant-selected-photo-action-bar.png');
      // A7: the full card says the form in plain words
      await page.getByTestId('insp-plant').getByRole('button', { name: 'Full plant info' }).click();
      await expect(page.locator('dl.traits')).toContainText('Perennial wildflower');
      await expect(page.locator('dl.traits')).not.toContainText('pollinators (');
      await page.keyboard.press('Escape');
      // A8: rail tooltips name the toggles; fit leaves room for the rail
      await expect(page.getByTestId('numbers-toggle')).toHaveAttribute('title', /Plant numbers/);
      await expect(page.getByRole('button', { name: 'Fit the lot in view' })).toHaveAttribute(
        'title',
        /⇧1/,
      );
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+Digit1');
      await settlePlan(page);
      const lotRight = await page.evaluate(() => {
        const p = (window as Any).__fstgApp.getState().session.project;
        const xs = p.site.lot.map((v: Vec2) => v[0]);
        const ys = p.site.lot.map((v: Vec2) => v[1]);
        return (window as Any).__fstgPlan.toPage([Math.max(...xs), Math.max(...ys)])[0];
      });
      expect(lotRight).toBeLessThan((await rect(page, '.navctl')).x);
      expect(errors).toEqual([]);
    });

    test('A3 A4 A5 A6: Layers hover, sticky footer, fit list for the bed, library drag footprint', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // A3: count + mode column, distinct zone names, empty bed shows 0
      const layers = page.locator('.layers');
      await expect(layers.locator('.lrow', { hasText: 'Sun zone · 8 h' })).toHaveCount(1);
      await expect(layers.locator('.lrow', { hasText: 'Sun zone · 2 h' })).toHaveCount(1);
      await expect(layers.locator('.lrow[data-lid="side-bed"] .lcount')).toHaveText('0');
      await layers.getByRole('button', { name: 'Expand Front meadow' }).click();
      const drow = layers.locator('.lrow[data-lid="wild-bergamot-ribbon"]');
      await expect(drow.locator('.lcount')).toHaveText('18');
      await expect(drow.locator('.lmeta svg')).toHaveCount(1);
      // toggles hidden until hover, then shown; keyboard focus shows them too
      const eye = drow.getByRole('button', { name: /^Hide / });
      await expect(eye).toHaveCSS('opacity', '0');
      await drow.hover();
      await expect(eye).toHaveCSS('opacity', '1');
      if (big) await shot(page, 'ux4-1440x900-layers-hover-toggles.png');
      await page.mouse.move(5, 5);
      await eye.focus();
      await expect(eye).toHaveCSS('opacity', '1');
      await eye.click();
      await expect(drow).toHaveClass(/is-hidden/);
      // a hidden row keeps its eye showing, even without hover
      await page.mouse.move(5, 5);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      const show = drow.getByRole('button', { name: /^Show / });
      await expect(show).toHaveCSS('opacity', '1');
      await show.click();
      await expect(drow).not.toHaveClass(/is-hidden/);

      // A4 + A5: the bare bed: named fit list with chips and sizes, footer fully on screen
      await layers.locator('.lrow[data-lid="side-bed"] .lname-btn').click();
      const bed = page.getByTestId('insp-bed');
      await expect(bed.getByTestId('fit-head')).toContainText('Best fits for Bed 4');
      await expect(bed.getByLabel('Bed name')).toHaveValue('Bed 4');
      const rows = bed.getByRole('list', { name: 'Plants that fit this bed' }).locator('li');
      expect(await rows.count()).toBeGreaterThan(3);
      for (let i = 0; i < 3; i++) {
        await expect(rows.nth(i).locator('.fit')).toHaveText(/Good|OK/);
        await expect(rows.nth(i).locator('.fl-size')).toContainText('tall');
      }
      const del = bed.getByRole('button', { name: 'Delete' });
      await expect(del).toBeInViewport({ ratio: 1 });
      const foot = await rect(page, '[data-testid="insp-bed"] .insp-actions');
      expect(foot.b).toBeLessThanOrEqual(vp.height + 0.5);
      if (big) await shot(page, 'ux4-1440x900-bed-selected-fit-list-footer.png');

      // A6: drag from the library: row lifted, footprint to scale, ghost names the bed
      await page.keyboard.press('Escape');
      await page.getByRole('tab', { name: 'Plants' }).click();
      await page.getByLabel('Search plants').fill('fox sedge');
      const n0 = (await project(page)).planting.plants.length;
      await dragRow(page, 'fox-sedge', [14.7, 4.5], {
        hold: async () => {
          await expect(page.getByTestId('lib-ghost')).toContainText('Place one Fox sedge in Bed 4');
          const f = page.getByTestId('lib-foot');
          await expect(f).toBeVisible();
          const fw = await f.evaluate((e) => e.getBoundingClientRect().width);
          const k = await page.evaluate(() => (window as Any).__fstgPlan.view().k);
          // the fox sedge's spread at the plan's scale (never smaller than 12 px to stay visible)
          const spread = 0.4572; // fox sedge spreads 18 in
          expect(fw).toBeGreaterThanOrEqual(12);
          expect(fw).toBeLessThan(Math.max(13, spread * k * 2));
          await expect(page.locator('.plant-list li.lib-src')).toHaveCount(1);
          if (big) await shot(page, 'ux4-1440x900-library-drag-footprint.png');
        },
      });
      await expect(page.getByTestId('lib-foot')).toHaveCount(0);
      await expect(page.locator('.lib-src')).toHaveCount(0);
      expect((await project(page)).planting.plants.length).toBe(n0 + 1);
      await undo(page);
      expect((await project(page)).planting.plants.length).toBe(n0);
      expect(errors).toEqual([]);
    });

    test('C: check pins select their item; Cmd+K runs actions; "?" shows the shortcuts', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // pins: one per item with a problem; clicking selects it
      const pins = page.getByTestId('check-pin');
      expect(await pins.count()).toBeGreaterThan(0);
      if (big) await shot(page, 'ux4-1440x900-check-pins.png');
      const first = pins.first();
      // zoomed out a little, nearby pins merge: a pin selects every item it stands for
      const ids = (await first.getAttribute('data-items'))!.split(' ');
      await first.click();
      await expect.poll(async () => (await state(page)).multi).toEqual(ids);
      await page.keyboard.press('Escape');
      // the rail toggles them
      await page.getByTestId('pins-toggle').click();
      await expect(pins).toHaveCount(0);
      await page.getByTestId('pins-toggle').click();
      expect(await pins.count()).toBeGreaterThan(0);

      // Cmd+K: toggle zones
      const zones0 = (await state(page)).showZones;
      await page.keyboard.press(`${MOD}+k`);
      const qa = page.getByTestId('quick-actions');
      await expect(qa).toBeVisible();
      await expect(qa.getByRole('combobox')).toBeFocused();
      await page.keyboard.type('zones');
      await expect(qa.getByRole('option').first()).toContainText('zones');
      await page.keyboard.press('Enter');
      await expect(qa).toHaveCount(0);
      expect((await state(page)).showZones).toBe(!zones0);
      // Cmd+K: fit garden
      const fit0 = (await state(page)).fitRev;
      await page.keyboard.press(`${MOD}+k`);
      await page.keyboard.type('fit garden');
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await state(page)).fitRev).toBe(fit0 + 1);
      // Cmd+K: swap the selected drift to another plant (one command, one undo)
      await clickItem(page, 'wild-bergamot-ribbon');
      await page.keyboard.press(`${MOD}+k`);
      await page.keyboard.type('swap to butterfly milk');
      await expect(qa.getByRole('option').first()).toContainText(
        'Swap Wild bergamot → Butterfly milkweed',
      );
      if (big) await shot(page, 'ux4-1440x900-cmd-k.png');
      await page.keyboard.press('Enter');
      const sp = async () =>
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
          .speciesId;
      await expect.poll(sp).toBe('butterfly-milkweed');
      expect(await lastLabel(page)).toBe('Swap to Butterfly milkweed');
      await undo(page);
      await expect.poll(sp).toBe('wild-bergamot');
      // Cmd+K: Esc closes without running anything
      await page.keyboard.press(`${MOD}+k`);
      await expect(qa).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(qa).toHaveCount(0);

      // "?" opens the shortcut sheet; Esc closes it
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      await page.keyboard.press('Shift+?');
      const sheet = page.getByTestId('shortcut-sheet');
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Draw a bed');
      await expect(sheet).toContainText('Quick actions');
      if (big) await shot(page, 'ux4-1440x900-shortcut-sheet.png');
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      // toolbar tooltips carry the shortcut key
      await expect(page.locator('.desk-bar [data-tool="bed"]')).toHaveAttribute('data-key', 'B');
      expect(errors).toEqual([]);
    });

    test('B: labels declutter when zoomed out; first-run hint on an empty plan', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      await page.getByTestId('numbers-toggle').click();
      await expect(page.getByTestId('numbers-toggle')).toHaveAttribute('aria-pressed', 'true');
      await settlePlan(page);
      await expect.poll(() => page.locator('svg.plan .lbl-num').count()).toBeGreaterThan(0);
      // labels are halo text, not boxes
      expect(await page.locator('svg.plan .lblg rect.pill').count()).toBe(0);
      for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
      await settlePlan(page);
      const k = await page.evaluate(() => (window as Any).__fstgPlan.view().k);
      expect(k).toBeLessThan(9);
      await expect(page.locator('svg.plan .lblg.lbl-num')).toHaveCount(0);
      await expect(page.locator('svg.plan .lblg.lbl-tiny')).toHaveCount(0);
      // bed names shrink, abbreviate or drop out; never outside their own bed (N1)
      await expectBedNamesInside(page);
      await page.getByTestId('numbers-toggle').click();
      if (big) await shot(page, 'ux4-1440x900-demo-zoomed-out-decluttered.png');

      // a new, empty garden: a dismissible hint that says what to press
      await page.goto('/');
      await page.getByRole('button', { name: /More options/ }).click();
      await page.getByRole('button', { name: /Blank garden/ }).click();
      await page.getByRole('button', { name: 'Create garden' }).click();
      const hint = page.getByTestId('plan-empty');
      await expect(hint).toContainText('Press B to draw a bed');
      await hint.getByRole('button', { name: 'Dismiss this hint' }).click();
      await expect(hint).toHaveCount(0);
      await page.reload();
      await expect(page.locator('svg.plan')).toBeVisible();
      await expect(page.getByTestId('plan-empty')).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test('A2: a photo that fails to load collapses its box and credit', async ({ page }) => {
      // photos may come from the service worker cache, which page.route can't see
      await page.context().route('**/photos/wild-bergamot/**', (r) => r.abort());
      await page.route('**/photos/wild-bergamot/**', (r) => r.abort());
      await openDemo(page);
      await clickItem(page, 'wild-bergamot-ribbon');
      await expect(page.getByTestId('insp-plant')).toBeVisible();
      await expect(page.getByTestId('insp-plant').getByTestId('card-photo')).toHaveCount(0);
      await expect(page.getByTestId('insp-plant').getByTestId('photo-credit')).toHaveCount(0);
    });
  });
}

test('curb strip starter: step-outs every 8-10 ft', async ({ page }) => {
  test.skip(isPhone(), 'desktop only');
  await page.goto('/');
  await page.getByRole('button', { name: /Pick a ready-made plan/ }).click();
  await page.locator('[data-starter="salt-tolerant-hellstrip"]').click();
  await page.getByRole('button', { name: 'Open this plan' }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await settlePlan(page);
  const p = await project(page);
  const gaps = p.objects.filter((o: Any) => o.typeId === 'gravel-path');
  const bed = p.planting.beds[0];
  const xs = bed.polygon.map((v: Vec2) => v[0]);
  const lenFt = (Math.max(...xs) - Math.min(...xs)) / 0.3048;
  expect(gaps.length).toBeGreaterThanOrEqual(Math.floor(lenFt / 10) - 1);
  const cx = gaps.map((o: Any) => o.at[0]).sort((a: number, b: number) => a - b);
  for (let i = 1; i < cx.length; i++) {
    const ft = (cx[i] - cx[i - 1]) / 0.3048;
    expect(ft).toBeGreaterThan(7.5);
    expect(ft).toBeLessThan(10.5);
  }
  await shot(page, 'ux4-1440x900-curb-strip-starter.png');
});

test('phone: demo yard and plant card unchanged, photo loaded', async ({ page }) => {
  test.skip(!isPhone(), 'phone only');
  const errors = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  await settlePlan(page);
  // phones keep the Plants/Details tabs and no desktop power UI
  await expect(page.getByTestId('check-pin')).toHaveCount(0);
  await expect(page.getByTestId('action-bar')).toHaveCount(0);
  await shot(page, 'ux4-phone-390x844-demo-yard.png');
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  await page.getByRole('button', { name: /Info about Wild bergamot/ }).click();
  await imgLoaded(page, '[data-testid="card-photo"] img');
  await expect(page.locator('dl.traits')).toContainText('Perennial wildflower');
  await shot(page, 'ux4-phone-390x844-card.png');
  expect(errors).toEqual([]);
});

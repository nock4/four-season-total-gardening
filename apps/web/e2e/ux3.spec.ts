/**
 * UX-3 desktop Inspector and Layers at 1440x900 and 1280x800: the Inspector follows the
 * selection (Garden, plant card with photo, bed fit list, thing fields, multi summary) and
 * every field edit is one undoable command; library thumbnails and drag to the plan (onto
 * a bed places one, onto a drift swaps it, each one undo); the Layers tree (select, hover,
 * hide, lock, rename) and the plant legend; the floating action bar and right-click menu;
 * the plant numbers toggle. Phones: the plant card still shows its photo.
 * Test points come from __fstgPlan.pickAt and stay clear of the floating bar and chips.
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
  await page.screenshot({ path: join(SHOTS, name) });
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

/** The centre of an item's outline (plan metres). */
async function centreOf(page: Page, id: string): Promise<Vec2> {
  const p = await project(page);
  const it = [...p.planting.drifts, ...p.planting.beds].find((x: Any) => x.id === id);
  const xs = it.polygon.map((v: Vec2) => v[0]);
  const ys = it.polygon.map((v: Vec2) => v[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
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

const boxesOverlap = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; w: number; h: number },
) => a.x < b.x + b.w && a.x + a.width > b.x && a.y < b.y + b.h && a.y + a.height > b.y;

for (const vp of [
  { width: 1440, height: 900, tag: '1440' },
  { width: 1280, height: 800, tag: '1280' },
]) {
  test.describe(`desktop ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });
    test.beforeEach(() => test.skip(isPhone(), 'desktop only'));
    const big = vp.tag === '1440';

    test('inspector follows the selection; each field edit is one undoable command', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // nothing selected: the Garden summary (today's Totals) with a checks line
      await expect(page.getByRole('tab', { name: 'Garden' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByRole('tab')).toHaveText(['Garden', 'Plants', 'Ask AI']);
      await expect(page.getByTestId('insp-garden')).toContainText('plant cost');
      await expect(page.locator('.checks-line')).toBeVisible();
      if (big) await shot(page, 'ux3-1440x900-garden-view.png');

      // a drift: the plant card with its photo first, count and spacing fields
      await clickItem(page, 'wild-bergamot-ribbon');
      await expect(page.getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const card = page.getByTestId('insp-plant');
      await expect(card.locator('.insp-title')).toHaveText('Wild bergamot');
      const img = card.getByTestId('card-photo').locator('img');
      await expect(img).toBeVisible();
      await expect
        .poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      await expect(card.getByTestId('photo-credit')).toContainText('Photo:');
      await expect(page.getByTestId('action-bar')).toBeVisible();
      if (big) await shot(page, 'ux3-1440x900-plant-selected-card-action-bar.png');
      const count0 = (await project(page)).planting.drifts.find(
        (d: Any) => d.id === 'wild-bergamot-ribbon',
      ).count;
      const count = card.getByLabel('Count');
      await count.fill(String(count0 + 7));
      await count.press('Enter');
      await expect
        .poll(
          async () =>
            (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
              .count,
        )
        .toBe(count0 + 7);
      expect(await lastLabel(page)).toBe('Set plant count');
      await page.locator('svg.plan').hover({ position: { x: 5, y: 5 } });
      await undo(page);
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
          .count,
      ).toBe(count0);
      await card.getByLabel('Swap plant').selectOption({ label: 'Butterfly milkweed' });
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
          .speciesId,
      ).toBe('butterfly-milkweed');
      await undo(page);
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'wild-bergamot-ribbon')
          .speciesId,
      ).toBe('wild-bergamot');

      // a bed: conditions, plants that fit (with thumbnails), rename, + adds one
      await page.keyboard.press('Escape');
      await clickItem(page, 'side-bed');
      const bed = page.getByTestId('insp-bed');
      await expect(bed.getByTestId('bed-conds')).toContainText('Sun');
      const fits = bed.getByRole('list', { name: 'Plants that fit this bed' }).locator('li');
      expect(await fits.count()).toBeGreaterThan(3);
      await expect(fits.first().getByTestId('pl-thumb')).toBeVisible();
      if (big) await shot(page, 'ux3-1440x900-bed-selected-fit-list.png');
      const name = bed.getByLabel('Bed name');
      await name.fill('Side strip');
      await name.press('Enter');
      await expect
        .poll(
          async () =>
            (await project(page)).planting.beds.find((b: Any) => b.id === 'side-bed').label,
        )
        .toBe('Side strip');
      expect(await lastLabel(page)).toBe('Rename bed');
      const before = (await project(page)).planting;
      await fits
        .first()
        .getByRole('button', { name: /^Add one / })
        .click();
      const after = (await project(page)).planting;
      const added =
        after.plants.length + after.woody.length - before.plants.length - before.woody.length;
      expect(added).toBe(1);
      await page.locator('svg.plan').hover({ position: { x: 5, y: 5 } });
      await undo(page);
      await undo(page);
      expect(
        (await project(page)).planting.beds.find((b: Any) => b.id === 'side-bed').label,
      ).toBeUndefined();

      // a thing: width, depth and rotation as fields (resizeObject / updateItem)
      await page.keyboard.press('Escape');
      await clickItem(page, 'bench-t');
      const thing = page.getByTestId('insp-object');
      await expect(thing.getByLabel('Length')).toBeVisible();
      await thing.getByLabel('Depth').fill('3');
      await thing.getByLabel('Depth').press('Enter');
      await expect
        .poll(
          async () =>
            (await project(page)).objects.find((o: Any) => o.id === 'bench-t').params?.depth,
        )
        .toBeCloseTo(0.914, 2);
      await thing.getByLabel('Rotation').fill('30');
      await thing.getByLabel('Rotation').press('Enter');
      await expect
        .poll(
          async () => (await project(page)).objects.find((o: Any) => o.id === 'bench-t').rotation,
        )
        .toBeCloseTo(Math.PI / 6, 3);
      if (big) await shot(page, 'ux3-1440x900-bench-selected-fields.png');
      await page.locator('svg.plan').hover({ position: { x: 5, y: 5 } });
      await undo(page);
      await undo(page);
      const bench = (await project(page)).objects.find((o: Any) => o.id === 'bench-t');
      expect(bench.rotation).toBe(0);
      expect(bench.params?.depth).toBeUndefined();

      // several: a summary whose header matches the "N selected" chip
      await page.keyboard.press('Escape');
      await clickItem(page, 'wild-bergamot-ribbon');
      await clickItem(page, 'butterfly-milkweed-ribbon', ['Shift']);
      await clickItem(page, 'rough-blazing-star-ribbon', ['Shift']);
      const multi = page.getByTestId('insp-multi');
      await expect(multi.locator('.insp-title')).toHaveText('3 selected');
      await expect(page.getByTestId('sel-count')).toHaveText('3 selected');
      await expect(multi).toContainText('3 drifts');
      if (big) await shot(page, 'ux3-1440x900-multi-select.png');
      expect(errors).toEqual([]);
    });

    test('library: thumbnails, drag onto a bed places one, onto a drift swaps (one undo each)', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      await page.getByRole('tab', { name: 'Plants' }).click();
      const thumbs = page.locator('.plant-list img.pl-thumb');
      expect(await thumbs.count()).toBeGreaterThan(50);
      await expect
        .poll(() => thumbs.first().evaluate((i) => (i as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      // "Use" is a quiet secondary action now
      const use = page.getByRole('button', { name: 'Use Fox sedge' });
      await expect(use).toHaveClass(/use-quiet/);
      await page.getByLabel('Search plants').fill('fox sedge');

      // onto the bare side bed: place one (preview text while dragging)
      const n0 = (await project(page)).planting.plants.length;
      await dragRow(page, 'fox-sedge', [14.7, 4.5], {
        hold: async () => {
          await expect(page.getByTestId('lib-ghost')).toContainText('Place one Fox sedge');
          if (big) await shot(page, 'ux3-1440x900-library-thumbnails-drag.png');
        },
      });
      await expect(page.getByTestId('lib-ghost')).toHaveCount(0);
      const pl = (await project(page)).planting.plants;
      expect(pl.length).toBe(n0 + 1);
      expect(pl.at(-1).speciesId).toBe('fox-sedge');
      expect(await lastLabel(page)).toBe('Place Fox sedge');
      await undo(page);
      expect((await project(page)).planting.plants.length).toBe(n0);

      // onto a drift: preview the swap, commit on drop
      await page.getByRole('tab', { name: 'Plants' }).click();
      await page.getByLabel('Search plants').fill('fox sedge');
      await dragRow(page, 'fox-sedge', await centreOf(page, 'rough-blazing-star-ribbon'), {
        hold: async () => {
          await expect(page.getByTestId('lib-ghost')).toContainText('Swap');
          await expect(page.locator('svg.plan [data-swap-preview]').first()).toBeAttached();
        },
      });
      await expect(page.locator('svg.plan [data-swap-preview]')).toHaveCount(0);
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'rough-blazing-star-ribbon')
          .speciesId,
      ).toBe('fox-sedge');
      expect(await lastLabel(page)).toBe('Swap to Fox sedge');
      await undo(page);
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'rough-blazing-star-ribbon')
          .speciesId,
      ).toBe('rough-blazing-star');
      expect(errors).toEqual([]);
    });

    test('layers: select, hover, hide, lock, rename; legend and tooltip', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const layers = page.getByRole('complementary', { name: 'Layers' });
      await layers.getByRole('button', { name: 'Expand Front meadow' }).click();
      // row click selects on the plan
      await layers.locator('[data-lid="wild-bergamot-ribbon"] .lname-btn').click();
      expect((await state(page)).multi).toEqual(['wild-bergamot-ribbon']);
      // canvas selection highlights its row
      await clickItem(page, 'culvers-root-ribbon');
      await expect(layers.locator('[data-lid="culvers-root-ribbon"]')).toHaveClass(/sel/);
      await expect(layers.locator('[data-lid="culvers-root-ribbon"]')).toBeInViewport();
      // row hover outlines it on the plan
      await layers.locator('[data-lid="rough-blazing-star-ribbon"]').hover();
      await expect(page.getByTestId('hover-outline')).toHaveCount(1);
      // hide: not drawn, not pickable
      const asterAt = await toPage(page, await centreOf(page, 'rough-blazing-star-ribbon'));
      // the eye and lock show when the row is hovered (or when they are on)
      await layers.locator('[data-lid="rough-blazing-star-ribbon"]').hover();
      await layers
        .locator('[data-lid="rough-blazing-star-ribbon"] button[aria-label^="Hide"]')
        .click();
      await expect(
        page.locator('svg.plan .world [data-id="rough-blazing-star-ribbon"]'),
      ).toHaveCount(0);
      expect(
        await page.evaluate(([x, y]) => (window as Any).__fstgPlan.pickAt(x, y), asterAt),
      ).not.toBe('rough-blazing-star-ribbon');
      // lock: drawn but not pickable or draggable
      const bq = await spotFor(page, 'bench-t');
      await layers.locator('[data-lid="bench-t"]').hover();
      await layers.locator('[data-lid="bench-t"] button[aria-label^="Lock"]').click();
      await expect(page.locator('svg.plan .world [data-id="bench-t"]')).toHaveCount(1);
      expect(await page.evaluate(([x, y]) => (window as Any).__fstgPlan.pickAt(x, y), bq)).not.toBe(
        'bench-t',
      );
      await page.mouse.move(bq[0], bq[1]);
      await page.mouse.down();
      await page.mouse.move(bq[0] + 40, bq[1] + 10, { steps: 5 });
      await page.mouse.up();
      expect((await project(page)).objects.find((o: Any) => o.id === 'bench-t').at).toEqual([
        16, 11,
      ]);
      await expect(layers.locator('[data-lid="bench-t"]')).toHaveClass(/is-locked/);
      await expect(layers.locator('[data-lid="rough-blazing-star-ribbon"]')).toHaveClass(
        /is-hidden/,
      );
      if (big) await shot(page, 'ux3-1440x900-layers-hidden-locked.png');
      await layers.locator('[data-lid="bench-t"] button[aria-label^="Unlock"]').click();
      await layers
        .locator('[data-lid="rough-blazing-star-ribbon"] button[aria-label^="Show"]')
        .click();
      await expect(
        page.locator('svg.plan .world [data-id="rough-blazing-star-ribbon"]'),
      ).toHaveCount(1);
      // rename a bed inline
      await layers.locator('[data-lid="side-bed"]').hover();
      await layers.getByRole('button', { name: 'Rename Bed 4' }).click();
      const input = layers.getByLabel('Name for Bed 4');
      await input.fill('Side bed');
      await input.press('Enter');
      await expect(layers.locator('[data-lid="side-bed"] .lname')).toHaveText('Side bed');
      expect(await lastLabel(page)).toBe('Rename bed');
      await page.locator('svg.plan').hover({ position: { x: 5, y: 5 } });
      await undo(page);
      expect(
        (await project(page)).planting.beds.find((b: Any) => b.id === 'side-bed').label,
      ).toBeUndefined();
      // legend: hovering a species outlines every one; clicking selects them all
      const legend = page.getByRole('list', { name: 'Plants in this garden' });
      await legend.getByRole('button', { name: /Prairie dropseed/ }).hover();
      expect(await page.getByTestId('hover-outline').count()).toBeGreaterThan(0);
      await legend.getByRole('button', { name: /Wild bergamot/ }).click();
      const ids = (await project(page)).planting.drifts
        .filter((d: Any) => d.speciesId === 'wild-bergamot')
        .map((d: Any) => d.id);
      expect((await state(page)).multi.sort()).toEqual(ids.sort());
      // hovering a plant on the plan names it
      await page.keyboard.press('Escape');
      const mq = await spotFor(page, 'butterfly-milkweed-ribbon');
      await page.mouse.move(mq[0], mq[1]);
      await expect(page.getByTestId('plan-tip')).toContainText('Butterfly milkweed');
      await expect(legend.locator('li.hl')).toContainText('Butterfly milkweed');
      expect(errors).toEqual([]);
    });

    test('action bar and right-click menu', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      await clickItem(page, 'butterfly-milkweed-ribbon');
      const bar = page.getByTestId('action-bar');
      await expect(bar).toBeVisible();
      // anchored to the selection and never over it
      const bb = (await bar.boundingBox())!;
      const sel = await page.evaluate(() => (window as Any).__fstgPlan.selectionBox());
      expect(boxesOverlap(bb, sel)).toBe(false);
      // UX-4: the bar is a compact icon pill; it names the selection for screen readers
      await expect(bar).toHaveAttribute('aria-label', /Butterfly milkweed/);
      const n = (await project(page)).planting.drifts.length;
      await bar.getByRole('button', { name: 'Duplicate' }).click();
      expect((await project(page)).planting.drifts.length).toBe(n + 1);
      await undo(page);
      expect((await project(page)).planting.drifts.length).toBe(n);
      // bring forward / send back change draw order, one undo each
      await clickItem(page, 'butterfly-milkweed-ribbon');
      const order0 = (await project(page)).planting.drifts.map((d: Any) => d.id);
      await bar.getByRole('button', { name: 'Bring forward' }).click();
      expect((await project(page)).planting.drifts.map((d: Any) => d.id)).not.toEqual(order0);
      await undo(page);
      expect((await project(page)).planting.drifts.map((d: Any) => d.id)).toEqual(order0);
      // swap from the bar
      await clickItem(page, 'butterfly-milkweed-ribbon');
      await bar.getByRole('button', { name: 'Swap plant' }).click();
      await page.getByLabel('Search plants to swap in').fill('fox sedge');
      await page.getByLabel('Search plants to swap in').press('Enter');
      expect(
        (await project(page)).planting.drifts.find((d: Any) => d.id === 'butterfly-milkweed-ribbon')
          .speciesId,
      ).toBe('fox-sedge');
      await undo(page);
      // More… holds copy, paste and select same species
      await clickItem(page, 'butterfly-milkweed-ribbon');
      await bar.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: /Select all Butterfly milkweed/ }).click();
      expect((await state(page)).multi).toContain('butterfly-milkweed-ribbon');
      // lock from the bar, delete from the bar (each undoable / reversible)
      await page.keyboard.press('Escape');
      await expect.poll(async () => (await state(page)).multi).toEqual([]);
      await clickItem(page, 'butterfly-milkweed-ribbon');
      await bar.getByRole('button', { name: 'Delete' }).click();
      expect(
        (await project(page)).planting.drifts.some(
          (d: Any) => d.id === 'butterfly-milkweed-ribbon',
        ),
      ).toBe(false);
      await undo(page);
      await clickItem(page, 'butterfly-milkweed-ribbon');
      await bar.getByRole('button', { name: 'Lock' }).click();
      expect((await state(page)).locked).toContain('butterfly-milkweed-ribbon');
      expect((await state(page)).multi).toEqual([]);
      await page.evaluate(() => (window as Any).__fstgApp.setState({ locked: [] }));
      // right-click: selects what is under the pointer and offers the same actions
      const q = await spotFor(page, 'culvers-root-ribbon');
      await page.mouse.click(q[0], q[1], { button: 'right' });
      const menu = page.getByTestId('ctx-menu');
      await expect(menu).toBeVisible();
      expect((await state(page)).multi).toEqual(['culvers-root-ribbon']);
      for (const item of ['Swap plant…', 'Duplicate', 'Copy', 'Paste', 'Select all', 'Delete'])
        await expect(
          menu.getByRole('menuitem', { name: new RegExp(`^${item}`) }).first(),
        ).toBeVisible();
      // the menu stays inside the plan (never under the Inspector)
      const mb = (await menu.boundingBox())!;
      const pb = (await page.locator('svg.plan').boundingBox())!;
      expect(mb.x + mb.width).toBeLessThanOrEqual(pb.x + pb.width);
      expect(mb.y + mb.height).toBeLessThanOrEqual(pb.y + pb.height);
      await page.waitForTimeout(200); // let the bar's 120 ms fade-in finish for the picture
      if (big) await shot(page, 'ux3-1440x900-context-menu.png');
      await menu.getByRole('menuitem', { name: 'Copy', exact: true }).click();
      await expect(menu).toHaveCount(0);
      const total = (await project(page)).planting.drifts.length;
      await page.mouse.click(q[0], q[1], { button: 'right' });
      await page
        .getByTestId('ctx-menu')
        .getByRole('menuitem', { name: 'Paste', exact: true })
        .click();
      expect((await project(page)).planting.drifts.length).toBe(total + 1);
      await undo(page);
      await page.mouse.click(q[0], q[1], { button: 'right' });
      await page
        .getByTestId('ctx-menu')
        .getByRole('menuitem', { name: 'Select all', exact: true })
        .click();
      expect((await state(page)).multi.length).toBeGreaterThan(5);
      expect(errors).toEqual([]);
    });

    test('plant numbers are off on screen until switched on', async ({ page }) => {
      await openDemo(page);
      await expect(page.locator('svg.plan text.lbl-num')).toHaveCount(0);
      await page.getByTestId('numbers-toggle').click();
      expect(await page.locator('svg.plan text.lbl-num').count()).toBeGreaterThan(0);
      await page.getByTestId('numbers-toggle').click();
      await expect(page.locator('svg.plan text.lbl-num')).toHaveCount(0);
    });
  });
}

test('phone: the plant card shows its photo', async ({ page }) => {
  test.skip(!isPhone(), 'phone only');
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('wild bergamot');
  await page.getByRole('button', { name: /Info about Wild bergamot/ }).click();
  const img = page.getByTestId('card-photo').locator('img');
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((i) => (i as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await shot(page, 'ux3-phone-390x844-card-photo.png');
});

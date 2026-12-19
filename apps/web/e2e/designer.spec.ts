import { expect, test, type Page } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { planToPage, pickTool, setMode } from './plan';

const isPhone = () => test.info().project.name === 'phone';

type Vec2 = [number, number];
interface AppState {
  saved: string;
  session: {
    project: {
      id: string;
      site: { lot: Vec2[] };
      planting: {
        beds: { id: string }[];
        drifts: { id: string; count: number; speciesId: string }[];
      };
    };
  } | null;
}

const SHOTS = process.env.SHOTS_DIR;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

const state = (page: Page) =>
  page.evaluate(() => {
    const g = (window as unknown as { __fstgApp: { getState: () => unknown } }).__fstgApp;
    return JSON.parse(JSON.stringify(g.getState())) as unknown;
  }) as Promise<AppState>;

/** Tap a plan point given in metres. */
async function tap(page: Page, w: Vec2) {
  const p = await planToPage(page, w);
  if (test.info().project.name === 'phone') await page.touchscreen.tap(p[0], p[1]);
  else await page.mouse.click(p[0], p[1]);
}

async function drawPoly(page: Page, pts: Vec2[]) {
  for (const p of pts) await tap(page, p);
  // every tap became its own corner (none merged by snapping or a view change)
  const draft = await page.evaluate(() => {
    const g = (window as unknown as { __fstgApp: { getState: () => { draft: Vec2[] } } }).__fstgApp;
    return g.getState().draft;
  });
  expect(draft.length, JSON.stringify(draft)).toBe(pts.length);
  expect(new Set(draft.map((d) => d.join(','))).size, JSON.stringify(draft)).toBe(pts.length);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
}

async function openPanel(page: Page, name: RegExp) {
  await page.getByRole('tab', { name }).click();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}

test('create, draw, plant, undo/redo, reload, export/import', async ({ page }) => {
  const errors = watchErrors(page);
  page.on('dialog', (d) => void d.accept());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Four Seasons Total Gardening' })).toBeVisible();

  // new project
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByLabel('Name').fill('Test garden');
  await page.getByRole('button', { name: 'Create garden' }).click();
  await expect(page.getByRole('heading', { name: 'Test garden' })).toBeVisible();

  // draw the lot by tapping corners (feet grid snapping: use whole feet)
  const ft = 0.3048;
  await pickTool(page, 'lot', isPhone());
  await drawPoly(page, [
    [0, 0],
    [60 * ft, 0],
    [60 * ft, 100 * ft],
    [0, 100 * ft],
  ]);
  let s = await state(page);
  expect(s.session!.project.site.lot).toHaveLength(4);
  expect(s.session!.project.site.lot[2]![0]).toBeCloseTo(60 * ft, 2);

  // add a bed in Plant mode
  await setMode(page, 'Plant', isPhone());
  await pickTool(page, 'bed', isPhone());
  await drawPoly(page, [
    [10 * ft, 10 * ft],
    [40 * ft, 10 * ft],
    [40 * ft, 30 * ft],
    [10 * ft, 30 * ft],
  ]);
  s = await state(page);
  expect(s.session!.project.planting.beds).toHaveLength(1);

  // pick a plant from the palette and draw a drift
  await openPanel(page, /Plants/);
  await page.getByLabel('Search plants').fill('bergamot');
  await page.getByRole('button', { name: 'Use Wild bergamot' }).click();
  await drawPoly(page, [
    [12 * ft, 12 * ft],
    [24 * ft, 12 * ft],
    [24 * ft, 22 * ft],
    [12 * ft, 22 * ft],
  ]);
  s = await state(page);
  const drift = s.session!.project.planting.drifts[0]!;
  expect(drift.speciesId).toBe('wild-bergamot');
  expect(drift.count).toBeGreaterThan(0);
  // the drift carries its plant-key number (desktop: numbers are a view setting, off by default)
  if (!isPhone()) await page.getByTestId('numbers-toggle').click();
  await expect(page.locator('text.lbl-num', { hasText: /^1$/ })).toBeVisible();

  // undo / redo
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await state(page)).session!.project.planting.drifts).toHaveLength(0);
  if (test.info().project.name === 'phone') {
    // narrow screens keep Redo in the project menu
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: 'Redo' }).click();
  } else await page.getByRole('button', { name: 'Redo' }).click();
  expect((await state(page)).session!.project.planting.drifts).toHaveLength(1);
  await page.keyboard.press('Escape');

  // reload keeps it (autosave to IndexedDB)
  await expect.poll(async () => (await state(page)).saved).toBe('saved');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Test garden' })).toBeVisible();
  s = await state(page);
  expect(s.session!.project.planting.drifts).toHaveLength(1);
  expect(s.session!.project.planting.beds).toHaveLength(1);
  const before = s.session!.project;

  // export to a file
  await page.getByRole('button', { name: 'Project menu' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Save a copy', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^test-garden-\d{4}-\d\d-\d\d\.fstg\.json$/);
  const file = await download.path();
  const exported = JSON.parse(readFileSync(file, 'utf8')) as unknown;
  expect(exported).toEqual(before);

  // delete the local copy, then import the file from the start screen
  await page.getByRole('button', { name: 'Back to start' }).click();
  await page.getByRole('button', { name: 'Delete Test garden' }).click();
  await expect(page.getByRole('button', { name: 'Delete Test garden' })).toHaveCount(0);
  await page.getByTestId('start-import-input').setInputFiles(file);
  await expect(page.getByRole('heading', { name: 'Test garden' })).toBeVisible();
  s = await state(page);
  expect(s.session!.project).toEqual(before);

  // a broken file is refused with a plain message
  await page.getByTestId('import-input').setInputFiles({
    name: 'bad.fstg.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"schema":"fstg.project","version":1}'),
  });
  await expect(page.getByRole('alert')).toContainText('problems');

  expect(errors).toEqual([]);
});

test('demo yard: palette fit, info card, totals (screenshots)', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await shot(page, '1-start');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.getByRole('heading', { name: 'Demo yard (invented)' })).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, '2-plan-site');

  // select a bed in Plant mode -> palette shows fit badges
  await setMode(page, 'Plant', isPhone());
  await page.locator('[data-id="shade-bed"]').focus();
  await page.keyboard.press('Enter');
  await openPanel(page, /Plants/);
  await expect(page.locator('.plant-list .fit').first()).toBeVisible();
  await expect(page.getByText(/best fits for Shade garden first/)).toBeVisible();
  await shot(page, '3-palette-fit');

  // info card
  await page.getByRole('button', { name: 'Info about Wild ginger' }).click();
  await expect(page.getByRole('dialog')).toContainText('Asarum');
  await expect(page.getByRole('dialog')).toContainText('Is it native here?');
  await shot(page, '4-info-card');
  await page.getByRole('button', { name: 'Close plant info' }).click();

  // safety wording: a checked toxic plant says so; unchecked never reads as "No"
  await page.getByLabel('Search plants').fill('common milkweed');
  await page.getByRole('button', { name: 'Info about Common milkweed' }).click();
  const card = page.getByRole('dialog');
  await expect(card).toContainText('Yes, keep away from pets and children');
  await expect(card).toContainText(/Edible\s*Not checked yet/);
  await expect(card).not.toContainText(/Edible\s*No\b/);
  await card.getByText('Toxicity', { exact: true }).scrollIntoViewIfNeeded();
  await shot(page, '4b-info-card-milkweed-toxic');
  await page.getByRole('button', { name: 'Close plant info' }).click();
  await page.getByLabel('Search plants').fill('');

  // totals + checks
  // desktop: the totals are the Inspector's Garden view (nothing selected)
  if (isPhone()) await openPanel(page, /Totals/);
  else {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('Escape');
    await openPanel(page, /Garden/);
  }
  await expect(
    isPhone()
      ? page.getByText('Plant list')
      : page.getByRole('list', { name: 'Plants in this garden' }),
  ).toBeVisible();
  if (!isPhone()) await expect(page.locator('.insp .qty')).toHaveCount(0);
  await shot(page, '5-totals');

  // move + delete a site item through the command layer, then undo both
  await setMode(page, 'Site', isPhone());
  await page.locator('[data-id="patio"]').focus();
  await page.keyboard.press('Enter');
  // Shift+arrow nudges 1 ft (a plain arrow nudges 1 in)
  await page.keyboard.press('Shift+ArrowRight');
  let s = await state(page);
  const patio = (
    s.session!.project.site as unknown as { hardscape: { id: string; polygon: Vec2[] }[] }
  ).hardscape.find((h) => h.id === 'patio')!;
  expect(patio.polygon[0]![0]).toBeCloseTo(6 + 0.3048, 3);
  await page.keyboard.press('Delete');
  s = await state(page);
  expect(
    (s.session!.project.site as unknown as { hardscape: { id: string }[] }).hardscape.find(
      (h) => h.id === 'patio',
    ),
  ).toBeUndefined();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  s = await state(page);
  const back = (
    s.session!.project.site as unknown as { hardscape: { id: string; polygon: Vec2[] }[] }
  ).hardscape.find((h) => h.id === 'patio')!;
  expect(back.polygon[0]).toEqual([6, 9]);
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { planToPage, pickTool, setMode } from './plan';

const isPhone = () => test.info().project.name === 'phone';

type Vec2 = [number, number];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const state = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(
      JSON.stringify(
        (window as unknown as { __fstgApp: { getState: () => unknown } }).__fstgApp.getState(),
      ),
    ),
  ) as Promise<Any>;

async function toPage(page: Page, w: Vec2): Promise<Vec2> {
  return page.evaluate(
    (w) =>
      (window as unknown as { __fstgPlan: { toPage: (w: Vec2) => Vec2 } }).__fstgPlan.toPage(w),
    w,
  );
}
async function tap(page: Page, w: Vec2) {
  const p = await planToPage(page, w);
  if (test.info().project.name === 'phone') await page.touchscreen.tap(p[0], p[1]);
  else await page.mouse.click(p[0], p[1]);
}
async function poly(page: Page, pts: Vec2[]) {
  for (const p of pts) {
    await tap(page, p);
  }
  await page.getByRole('button', { name: 'Done', exact: true }).click();
}
const tool = (page: Page, t: string) => pickTool(page, t, isPhone());
const rect = (x: number, y: number, w: number, h: number): Vec2[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

test('site layer and planting tools all write through commands', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByRole('radio', { name: 'Metres' }).click();
  await page.getByLabel('Lot width (m)').fill('20');
  await page.getByLabel('Lot depth (m)').fill('30');
  await page.getByRole('button', { name: 'Create garden' }).click();

  // lot by typed size
  await tool(page, 'lot');
  await page.getByRole('button', { name: 'Type the size' }).click();
  await page.getByLabel('Width (m)').fill('16');
  await page.getByLabel('Depth (m)').fill('24');
  await page.getByRole('button', { name: 'Set lot' }).click();
  let s = await state(page);
  expect(s.session.project.site.lot[2]).toEqual([16, 24]);

  // house, door, window
  await tool(page, 'house');
  await poly(page, rect(4, 8, 8, 6));
  await tool(page, 'door');
  await tap(page, [8, 14]);
  await tool(page, 'window');
  await tap(page, [5.5, 14]);
  s = await state(page);
  expect(s.session.project.site.house.doors).toHaveLength(1);
  expect(s.session.project.site.house.windows).toHaveLength(1);

  // paving (drive), existing tree, overhead wire
  await tool(page, 'hardscape');
  await page.getByLabel('Paving kind').selectOption('drive');
  await poly(page, rect(13, 14, 3, 10));
  await tool(page, 'tree');
  await tap(page, [2.5, 3]);
  await tool(page, 'wire');
  await poly(page, [
    [0, 23.5],
    [16, 23.5],
  ]);
  s = await state(page);
  expect(s.session.project.site.hardscape[0].kind).toBe('drive');
  expect(s.session.project.site.existingTrees).toHaveLength(1);
  expect(s.session.project.site.utilities[0].kind).toBe('overheadWire');

  // sun, soil, wet zones
  await tool(page, 'sun');
  await page.getByRole('radio', { name: 'Shade' }).click();
  await poly(page, rect(0, 0, 8, 7));
  await tool(page, 'soil');
  await page.getByLabel('Soil type').selectOption('clay');
  await poly(page, rect(0, 15, 12, 9));
  await tool(page, 'moisture');
  await page.getByRole('radio', { name: 'Wet' }).click();
  await poly(page, rect(1, 16, 3, 3));
  s = await state(page);
  expect(s.session.project.site.sun[0].sunHours).toBe(2);
  expect(s.session.project.site.soil[0].texture).toBe('clay');
  expect(s.session.project.site.moisture[0].moisture).toBe('wet');

  // select the shade zone and change it to part sun in Details
  await page.keyboard.press('Escape');
  await page.locator('[data-id="sun-1"]').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: /Details/ }).click();
  await page.getByRole('radio', { name: 'Part sun' }).click();
  s = await state(page);
  expect(s.session.project.site.sun[0].sunHours).toBe(4.5);

  // drag the drive 2 m east with the Select tool
  await setMode(page, 'Site', isPhone());
  await page.locator('[data-id="drive-1"]').focus();
  await page.keyboard.press('Enter');
  if (test.info().project.name === 'phone') {
    await page.getByRole('button', { name: 'Hide panel' }).click();
    await page.getByRole('button', { name: 'Fit the lot in view' }).click();
  }
  const a = await toPage(page, [14.5, 20]);
  const b = await toPage(page, [12.5, 20]);
  await page.mouse.move(a[0], a[1]);
  await page.mouse.down();
  await page.mouse.move((a[0] + b[0]) / 2, a[1], { steps: 4 });
  await page.mouse.move(b[0], b[1], { steps: 4 });
  await page.mouse.up();
  s = await state(page);
  expect(s.session.project.site.hardscape[0].polygon[0][0]).toBeCloseTo(11, 1);

  // rotate the house 15 degrees, then undo
  await page.locator('[data-id="house"]').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: /Details/ }).click();
  await page.getByRole('button', { name: 'Rotate left 15 degrees' }).click();
  s = await state(page);
  expect(s.session.project.site.house.footprint[0][0]).not.toBeCloseTo(4, 2);
  await page.getByRole('button', { name: 'Undo' }).click();
  s = await state(page);
  expect(s.session.project.site.house.footprint[0]).toEqual([4, 8]);

  // planting: bed, freehand drift, matrix, scatter, single plant and a shrub
  await setMode(page, 'Plant', isPhone());
  await tool(page, 'bed');
  // kept clear of the floating "Planting …" chip at the plan's lower left (CI fonts make the phone sheet taller)
  await poly(page, rect(4, 15, 8, 5));
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('blue flag');
  await page.getByRole('button', { name: 'Use Blue flag iris' }).click();
  await tool(page, 'drift');
  await page.getByLabel('Freehand').check();
  const pts: Vec2[] = [
    [1.5, 16.5],
    [4, 16.3],
    [4.2, 18.5],
    [2, 18.8],
    [1.5, 16.6],
  ];
  const first = await toPage(page, pts[0]!);
  await page.mouse.move(first[0], first[1]);
  await page.mouse.down();
  for (const q of pts.slice(1)) {
    const p = await toPage(page, q);
    await page.mouse.move(p[0], p[1], { steps: 6 });
  }
  await page.mouse.up();
  s = await state(page);
  expect(s.session.project.planting.drifts).toHaveLength(1);
  expect(s.session.project.planting.drifts[0].speciesId).toBe('blue-flag-iris');

  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('sedge');
  await page.getByRole('button', { name: 'Use Fox sedge' }).click();
  await tool(page, 'matrix');
  // kept clear of the floating "Planting …" chip at the plan's lower left (CI fonts make the phone sheet taller)
  await poly(page, rect(4, 15, 8, 5));
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('cardinal');
  await page.getByRole('button', { name: 'Use Cardinal flower' }).click();
  await tool(page, 'scatter');
  await poly(page, rect(5, 17, 5, 4));
  await tool(page, 'plant');
  await tap(page, [6, 21]);
  await page.getByRole('tab', { name: /Plants/ }).click();
  await page.getByLabel('Search plants').fill('buttonbush');
  await page.getByRole('button', { name: 'Use Buttonbush' }).click();
  await tap(page, [9.5, 18]);
  s = await state(page);
  const pl = s.session.project.planting;
  expect(pl.matrix).toHaveLength(1);
  expect(pl.scatter[0].points.length).toBe(12);
  expect(pl.plants).toHaveLength(1);
  expect(pl.woody[0].speciesId).toBe('buttonbush');

  // totals reflect the planting, checks are listed
  // desktop: the totals are the Inspector's Garden view (nothing selected)
  if (isPhone()) await page.getByRole('tab', { name: /Totals/ }).click();
  else {
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /Garden/ }).click();
  }
  await expect(
    isPhone()
      ? page.getByText('Plant list')
      : page.getByRole('list', { name: 'Plants in this garden' }),
  ).toBeVisible();
  expect(s.session.report.totals.quantities['blue-flag-iris']).toBeGreaterThan(0);

  // units toggle changes labels only
  if (test.info().project.name === 'phone') {
    // narrow screens keep the units switch in the project menu
    await page.getByRole('button', { name: 'Project menu' }).click();
    await page.getByRole('menuitem', { name: /Show sizes in feet/ }).click();
  } else await page.getByRole('radio', { name: 'ft' }).click();
  await expect(page.locator('.scalebar text')).toContainText('ft');

  expect(errors).toEqual([]);
});

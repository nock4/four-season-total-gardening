/**
 * Overnight N3, desktop 1440x900 and phone 390x844: the care calendar (Inspector section,
 * full sheet, .ics download), the measure tool (distance, area, mulch, pin as a note) and
 * the stake-out sheet (print preview, bed scope, print to PDF). SHOTS_DIR saves screenshots.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { planToPage, settlePlan } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Vec2 = [number, number];
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';
const FT = 0.3048;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), animations: 'disabled' });
}
const project = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState().session.project)),
  ) as Promise<Any>;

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

async function menu(page: Page, item: RegExp) {
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test.describe('N3 care calendar', () => {
  test('Garden view shows this month; the care sheet has four seasons; .ics downloads', async ({
    page,
  }) => {
    const errors = watch(page);
    await openDemo(page);
    if (!isPhone()) {
      const sec = page.getByTestId('care-section');
      await expect(sec).toBeVisible();
      await expect(sec.locator('h3')).toContainText('Care in');
      await sec.scrollIntoViewIfNeeded();
      await shot(page, 'n3-1440x900-care-section.png');
      // Cmd+K finds it by "care"
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
      await page.keyboard.type('care');
      await expect(page.getByRole('option', { name: /Care calendar/ }).first()).toBeVisible();
      await page.keyboard.press('Enter');
    } else await menu(page, /Care calendar/);
    const sheet = page.getByTestId('care-sheet');
    await expect(sheet).toBeVisible();
    for (const s of ['spring', 'summer', 'fall', 'winter'])
      await expect(page.getByTestId(`care-${s}`)).toBeVisible();
    await expect(page.locator('.care-nowtag')).toHaveCount(1);
    await expect(sheet).toContainText('Water about 1 in a week');
    await expect(sheet).toContainText('Leave the leaves');
    await expect(sheet).toContainText('50°F');
    await page.evaluate(() => document.fonts.ready);
    await shot(page, isPhone() ? 'n3-phone-390x844-care-sheet.png' : 'n3-1440x900-care-sheet.png');
    // one printed page per season
    const breaks = await page.evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll('.care-season'))
        out.push(getComputedStyle(el).breakAfter);
      return out;
    });
    expect(breaks).toHaveLength(4);
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('care-ics').click(),
    ]);
    expect(dl.suggestedFilename()).toMatch(/-care\.ics$/);
    const ics = readFileSync((await dl.path())!, 'utf8');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(ics).toMatch(/DTSTART;VALUE=DATE:\d{6}01\r\n/);
    expect(ics).toContain('END:VCALENDAR');
    for (const l of ics.split('\r\n')) expect(Buffer.byteLength(l)).toBeLessThanOrEqual(75);
    await page.getByRole('button', { name: '← Back to the plan' }).click();
    await expect(page.locator('svg.plan')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('N3 measure tool', () => {
  test('drag a distance, click an area, mulch at a depth, pin as a note', async ({ page }) => {
    const errors = watch(page);
    await openDemo(page);
    const p = await project(page);
    const xs = p.site.lot.map((q: Vec2) => q[0]);
    const ys = p.site.lot.map((q: Vec2) => q[1]);
    // clear of the lot's lower-left corner, where floating UI sits on small screens
    const o: Vec2 = [Math.min(...xs) + 2, Math.min(...ys) + 3];
    // screen points first: once on, the measure layer covers the plan
    const a = await planToPage(page, o);
    const b = await planToPage(page, [o[0] + 20 * FT, o[1]]);
    const sq: Vec2[] = [];
    for (const q of [
      o,
      [o[0] + 20 * FT, o[1]],
      [o[0] + 20 * FT, o[1] + 20 * FT],
      [o[0], o[1] + 20 * FT],
      o,
    ] as Vec2[])
      sq.push(await planToPage(page, q));
    if (isPhone()) await menu(page, /Measure distance/);
    else {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
      await page.keyboard.type('measure');
      await page.keyboard.press('Enter');
    }
    await expect(page.getByTestId('measure-layer')).toBeVisible();
    const bar = page.getByTestId('measure-bar');
    await expect(bar).toContainText('Drag to measure');
    // a 20 ft drag
    await page.mouse.move(a[0], a[1]);
    await page.mouse.down();
    await page.mouse.move((a[0] + b[0]) / 2, a[1], { steps: 4 });
    await page.mouse.move(b[0], b[1], { steps: 4 });
    await page.mouse.up();
    await expect(page.getByTestId('measure-result')).toHaveText(/^(19 ft 1[01] in|20 ft( 1 in)?)$/);
    await expect(page.getByTestId('measure-pill')).toBeVisible();
    // an area: four clicks round a 20 ft square, then the first point again
    await bar.getByRole('button', { name: 'Clear' }).click();
    for (const s of sq) await page.mouse.click(s[0], s[1]);
    await expect(page.getByTestId('measure-result')).toHaveText(
      /^(39[5-9]|40[0-5]) sq ft · perimeter/,
    );
    // mulch at 2 in by default: 400 sq ft is about 2.5 cu yd, 34 bags
    await expect(page.getByTestId('measure-volume')).toHaveText(
      /^2\.[45] cu yd \((3[2-5]) bags of 2 cu ft, rounded up\)$/,
    );
    await page.getByTestId('measure-depth').selectOption({ label: '3 in' });
    await expect(page.getByTestId('measure-volume')).toHaveText(
      /^3\.[67] cu yd \((49|50|51) bags of 2 cu ft, rounded up\)$/,
    );
    await shot(page, isPhone() ? 'n3-phone-390x844-measure.png' : 'n3-1440x900-measure-mulch.png');
    // not saved unless pinned
    expect((await project(page)).notes).toHaveLength(p.notes.length);
    await bar.getByRole('button', { name: 'Pin as a note' }).click();
    const notes = (await project(page)).notes;
    expect(notes).toHaveLength(p.notes.length + 1);
    expect(notes.at(-1).text).toMatch(/^Measured: Area \d+ sq ft · perimeter .* mulch at 3 in: /);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect((await project(page)).notes).toHaveLength(p.notes.length);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('measure-layer')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('the bed Inspector shows mulch for the bed at 2 in', async ({ page }) => {
    test.skip(isPhone(), 'the Inspector is the desktop side panel');
    await openDemo(page);
    const bed = (await project(page)).planting.beds[0].id;
    await page.evaluate((id) => (window as Any).__fstgApp.setState({ selected: id }), bed);
    await expect(page.getByTestId('bed-mulch')).toHaveText(
      /^Mulch at 2 in: [\d.]+ cu yd \(\d+ bags? of 2 cu ft, rounded up\)$/,
    );
  });
});

test.describe('N3 stake-out sheet', () => {
  test('print preview with a lettered grid, a bed sheet, and a PDF', async ({ page }) => {
    const errors = watch(page);
    await openDemo(page);
    await menu(page, /Stake-out grid/);
    const sheet = page.getByTestId('stake-sheet');
    await expect(sheet).toBeVisible();
    const grid = page.getByTestId('stake-grid');
    await expect(grid).toBeVisible();
    const labels = await grid.locator('text.st-lbl').allTextContents();
    expect(labels).toContain('A');
    expect(labels).toContain('B');
    expect(labels).toContain('1');
    await expect(page.getByTestId('stake-start')).toContainText('Start here: the NW lot corner');
    const lotRows = await page.getByTestId('stake-cells').locator('tbody tr').count();
    expect(lotRows).toBeGreaterThan(3);
    await page.evaluate(() => document.fonts.ready);
    await shot(page, isPhone() ? 'n3-phone-390x844-stakeout.png' : 'n3-1440x900-stakeout-lot.png');
    // one bed, measured from a house corner by default when the house is near
    const scope = page.getByTestId('stake-scope');
    const opts = await scope.locator('option').allTextContents();
    expect(opts[0]).toBe('Whole lot');
    await scope.selectOption({ index: 1 });
    await expect(page.getByTestId('stake-start')).toContainText('Start here:');
    const bedRows = await page.getByTestId('stake-cells').locator('tbody tr').count();
    expect(bedRows).toBeGreaterThan(0);
    expect(bedRows).toBeLessThanOrEqual(lotRows);
    await shot(
      page,
      isPhone() ? 'n3-phone-390x844-stakeout-bed.png' : 'n3-1440x900-stakeout-preview.png',
    );
    if (!isPhone()) {
      // print media: the controls go, the grid and its labels stay
      await page.emulateMedia({ media: 'print' });
      await expect(sheet.locator('.print-bar')).toBeHidden();
      await expect(grid.locator('text.st-lbl').first()).toBeVisible();
      const pdf = await page.pdf({ format: 'Letter', printBackground: true });
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      expect(pages).toBeGreaterThan(0);
      if (SHOTS) writeFileSync(join(SHOTS, 'n3-stakeout.pdf'), pdf);
      await page.emulateMedia({ media: 'screen' });
    }
    await page.getByRole('button', { name: '← Back to the plan' }).click();
    await expect(page.locator('svg.plan')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test('desktop: the empty-garden hint sits clear above the tool bar at 1440x900', async ({
  page,
}) => {
  test.skip(isPhone(), 'desktop layout');
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByLabel('Name').fill('Hint check');
  await page.getByRole('button', { name: 'Create garden' }).click();
  const hint = page.getByTestId('plan-empty');
  await expect(hint).toBeVisible();
  const h = (await hint.boundingBox())!;
  const bar = (await page.locator('.desk-tools').boundingBox())!;
  expect(h.y + h.height).toBeLessThanOrEqual(bar.y);
  expect(h.y + h.height).toBeLessThanOrEqual(900);
  await shot(page, 'n3-1440x900-empty-hint.png');
});

test('desktop: a notice never sits on the empty-garden hint', async ({ page }) => {
  test.skip(isPhone(), 'desktop layout');
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByLabel('Name').fill('Toast check');
  await page.getByRole('button', { name: 'Create garden' }).click();
  const hint = page.getByTestId('plan-empty');
  await expect(hint).toBeVisible();
  await page.evaluate(() =>
    (window as Any).__fstgApp.setState({ toast: { text: 'A notice', kind: 'info' } }),
  );
  const t = (await page.locator('.toast').boundingBox())!;
  const h = (await hint.boundingBox())!;
  const overlap =
    t.x < h.x + h.width && t.x + t.width > h.x && t.y < h.y + h.height && t.y + t.height > h.y;
  expect(overlap).toBe(false);
});

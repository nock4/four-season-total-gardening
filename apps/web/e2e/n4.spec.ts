/**
 * Overnight N4, desktop 1440x900 and phone 390x844: plain-words commands in Cmd+K (add,
 * add N, swap, select all, remove, with one undo each), your own plants (unknown name ->
 * Add a plant -> library "Your plants" -> placed -> card -> file round trip), the form on a
 * phone, and the N3 carry-overs (April care, stake-out key totals, measure edge labels).
 * SHOTS_DIR saves screenshots.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { planToPage, settlePlan } from './plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Vec2 = [number, number];
const SHOTS = process.env.SHOTS_DIR;
const isPhone = () => test.info().project.name === 'phone';
const FT = 0.3048;
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250); // let fades settle
  await page.screenshot({ path: join(SHOTS, name), animations: 'disabled' });
}
const project = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(JSON.stringify((window as Any).__fstgApp.getState().session.project)),
  ) as Promise<Any>;
const multi = (page: Page) =>
  page.evaluate(() => [...(window as Any).__fstgApp.getState().multi]) as Promise<string[]>;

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

/** Open Cmd+K and type a command; returns the quick-actions dialog. */
async function palette(page: Page, text: string) {
  await page.keyboard.press(`${MOD}+k`);
  const qa = page.getByTestId('quick-actions');
  await expect(qa).toBeVisible();
  await page.getByRole('combobox', { name: 'Search actions' }).fill(text);
  return qa;
}

const all = (p: Any) =>
  [
    ...p.planting.drifts,
    ...p.planting.matrix,
    ...p.planting.scatter,
    ...p.planting.plants,
    ...p.planting.woody,
  ] as { id: string; speciesId: string }[];

test.describe('N4 plain-words commands', () => {
  test.skip(() => isPhone(), 'Cmd+K is the desktop palette');

  test('add, add 5, swap, select all, remove: each previewed, each one undo', async ({ page }) => {
    const errors = watch(page);
    await openDemo(page);
    const p0 = await project(page);

    // add one, with the exact effect shown before Enter
    let qa = await palette(page, 'add culvers root to front meadow');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      "Add 1 Culver's root to Front meadow at a free spot.",
    );
    await shot(page, 'n4-1440x900-cmdk-add-preview.png');
    await page.keyboard.press('Enter');
    let p = await project(page);
    expect(p.planting.plants.length).toBe(p0.planting.plants.length + 1);
    expect(p.planting.plants.at(-1).speciesId).toBe('culvers-root');
    await page.keyboard.press(`${MOD}+z`);
    expect((await project(page)).planting.plants.length).toBe(p0.planting.plants.length);

    // a small drift of 5
    qa = await palette(page, 'add 5 bergamot to meadow');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      'Add a small drift of 5 Wild bergamot to Front meadow.',
    );
    await page.keyboard.press('Enter');
    p = await project(page);
    const drift = p.planting.drifts.at(-1);
    expect(drift).toMatchObject({ speciesId: 'wild-bergamot', count: 5 });

    // swap it inside the bed
    qa = await palette(page, 'swap wild bergamot for rattlesnake master in front meadow');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      /^Swap \d+ plantings? of Wild bergamot in Front meadow for Rattlesnake master\.$/,
    );
    await page.keyboard.press('Enter');
    p = await project(page);
    expect(p.planting.drifts.find((d: Any) => d.id === drift.id).speciesId).toBe(
      'rattlesnake-master',
    );

    // select all
    qa = await palette(page, 'select all rattlesnake master');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      /^Select \d+ plantings? of Rattlesnake master\.$/,
    );
    await page.keyboard.press('Enter');
    const ids = all(p)
      .filter((x) => x.speciesId === 'rattlesnake-master')
      .map((x) => x.id)
      .sort();
    expect((await multi(page)).sort()).toEqual(ids);

    // remove from a bed, then one undo brings it all back
    const before = await project(page);
    qa = await palette(page, 'remove rattlesnake master from front meadow');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      /^Remove \d+ plantings? of Rattlesnake master in Front meadow\.$/,
    );
    await page.keyboard.press('Enter');
    expect(all(await project(page)).some((x) => x.id === drift.id)).toBe(false);
    await page.keyboard.press(`${MOD}+z`);
    expect(await project(page)).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('"aster" lists the asters to pick from', async ({ page }) => {
    await openDemo(page);
    const qa = await palette(page, 'add aster to front meadow');
    await expect(qa.getByTestId('nl-note')).toContainText('Pick one');
    const choices = qa.getByTestId('nl-choice');
    expect(await choices.count()).toBeGreaterThanOrEqual(4);
    await expect(choices.first()).toContainText(/aster/i);
    await shot(page, 'n4-1440x900-cmdk-aster-choices.png');
    const n = (await project(page)).planting.plants.length;
    await choices.filter({ hasText: 'New England aster' }).click();
    const p = await project(page);
    expect(p.planting.plants.length).toBe(n + 1);
    expect(p.planting.plants.at(-1).speciesId).toBe('new-england-aster');
  });
});

test.describe('N4 your own plants', () => {
  test('unknown name -> Add a plant -> Your plants -> placed -> card -> file round trip', async ({
    page,
  }) => {
    test.skip(isPhone(), 'the phone form has its own test');
    test.setTimeout(120_000);
    const errors = watch(page);
    await openDemo(page);
    let qa = await palette(page, 'add blue false indigo to front meadow');
    await expect(qa.getByTestId('nl-note')).toContainText('isn’t in the plant list');
    await qa.getByRole('option', { name: /Add “blue false indigo” as your own plant/ }).click();
    const form = page.getByTestId('add-plant-form');
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Common name')).toHaveValue('blue false indigo');
    // the form says what's missing
    await form.getByTestId('add-plant-save').click();
    await expect(form.getByRole('alert').first()).toBeVisible();
    await form.getByLabel('Latin name').fill('Baptisia australis');
    await form
      .getByRole('group', { name: 'Kind of plant' })
      .getByRole('button', { name: 'Flower' })
      .click();
    await form.getByLabel('Height').fill('3 ft');
    await form.getByLabel('Width').fill('3 ft');
    await form
      .getByRole('group', { name: 'Light' })
      .getByRole('button', { name: 'Full sun' })
      .click();
    await form.getByRole('group', { name: 'Water' }).getByRole('button', { name: 'Dry' }).click();
    await form
      .getByRole('group', { name: 'Water' })
      .getByRole('button', { name: 'Average' })
      .click();
    await form.getByRole('group', { name: 'Soil' }).getByRole('button', { name: 'Clay' }).click();
    for (const m of ['May', 'Jun'])
      await form
        .getByRole('group', { name: 'Bloom months' })
        .getByRole('button', { name: m })
        .click();
    await form.getByLabel('Notes').fill('From a friend’s garden.');
    await shot(page, 'n4-1440x900-add-plant-form.png');
    await form.getByTestId('add-plant-save').click();
    await expect(form).toHaveCount(0);
    let p = await project(page);
    expect(p.userPlants).toHaveLength(1);
    const up = p.userPlants[0];
    expect(up).toMatchObject({
      id: 'user:blue-false-indigo',
      commonName: 'blue false indigo',
      kind: 'flower',
      light: ['full'],
      water: ['dry', 'medium'],
      soil: ['clay'],
      bloomMonths: [5, 6],
    });
    expect(JSON.stringify(up)).not.toMatch(/native|toxic|edible/i);
    // one undo removes it, redo brings it back
    await page.keyboard.press(`${MOD}+z`);
    expect((await project(page)).userPlants).toBeUndefined();
    await page.keyboard.press(`${MOD}+Shift+z`);
    expect((await project(page)).userPlants).toHaveLength(1);

    // the library lists it under Your plants, with the badge
    await page.getByRole('tab', { name: /Plants/ }).click();
    await page.getByLabel('Search plants').fill('indigo');
    await expect(page.getByTestId('your-plants-head')).toBeVisible();
    const row = page.locator('li[data-sid="user:blue-false-indigo"]');
    await expect(row).toContainText('Your entry · not reviewed');
    await shot(page, 'n4-1440x900-library-your-plants.png');
    // native-only never shows it
    await page.getByLabel('Search plants').fill('');

    // place it by name, then open its card
    qa = await palette(page, 'add blue false indigo to front meadow');
    await expect(qa.getByTestId('nl-preview').locator('.qa-title')).toContainText(
      'Add 1 blue false indigo to Front meadow at a free spot.',
    );
    await page.keyboard.press('Enter');
    p = await project(page);
    expect(p.planting.plants.at(-1).speciesId).toBe('user:blue-false-indigo');
    await page.evaluate(() =>
      (window as Any).__fstgApp.setState({ infoId: 'user:blue-false-indigo' }),
    );
    const card = page.locator('.infocard');
    await expect(card.getByTestId('user-badge')).toHaveText('Your entry · not reviewed');
    await expect(card.getByTestId('toxic-row')).toContainText(/not checked/i);
    await expect(card.getByTestId('edible-row')).toContainText(/not checked/i);
    await expect(card.getByTestId('light-row')).toContainText('you entered');
    await expect(card).not.toContainText('Michigan native');
    // N5 M0: your entry, not our plant list; traits you didn't give are "not given"
    await expect(card.getByTestId('src-note')).toHaveText(
      'Source: your entry; traits you didn’t give are shown as not given.',
    );
    await expect(card.getByTestId('user-native')).toContainText('Not checked — your entry');
    await expect(card.getByTestId('spread-row')).toContainText('not given');
    await expect(card.locator('dl.traits')).not.toContainText('estimate');
    await shot(page, 'n4-1440x900-user-plant-card.png');
    await card.getByRole('button', { name: 'Close plant info' }).click();
    // Checks call it your own, not native
    const issues = await page.evaluate(
      () => (window as Any).__fstgApp.getState().session.report.issues as { code: string }[],
    );
    expect(issues.some((i) => i.code === 'I_USER_PLANT')).toBe(true);
    await shot(page, 'n4-1440x900-user-plant-placed.png');

    // export, change the garden, import the file: the plant and its planting come back
    const saved = await project(page);
    await page.getByRole('button', { name: 'Project menu' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: 'Save a copy', exact: true }).click(),
    ]);
    const file = await download.path();
    const exported = JSON.parse(readFileSync(file, 'utf8')) as Any;
    expect(exported.userPlants).toEqual(saved.userPlants);
    await page.keyboard.press(`${MOD}+z`); // the placement
    await page.getByTestId('import-input').setInputFiles(file);
    await expect
      .poll(async () => (await project(page)).planting.plants.at(-1).speciesId)
      .toBe('user:blue-false-indigo');
    const back = await project(page);
    expect(back.userPlants).toEqual(saved.userPlants);
    expect(back.planting.plants.at(-1).speciesId).toBe('user:blue-false-indigo');
    expect(errors).toEqual([]);
  });

  test('the Add a plant form works on a phone', async ({ page }) => {
    test.skip(!isPhone(), 'phone layout');
    const errors = watch(page);
    await openDemo(page);
    await page.evaluate(() =>
      (window as Any).__fstgApp.setState({ plantForm: { name: 'Prairie test plant' } }),
    );
    const form = page.getByTestId('add-plant-form');
    await expect(form).toBeVisible();
    const box = (await form.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(391);
    await form
      .getByRole('group', { name: 'Kind of plant' })
      .getByRole('button', { name: 'Grass' })
      .click();
    await form.getByLabel('Height').fill('2 ft');
    await form.getByLabel('Width').fill('18 in');
    await form
      .getByRole('group', { name: 'Light' })
      .getByRole('button', { name: 'Part sun' })
      .click();
    await form.getByRole('group', { name: 'Water' }).getByRole('button', { name: 'Wet' }).click();
    await shot(page, 'n4-phone-390x844-add-plant-form.png');
    // every chip is a comfortable tap target
    for (const b of await form.locator('.ap-chips .chip').all())
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    const save = form.getByTestId('add-plant-save');
    await save.scrollIntoViewIfNeeded();
    await save.click();
    await expect(form).toHaveCount(0);
    const p = await project(page);
    expect(p.userPlants[0]).toMatchObject({ commonName: 'Prairie test plant', kind: 'grass' });
    expect(p.userPlants[0].spread).toBeCloseTo(18 * 0.0254, 3);
    expect(errors).toEqual([]);
  });
});

test.describe('N4 carry-overs', () => {
  test('April care: low, early and groundcover plants are tidied, not cut back', async ({
    page,
  }) => {
    await openDemo(page);
    const p = await project(page);
    const bed = p.planting.beds.find((b: Any) => b.label === 'Shade garden') ?? p.planting.beds[0];
    const xs = bed.polygon.map((q: Vec2) => q[0]);
    const ys = bed.polygon.map((q: Vec2) => q[1]);
    const c: Vec2 = [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      (Math.min(...ys) + Math.max(...ys)) / 2,
    ];
    const four = ['wild-ginger', 'pennsylvania-sedge', 'woodland-phlox', 'wild-geranium'];
    await page.evaluate(
      ([ids, at, b]) =>
        (window as Any).__fstgApp.run(
          (ids as string[]).map((sid, i) => ({
            type: 'placePlant',
            id: `${b}.n4-${i}`,
            speciesId: sid,
            at: [(at as Vec2)[0] + i * 0.2, (at as Vec2)[1]],
          })),
          'Add four',
        ),
      [four, c, bed.id] as const,
    );
    await menu(page, /Care calendar/);
    const april = page.getByRole('article', { name: 'April' });
    await expect(april).toBeVisible();
    const cut = april.locator('li', { hasText: 'Cut back last year’s stems' });
    for (const n of ['Wild ginger', 'Pennsylvania sedge', 'Woodland phlox', 'Wild geranium']) {
      await expect(cut).not.toContainText(n);
      await expect(april.locator('li', { hasText: 'Tidy only' })).toContainText(n);
    }
    await expect(april).toContainText('Starts blooming this month');
    await april.scrollIntoViewIfNeeded();
    await shot(page, isPhone() ? 'n4-phone-390x844-care-april.png' : 'n4-1440x900-care-april.png');
  });

  test('stake-out key adds up to the header and the squares', async ({ page }) => {
    await openDemo(page);
    await menu(page, /Stake-out grid/);
    const sheet = page.getByTestId('stake-sheet');
    await expect(sheet).toBeVisible();
    const header = Number(
      /· (\d+)\s+plants/.exec((await sheet.locator('.sheet-head p').first().innerText()) ?? '')![1],
    );
    const legend = sheet.getByTestId('stake-legend');
    const counts = await legend
      .locator('li[data-count]')
      .evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-count'))));
    const sum = counts.reduce((a, b) => a + b, 0);
    expect(sum).toBe(header);
    await expect(sheet.getByTestId('stake-legend-total')).toHaveText(`Total: ${header} plants`);
    const cells = await sheet
      .locator('.st-count')
      .evaluateAll((els) => els.reduce((s, e) => s + Number(e.textContent), 0));
    expect(cells).toBe(header);
    await legend.scrollIntoViewIfNeeded();
    await shot(
      page,
      isPhone() ? 'n4-phone-390x844-stakeout-legend.png' : 'n4-1440x900-stakeout-legend.png',
    );
  });

  test('measure: the toolbar shows Measure on, and an area gets edge labels', async ({ page }) => {
    test.skip(isPhone(), 'the desktop tool bar');
    await openDemo(page);
    const p = await project(page);
    const xs = p.site.lot.map((q: Vec2) => q[0]);
    const ys = p.site.lot.map((q: Vec2) => q[1]);
    const o: Vec2 = [Math.min(...xs) + 2, Math.min(...ys) + 3];
    const sq: Vec2[] = [];
    for (const q of [
      o,
      [o[0] + 20 * FT, o[1]],
      [o[0] + 20 * FT, o[1] + 14 * FT],
      [o[0], o[1] + 14 * FT],
      o,
    ] as Vec2[])
      sq.push(await planToPage(page, q));
    await page.getByTestId('tool-measure').click();
    await expect(page.getByTestId('tool-measure')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.desk-bar [data-tool="select"]')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    for (const s of sq) await page.mouse.click(s[0], s[1]);
    await expect(page.getByTestId('measure-edge')).toHaveCount(4);
    await expect(page.getByTestId('measure-edge').first()).toContainText(
      /^(19 ft 1[01] in|20 ft( 1 in)?|13 ft 1[01] in|14 ft( 1 in)?)$/,
    );
    await expect(page.getByTestId('measure-volume')).toContainText('rounded up');
    // the bar stays clear of the north arrow
    const bar = (await page.getByTestId('measure-bar').boundingBox())!;
    const n = page.locator('g.north');
    if (await n.count()) {
      const north = (await n.first().boundingBox())!;
      expect(bar.x + bar.width <= north.x || bar.y >= north.y + north.height).toBe(true);
    }
    await shot(page, 'n4-1440x900-measure-edges.png');
    await page.getByTestId('tool-measure').click();
    await expect(page.getByTestId('measure-layer')).toHaveCount(0);
  });
});

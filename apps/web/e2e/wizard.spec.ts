import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planToPage, pickTool, setMode } from './plan';

const isPhone = () => test.info().project.name === 'phone';

type Vec2 = [number, number];
interface Issue {
  severity: string;
  message: string;
  code: string;
}
interface AppState {
  session: {
    project: {
      styleId?: string;
      site: { lot: Vec2[] };
      planting: { beds: { id: string }[]; drifts: { speciesId: string }[]; matrix: unknown[] };
      objects: { id: string; typeId: string }[];
    };
    report: { issues: Issue[] };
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

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}

async function tap(page: Page, w: Vec2) {
  const p = await planToPage(page, w);
  if (test.info().project.name === 'phone') await page.touchscreen.tap(p[0], p[1]);
  else await page.mouse.click(p[0], p[1]);
}

const YARDS = {
  'sunny-clay': { sun: 'Full sun', soil: 'Heavy clay', look: 'Wild and flowing' },
  'shady-wet': { sun: 'Shade', soil: 'Stays wet', look: 'Woodland' },
} as const;

const STYLES = [
  ['oudolf-meadow', 'Naturalistic meadow'],
  ['woodland-edge', 'Woodland edge'],
  ['rain-wet-prairie', 'Rain garden and wet prairie'],
  ['tidy-neighbour', 'Tidy neighbour-friendly'],
  ['edible-bird', 'Edible and bird garden'],
] as const;

async function runWizard(page: Page, yard: keyof typeof YARDS, styleName: string, shots = false) {
  const y = YARDS[yard];
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Advanced setup/ }).click();
  await page.getByLabel('Name').fill(`Synthetic ${yard}`);
  if (shots) await shot(page, 'wizard-1-yard');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('radio', { name: new RegExp(`^${y.sun}`) }).click();
  await page.getByRole('radio', { name: new RegExp(`^${y.soil}`) }).click();
  if (shots) await shot(page, 'wizard-2-look');
  await page.getByRole('radio', { name: new RegExp(`^${y.look}`) }).click();
  await page.getByRole('radio', { name: /^Some/ }).click();
  await page.getByRole('radio', { name: /^Middle/ }).click();
  await expect(page.getByRole('heading', { name: 'Pick a style' })).toBeVisible();
  if (shots) {
    await shot(page, 'wizard-3-style');
    await page.getByRole('button', { name: 'Make my plan' }).scrollIntoViewIfNeeded();
    await page.evaluate(() => document.querySelector('.wizard')?.scrollTo(0, 1e6));
    await shot(page, 'wizard-3-style-bottom');
    await page.evaluate(() => document.querySelector('.wizard')?.scrollTo(0, 0));
  }
  await page.getByRole('radio', { name: new RegExp(`^${styleName}`) }).click();
  await page.getByRole('button', { name: 'Make my plan' }).click();
  await expect(page.getByRole('heading', { name: `Synthetic ${yard}` })).toBeVisible();
}

for (const yard of Object.keys(YARDS) as (keyof typeof YARDS)[])
  test(`wizard -> every style makes a valid plan (${yard})`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors = watchErrors(page);
    for (const [id, name] of STYLES) {
      await runWizard(page, yard, name, yard === 'sunny-clay' && id === 'oudolf-meadow');
      const s = await state(page);
      const p = s.session!.project;
      expect(p.styleId).toBe(id);
      expect(p.planting.beds.length).toBeGreaterThanOrEqual(3);
      expect(p.planting.drifts.length).toBeGreaterThanOrEqual(yard === 'shady-wet' ? 3 : 6);
      const engineErrors = s.session!.report.issues.filter((i) => i.severity === 'error');
      expect(engineErrors.map((i) => i.message)).toEqual([]);
      // the plan opens fitted to the lot
      const lotBox = await page.evaluate(() => {
        const g = (window as unknown as { __fstgPlan: { toPage: (w: Vec2) => Vec2 } }).__fstgPlan;
        const st = (
          window as unknown as {
            __fstgApp: { getState: () => { session: { project: { site: { lot: Vec2[] } } } } };
          }
        ).__fstgApp.getState();
        const pts = st.session.project.site.lot.map((v) => g.toPage(v));
        const ys = pts.map((q) => q[1]);
        return { h: Math.max(...ys) - Math.min(...ys), vh: innerHeight };
      });
      expect(lotBox.h).toBeGreaterThan(lotBox.vh * 0.35);
      await shot(page, `plan-${yard}-${id}`);
      // undo takes the generated planting away in one step
      if (id === 'tidy-neighbour') {
        await page.getByRole('button', { name: 'Undo' }).click();
        expect((await state(page)).session!.project.planting.drifts).toEqual([]);
        if (test.info().project.name === 'phone') {
          // narrow screens keep Redo in the project menu
          await page.getByRole('button', { name: 'Project menu' }).click();
          await page.getByRole('menuitem', { name: 'Redo' }).click();
        } else await page.getByRole('button', { name: 'Redo' }).click();
        expect((await state(page)).session!.project.planting.drifts.length).toBeGreaterThan(5);
      }
    }
    expect(errors).toEqual([]);
  });

test('place objects from the library and resize one', async ({ page }) => {
  const errors = watchErrors(page);
  await runWizard(page, 'sunny-clay', 'Naturalistic meadow');
  await setMode(page, 'Plant', isPhone());
  await pickTool(page, 'object', isPhone());
  const lot = (await state(page)).session!.project.site.lot;
  const W = Math.max(...lot.map((v) => v[0]));
  const place = async (label: string, at: Vec2) => {
    await page.getByLabel('Thing to place').selectOption({ label });
    await tap(page, at);
  };
  await place('Bench', [W / 2, 10]);
  await place('Bird bath', [W / 2 + 2.5, 11]);
  await place('Gravel path', [W / 2, 12.5]);
  await place('Fence', [W / 2, 4]);
  const objs = (await state(page)).session!.project.objects;
  expect(objs.map((o) => o.typeId)).toEqual(['bench', 'birdbath', 'gravel-path', 'fence']);
  // the last placed thing is selected; its size can be typed
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('tab', { name: /Details/ }).click();
  const len = page.getByLabel('Length');
  await len.fill('20');
  await len.press('Enter');
  await len.blur();
  await expect
    .poll(async () => {
      const o = (await state(page)).session!.project.objects.find((x) => x.typeId === 'fence') as {
        params?: { length?: number };
      };
      return Math.round((o.params?.length ?? 0) * 100) / 100;
    })
    .toBe(6.1);
  await shot(page, 'objects');
  expect(errors).toEqual([]);
});

test('plan sheet: drawing, plant list with costs, bloom chart, install sheet', async ({ page }) => {
  const errors = watchErrors(page);
  await runWizard(page, 'sunny-clay', 'Naturalistic meadow');
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Plan sheet/ }).click();
  await expect(page.getByRole('heading', { name: 'Plan key' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Plant list' })).toBeVisible();
  // the plan is printed at a stated scale, with paving named and drift sizes listed
  await expect(page.locator('.plan-scale')).toContainText(/Scale 1 in = \d+ ft/);
  await expect(page.locator('svg.plan-print text.hardname').first()).toBeVisible();
  await expect(page.locator('table.stake').last()).toContainText(/\d+ ft × \d+ ft/);
  await expect(page.getByRole('heading', { name: 'What blooms when' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Install sheet/ })).toBeVisible();
  await expect(page.locator('svg.plan-print')).toBeVisible();
  expect(await page.locator('table.plist tbody tr').count()).toBeGreaterThan(4);
  await expect(page.locator('table.plist tfoot')).toContainText('$');
  expect(await page.locator('table.stake tbody tr').count()).toBeGreaterThan(10);
  await expect(page.locator('.bed-install h3').first()).toContainText(/house corner/);
  await expect(page.locator('.bed-install .steps').first()).toContainText(/Fill the rest of/);
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  await shot(page, 'print-sheet');
  if (SHOTS) {
    await page.emulateMedia({ media: 'print' });
    await page.screenshot({
      path: join(SHOTS, `${test.info().project.name}-print-sheet-full.png`),
      fullPage: true,
    });
    await page.emulateMedia({ media: 'screen' });
  }
  if (test.info().project.name === 'desktop') {
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'Letter' });
    await page.emulateMedia({ media: 'screen' });
    expect(pdf.byteLength).toBeGreaterThan(20_000);
    // plan page, key and list, bloom chart, then one page per bed
    const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    expect(pages).toBeGreaterThanOrEqual(5);
    if (SHOTS) writeFileSync(join(SHOTS, 'desktop-print-sheet.pdf'), pdf);
  }
  await page.getByRole('button', { name: /Back to the plan/ }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic sunny-clay' })).toBeVisible();
  expect(errors).toEqual([]);
});

/**
 * Phase 1 acceptance, at phone (390x844) and desktop (1440x900):
 * (a) no AI: wizard -> plan -> edit by touch -> 3D walk -> print;
 * (b) prompt only: new garden -> copy the question -> paste an AI reply -> preview -> apply -> 3D;
 * plus: the same change by touch and by paste gives identical counts, costs and warnings,
 * the name-a-plant resolver, and the export dialog. Zero console errors, no outside requests.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planToPage, settlePlan, pickTool, setMode } from './plan';

const isPhone = () => test.info().project.name === 'phone';

type Vec2 = [number, number];
interface Totals {
  units: Record<string, number>;
  cost: { low: number; high: number };
  quantities: Record<string, number>;
}
interface Snap {
  totals: Totals | null;
  issues: string[];
  plants: { id: string; speciesId: string; at: Vec2 }[];
  beds: { id: string; polygon: Vec2[] }[];
  objects: { id: string; typeId: string }[];
  drifts: { id: string; speciesId: string }[];
  past: number;
}

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}
function watch(page: Page) {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    const u = r.url();
    if (!/^(http:\/\/127\.0\.0\.1:\d+\/|data:|blob:)/.test(u)) outside.push(u);
  });
  return { errors, outside };
}
const phone = () => test.info().project.name === 'phone';

const snap = (page: Page) =>
  page.evaluate(() => {
    const s = (
      window as unknown as {
        __fstgApp: {
          getState(): {
            session: {
              project: {
                planting: { plants: unknown[]; beds: unknown[]; drifts: unknown[] };
                objects: unknown[];
              };
              report: { totals: unknown; issues: { message: string }[] };
              past: unknown[];
            };
          };
        };
      }
    ).__fstgApp.getState().session;
    return JSON.parse(
      JSON.stringify({
        totals: s.report.totals,
        issues: s.report.issues.map((i) => i.message),
        plants: s.project.planting.plants,
        beds: s.project.planting.beds,
        objects: s.project.objects,
        drifts: s.project.planting.drifts,
        past: s.past.length,
      }),
    ) as Snap;
  });

async function openTab(page: Page, name: RegExp) {
  await page.getByRole('tab', { name }).click();
}
async function closeSheetOnPhone(page: Page) {
  if (phone()) await page.getByRole('button', { name: 'Hide panel' }).click();
}

async function open3dAndWalk(page: Page) {
  await page.getByRole('radio', { name: '3D' }).click();
  await page.waitForFunction(
    () => (window as unknown as { __fstg3d?: { ready(): boolean } }).__fstg3d?.ready(),
    null,
    { timeout: 120_000 },
  );
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 60_000 });
  await page.getByRole('radio', { name: 'Walk' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __fstg3d: { camera(): { y: number } } }).__fstg3d.camera().y,
      ),
    )
    .toBeCloseTo(1.6, 2);
}

/** Paste a reply into the Ask AI panel, check it, and return the preview counts text. */
async function pasteReply(page: Page, text: string) {
  await page.getByLabel('Paste the AI reply').fill(text);
  await page.getByRole('button', { name: 'Check the changes' }).click();
  await expect(page.getByRole('region', { name: 'AI changes preview' }).first()).toBeVisible();
}

test('(a) no AI: wizard -> plan -> touch edit -> 3D walk -> print; touch and paste agree', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Advanced setup/ }).click();
  await page.getByLabel('Name').fill('Front yard meadow');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('radio', { name: /^Full sun/ }).click();
  await page.getByRole('radio', { name: /^Heavy clay/ }).click();
  await page.getByRole('radio', { name: /^Wild and flowing/ }).click();
  await page.getByRole('radio', { name: /^Some/ }).click();
  await page.getByRole('radio', { name: /^Middle/ }).click();
  await page.getByRole('radio', { name: /^Naturalistic meadow/ }).click();
  await page.getByRole('button', { name: 'Make my plan' }).click();
  await expect(page.getByRole('heading', { name: 'Front yard meadow' })).toBeVisible();
  const s0 = await snap(page);

  // edit by touch: pick Culver's root by a misspelt name, then tap the biggest bed
  await setMode(page, 'Plant', isPhone());
  await openTab(page, /Plants/);
  await page.getByLabel('Search plants').fill('culvrs root');
  await expect(page.getByTestId('name-help')).toContainText('Did you mean');
  await page.getByTestId('name-help').getByRole('button', { name: "Culver's root" }).click();
  await page.getByRole('button', { name: "Use Culver's root" }).click();
  await pickTool(page, 'plant', isPhone());
  if (phone() && (await page.getByRole('button', { name: 'Hide panel' }).isVisible()))
    await closeSheetOnPhone(page);
  const bed = [...s0.beds].sort(
    (a, b) =>
      Math.abs(b.polygon[2]![0] - b.polygon[0]![0]) - Math.abs(a.polygon[2]![0] - a.polygon[0]![0]),
  )[0]!;
  const xs = bed.polygon.map((p) => p[0]);
  const ys = bed.polygon.map((p) => p[1]);
  const target: Vec2 = [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
  const at = await planToPage(page, target);
  if (phone()) await page.touchscreen.tap(at[0], at[1]);
  else await page.mouse.click(at[0], at[1]);
  await expect.poll(async () => (await snap(page)).plants.length).toBe(s0.plants.length + 1);
  const touched = await snap(page);
  const placed = touched.plants.find((p) => !s0.plants.some((q) => q.id === p.id))!;
  expect(placed.speciesId).toBe('culvers-root');
  await shot(page, 'accept-a-touch-edit');

  // the same change pasted from an AI gives identical totals, costs and warnings
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await snap(page)).plants.length).toBe(s0.plants.length);
  await openTab(page, /Ask AI/);
  await pasteReply(
    page,
    `Sure:\n\`\`\`json\n{"commands":[{"type":"placePlant","speciesId":"Culver's root","at":[${placed.at[0]},${placed.at[1]}]}]}\n\`\`\``,
  );
  await page.getByRole('button', { name: 'Apply changes' }).first().click();
  await expect.poll(async () => (await snap(page)).plants.length).toBe(s0.plants.length + 1);
  const pasted = await snap(page);
  expect(pasted.totals).toEqual(touched.totals);
  expect(pasted.issues).toEqual(touched.issues);
  expect(pasted.plants.map((p) => [p.speciesId, p.at])).toEqual(
    touched.plants.map((p) => [p.speciesId, p.at]),
  );

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const decision = page.evaluate(
    (at) =>
      window.fstgAgent!.callTool('propose_changes', {
        note: 'Plant one',
        commands: [{ type: 'placePlant', speciesId: "Culver's root", at }],
      }),
    placed.at,
  );
  await page.getByRole('button', { name: 'Apply changes' }).first().click();
  expect(await decision).toEqual({ status: 'applied' });
  expect((await snap(page)).totals).toEqual(touched.totals);
  await page.getByRole('button', { name: 'Stop agent' }).click();

  // 3D walk, then back and print
  await open3dAndWalk(page);
  await shot(page, 'accept-a-3d-walk');
  await page.getByRole('radio', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Plan sheet/ }).click();
  await expect(page.getByRole('heading', { name: 'Plant list' })).toBeVisible();
  await expect(page.locator('table.plist')).toContainText("Culver's root");
  await shot(page, 'accept-a-print');
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('(b) prompt only: new garden -> copy question -> paste reply -> preview -> apply -> 3D', async ({
  page,
}) => {
  test.setTimeout(240_000);
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Blank garden/ }).click();
  await page.getByLabel('Name').fill('Back garden');
  await page.getByRole('button', { name: 'Create garden' }).click();
  await expect(page.getByRole('heading', { name: 'Back garden' })).toBeVisible();

  // 1. say what you want (template) and copy the bounded question
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Ask an AI/ }).click();
  await expect(page.getByRole('heading', { name: 'Ask an AI' })).toBeVisible();
  await page.getByRole('button', { name: 'Add a bird bath and a bench' }).click();
  // the 3-step guide and the chat links are on the same screen
  const guide = page.getByRole('list', { name: 'How it works' });
  await expect(guide).toContainText('Copy your request');
  await expect(guide).toContainText('Paste it into ChatGPT, Claude or Gemini');
  await expect(guide).toContainText('Paste the reply here');
  for (const n of ['ChatGPT', 'Claude', 'Gemini'])
    await expect(page.getByRole('link', { name: new RegExp(`^Open ${n}`) })).toHaveAttribute(
      'target',
      '_blank',
    );
  await expect(page.getByTestId('ai-brief')).toBeHidden(); // collapsed by default
  await page.getByRole('button', { name: 'Copy my request' }).click();
  await expect(page.getByRole('status').filter({ hasText: '✓ Copied' })).toBeVisible();
  await expect(page.getByLabel('Paste the AI reply')).toBeInViewport();
  await shot(page, 'ai-1-three-steps');
  await page.locator('.ai-brief summary').click();
  const brief = await page.getByTestId('ai-brief').inputValue();
  expect(brief).toContain('MY REQUEST: Add a bird bath and a bench');
  expect(brief).toContain('prairie-dropseed | Prairie dropseed');
  const rev = /"revision":"(r[0-9a-z]+)"/.exec(brief)![1]!;

  // 2. paste the AI's reply (fixture with prose, a code fence, plant names, a trailing comma)
  const reply = readFileSync(
    join(import.meta.dirname, 'fixtures/ai-reply-new-garden.txt'),
    'utf8',
  ).replace('{{REVISION}}', rev);
  await pasteReply(page, reply);
  const preview = page.getByRole('region', { name: 'AI changes preview' }).first();
  await expect(preview.getByTestId('ai-counts')).toContainText('7 added');
  // totals before -> after, every change listed, the colour legend, and checks agreeing
  // with the Checks tab badge
  const delta = preview.getByTestId('ai-delta');
  for (const row of ['Plants', 'Cost', 'Planted area', 'Lawn', 'Things to check'])
    await expect(delta.getByRole('rowheader', { name: row })).toBeVisible();
  await expect(delta.getByRole('row', { name: /^Plants 0 / })).toBeVisible();
  await expect(preview.getByTestId('ai-changes').locator('[data-change]')).toHaveCount(7);
  await expect(preview).not.toContainText(/and \d+ more/);
  await expect(preview.getByTestId('ai-legend')).toContainText(
    'green = added red = removed amber = changed',
  );
  const badge = Number(
    // desktop: Checks is a badge button in the top bar; phones keep the tab
    (await (isPhone() ? page.getByRole('tab', { name: /Checks/ }) : page.locator('.checks-badge'))
      .locator('.count')
      .textContent()) ?? '0',
  );
  await expect(
    delta
      .getByRole('row', { name: /^Things to check/ })
      .locator('td')
      .first(),
  ).toHaveText(String(badge));
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(page.getByText('This answer was written for an earlier version')).toHaveCount(0);
  await shot(page, 'ai-2-preview-panel');
  // nothing is applied yet
  expect((await snap(page)).beds).toHaveLength(0);
  // the diff is drawn on the plan
  if (phone()) await page.getByRole('button', { name: 'Show the changes on the plan' }).click();
  await expect(page.locator('[data-diff="add"]')).toHaveCount(7);
  await settlePlan(page);
  // the plan pans/zooms so no changed item sits under the preview card or off screen
  const covered = await page.evaluate(() => {
    const card = document.querySelector('.ai-float')?.getBoundingClientRect();
    const svg = document.querySelector('svg.plan')!.getBoundingClientRect();
    return [...document.querySelectorAll('[data-diff]')].filter((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      const off = cx < svg.left || cx > svg.right || cy < svg.top || cy > svg.bottom;
      const under =
        !!card && cx > card.left && cx < card.right && cy > card.top && cy < card.bottom;
      return off || under;
    }).length;
  });
  expect(covered).toBe(0);
  await shot(page, 'ai-3-preview-diff-on-plan');

  // 3. apply as one undoable step
  await page.getByRole('button', { name: 'Apply changes' }).first().click();
  const s = await snap(page);
  expect(s.beds).toHaveLength(1);
  expect(s.drifts.map((d) => d.speciesId).sort()).toEqual([
    'butterfly-milkweed',
    'culvers-root',
    'wild-bergamot',
  ]);
  expect(s.objects.map((o) => o.typeId).sort()).toEqual(['bench', 'birdbath']);
  expect(s.past).toBe(1);
  await expect(page.locator('[data-diff]')).toHaveCount(0);
  await shot(page, 'ai-4-applied');
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await snap(page)).beds).toHaveLength(0);
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(async () => (await snap(page)).beds.length).toBe(1);

  // a broken reply is refused with a plain message and nothing changes
  await openTab(page, /Ask AI/);
  await page
    .getByLabel('Paste the AI reply')
    .fill('{"commands":[{"type":"placePlant","speciesId":"Japanese barberry","at":[3,3]}]}');
  await page.getByRole('button', { name: 'Check the changes' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'can’t be used yet' })).toContainText(
    "isn't in the plant list",
  );

  // 4. walk it in 3D
  await open3dAndWalk(page);
  await shot(page, 'ai-5-3d-walk');
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

test('name a plant: not in the list -> suggest it -> export dialog files', async ({ page }) => {
  test.setTimeout(180_000);
  const w = watch(page);
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await setMode(page, 'Plant', isPhone());
  await openTab(page, /Plants/);
  await page.getByLabel('Search plants').fill('Japanese barberry');
  await expect(page.getByTestId('name-help')).toContainText('isn’t in the plant list');
  await page.getByTestId('name-help').getByRole('textbox').fill('a synthetic test request');
  await page.getByRole('button', { name: 'Suggest it' }).click();
  await expect(page.getByTestId('name-help')).toContainText('Saved on this device');
  await shot(page, 'name-a-plant');
  await closeSheetOnPhone(page);

  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Export pictures/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Export' });
  await expect(dlg).toBeVisible();
  await shot(page, 'export-dialog');
  const [scene] = await Promise.all([
    page.waitForEvent('download'),
    dlg.getByRole('button', { name: /Open in TreeGen Studio/ }).click(),
  ]);
  const sj = JSON.parse(readFileSync((await scene.path())!, 'utf8')) as {
    kind: string;
    version: number;
    prefabs: { id: string }[];
    entities: { prefab: string }[];
  };
  expect(sj.kind).toBe('treegen-scene');
  expect(sj.version).toBe(1);
  expect(sj.entities.length).toBeGreaterThan(50);
  const ids = new Set(sj.prefabs.map((p) => p.id));
  expect(sj.entities.every((e) => ids.has(e.prefab))).toBe(true);
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    dlg.getByRole('button', { name: /Plan picture/ }).click(),
  ]);
  const head = readFileSync((await png.path())!).subarray(0, 8);
  expect(head.toString('hex')).toBe('89504e470d0a1a0a');
  const [sug] = await Promise.all([
    page.waitForEvent('download'),
    dlg.getByRole('button', { name: /Plant suggestions/ }).click(),
  ]);
  expect(readFileSync((await sug.path())!, 'utf8')).toContain('Japanese barberry');
  await dlg.getByRole('button', { name: 'Done' }).click();

  // 3D picture
  await page.getByRole('radio', { name: '3D' }).click();
  await page.waitForFunction(
    () => (window as unknown as { __fstg3d?: { ready(): boolean } }).__fstg3d?.ready(),
    null,
    { timeout: 120_000 },
  );
  await page.getByRole('button', { name: 'Project menu' }).click();
  await page.getByRole('menuitem', { name: /Export pictures/ }).click();
  const [png3] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('dialog', { name: 'Export' })
      .getByRole('button', { name: /3D picture/ })
      .click(),
  ]);
  expect(
    readFileSync((await png3.path())!)
      .subarray(0, 4)
      .toString('hex'),
  ).toBe('89504e47');
  expect(w.errors).toEqual([]);
  expect(w.outside).toEqual([]);
});

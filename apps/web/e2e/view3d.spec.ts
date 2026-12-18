import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

type Vec2 = [number, number];
type Pick = { kind: string; itemId: string; speciesId?: string } | null;
interface Hook3d {
  ready(): boolean;
  stats(): { season: string; age: string; seq: number; quality: string };
  camera(): { x: number; y: number; z: number; yaw: number };
  screenOf(p: Vec2, y?: number): Vec2 | null;
  pickAt(x: number, y: number): Pick;
  bench(n: number): { fps: number; msPerFrame: number };
}
interface AppHook {
  getState(): {
    session: { project: Project };
    selected: string | null;
    infoId: string | null;
  };
  run(cmds: unknown[], label: string): boolean;
}
interface Project {
  site: { lot: Vec2[] };
  planting: {
    drifts: { id: string; speciesId: string; polygon: Vec2[] }[];
    beds: { polygon: Vec2[] }[];
    matrix: { polygon: Vec2[] }[];
  };
  objects: { id: string }[];
}

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`) });
}
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}
const app = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as { __fstgApp: AppHook }).__fstgApp.getState();
    return JSON.parse(
      JSON.stringify({ project: s.session.project, selected: s.selected, infoId: s.infoId }),
    ) as {
      project: Project;
      selected: string | null;
      infoId: string | null;
    };
  });
const hook = <T>(page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(
    ([fn, args]) =>
      (window as unknown as { __fstg3d: Record<string, (...a: unknown[]) => unknown> }).__fstg3d[
        fn as string
      ]!(...(args as unknown[])) as T,
    [fn, args] as const,
  ) as Promise<T>;

async function oudolfYard(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /More options/ }).click();
  await page.getByRole('button', { name: /Advanced setup/ }).click();
  await page.getByLabel('Name').fill('Sunny clay garden');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('radio', { name: /^Full sun/ }).click();
  await page.getByRole('radio', { name: /^Heavy clay/ }).click();
  await page.getByRole('radio', { name: /^Wild and flowing/ }).click();
  await page.getByRole('radio', { name: /^Some/ }).click();
  await page.getByRole('radio', { name: /^Middle/ }).click();
  await page.getByRole('radio', { name: /^Naturalistic meadow/ }).click();
  await page.getByRole('button', { name: 'Make my plan' }).click();
  await expect(page.getByRole('heading', { name: 'Sunny clay garden' })).toBeVisible();
  // a fence on the back lot line with a Virginia creeper planted against it (command layer)
  const lot = (await app(page)).project.site.lot;
  const cx = (Math.min(...lot.map((p) => p[0])) + Math.max(...lot.map((p) => p[0]))) / 2;
  const y0 = Math.min(...lot.map((p) => p[1])) + 0.4;
  const ok = await page.evaluate(
    ([cx, y0]) =>
      (window as unknown as { __fstgApp: AppHook }).__fstgApp.run(
        [
          {
            type: 'placeObject',
            object: { id: 'fence-back', typeId: 'fence', at: [cx + 2, y0], rotation: 0 },
          },
          {
            type: 'placePlant',
            id: 'creeper-1',
            speciesId: 'virginia-creeper',
            at: [cx + 1.5, y0 + 0.3],
          },
        ],
        'Add fence and vine',
      ),
    [cx, y0],
  );
  expect(ok).toBe(true);
}

async function open3d(page: Page) {
  await page.getByRole('radio', { name: '3D' }).click();
  await expect(page.getByTestId('view3d')).toBeVisible();
  await page.waitForFunction(
    () => (window as unknown as { __fstg3d?: Hook3d }).__fstg3d?.ready(),
    null,
    { timeout: 120_000 },
  );
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 60_000 });
}

/** Find a screen point whose pick resolves to `want`; scans a grid around the item. */
async function findPick(page: Page, pts: Vec2[], want: (p: Pick) => boolean): Promise<Vec2 | null> {
  // orbit damping keeps the camera gliding briefly after a drag: let it settle first
  let last = '';
  for (let i = 0; i < 20; i++) {
    const c = JSON.stringify(await hook(page, 'camera'));
    if (c === last) break;
    last = c;
    await page.waitForTimeout(150);
  }
  for (const h of [0.35, 0.15, 0.6, 1.2])
    for (const p of pts) {
      const raw = await hook<Vec2 | null>(page, 'screenOf', p, h);
      if (!raw) continue;
      // taps land on whole pixels: test the same pixel, and require its neighbours to agree
      const s: Vec2 = [Math.round(raw[0]), Math.round(raw[1])];
      const vp = page.viewportSize()!;
      if (s[0] < 5 || s[1] < 60 || s[0] > vp.width - 5 || s[1] > vp.height - 5) continue;
      const got = await hook<Pick>(page, 'pickAt', s[0], s[1]);
      if (!want(got)) continue;
      let steady = true;
      for (const [dx, dy] of [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ] as const)
        if (!want(await hook<Pick>(page, 'pickAt', s[0] + dx, s[1] + dy))) steady = false;
      if (steady) return s;
    }
  return null;
}
async function tapAt(page: Page, at: Vec2) {
  if (test.info().project.name === 'phone') await page.touchscreen.tap(at[0], at[1]);
  else await page.mouse.click(at[0], at[1]);
}

test('3D: toggle, orbit, walk, tap plant -> card, nudge + undo, season', async ({ page }) => {
  // CI renders WebGL on the CPU (SwiftShader): this long tour can take ~4 min there
  test.setTimeout(420_000);
  const errors = watchErrors(page);
  const phone = test.info().project.name === 'phone';
  await oudolfYard(page);
  await open3d(page);
  await page.waitForTimeout(400);
  await shot(page, '3d-orbit-sunny-clay-oudolf');

  // speed: render back to back with the GPU waited on (rAF is throttled headless)
  const bench = await hook<{ fps: number }>(page, 'bench', 30);
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
  });
  test.info().annotations.push({ type: 'bench', description: `${bench.fps} fps on ${gpu}` });
  // CI runners render on the CPU (SwiftShader / llvmpipe): the speed bar only applies to a GPU
  if (!/swiftshader|llvmpipe|software/i.test(gpu)) expect(bench.fps).toBeGreaterThanOrEqual(30);

  // orbit: drag rotates the camera
  const box = (await page.locator('.v3-canvas').boundingBox())!;
  const before = await hook<{ x: number; z: number }>(page, 'camera');
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.4, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await hook<{ x: number; z: number }>(page, 'camera');
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.5);

  // tap a swamp milkweed (or any milkweed) plant -> its card
  const drifts = (await app(page)).project.planting.drifts;
  const milk = drifts.find((d) => /milkweed/.test(d.speciesId))!;
  expect(milk).toBeDefined();
  const xs = milk.polygon.map((p) => p[0]);
  const ys = milk.polygon.map((p) => p[1]);
  const grid: Vec2[] = [];
  for (let i = 1; i < 6; i++)
    for (let j = 1; j < 6; j++)
      grid.push([
        Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 6,
        Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 6,
      ]);
  const at = await findPick(page, grid, (p) => p?.itemId === milk.id);
  expect(at, 'a screen point on the milkweed drift').not.toBeNull();
  await tapAt(page, at!);
  const card = page.getByRole('dialog');
  await expect(card.getByRole('heading', { level: 2 })).toContainText(/milkweed/i);
  await expect(card).toContainText('Lives');
  await shot(page, '3d-info-card-milkweed');
  await page.getByRole('button', { name: 'Close plant info' }).click();
  expect((await app(page)).selected).toBe(milk.id);

  // nudge east one step through the command layer; the plan data moves; undo puts it back
  const x0 = (await app(page)).project.planting.drifts.find((d) => d.id === milk.id)!
    .polygon[0]![0];
  await page.getByRole('button', { name: /^Nudge east/ }).click();
  await expect
    .poll(
      async () =>
        (await app(page)).project.planting.drifts.find((d) => d.id === milk.id)!.polygon[0]![0],
    )
    .toBeCloseTo(x0 + 0.3048, 3);
  await shot(page, '3d-nudge');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect
    .poll(
      async () =>
        (await app(page)).project.planting.drifts.find((d) => d.id === milk.id)!.polygon[0]![0],
    )
    .toBeCloseTo(x0, 5);

  // the Virginia creeper on the fence opens its card too
  const lot = (await app(page)).project.site.lot;
  const cx = (Math.min(...lot.map((p) => p[0])) + Math.max(...lot.map((p) => p[0]))) / 2;
  const y0 = Math.min(...lot.map((p) => p[1])) + 0.4;
  const near: Vec2[] = [];
  for (let i = -3; i <= 3; i++)
    for (let j = -1; j <= 2; j++) near.push([cx + 1.5 + i * 0.2, y0 + 0.3 + j * 0.15]);
  const vAt = await findPick(page, near, (p) => p?.itemId === 'creeper-1');
  if (vAt) {
    await tapAt(page, vAt);
    await expect(card.getByRole('heading', { level: 2 })).toContainText('Virginia creeper');
    await expect(card.getByTestId('vine-note')).toBeVisible();
    await shot(page, '3d-info-card-virginia-creeper');
    await page.getByRole('button', { name: 'Close plant info' }).click();
  }

  // season: summer -> winter changes the build and the picture
  const summer = await page.locator('.v3-canvas').screenshot();
  if (phone) await page.locator('.v3-chip').click();
  const season = page.getByRole('slider', { name: 'Season' });
  await season.focus();
  await page.keyboard.press('End');
  await expect
    .poll(() => hook<{ season: string }>(page, 'stats').then((s) => s.season))
    .toBe('winter');
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 60_000 });
  await page.waitForTimeout(300);
  const winter = await page.locator('.v3-canvas').screenshot();
  expect(Buffer.compare(summer, winter)).not.toBe(0);
  await shot(page, '3d-winter');
  await season.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect
    .poll(() => hook<{ season: string }>(page, 'stats').then((s) => s.season))
    .toBe('summer');
  await expect(page.getByText('Growing plants…')).toBeHidden({ timeout: 60_000 });
  await shot(page, '3d-summer');
  if (phone) await page.locator('.v3-look > .v3-chip').click();

  // walk: eye height 1.6 m, moves, stays out of the house
  await page.getByRole('radio', { name: 'Walk' }).click();
  await expect.poll(() => hook<{ y: number }>(page, 'camera').then((c) => c.y)).toBeCloseTo(1.6, 2);
  const w0 = await hook<{ x: number; z: number }>(page, 'camera');
  // walk starts on open ground with 1 m clear all round (never pressed against a wall)
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    expect(
      await hook<boolean>(page, 'free', [w0.x + Math.cos(a), w0.z + Math.sin(a)]),
      `clear 1 m at ${k}`,
    ).toBe(true);
  }
  // ... and on open ground: not inside a bed, drift or matrix fill (no grass clump in your face)
  const pl = (await app(page)).project.planting;
  const inside = (q: Vec2, poly: Vec2[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i]!;
      const [xj, yj] = poly[j]!;
      if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  for (const poly of [...pl.beds, ...pl.drifts, ...pl.matrix].map((x) => x.polygon))
    expect(inside([w0.x, w0.z], poly)).toBe(false);
  await shot(page, '3d-walk-spawn');

  // the selected plant's panel never covers the Orbit/Walk toggle or the walk hint
  const nudge = page.locator('.v3-nudge');
  if (await nudge.isVisible()) {
    const nb = (await nudge.boundingBox())!;
    for (const sel of ['.v3-cam', '.v3-hint']) {
      const el = page.locator(sel);
      if (!(await el.isVisible())) continue;
      const b = (await el.boundingBox())!;
      const overlap =
        nb.x < b.x + b.width &&
        b.x < nb.x + nb.width &&
        nb.y < b.y + b.height &&
        b.y < nb.y + nb.height;
      expect(overlap, `nudge panel overlaps ${sel}`).toBe(false);
    }
    // in Walk the pad is relative to the view: "away" moves it the way the camera looks
    await page.getByRole('button', { name: /^Move this/ }).click();
    const cam = await hook<{ yaw: number }>(page, 'camera');
    const d0 = (await app(page)).project.planting.drifts.find((d) => d.id === milk.id)!.polygon[0]!;
    await page.getByRole('button', { name: /^Nudge away/ }).click();
    await expect
      .poll(async () => {
        const d1 = (await app(page)).project.planting.drifts.find((d) => d.id === milk.id)!
          .polygon[0]!;
        const fwd = [-Math.sin(cam.yaw), -Math.cos(cam.yaw)];
        return (d1[0] - d0[0]) * fwd[0]! + (d1[1] - d0[1]) * fwd[1]!;
      })
      .toBeGreaterThan(0.2);
    await shot(page, '3d-walk-nudge');
    await page.getByRole('button', { name: 'Undo' }).click();
  }
  if (phone) {
    const stick = (await page.getByTestId('joystick').boundingBox())!;
    const c: Vec2 = [stick.x + stick.width / 2, stick.y + stick.height / 2];
    await page.mouse.move(c[0], c[1]);
    await page.mouse.down();
    await page.mouse.move(c[0], c[1] - 40, { steps: 4 });
    // slow (software-rendered) runners take fewer, clamped steps: hold until we have moved
    await expect
      .poll(
        async () => {
          const c = await hook<{ x: number; z: number }>(page, 'camera');
          return Math.hypot(c.x - w0.x, c.z - w0.z);
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0.3);
    await page.mouse.up();
  } else {
    await page.keyboard.down('w');
    await expect
      .poll(
        async () => {
          const c = await hook<{ x: number; z: number }>(page, 'camera');
          return Math.hypot(c.x - w0.x, c.z - w0.z);
        },
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0.3);
    await page.keyboard.up('w');
  }
  const w1 = await hook<{ x: number; y: number; z: number }>(page, 'camera');
  expect(Math.hypot(w1.x - w0.x, w1.z - w0.z)).toBeGreaterThan(0.3);
  expect(w1.y).toBeCloseTo(1.6, 2);
  expect(
    await page.evaluate(
      ([x, z]) =>
        (window as unknown as { __fstg3d: { free(p: Vec2): boolean } }).__fstg3d.free([x, z]),
      [w1.x, w1.z] as const,
    ),
  ).toBe(true);
  await shot(page, '3d-walk-eye-height');

  // back to the plan: the editor is intact
  await page.getByRole('radio', { name: 'Plan' }).click();
  await expect(page.getByTestId('view3d')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('3D falls back to a friendly note without WebGL', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      if (/webgl/.test(type)) return null;
      return (orig as (...a: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof orig;
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await page.getByRole('radio', { name: '3D' }).click();
  await expect(page.getByText(/3D isn’t available on this device/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to the plan' }).click();
  await expect(page.getByTestId('view3d')).toHaveCount(0);
  expect(errors).toEqual([]);
});

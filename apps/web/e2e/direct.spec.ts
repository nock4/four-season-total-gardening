/**
 * UX-2 desktop direct manipulation at 1440x900 and 1280x800: hover outlines, click
 * priority, Cmd-click deep select and click cycling, Shift-click, marquee, drag-moving every
 * kind of thing (each one command, undone by one Cmd+Z), Alt-drag duplicate, arrow nudges
 * that coalesce, vertex/midpoint/Alt-click shaping, bench resize and rotate, copy/paste
 * across two gardens, delete and Esc, plus a 1,000-plant drag performance sample.
 * Test points are picked with __fstgPlan.pickAt and kept off floating chips and panels.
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
const run = (page: Page, cmds: unknown[], label: string) =>
  page.evaluate(([c, l]) => (window as Any).__fstgApp.run(c, l), [cmds, label] as const);
const toPage = (page: Page, w: Vec2) =>
  page.evaluate((w) => (window as Any).__fstgPlan.toPage(w), w) as Promise<Vec2>;

function watch(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/**
 * A page point where a click picks `id` (scanning the item's on-screen box), clear of the
 * toolbar, zoom column, chips and panels: the most central such point.
 */
async function spotFor(page: Page, id: string, opts: { deep?: boolean } = {}): Promise<Vec2> {
  await settlePlan(page);
  const p = await page.evaluate(
    ([id, deep]) => {
      const plan = document.querySelector('svg.plan')!;
      const els = [...plan.querySelectorAll(`.world [data-id="${CSS.escape(id as string)}"]`)];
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
      const n = 24;
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n; j++) {
          const x = r.left + ((r.right - r.left) * i) / n;
          const y = r.top + ((r.bottom - r.top) * j) / n;
          // keep away from the stage edges, the toolbar (bottom) and the zoom column (right)
          if (x < pr.left + 20 || x > pr.right - 90 || y < pr.top + 60 || y > pr.bottom - 140)
            continue;
          const top = document.elementFromPoint(x, y);
          if (!top || !top.closest('svg.plan') || top.closest('[data-handle]')) continue;
          if ((window as Any).__fstgPlan.pickAt(x, y, deep) !== id) continue;
          const d = Math.hypot(x - cx, y - cy);
          if (d < bd) {
            bd = d;
            best = [x, y];
          }
        }
      return best;
    },
    [id, !!opts.deep] as const,
  );
  if (!p) throw new Error(`no clickable spot for ${id}`);
  return p as Vec2;
}

async function drag(page: Page, from: Vec2, by: Vec2, mods: string[] = []) {
  for (const m of mods) await page.keyboard.down(m);
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  await page.mouse.move(from[0] + by[0] / 2, from[1] + by[1] / 2, { steps: 4 });
  await page.mouse.move(from[0] + by[0], from[1] + by[1], { steps: 4 });
  await page.mouse.up();
  for (const m of mods) await page.keyboard.up(m);
}

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore the demo yard/ }).click();
  await expect(page.locator('svg.plan')).toBeVisible();
  // a bench and a single plant, so every kind of thing is on the plan
  await run(
    page,
    [
      {
        type: 'placeObject',
        object: { id: 'bench-t', typeId: 'bench', at: [16, 11], rotation: 0 },
      },
      { type: 'placePlant', id: 'plant-t', speciesId: 'wild-bergamot', at: [12.5, 32.6] },
    ],
    'Test setup',
  );
  await page.keyboard.press('Shift+1');
  await settlePlan(page);
}

/** Item geometry, for asserting moves. */
function geomOf(p: Any, id: string): Any {
  if (id === 'house') return p.site.house.footprint;
  for (const k of Object.keys(p.planting)) {
    const it = p.planting[k].find((x: Any) => x.id === id);
    if (it) return it.polygon ?? it.at ?? it.points;
  }
  const o = p.objects.find((x: Any) => x.id === id);
  if (o) return o.at;
  for (const k of ['hardscape', 'existingTrees']) {
    const it = p.site[k].find((x: Any) => x.id === id);
    if (it) return it.polygon ?? it.at;
  }
  return null;
}
const first = (g: Any): Vec2 => (typeof g[0] === 'number' ? g : g[0]);

for (const vp of [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
]) {
  const tag = `${vp.width}x${vp.height}`;
  test.describe(`direct manipulation ${tag}`, () => {
    test.use({ viewport: vp });
    test.beforeEach(() => test.skip(isPhone(), 'desktop only'));

    test('hover, click priority, Cmd-click deep, click cycling, Shift-click, Esc', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      // hover outlines what a click would pick
      const q = await spotFor(page, 'phlox-1');
      await page.mouse.move(q[0], q[1]);
      await expect(page.getByTestId('hover-outline')).toHaveCount(1);
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-hover-outline.png');
      const stack: string[] = await page.evaluate(
        ([x, y]) => (window as Any).__fstgPlan.stackAt(x, y),
        q,
      );
      expect(stack[0]).toBe('phlox-1'); // a single plant beats its matrix, bed and the tree
      expect(stack).toContain('shade-bed');
      expect(stack.indexOf('shade-bed')).toBeLessThan(stack.indexOf('old-maple'));
      await page.mouse.click(q[0], q[1]);
      expect((await state(page)).multi).toEqual(['phlox-1']);
      // a repeat click on the same spot steps down the stack
      await page.waitForTimeout(80);
      await page.mouse.click(q[0], q[1]);
      expect((await state(page)).multi).toEqual([stack[1]]);
      await page.keyboard.press('Escape');
      expect((await state(page)).multi).toEqual([]);
      // Cmd/Ctrl-click takes the deepest thing under the cursor
      await page.keyboard.down(MOD);
      await page.mouse.click(q[0], q[1]);
      await page.keyboard.up(MOD);
      expect((await state(page)).multi).toEqual([stack[stack.length - 1]]);
      // Shift-click adds and removes
      await page.keyboard.press('Escape');
      const a = await spotFor(page, 'patio');
      const b = await spotFor(page, 'bench-t');
      await page.mouse.click(a[0], a[1]);
      await page.keyboard.down('Shift');
      await page.mouse.click(b[0], b[1]);
      await page.keyboard.up('Shift');
      expect((await state(page)).multi).toEqual(['patio', 'bench-t']);
      await expect(page.getByTestId('sel-count')).toHaveText('2 selected');
      await page.keyboard.down('Shift');
      await page.mouse.click(a[0], a[1]);
      await page.keyboard.up('Shift');
      expect((await state(page)).multi).toEqual(['bench-t']);
      await expect(page.getByTestId('sel-dims')).toContainText('×');
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-selection-handles-dims.png');
      // the selection's page box is published for UI anchored to it
      const box = await page.evaluate(() => (window as Any).__fstgPlan.selectionBox());
      expect(box.w).toBeGreaterThan(5);
      await page.keyboard.press('Escape');
      expect((await state(page)).selected).toBeNull();
      expect(errors).toEqual([]);
    });

    test('drag-move every kind of thing; each is one undo step', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const ids = [
        'bench-t',
        'patio',
        'front-walk',
        'house',
        'plant-t',
        'ninebark-1',
        'wild-bergamot-ribbon',
        'walk-bed',
      ];
      for (const id of ids) {
        const before = await project(page);
        const g0 = first(geomOf(before, id));
        const q = await spotFor(page, id);
        await drag(page, q, id === 'plant-t' || id.endsWith('ribbon') ? [12, -6] : [24, 12]);
        const after = await project(page);
        const g1 = first(geomOf(after, id));
        expect(g1[0], `${id} moved east`).toBeGreaterThan(g0[0] + 0.1);
        expect((await state(page)).session.past.at(-1).label).toMatch(/^Move/);
        if (id === 'walk-bed') {
          // the bed carried its planting
          const d0 = first(geomOf(before, 'new-england-aster-ribbon'));
          const d1 = first(geomOf(after, 'new-england-aster-ribbon'));
          expect(d1[0] - d0[0]).toBeCloseTo(g1[0] - g0[0], 3);
        }
        if (id === 'house') {
          const d0 = before.site.house.doors[0].at;
          expect(after.site.house.doors[0].at[0]).toBeGreaterThan(d0[0] + 0.2);
        }
        await page.keyboard.press(`${MOD}+z`);
        expect(await project(page), `${id} undo`).toEqual(before);
      }
      // the existing tree sits under a bed: select it from the keyboard, then drag it
      const before = await project(page);
      await page.locator('.world [data-id="old-maple"]').focus();
      await page.keyboard.press('Enter');
      const t = await toPage(page, [4, 4]);
      await drag(page, t, [20, 0]);
      expect(first(geomOf(await project(page), 'old-maple'))[0]).toBeGreaterThan(4.2);
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      // a drift dragged out of its bed snaps back with a notice
      const q = await spotFor(page, 'wild-bergamot-ribbon');
      await page.mouse.move(q[0], q[1]);
      await page.mouse.down();
      await page.mouse.move(q[0] + 200, q[1] - 300, { steps: 6 });
      await expect(page.locator('.sel-layer.bad')).toHaveCount(1);
      await page.mouse.up();
      await expect(page.locator('.toast')).toContainText('stay inside their bed');
      expect(await project(page)).toEqual(before);
      expect(errors).toEqual([]);
    });

    test('marquee multi-select moves together; Alt-drag duplicates', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const before = await project(page);
      // marquee round the bench and the patio, starting on open lawn (a sun zone there is
      // background: pressing on it and dragging draws a marquee)
      // (a free spot just up-left of the patio: nothing there, or only a zone)
      const a = (await page.evaluate(() => {
        const plan = (window as Any).__fstgPlan;
        for (let y = 8.98; y > 8.5; y -= 0.04)
          for (let x = 5.98; x > 5.4; x -= 0.04) {
            const [px, py] = plan.toPage([x, y]);
            const id = plan.pickAt(px, py);
            const zone =
              id && document.querySelector(`.zones [data-id="${CSS.escape(id)}"]`) !== null;
            if (!id || zone) return [px, py];
          }
        return null;
      })) as Vec2;
      expect(a).not.toBeNull();
      const b = await toPage(page, [17.6, 14.3]);
      await page.mouse.move(a[0], a[1]);
      await page.mouse.down();
      await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 });
      await expect(page.getByTestId('marquee')).toHaveCount(1);
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-marquee.png');
      await page.mouse.move(b[0], b[1], { steps: 4 });
      await page.mouse.up();
      expect(new Set((await state(page)).multi)).toEqual(new Set(['patio', 'bench-t']));
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-multi-select.png');
      const q = await spotFor(page, 'patio');
      await page.mouse.move(q[0], q[1]);
      await page.mouse.down();
      await page.mouse.move(q[0] + 15, q[1] + 30, { steps: 4 });
      await page.mouse.move(q[0] + 30, q[1] + 60, { steps: 4 });
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-drag-snap-guides.png');
      await page.mouse.up();
      const p1 = await project(page);
      const dy = first(geomOf(p1, 'patio'))[1] - first(geomOf(before, 'patio'))[1];
      expect(dy).toBeGreaterThan(1);
      expect(first(geomOf(p1, 'bench-t'))[1] - first(geomOf(before, 'bench-t'))[1]).toBeCloseTo(
        dy,
        3,
      );
      expect((await state(page)).session.past.at(-1).label).toBe('Move 2 items');
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      // Alt-drag the bench: a copy lands where it is dropped, the original stays
      await page.keyboard.press('Escape');
      const c = await spotFor(page, 'bench-t');
      await page.mouse.click(c[0], c[1]);
      await drag(page, c, [0, 60], ['Alt']);
      const p2 = await project(page);
      expect(p2.objects).toHaveLength(before.objects.length + 1);
      expect(geomOf(p2, 'bench-t')).toEqual(geomOf(before, 'bench-t'));
      expect((await state(page)).session.past.at(-1).label).toBe('Duplicate');
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      expect(errors).toEqual([]);
    });

    test('arrow nudges coalesce; Cmd+D, copy/paste across gardens, delete', async ({ page }) => {
      const errors = watch(page);
      await openDemo(page);
      const before = await project(page);
      const pastLen = (await state(page)).session.past.length;
      const q = await spotFor(page, 'bench-t');
      await page.mouse.click(q[0], q[1]);
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Shift+ArrowDown');
      const p1 = await project(page);
      expect(first(geomOf(p1, 'bench-t'))[0]).toBeCloseTo(16 + 3 * 0.0254, 3);
      expect(first(geomOf(p1, 'bench-t'))[1]).toBeCloseTo(11 + 0.3048, 3);
      expect((await state(page)).session.past.length).toBe(pastLen + 1);
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      // Cmd+D duplicates in place, offset
      await page.mouse.click(q[0], q[1]);
      await page.keyboard.press(`${MOD}+d`);
      expect((await project(page)).objects).toHaveLength(before.objects.length + 1);
      await page.keyboard.press(`${MOD}+z`);
      // Delete / Backspace
      await page.mouse.click(q[0], q[1]);
      await page.keyboard.press('Delete');
      expect((await project(page)).objects.find((o: Any) => o.id === 'bench-t')).toBeUndefined();
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      // copy here, paste into another garden at the cursor
      await page.mouse.click(q[0], q[1]);
      await page.keyboard.press(`${MOD}+c`);
      await page.evaluate((p) => {
        const other = { ...p, id: 'p-other-ux2', name: 'Other garden' };
        other.objects = [];
        (window as Any).__fstgApp.openProject(other);
      }, before);
      await expect(page.locator('svg.plan')).toBeVisible();
      await settlePlan(page);
      const target = await toPage(page, [15, 30]);
      await page.mouse.move(target[0] - 40, target[1] - 40);
      await page.mouse.move(target[0], target[1]);
      await page.keyboard.press(`${MOD}+v`);
      const p2 = await project(page);
      expect(p2.id).toBe('p-other-ux2');
      expect(p2.objects).toHaveLength(1);
      expect(p2.objects[0].typeId).toBe('bench');
      expect(p2.objects[0].at[0]).toBeCloseTo(15, 0);
      expect(p2.objects[0].at[1]).toBeCloseTo(30, 0);
      await page.keyboard.press(`${MOD}+z`);
      expect((await project(page)).objects).toHaveLength(0);
      expect(errors).toEqual([]);
    });

    test('shape a bed (vertex, midpoint, Alt-click) and resize/rotate a bench', async ({
      page,
    }) => {
      const errors = watch(page);
      await openDemo(page);
      const before = await project(page);
      const bed0 = before.planting.beds.find((b: Any) => b.id === 'walk-bed').polygon;
      const q = await spotFor(page, 'walk-bed');
      await page.mouse.click(q[0], q[1]);
      // the click picks the top thing (a drift); step down to the bed
      for (let i = 0; i < 4 && (await state(page)).selected !== 'walk-bed'; i++) {
        await page.waitForTimeout(60);
        await page.mouse.click(q[0], q[1]);
      }
      expect((await state(page)).selected).toBe('walk-bed');
      await expect(page.locator('[data-handle^="v:"]')).toHaveCount(bed0.length);
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-bed-vertex-handles.png');
      const v = await page.locator('[data-handle="v:1"]').boundingBox();
      await drag(page, [v!.x + v!.width / 2, v!.y + v!.height / 2], [30, 0]);
      let bed = (await project(page)).planting.beds.find((b: Any) => b.id === 'walk-bed').polygon;
      expect(bed[1][0]).toBeGreaterThan(bed0[1][0] + 0.5);
      expect((await state(page)).session.past.at(-1).label).toBe('Move corner');
      // drag a midpoint '+' to add a corner
      const m = await page.locator('[data-handle="m:0"]').boundingBox();
      await drag(page, [m!.x + m!.width / 2, m!.y + m!.height / 2], [0, -24]);
      bed = (await project(page)).planting.beds.find((b: Any) => b.id === 'walk-bed').polygon;
      expect(bed).toHaveLength(bed0.length + 1);
      // Alt-click a corner to remove it
      const r = await page.locator('[data-handle="v:1"]').boundingBox();
      await page.keyboard.down('Alt');
      await page.mouse.click(r!.x + r!.width / 2, r!.y + r!.height / 2);
      await page.keyboard.up('Alt');
      bed = (await project(page)).planting.beds.find((b: Any) => b.id === 'walk-bed').polygon;
      expect(bed).toHaveLength(bed0.length);
      for (let i = 0; i < 3; i++) await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      // the bench: corner resize, then rotate (Shift snaps to 15°)
      await page.keyboard.press('Escape');
      const bq = await spotFor(page, 'bench-t');
      await page.mouse.click(bq[0], bq[1]);
      // corner handles show once the bench is 30 px or more on screen (UX-3): zoom to it
      await page.getByRole('button', { name: 'Zoom to selection' }).click();
      await settlePlan(page);
      const c = await page.locator('[data-handle="c:1,1"]').boundingBox();
      await drag(page, [c!.x + c!.width / 2, c!.y + c!.height / 2], [30, 10]);
      const bench = (await project(page)).objects.find((o: Any) => o.id === 'bench-t');
      expect(bench.params.length).toBeGreaterThan(1.5);
      expect((await state(page)).session.past.at(-1).label).toBe('Resize');
      const h = await page.getByTestId('rotate-handle').boundingBox();
      const hc: Vec2 = [h!.x + h!.width / 2, h!.y + h!.height / 2];
      await page.mouse.move(hc[0], hc[1]);
      await page.mouse.down();
      await page.keyboard.down('Shift');
      await page.mouse.move(hc[0] - 30, hc[1] + 6, { steps: 4 });
      await page.mouse.move(hc[0] - 60, hc[1] + 20, { steps: 4 });
      if (vp.width === 1440) await shot(page, 'ux2-1440x900-bench-resize-rotate.png');
      await page.mouse.up();
      await page.keyboard.up('Shift');
      const rot = (await project(page)).objects.find((o: Any) => o.id === 'bench-t').rotation;
      expect(rot).toBeGreaterThan(0.2);
      expect((rot / (Math.PI / 12)) % 1).toBeCloseTo(0, 5);
      await page.keyboard.press(`${MOD}+z`);
      await page.keyboard.press(`${MOD}+z`);
      expect(await project(page)).toEqual(before);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('drag performance', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(() => test.skip(isPhone(), 'desktop only'));
  test('dragging a bed in a 1,000-plant plan holds the frame budget', async ({ page }) => {
    const errors = watch(page);
    await openDemo(page);
    // a 1,000-plant plan: the demo's planting plus single plants in the front bed
    const plants: unknown[] = [];
    for (let i = 0; plants.length < 1000; i++) {
      const x = 1.3 + (i % 40) * 0.15;
      const y = 24.8 + Math.floor(i / 40) * 0.36;
      plants.push({
        id: `perf-${i}`,
        speciesId: 'wild-bergamot',
        at: [+x.toFixed(2), +y.toFixed(2)],
      });
    }
    await page.evaluate((plants) => {
      const app = (window as Any).__fstgApp;
      const p = structuredClone(app.getState().session.project);
      p.id = 'p-perf-ux2';
      p.planting.plants.push(...plants);
      app.openProject(p);
    }, plants);
    await settlePlan(page);
    // the front bed carries the 1,000 plants: select it via the keyboard, drag from a plant
    await page.locator('.world [data-id="front-bed"]').focus();
    await page.keyboard.press('Enter');
    expect((await state(page)).selected).toBe('front-bed');
    const from = await toPage(page, [2.5, 28]);
    await page.evaluate(() => {
      const w = window as Any;
      w.__fstgDragMs = [];
      w.__frames = [];
      let last = performance.now();
      const tick = (t: number) => {
        w.__frames.push(t - last);
        last = t;
        if (w.__frames.length < 400 && !w.__stopFrames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // main-thread time spent per pointer move while dragging (Chrome's own counters)
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const metric = async () =>
      Object.fromEntries(
        (await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]),
      );
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down();
    await page.mouse.move(from[0] + 2, from[1] - 1);
    await page.mouse.move(from[0] + 12, from[1] - 6);
    const m0 = await metric();
    const MOVES = 90;
    for (let i = 1; i <= MOVES; i++) await page.mouse.move(from[0] + 12 + i * 2, from[1] - 6 - i);
    const m1 = await metric();
    await page.mouse.up();
    const taskMsPerMove = ((m1.TaskDuration! - m0.TaskDuration!) * 1000) / MOVES;
    const r = await page.evaluate(() => {
      const w = window as Any;
      w.__stopFrames = true;
      const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
      const pct = (a: number[], q: number) => sorted(a)[Math.floor((a.length - 1) * q)] ?? 0;
      const f = (w.__frames as number[]).slice(2);
      const d = w.__fstgDragMs as number[];
      return {
        frames: f.length,
        frameMedian: pct(f, 0.5),
        frameP95: pct(f, 0.95),
        dragFrames: d.length,
        dragMedian: pct(d, 0.5),
        dragP95: pct(d, 0.95),
        plants: w.__fstgApp.getState().session.project.planting.plants.length,
      };
    });
    console.log(`PERF ${JSON.stringify({ ...r, taskMsPerMove })}`);
    expect(r.plants).toBeGreaterThanOrEqual(1000);
    expect(r.dragFrames).toBeGreaterThan(20);
    // The drag shifts a composited layer, so each move costs a little script and no repaint
    // of the plan. Headless Chrome throttles its own frames (about 30 fps even when idle),
    // so frame intervals are only logged here; the budget enforced is main-thread work per
    // move, well inside one 16.7 ms frame (looser on shared CI runners).
    expect(r.dragMedian).toBeLessThan(4);
    expect(taskMsPerMove).toBeLessThan(process.env.CI ? 16.7 : 8);
    const moved = (await project(page)).planting.plants.find((x: Any) => x.id === 'perf-0').at;
    expect(moved[0]).toBeGreaterThan(1.5);
    expect(errors).toEqual([]);
  });
});

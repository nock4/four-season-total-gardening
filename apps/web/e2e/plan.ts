import type { Page } from '@playwright/test';

type Vec2 = [number, number];
interface PlanHook {
  toPage: (w: Vec2) => Vec2 | null;
  settleKey: () => string;
}

/**
 * Wait until the plan has stopped moving on screen. Opening or closing the phone sheet
 * resizes the plan, and the resize observer then shifts or refits the view a frame or two
 * later; a tap computed before that lands in the wrong place. Waiting a fixed two frames
 * was not enough under load, so wait for the view, size and position to hold still for
 * four frames in a row.
 */
export async function settlePlan(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const hook = () => (window as unknown as { __fstgPlan?: PlanHook }).__fstgPlan;
        let last = hook()?.settleKey() ?? '';
        let still = 0;
        let frames = 0;
        const step = () => {
          const k = hook()?.settleKey() ?? '';
          if (k === last && k) still++;
          else {
            still = 0;
            last = k;
          }
          if (still >= 4 || ++frames > 120) done();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
  );
}

/** Page coordinates of a plan point, after the plan has settled. */
export async function planToPage(page: Page, w: Vec2): Promise<Vec2> {
  await settlePlan(page);
  const p = await page.evaluate(
    (w) => (window as unknown as { __fstgPlan: PlanHook }).__fstgPlan.toPage(w),
    w,
  );
  if (!p) throw new Error('plan is not on screen');
  // the tap must reach the plan itself, not an overlay on top of it
  const hit = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest('svg.plan'),
    p,
  );
  if (!hit) {
    // say what covers it, so a failure on CI can be read from the log alone
    const by = await page.evaluate(([x, y]) => {
      const e = document.elementFromPoint(x, y);
      return e
        ? `${e.tagName}.${e.getAttribute('class') ?? ''} "${(e.textContent ?? '').slice(0, 60)}"`
        : 'nothing';
    }, p);
    throw new Error(`plan point ${w.join(',')} is covered at ${p.join(',')} by ${by}`);
  }
  return p;
}

const SITE_TOOLS = [
  'lot',
  'house',
  'door',
  'window',
  'hardscape',
  'tree',
  'wire',
  'sun',
  'soil',
  'moisture',
];

/** Phones have a Site/Plant switch; on desktop the tools decide, so this is a no-op there. */
export async function setMode(page: Page, mode: 'Site' | 'Plant', phone: boolean): Promise<void> {
  if (phone) await page.getByRole('radio', { name: mode }).click();
}

/**
 * Pick a tool: on phones from the tool strip, on desktop from the bottom toolbar, where the
 * site tools sit in the "Site" fly-out.
 */
export async function pickTool(page: Page, t: string, phone: boolean): Promise<void> {
  if (!phone && SITE_TOOLS.includes(t)) {
    await page.locator('.site-btn').click();
    await page.locator(`.site-menu [data-tool="${t}"]`).click();
    return;
  }
  await page.locator(`[data-tool="${t}"]`).first().click();
}

import { test, expect } from '@playwright/test';
import type { ToolName } from '../src/agent/tools';
type Tool = { name: ToolName; execute: (input: unknown) => Promise<Record<string, unknown>> };
declare global {
  interface Window {
    captured: Map<string, Tool>;
  }
}
for (const native of [true, false])
  test(`garden approval via ${native ? 'WebMCP' : 'page JS'}`, async ({ page }) => {
    await page.addInitScript((enabled) => {
      window.captured = new Map();
      Object.defineProperty(window, 'toolManager', { value: undefined });
      Object.defineProperty(document, 'modelContext', { value: undefined });
      Object.defineProperty(navigator, 'modelContext', {
        value: enabled
          ? {
              registerTool(t: Tool) {
                window.captured.set(t.name, t);
              },
              unregisterTool(name: string) {
                window.captured.delete(name);
              },
            }
          : undefined,
      });
    }, native);
    await page.goto('/');
    expect(await page.evaluate(() => window.captured.size)).toBe(native ? 8 : 0);
    await page.getByRole('button', { name: /Explore the demo yard/ }).click();
    await expect(page.locator('.topbar')).toBeVisible();
    const call = (name: ToolName, input: object = {}) =>
      page.evaluate(
        ({ native, name, input }) =>
          native
            ? window.captured.get(name)!.execute(input)
            : window.fstgAgent!.callTool(name, input),
        { native, name, input },
      );
    const before = await call('get_plan_summary');
    expect(before.summary).toContain('Beds:');
    const propose = () =>
      call('propose_changes', {
        note: 'New bench',
        commands: [
          {
            type: 'placeObject',
            object: { id: 'agent-seat', typeId: 'bench', at: [2, 3], rotation: 0 },
          },
        ],
      });
    for (const apply of [false, true]) {
      const result = propose();
      await expect(page.locator('.ai-preview')).toBeVisible();
      expect(await call('get_plan_summary')).toEqual(before);
      await page
        .getByRole('button', { name: apply ? 'Apply changes' : 'Reject', exact: true })
        .click();
      expect(await result).toEqual({ status: apply ? 'applied' : 'rejected' });
      expect(String((await call('get_plan_summary')).summary).includes('agent-seat')).toBe(apply);
    }
    page.once('dialog', (d) => d.accept());
    expect(await call('undo_last_ai_change')).toEqual({ status: 'undone' });
    expect(await call('get_plan_summary')).toEqual(before);
    const pending = propose();
    await expect(page.locator('.ai-preview')).toBeVisible();
    await page.getByRole('button', { name: 'Stop agent' }).click();
    expect(await pending).toEqual({ status: 'rejected' });
    expect(await page.evaluate(() => [window.captured.size, !!window.fstgAgent])).toEqual([
      0,
      false,
    ]);
    await page.reload();
    expect(await page.evaluate(() => !!window.fstgAgent)).toBe(false);
  });

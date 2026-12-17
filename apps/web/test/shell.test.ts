import { describe, expect, it } from 'vitest';
import {
  BASE_K,
  MAX_K,
  MIN_K,
  clampPanel,
  classifyWheel,
  fitView,
  parsePanelPrefs,
  pickLayers,
  screenBox,
  shortcutFor,
  togglePanels,
  zoomAround,
  zoomPercent,
  zoomTo,
} from '../src/core/shell';

describe('zoom maths', () => {
  it('limits zoom to 10-800%', () => {
    expect(zoomPercent(MIN_K)).toBe(10);
    expect(zoomPercent(MAX_K)).toBe(800);
    expect(zoomPercent(BASE_K)).toBe(100);
    const v = { tx: 0, ty: 0, k: BASE_K };
    expect(zoomAround(v, 0, 0, 1000).k).toBe(MAX_K);
    expect(zoomAround(v, 0, 0, 0.0001).k).toBe(MIN_K);
  });
  it('keeps the point under the cursor fixed', () => {
    const v = { tx: 37, ty: -12, k: 18 };
    const [sx, sy] = [400, 300];
    const before = [(sx - v.tx) / v.k, (sy - v.ty) / v.k];
    const n = zoomAround(v, sx, sy, 1.7);
    expect((sx - n.tx) / n.k).toBeCloseTo(before[0]!, 9);
    expect((sy - n.ty) / n.k).toBeCloseTo(before[1]!, 9);
    expect(zoomTo(v, sx, sy, BASE_K).k).toBe(BASE_K);
  });
});

describe('fit inside insets', () => {
  const pad = { l: 24, r: 24, t: 24, b: 96 };
  it('centres the box in the clear area and keeps it inside', () => {
    const b = { x: 2, y: 3, w: 20, h: 40 };
    const v = fitView(b, 900, 800, pad)!;
    const s = screenBox(b, v);
    expect(s.x).toBeGreaterThanOrEqual(pad.l - 0.01);
    expect(s.y).toBeGreaterThanOrEqual(pad.t - 0.01);
    expect(s.x + s.w).toBeLessThanOrEqual(900 - pad.r + 0.01);
    expect(s.y + s.h).toBeLessThanOrEqual(800 - pad.b + 0.01);
    // the tall box fills the height of the clear area
    expect(s.h).toBeCloseTo(800 - pad.t - pad.b, 6);
    expect(s.x + s.w / 2).toBeCloseTo(pad.l + (900 - pad.l - pad.r) / 2, 6);
  });
  it('refuses a squeezed stage, and caps tiny boxes at the zoom limit', () => {
    expect(fitView({ x: 0, y: 0, w: 10, h: 10 }, 200, 150, pad)).toBeNull();
    expect(fitView({ x: 0, y: 0, w: 0.1, h: 0.1 }, 900, 800, pad)!.k).toBe(MAX_K);
    expect(fitView({ x: 0, y: 0, w: 0.1, h: 0.1 }, 900, 800, pad, { minSpan: 10 })!.k).toBeLessThan(
      MAX_K,
    );
  });
});

describe('wheel', () => {
  const ev = (deltaX: number, deltaY: number, ctrlKey = false, deltaMode = 0) => ({
    deltaX,
    deltaY,
    ctrlKey,
    deltaMode,
  });
  it('mouse notches and pinches zoom; trackpad swipes pan', () => {
    expect(classifyWheel(ev(0, -100))).toBe('zoom');
    expect(classifyWheel(ev(0, 120))).toBe('zoom');
    expect(classifyWheel(ev(0, 3, false, 1))).toBe('zoom');
    expect(classifyWheel(ev(0, -2.5, true))).toBe('zoom');
    expect(classifyWheel(ev(0, 4.000244 * 25))).toBe('zoom');
    expect(classifyWheel(ev(3, 12))).toBe('pan');
    expect(classifyWheel(ev(0, 7.5))).toBe('pan');
    expect(classifyWheel(ev(0, 12))).toBe('pan');
    // a fast trackpad swipe keeps panning
    expect(classifyWheel(ev(0, 100), 1000, 950)).toBe('pan');
  });
});

describe('shortcuts', () => {
  it('maps tool letters on desktop only (V everywhere)', () => {
    expect(shortcutFor({ key: 'b' }, true)).toEqual({ kind: 'tool', tool: 'bed' });
    expect(shortcutFor({ key: 'H' }, true)).toEqual({ kind: 'tool', tool: 'hand' });
    expect(shortcutFor({ key: 't' }, true)).toEqual({ kind: 'tool', tool: 'object' });
    expect(shortcutFor({ key: 'b' }, false)).toBeNull();
    expect(shortcutFor({ key: 'v' }, false)).toEqual({ kind: 'tool', tool: 'select' });
    expect(shortcutFor({ key: 'x' }, true)).toBeNull();
  });
  it('fits, toggles panels and leaves browser shortcuts alone', () => {
    expect(shortcutFor({ key: '!', code: 'Digit1', shiftKey: true }, true)).toEqual({
      kind: 'fit',
      to: 'lot',
    });
    expect(shortcutFor({ key: '@', code: 'Digit2', shiftKey: true }, true)).toEqual({
      kind: 'fit',
      to: 'selection',
    });
    expect(shortcutFor({ key: '\\', metaKey: true }, true)).toEqual({ kind: 'togglePanels' });
    expect(shortcutFor({ key: '\\', ctrlKey: true }, false)).toBeNull();
    expect(shortcutFor({ key: 'b', metaKey: true }, true)).toBeNull();
    expect(shortcutFor({ key: 'B', shiftKey: true }, true)).toBeNull();
  });
});

describe('panels and layers', () => {
  it('clamps and remembers panel widths', () => {
    expect(clampPanel('l', 20)).toBe(180);
    expect(clampPanel('r', 9999)).toBe(560);
    expect(parsePanelPrefs('{bad', 1440).rw).toBe(360);
    expect(parsePanelPrefs(null, 1280).lOpen).toBe(true);
    expect(parsePanelPrefs(null, 1000).lOpen).toBe(false);
    const p = parsePanelPrefs(JSON.stringify({ lw: 300, rw: 999, rOpen: false }), 1440);
    expect(p).toMatchObject({ lw: 300, rw: 560, rOpen: false, lOpen: true });
  });
  it('Cmd+\\ hides both, then shows both', () => {
    const p = parsePanelPrefs(null, 1440);
    const hidden = togglePanels({ ...p, lOpen: false });
    expect([hidden.lOpen, hidden.rOpen]).toEqual([false, false]);
    const shown = togglePanels(hidden);
    expect([shown.lOpen, shown.rOpen]).toEqual([true, true]);
  });
  it('the tool decides what a click picks on desktop; the mode on phones', () => {
    expect(pickLayers('select', 'site', true)).toBe('all');
    expect(pickLayers('house', 'plant', true)).toBe('site');
    expect(pickLayers('bed', 'site', true)).toBe('plant');
    expect(pickLayers('select', 'site', false)).toBe('site');
  });
});

// WCAG contrast check over the Showa pastel theme tokens (docs/design/THEME.md).
// Reads the :root tokens from src/app/app.css, checks every text/UI pair below, prints a
// table and exits 1 if any pair misses its minimum (4.5 normal text, 3 large text / UI).
// Run: node apps/web/scripts/theme-contrast.mjs [--md]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../src/app/app.css'), 'utf8');
const root = css.match(/:root \{([\s\S]*?)\n\}/)[1];
const tokens = Object.fromEntries(
  [...root.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
);
const resolve = (v) => {
  for (let i = 0; i < 5 && v.startsWith('var('); i++) v = tokens[v.slice(6, -1)];
  return v;
};
const col = (v) => (v.startsWith('#') ? v : resolve(`var(--${v})`));

const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex) => {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(n.slice(i, i + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, minimum, where it is used]
const T = 4.5;
const UI = 3;
const PAIRS = [
  ['seal', 'paper-2', T, 'packet seal'],
  ['ink', 'accent-soft', T, 'round stamp'],
  ['ink', 'sage-soft', T, 'plate index'],
  ['ink', 'paper', T, 'body text on the page'],
  ['ink', 'paper-2', T, 'text on panels, cards, bed halos'],
  ['ink', 'field', T, 'text in inputs'],
  ['ink-2', 'paper-2', T, 'secondary text'],
  ['muted', 'paper', T, 'muted text on the page'],
  ['muted', 'paper-2', T, 'muted text on panels'],
  ['muted', 'field', T, 'placeholder / hint in inputs'],
  ['muted', 'canvas', T, 'muted text on the plan stage'],
  ['paper-2', 'sage-active', T, 'primary and selected text'],
  ['ink', 'sage', T, 'light sage badges'],
  ['ink', 'sage-soft', T, 'active rows, fit-good chips'],
  ['sage-ink', 'paper-2', T, 'sage text (use-quiet, matrix label)'],
  ['sage-ink', 'paper', T, 'sage text on the page'],
  ['ink', 'accent', T, 'mustard badges, check pins, now tag'],
  ['accent-ink', 'accent-soft', T, 'warning / count badge text'],
  ['accent-ink', 'paper-2', T, 'mustard-family text'],
  ['#7a520c', 'paper-2', T, 'warning text'],
  ['ink', 'pink', T, 'text on dusty pink'],
  ['ink', 'pink-soft', T, 'text on pink tint'],
  ['#7a3e3a', 'pink-soft', T, 'host-plant badge'],
  ['ink', 'blue', T, 'text on pale blue'],
  ['ink', 'blue-soft', T, 'tour and starter card'],
  ['ink-2', 'blue-soft', T, 'tour step'],
  ['paper-2', 'sage-hover', T, 'primary hover'],
  ['#3a5263', 'blue-soft', T, 'badge / shade chip text'],
  ['ink', 'lawn', T, 'plan labels on lawn'],
  ['ink', 'canvas', T, 'plan labels on the stage'],
  ['paper-2', 'ink', T, 'toast, tooltip'],
  ['poor', 'paper-2', T, 'error text'],
  ['poor', 'paper', T, 'error text on the page'],
  ['#7e2e22', 'poor-soft', T, 'error / poor-fit chip'],
  ['paper-2', 'poor', T, 'error pin, error toast'],
  ['good', 'paper-2', T, 'ok text'],
  ['#3d5235', 'sage-soft', T, 'native tag / place badge'],
  ['#6b4a22', '#efe4cf', T, 'birds badge'],
  ['focus', 'paper-2', UI, 'focus ring on panels'],
  ['focus', 'paper', UI, 'focus ring on the page'],
  ['accent', 'sage-active', UI, 'primary chevron'],
  ['sel', 'lawn', UI, 'selection outline on the plan'],
  ['sel', '#f4ecdb', UI, 'selection outline on a bed'],
  ['line-strong', 'field', UI, 'input border'],
  ['sage-ink', 'paper-2', UI, 'checked / selected indicator'],
  ['sage-active', 'paper', UI, 'selected control on page'],
  ['poor', 'lawn', UI, 'hazard mark on the plan'],
  ['#b5402f', 'lawn', UI, 'invalid selection outline'],
  ['ink', 'lawn', UI, 'lot line'],
];

let bad = 0;
const md = process.argv.includes('--md');
if (md) console.log('| Foreground | Background | Ratio | Min | Use |\n|---|---|---|---|---|');
for (const [f, b, min, use] of PAIRS) {
  const r = ratio(col(f), col(b));
  const ok = r >= min;
  if (!ok) bad++;
  const name = (x) => (x.startsWith('#') ? x : `${x} ${col(x)}`);
  if (md)
    console.log(
      `| ${name(f)} | ${name(b)} | ${r.toFixed(2)} | ${min} | ${use}${ok ? '' : ' **FAIL**'} |`,
    );
  else
    console.log(
      `${ok ? 'ok  ' : 'FAIL'} ${r.toFixed(2).padStart(5)} >= ${min}  ${name(f)} on ${name(b)}  (${use})`,
    );
}
console.log(`${PAIRS.length - bad}/${PAIRS.length} pairs pass`);
process.exit(bad ? 1 : 0);

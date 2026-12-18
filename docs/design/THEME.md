# Theme: Showa pastel + Xanh Mono

The look of Four Seasons Total Gardening. It follows the dusty, chalky pastels of Sanzo Wada's
1930s _A Dictionary of Color Combinations_ and classic Japanese graphic design: calm, flat,
paper-like, generous whitespace, thin ink lines, no gradients, glass or heavy shadows.

Everything lives in CSS variables in the `:root` block of `apps/web/src/app/app.css`. Change a
colour there, never inline. The plants on the plan keep their true colours from the plant data:
they are meant to be the brightest thing on screen. Only the UI chrome, bed fills and site
elements (house, paving, lot line, grid) use this palette.

## Palette

| Token                            | Value                   | Name               | Role                                                                                 |
| -------------------------------- | ----------------------- | ------------------ | ------------------------------------------------------------------------------------ |
| `--paper`                        | `#efe7d6`               | page               | page background                                                                      |
| `--paper-2`, `--panel`           | `#f8f3e7`               | Kinari, unbleached | panels, cards, sheets, dialogs                                                       |
| `--field`                        | `#fdfaf3`               |                    | inputs                                                                               |
| `--ink`                          | `#3a3530`               | Sumi               | text, thin lines, lot line                                                           |
| `--ink-2`                        | `#4f4841`               |                    | secondary text                                                                       |
| `--muted`                        | `#665d53`               |                    | muted text (AA on every surface)                                                     |
| `--line` / `--divider`           | `#d8cdba` / `#ddd3c0`   |                    | hairlines between rows                                                               |
| `--line-strong`                  | `#8e8374`               |                    | input borders (3:1)                                                                  |
| `--canvas`                       | `#e9e1cf`               |                    | plan stage around the lot                                                            |
| `--lawn`                         | `#e3e6d6`               |                    | the lot (plan canvas lawn)                                                           |
| `--sage`                         | `#a9b7a0`               | Sabi-asagi         | light fills with ink text                                                            |
| `--sage-active` / `--sage-hover` | `#4b6046` / `#455b41`   |                    | primary and selected controls / hover with Kinari text                               |
| `--sage-soft`                    | `#e3e8dc`               |                    | active rows, good-fit chips                                                          |
| `--sage-ink` (`--moss`)          | `#4c5e43`               |                    | indicators, checked marks, borders in the sage family                                |
| `--pink` / `--pink-soft`         | `#e3b7ae` / `#f3ded8`   | Sakura-nezumi      | illustration, host-plant badge                                                       |
| `--blue` / `--blue-soft`         | `#b9c8d3` / `#e1e8ec`   | Kamenozoki         | windows, shade zone, info badges                                                     |
| `--accent`                       | `#d1a93a`               | Kuchiba, mustard   | the single accent: check badges and pins, the selection count, the current-month tag |
| `--accent-soft` / `--accent-ink` | `#f1e3b8` / `#6b4f0a`   |                    | warning chips and their text                                                         |
| `--sel` / `--sel-soft`           | `#946e10` / mustard 18% |                    | selection outline and fill on the plan                                               |
| `--focus`                        | `#735509`               |                    | 3 px keyboard focus ring (deep mustard; 3:1 on every surface)                        |
| `--poor` / `--poor-soft`         | `#a23f2e` / `#f2d9d2`   | dusty brick        | errors, hazards, poor fit                                                            |
| `--good`                         | `#4c6b3d`               |                    | ok text                                                                              |

Use mustard sparingly: one accent per view. Pink and blue are mostly for illustration and
tints, not for controls.

## Type

- **Xanh Mono** (`--display`, also `--serif`): headings, titles, and plant names.
  It has only Regular and Italic, so never set it bold. `html` has `font-synthesis: style`, so
  the browser never fakes a bold. Build hierarchy with size. Don't use it below about 14 px; small
  labels, chips, plan labels and section captions use Schibsted. Bed names use 600 with a Kinari halo; summary and panel stats use tabular 700.
- **Schibsted Grotesk** (`--sans`): body and UI, variable weights 400–900 and regular italic for scientific names.
- Numbers in tables and totals use `font-variant-numeric: tabular-nums` (Xanh Mono figures are
  monospaced already).
- Fonts are self-hosted in `apps/web/src/fonts/` (Latin and Latin Extended woff2, 135.9 KB in
  total) and precached by the service worker. There are no font CDN calls. Licences:
  `OFL-XanhMono.txt` and `OFL-SchibstedGrotesk.txt` (SIL OFL 1.1). Credit is in About and
  THIRD_PARTY.md.

## Lines, shapes and motion

- Use warm 1 px hairlines for cards, soft ink (#6e655b) for stems and deep sage for the primary action.
- Shadows are at most `--shadow` (1 px, 8% ink). There are no gradients.
- Focus ring: `outline: 3px solid var(--focus)`, offset 2 px.

## Print

Print sheets (plan, plant list, care calendar, stake-out) stay on white paper with sumi ink and
use the same two typefaces.

## Dark mode

The app has no dark mode, so there is no dusk variant yet. If one is added, keep the same accents
on a warm dark ground (sumi `#3a3530` family) and rerun the contrast check.

## Contrast

`node apps/web/scripts/theme-contrast.mjs` checks every text and UI pair below against WCAG AA:
4.5:1 for normal text, and 3:1 for large text and UI parts such as rings, outlines and
indicators. It exits non-zero if a pair fails. Run it after any token change; `--md` prints this
table.

| Foreground          | Background          | Ratio | Min | Use                                 |
| ------------------- | ------------------- | ----- | --- | ----------------------------------- |
| ink #3a3530         | paper #efe7d6       | 9.86  | 4.5 | body text on the page               |
| ink #3a3530         | paper-2 #f8f3e7     | 10.95 | 4.5 | text on panels, cards, bed halos    |
| ink #3a3530         | field #fdfaf3       | 11.63 | 4.5 | text in inputs                      |
| ink-2 #4f4841       | paper-2 #f8f3e7     | 8.12  | 4.5 | secondary text                      |
| muted #665d53       | paper #efe7d6       | 5.24  | 4.5 | muted text on the page              |
| muted #665d53       | paper-2 #f8f3e7     | 5.83  | 4.5 | muted text on panels                |
| muted #665d53       | field #fdfaf3       | 6.19  | 4.5 | placeholder / hint in inputs        |
| muted #665d53       | canvas #e9e1cf      | 4.96  | 4.5 | muted text on the plan stage        |
| paper-2 #f8f3e7     | sage-active #4b6046 | 6.20  | 4.5 | primary and selected text           |
| ink #3a3530         | sage #a9b7a0        | 5.76  | 4.5 | light sage badges                   |
| ink #3a3530         | sage-soft #e3e8dc   | 9.73  | 4.5 | active rows, fit-good chips         |
| sage-ink #4c5e43    | paper-2 #f8f3e7     | 6.34  | 4.5 | sage text (use-quiet, matrix label) |
| sage-ink #4c5e43    | paper #efe7d6       | 5.71  | 4.5 | sage text on the page               |
| ink #3a3530         | accent #d1a93a      | 5.46  | 4.5 | mustard badges, check pins, now tag |
| accent-ink #6b4f0a  | accent-soft #f1e3b8 | 5.98  | 4.5 | warning / count badge text          |
| accent-ink #6b4f0a  | paper-2 #f8f3e7     | 6.90  | 4.5 | mustard-family text                 |
| #7a520c             | paper-2 #f8f3e7     | 6.24  | 4.5 | warning text                        |
| ink #3a3530         | pink #e3b7ae        | 6.73  | 4.5 | text on dusty pink                  |
| ink #3a3530         | pink-soft #f3ded8   | 9.38  | 4.5 | text on pink tint                   |
| #7a3e3a             | pink-soft #f3ded8   | 6.30  | 4.5 | host-plant badge                    |
| ink #3a3530         | blue #b9c8d3        | 7.08  | 4.5 | text on pale blue                   |
| ink #3a3530         | blue-soft #e1e8ec   | 9.79  | 4.5 | tour and starter card               |
| ink-2 #4f4841       | blue-soft #e1e8ec   | 7.26  | 4.5 | tour step                           |
| paper-2 #f8f3e7     | sage-hover #455b41  | 6.71  | 4.5 | primary hover                       |
| #3a5263             | blue-soft #e1e8ec   | 6.61  | 4.5 | badge / shade chip text             |
| ink #3a3530         | lawn #e3e6d6        | 9.56  | 4.5 | plan labels on lawn                 |
| ink #3a3530         | canvas #e9e1cf      | 9.32  | 4.5 | plan labels on the stage            |
| paper-2 #f8f3e7     | ink #3a3530         | 10.95 | 4.5 | toast, tooltip                      |
| poor #a23f2e        | paper-2 #f8f3e7     | 5.77  | 4.5 | error text                          |
| poor #a23f2e        | paper #efe7d6       | 5.19  | 4.5 | error text on the page              |
| #7e2e22             | poor-soft #f2d9d2   | 6.79  | 4.5 | error / poor-fit chip               |
| paper-2 #f8f3e7     | poor #a23f2e        | 5.77  | 4.5 | error pin, error toast              |
| good #4c6b3d        | paper-2 #f8f3e7     | 5.45  | 4.5 | ok text                             |
| #3d5235             | sage-soft #e3e8dc   | 6.86  | 4.5 | native tag / place badge            |
| #6b4a22             | #efe4cf             | 6.34  | 4.5 | birds badge                         |
| focus #735509       | paper-2 #f8f3e7     | 6.25  | 3   | focus ring on panels                |
| focus #735509       | paper #efe7d6       | 5.63  | 3   | focus ring on the page              |
| accent #d1a93a      | sage-active #4b6046 | 3.09  | 3   | primary chevron                     |
| sel #946e10         | lawn #e3e6d6        | 3.68  | 3   | selection outline on the plan       |
| sel #946e10         | #f4ecdb             | 3.97  | 3   | selection outline on a bed          |
| line-strong #8e8374 | field #fdfaf3       | 3.57  | 3   | input border                        |
| sage-ink #4c5e43    | paper-2 #f8f3e7     | 6.34  | 3   | checked / selected indicator        |
| sage-active #4b6046 | paper #efe7d6       | 5.58  | 3   | selected control on page            |
| poor #a23f2e        | lawn #e3e6d6        | 5.04  | 3   | hazard mark on the plan             |
| #b5402f             | lawn #e3e6d6        | 4.43  | 3   | invalid selection outline           |
| ink #3a3530         | lawn #e3e6d6        | 9.56  | 3   | lot line                            |

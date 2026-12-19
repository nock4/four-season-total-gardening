# AGENTS.md: working on this repo as a coding agent

## Layout

- `packages/schemas`: TypeBox definitions are the single source of truth. JSON Schema
  files in `packages/schemas/json/` are generated (`pnpm --filter @fstg/schemas build`).
- `packages/engine`: pure, deterministic TypeScript. Geometry, quantities, validation
  rules, command executor. No DOM, no network, no `Math.random()`.
- `packages/render3d`: Three.js scene building and the TreeGen adapter.
- `regions/us-mi-se`: data only (species, styles, rules). No scripts from contributors.
- `apps/web`: the browser app (Vite).
- `fixtures/`: synthetic yards and golden outputs. Never real places.

## Rules

1. Every change to a project goes through a command (`packages/schemas/src/command.ts`).
   Do not mutate projects directly from UI code.
2. Every command returns a new project, a validation report and an inverse command (undo).
3. Lengths are metres, areas square metres, heights metres. Feet only in the UI layer.
4. Run `pnpm check` (typecheck, lint, test, build) before committing.
5. Keep private data out: no addresses, parcels, real house layouts, owner notes.

## Driving the app from an AI

Send a list of commands as JSON matching `packages/schemas/json/command.schema.json`.
The engine validates each one and returns errors/warnings with plain-English messages.

- Copy-paste AI (`docs/ai.md`): `apps/web/src/core/ai.ts` builds the brief and parses
  replies. Replies may only use the commands in `AI_COMMANDS`; they are resolved, schema
  checked, dry-run, previewed as a diff and applied with the same `run()` as every tap.
  Never add a second write path for AI.
- Plant names: resolve with `resolveName` in `apps/web/src/core/names.ts` (common, Latin,
  synonym or id, typo tolerant). Don't hand-roll matching elsewhere.
- No network calls from the app except the expert "own API key" button. Never put an API
  key in code, tests or fixtures.

## Testing

- Unit: `pnpm test` (vitest). End-to-end: `pnpm e2e` (Playwright, phone 390x844 and
  desktop 1440x900; set `CHROMIUM_PATH` to reuse an installed Chromium and `SHOTS_DIR` to
  save screenshots). `apps/web/e2e/acceptance.spec.ts` is the phase 1 acceptance run
  (no-AI flow, prompt-only flow, touch vs paste parity, zero console errors, no outside
  requests).
- The Playwright config pre-sets `fstg.welcomed` in localStorage so the first-run welcome
  doesn't block tests; `e2e/firstrun.spec.ts` clears it to test the welcome, the How to and
  About sheets, empty states and offline use (service worker, `context.setOffline`).
- Offline: `apps/web/vite.config.ts` emits `sw.js` at build with the exact precache list
  (no plugin dependency). Production builds register it; the dev server never does.
- Test hooks: `window.__fstgApp` (`getState`, `run`), `window.__fstg3d` (camera, picking,
  `bench`, `snapshot`), `window.__fstgPlan` (plan coordinates).

## 3D notes

- `packages/render3d/src/procedural.ts` draws matrix grasses/sedges as a carpet of tufts
  and vines as a leaf mass on the nearest fence or house wall. TreeGen draws everything
  else. WeedsJS is pinned but off by default (`WEEDS_DEFAULT` in `apps/web/src/app/store.ts`).
- Walk starts at `spawnPoint()` in `apps/web/src/view3d/engine.ts`: facing the biggest bed,
  1 m clear of the house and lot edge.

## Set up your AI once

In Ask AI, expand **Set up your AI once**. Copy the instructions into a Claude Project,
ChatGPT Project (free), custom GPT (paid plan) or Gemini Gem. Upload `plants.json` there.
Tick **My AI is already set up** and paste each short request into that same assistant.
It gets the revision, your words and a plan summary, not the manual or plant list.
Leave private details out of your words. Review the preview before applying changes.

## For AI agents: where the docs live

Start at https://four-seasons-total-gardening.pages.dev/llms.txt. The production build serves
`/llms-full.txt` (guide, command examples and units), `/agents/commands.md` (allowed edits),
`/AGENTS.md` (repo notes), and `/schemas/command.schema.json`, `/schemas/project.schema.json`
and `/schemas/species.schema.json`. Use `/data/us-mi-se/plants.json` and
`/data/us-mi-se/objects.json` for public ids. Not checked does not mean safe.
The full command schema includes edits that AI replies cannot use.

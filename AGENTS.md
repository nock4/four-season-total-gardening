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

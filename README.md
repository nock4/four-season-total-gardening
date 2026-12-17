# Four Season Total Gardening

A free, open-source browser app for designing native gardens for your own yard, by hand
or by talking to an AI. You draw your yard, pick a style, and get a planting plan you can
edit, check, count, price and walk through in 3D. Southeast Michigan comes first; other
regions can be added as data packs.

## Status

Phase 0 (foundations). There is no usable app yet. What exists:

- `packages/schemas`: versioned JSON Schemas and TypeScript types for projects,
  commands, species, styles, objects and region packs.
- `packages/engine`: deterministic planting math and validation rules plus a command
  executor with undo.
- `regions/us-mi-se`: the Southeast Michigan plant list, five garden styles and local
  "check your city" rules.
- `packages/render3d` and `apps/web`: a demo page that renders a made-up yard in 3D using
  TreeGen plant models.

Next up (phase 1): a solo designer with no accounts: draw your site, a five-question
wizard, the five styles, canvas editing, plant info cards, objects, Plan/3D toggle with
walk mode, local save and export.

## Run it

You need Node 22+ and pnpm 10+.

```sh
pnpm install
pnpm check          # typecheck, lint, test, build
pnpm --filter @fstg/web dev   # demo page at http://localhost:5173
```

Screenshots of the demo page at phone and desktop sizes (fails on any console error):

```sh
pnpm --filter @fstg/web build
node apps/web/scripts/shots.mjs shots/   # set CHROMIUM_PATH to reuse an installed Chromium
```

The demo yard (`apps/web/src/demo-yard.json`) is invented and is itself built through the
command layer: `pnpm --filter @fstg/web demo:make`.

## How it works

Every change to a garden is a typed command (`addBed`, `drawDrift`, `placePlant`,
`swapSpecies`, ...) with a JSON Schema. The canvas, the wizard, an AI assistant or an
outside agent all call the same commands, and every result goes through the same rules
engine (spacing, sight lines, power-line heights, light/soil/water fit). See `AGENTS.md`
and `docs/`.

All lengths inside the app are metres. See `docs/units.md`.

## License and credits

Code: MIT (see `LICENSE`). Plant facts we wrote ourselves are offered under CC0; source
links are kept for everything else (USDA PLANTS is public domain; Michigan Flora records
are cited by id, never copied).

3D plant models come from [TreeGen / ProcThreeTree](https://github.com/SamG-Coder/ProcThreeTree)
by SamG-Coder and contributors, MIT licensed. The optional grass, flower and climbing-vine
models in the 3D trial come from [WeedsJS](https://github.com/maxliebscher/WeedsJS) by Max
Liebscher, MIT licensed. See `THIRD_PARTY.md`.

# 3D rendering (`@fstg/render3d`)

- `buildYard(project, species, objectTypes, { createPlant })` turns a project into a
  three.js group: lot, right of way, paving, lawn, beds, rain gardens, paths, a simple
  house box, plants and objects. Plan x -> X, plan y -> Z, Y up (see `units.md`).
- Plants: one prototype per species (scaled to the species' year-3 height), cloned per
  plant so geometry and materials are shared. Positions inside drifts and matrix fills
  are a seeded jittered grid; dense fills are thinned for drawing only (`maxPerItem`,
  `maxPerMatrix`, `triangleBudget`). Plant counts always come from the engine, never from
  what is drawn.
- `createPlant` is injected. The browser uses `treegenPlant` from
  `@fstg/render3d/treegen`, the only module that imports TreeGen. Tests use a stub box.
- TreeGen's plant object is a `Group` subclass that builds a default tree when cloned, so
  the adapter moves its children into a plain `Group` before cloning (this took the demo
  from about 59M to about 0.2M triangles and from 110 s to under 2 s).

## Species -> TreeGen preset

`species.render.treegenPreset` names a preset in the pinned TreeGen catalog. When a
species has no model of its own it uses a close relative and `render.proxy` is true with
a `proxyNote` (e.g. American smoketree is drawn as an eastern redbud for now). Species
with no preset at all fall back by plant kind (`FALLBACK_PRESET`) and are reported as
proxies. A test checks every pack species resolves to a preset that exists in the
pinned catalog.

## Procedural layers (phase 1D)

- Matrix fills of grasses and sedges draw as a carpet of arching tufts at the species'
  height for the chosen age (`procedural.ts`, capped at 1,400 / 3,000 / 6,000 tufts per
  fill on low / medium / high), on a green-brown underlay so gaps read as growth.
- Vines climb the nearest fence or screen, else a house wall within 2 m, as stems plus a
  leaf mass (autumn red, bare stems in winter). With nothing to climb they sprawl.
- In winter, herbaceous plants take their species' winter colour fully (dormant stems and
  seed heads, no flower colour).
- Alpha-tested TreeGen cards use alpha-to-coverage with MSAA; pixel ratio is capped at
  1.5 / 1.75 / 2.

## WeedsJS

WeedsJS (pinned, MIT) stays behind a flag, off by default (3D › Quality, or `?weeds=1`).
The 1C trial found the grass matrix better than TreeGen cards but desktop memory ×3, a
weaker daisy drift and a vine that didn't climb. In 1D the built-in carpet and vine cover
the matrix and climbers at a fraction of the cost, so WeedsJS matrix-only mode was not
adopted; revisit if WeedsJS gains a cheaper geometry path.

## Known limits

- Real-iPhone frame rates are still to be measured (CI and local runs use desktop GPUs or
  software rendering).
- Objects are primitives (box, cylinder, sphere); fences have posts, rails and boards.

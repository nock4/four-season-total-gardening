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

## Known limits (phase 0)

- One season (summer). January states are recorded in the pack but not drawn yet.
- House is a box; objects are primitives (box, cylinder, sphere).
- The bundle is about 2.2 MB minified because the TreeGen catalog ships whole; code
  splitting is a phase 1 task.

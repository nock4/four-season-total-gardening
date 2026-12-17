# The command layer

Every change to a project is a JSON command (`packages/schemas/src/command.ts`,
published as `packages/schemas/json/command.schema.json`). The engine's `execute(project,
command, ctx)` returns:

- `project`: the new project (the input is never mutated),
- `report`: a validation report (errors, warnings, info, totals),
- `inverse`: a list of commands that undo this one,
- `result`: data for read-only `query` commands.

| Command                                  | What it does                                                   |
| ---------------------------------------- | -------------------------------------------------------------- |
| `addBed`                                 | add a bed outline                                              |
| `addLawn`                                | add a mown lawn area                                           |
| `drawDrift`                              | a drift of one species; count defaults to area / spacing²      |
| `fillMatrix`                             | a matrix fill mask; earlier masks win where they overlap       |
| `scatter`                                | single plants at points, or `count` seeded points in a polygon |
| `placePlant`                             | one plant; shrubs and trees go to the woody layer              |
| `placeObject`                            | bench, bird bath, etc.                                         |
| `moveItem` / `rotateItem` / `removeItem` | edit any item by id                                            |
| `reshapeItem`                            | new outline for a bed, drift, matrix or lawn (vertex edits)    |
| `resizeObject`                           | new width/depth (and centre) for a bench, patio, etc.          |
| `updateItem`                             | rename an item, set a drift count, matrix density or rotation  |
| `reorderItem`                            | bring forward / send back within its own list (draw order)     |
| `addItem`                                | add a complete, schema-checked item (duplicate and paste)      |
| `restoreItem`                            | insert an item at an index (used by undo)                      |
| `swapSpecies`                            | change species on items                                        |
| `setSiteFact`                            | replace one site fact (lot, house, wires, sun zones...)        |
| `applyStyle`                             | set the style; with `beds` also plants them in it (generated)  |
| `applyStarter`                           | plant beds from a starter plan, fitted to each bed (generated) |
| `addNote`                                | add a note                                                     |
| `query`                                  | totals, validate, item, fit, species; no change                |

Errors block nothing by themselves: the UI decides whether to accept a change with
errors. AI-proposed changes should be previewed with their report before applying.

## Starter plans

`applyStarter` plants beds from one of the region's starter plans (`starters.json`). It runs
the same style generator as `applyStyle`, one bed at a time, so drift sizes and counts follow
each bed's own size, light, water and soil; only plants that fit are used. A plan may set a
height limit (`maxHeight`, overridable per command), prefer salt- and drought-tolerant plants,
and leave out plants flagged toxic. `site.defaults.roadSalt` ("near a salted road or
sidewalk") weights salt tolerance for every plan and style; Checks list plants with low or
unchecked salt tolerance, and say when the list has too few fitting plants for a starter.
Undo removes everything it added and restores the project's previous `starter` record.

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
| `restoreItem`                            | insert an item at an index (used by undo)                      |
| `swapSpecies`                            | change species on items                                        |
| `setSiteFact`                            | replace one site fact (lot, house, wires, sun zones...)        |
| `applyStyle`                             | set the style; with `beds` also plants them in it (generated)  |
| `addNote`                                | add a note                                                     |
| `query`                                  | totals, validate, item, fit, species; no change                |

Errors block nothing by themselves: the UI decides whether to accept a change with
errors. AI-proposed changes should be previewed with their report before applying.

# Exports

All exports are made in the browser and saved to your downloads. Menu: ⋯ → _Export
pictures and TreeGen Studio scene…_ (the project file is also under _Save a copy to a
file_).

- **Project file** (`.fstg.json`): the whole plan. Reopen it with _Open a project file_.
- **Plan picture** (PNG): the plan as it is on screen, at 2× resolution. Switch to Plan first.
- **3D picture** (PNG): the 3D view as it is on screen. Open 3D first.
- **Plant suggestions** (`plant-suggestions.json`): plants you asked us to add with _Suggest
  it_. Attach it to an issue on GitHub to send it.
- **Open in TreeGen Studio**: a Scene Designer project (`kind: "treegen-scene"`,
  `version: 1`) for [TreeGen Scene Designer](https://samg-coder.github.io/ProcThreeTree/?view=scene).
  Open it with Studio's project _Open_ button (not the prefab import panel).

## How plants map to TreeGen Studio

Each species uses the same TreeGen preset the app's 3D view draws (`species.render.treegenPreset`,
or a stand-in by plant kind). One prefab per preset (`recipe.species` = the preset name);
each plant is an entity with a position (plan x → X, plan y → Z, centred on the lot), a
yaw and a seed. Drifts, matrix fills and scatters become individual plants at the species
spacing.

## Limits

- Only plants. The lot, house, paving, paths and objects are not exported: Scene Designer
  has no lot or house type.
- Counts, costs, rules and warnings stay in this app. A scene only knows positions.
- Stand-in models stay stand-ins (listed as proxies).
- Scenes are capped at 20,000 plants and 512 prefabs; big matrix fills are thinned evenly
  (the plant list in the app is still the real count).
- Vines are placed but won't climb.
- The file follows the published Scene Designer v1 shape (`apps/web/src/core/sceneExport.ts`).
  Scene Designer changes quickly and its reader is not part of the pinned TreeGen library,
  so the round trip is checked by hand; if a file won't open, please open an issue.

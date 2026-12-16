# Third-party software and data

## TreeGen (threejs-tree-gen / ProcThreeTree)

- Source: https://github.com/SamG-Coder/ProcThreeTree
- Pinned: release tarball v2.17.2,
  https://github.com/SamG-Coder/ProcThreeTree/releases/download/v2.17.2/threejs-tree-gen-2.17.2.tgz
  - sha512 (lockfile integrity): `cw5ZkeT1exRj6B7DS82M5UQrJ3cFXrJDh4TJSbSV/uZ4GtuZ/HbAqvhJuLtzssnRFEpJz/5RvnHRkfO1C1SrKg==`
  - sha256: `204dd0da0cc0cf1ec12a92a02011e6d994240486faa558412c0b1cd97a2dcd97`
  - requires `three@0.187.0` (pinned exactly)
- License: MIT, Copyright (c) 2026 SamG-Coder and contributors. The full license text
  ships inside the package (`node_modules/threejs-tree-gen/LICENSE`) and must stay with
  any redistribution of the bundled app.
- Used for: procedural 3D plant models in the browser. Only
  `packages/render3d/src/treegen.ts` imports it. We use the library (`createTree`,
  `assetCatalog`), not the TreeGen Studio editor or its embedded language model.
- Upgrades are deliberate: bump the tarball URL, refresh the integrity, run the
  `render3d` tests (every species preset must exist in the new catalog).

## three.js

- Source: https://github.com/mrdoob/three.js
- License: MIT, Copyright (c) 2010-2025 three.js authors

## clipper-lib

- Source: https://sourceforge.net/projects/jsclipper/ (npm `clipper-lib` 6.4.2)
- License: Boost Software License 1.0
- Used for: polygon boolean and offset operations in `@fstg/engine`.

## TypeBox

- Source: https://github.com/sinclairzx81/typebox
- License: MIT

## Plant data sources

- USDA PLANTS Database (https://plants.usda.gov): public domain (US government work).
- Michigan Flora (https://michiganflora.net): cited by record id; no text, keys, maps
  or photos copied.
- Plants of the World Online / IPNI (https://powo.science.kew.org, https://www.ipni.org):
  identifiers linked; check each dataset's license before reuse.

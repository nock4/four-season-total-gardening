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

## WeedsJS (trial, off by default)

- Source: https://github.com/maxliebscher/WeedsJS (by Max Liebscher)
- Pinned: commit `b3c8e62b61fcedf9d8fecfe404374a0e5214b059` (package version 0.24.0; the
  repo has no tags or releases), installed from
  https://codeload.github.com/maxliebscher/WeedsJS/tar.gz/b3c8e62b61fcedf9d8fecfe404374a0e5214b059
  - sha512 (lockfile integrity): `qGVaG1t2NGyc28OTRHFeoPIdttva8aw1FbpClighySiyhATaKmfx0Hi6RY6G1ZZpLxwRikqubvSFtBfyZw5Sgg==`
  - peer `three@^0.187.0` (we pin 0.187.0)
- License: MIT, Copyright (c) 2026 maxliebscher. The license text ships inside the package
  (`node_modules/weedsjs/LICENSE`) and must stay with any redistribution of the bundled app.
- Used for: an optional 3D trial (grass/sedge blades for meadow matrix beds, a wildflower
  drift look, a climbing vine on a fence). Only `packages/render3d/src/weeds.ts` imports it,
  and only its renderer-free `weedsjs/geometry` API (static meshes; its animated fields need
  three's WebGPU renderer). Its plant catalog is European; we use the forms as stand-ins and
  tint them toward the Michigan species' colours. Turn it on in 3D under Quality, or with
  `?weeds=1`.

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

## Fonts (self-hosted, `apps/web/src/fonts/`)

- **Xanh Mono** (Regular, Italic), Copyright 2020 The XanhMono Project Authors
  (https://github.com/yellow-type-foundry/xanhmono). SIL Open Font License 1.1; licence text in
  `apps/web/src/fonts/OFL-XanhMono.txt`.
- **Schibsted Grotesk** (variable 400 to 900, italic 400), Copyright 2023 The Schibsted-Grotesk Project Authors
  (https://github.com/schibsted/schibsted-grotesk). SIL Open Font License 1.1; licence text in
  `apps/web/src/fonts/OFL-SchibstedGrotesk.txt`.
- Latin and Latin Extended subsets as served by Google Fonts, bundled into the app (no font CDN
  requests at runtime). Used unmodified.

## Plant photos

- Files: `regions/us-mi-se/photos/<species-id>/{1,2}.webp` (+ `-thumb.webp`), resized and
  centre-cropped by us (640x480 and 160x120 WebP, metadata stripped).
- Credits: `regions/us-mi-se/photos/credits.json` lists, per photo, the author, the exact
  attribution string, the licence and licence URL, the observation or file page, the
  original image URL, the retrieval date and the sha256 of our file. The app shows
  "Photo: author, licence via source" under each photo (linked to the source page) and the
  full list in About.
- Sources: iNaturalist research-grade observation photos (CC0 or CC BY 4.0, per photo) and,
  as a fallback, Wikimedia Commons files (CC0, CC BY 2.0/3.0/4.0 or public domain).
  NC, ND and SA licences are never used. Licences: CC0
  https://creativecommons.org/publicdomain/zero/1.0/, CC BY 4.0
  https://creativecommons.org/licenses/by/4.0/ (and the 3.0 / 2.0 equivalents).
- Changes: resized and cropped; no other edits. Tool: `pnpm data:photos`
  (`docs/data/RUNBOOK.md`, "Plant photos").

## Aerial photos and address search (fetched only when the user asks)

Nothing below is bundled. The app asks these services only when the user presses Search or
Load in Site → Aerial photo; the picture and its location are kept on the user's device.

- **USDA NAIP imagery via USGS The National Map** (public domain, US federal work):
  `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer`
  (`exportImage`, EPSG:3857). Credit shown: "USDA NAIP imagery via USGS The National Map".
- **USGS The National Map: Imagery Only** (public domain), the fallback when NAIP fails:
  `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer` (`export`).
- **OpenStreetMap Nominatim** address search
  (`https://nominatim.openstreetmap.org/search`): data © OpenStreetMap contributors, ODbL
  1.0 (https://www.openstreetmap.org/copyright). Used per the Nominatim usage policy: one
  search per button press (no search-as-you-type), at most one request a second, no bulk
  use, results not stored. The US Census geocoder (public domain) was the first choice, but
  it sends no CORS headers, so a browser app can't call it.

## Plant data sources

- USDA PLANTS Database (https://plants.usda.gov): public domain (US government work).
- Michigan Flora (https://michiganflora.net): cited by record id; no text, keys, maps
  or photos copied.
- Plants of the World Online / IPNI (https://powo.science.kew.org, https://www.ipni.org):
  identifiers linked; check each dataset's license before reuse.

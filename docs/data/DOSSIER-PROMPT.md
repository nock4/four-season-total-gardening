# Garden dossier research prompt (template)

The weekly new-species run is dossier-first: `pnpm data:weekly` only builds plants that already
have a garden dossier in `regions/us-mi-se/dossiers/dossiers.json`. Candidates without one are
skipped and listed in the proposals file. New dossiers come from a separate research step. Give a
research worker (no code changes, no commits) the brief below, filled in.

---

You are a research worker for Four Seasons Total Gardening, an open-source native garden app
(Michigan first). Research only: no code, commits, accounts, purchases, posts or contacting anyone.

Plants: `<list of accepted scientific names from regions/us-mi-se/data-loop/candidates.json that
have no dossier yet>`.

For each plant, write a garden dossier in OUR OWN WORDS (facts only, never copied prose). Every
field is `{ "value", "confidence", "citations", "note" }`:

- `value`: short plain words, or exactly `unknown` when no authoritative source settles it.
- `confidence`: `high` = two or more agreeing authoritative sources; `medium` = one good source or
  sources that roughly agree; `low` = weak, indirect or conflicting.
- `citations`: 1-3 objects `{ "url", "accessed": "YYYY-MM-DD" }` from authoritative sources
  (Michigan Flora, MSU Extension, USDA PLANTS / Plant Guides, USFS Silvics and FEIS, NRCS,
  university extensions such as Wisconsin, Minnesota, Illinois, Penn State, NC State, Missouri
  Botanical Garden, Lady Bird Johnson NPIN, ASPCA toxic plant list, Poison Control). Cite the page
  for the plant you are describing; double-check you did not paste another plant's facts.
- `note`: disagreements between sources, or why it is unknown ("not a negative finding").

Fields (keys exactly as written):

- `light` (full sun / part sun / part shade / shade, with the typical garden range)
- `bloomSouthernLowerMI`, `bloomUP` (months, or "None" for ferns and conifers)
- `heightInLeaf`, `heightInFlower` (garden height ranges with units, e.g. "2–3 ft")
- `spreadHabit` (clump, rhizome, self-seeding, tip-layering, suckering; width if known)
- `lifespan` (annual, biennial, short-lived perennial, perennial; woody plants: perennial)
- `moisture` (dry / average / moist / wet range)
- `soilTexturePH` (textures and pH; say "acid lover" or "calcicole" explicitly when true)
- `salt`, `deer`
- `wildlife` (larval host for named Lepidoptera, specialist bees, bird food)
- `toxicity` (people / pets / livestock, which part, mechanism; `unknown` if not established;
  never write "not toxic" unless two authoritative sources say so)
- `edibility` (part and preparation; `unknown` if not established)
- `cautions` (invasive look-alikes, separate sexes, aggressive spread, protected status, "buy
  nursery-propagated")
- `look3D` (conifer vs broadleaf, deciduous vs evergreen, climbing method, overall form)

Output: append to a JSON array shaped `[{ "<scientific name>": { "<field>": {...}, ... } }]`
and a short FINAL.md with counts per confidence level and anything you could not settle.

---

After the research: copy the new entries into `regions/us-mi-se/dossiers/dossiers.json` (check
it contains no private data), run `pnpm test` (the dossier tests run the form check that catches
an entry written under the wrong plant), and note any correction in `dossiers/errata.json`
instead of editing the research text.

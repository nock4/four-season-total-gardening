# Region packs

A region pack is data only: no scripts. The first pack is `regions/us-mi-se`.

| File            | Schema                | What                                             |
| --------------- | --------------------- | ------------------------------------------------ |
| `manifest.json` | `region-pack`         | id, version, coverage, climate, sources, license |
| `species.json`  | `species` (array)     | every plant the pack offers                      |
| `styles.json`   | `style` (array)       | garden styles as data                            |
| `rules.json`    | `region-rule` (array) | local "check your city" rules                    |
| `objects.json`  | `object-type` (array) | benches, bird baths, patios...                   |
| `starters.json` | `starter` (array)     | ready-made plans (sunny border, hellstrip...)    |

## Species traits and sources

Each trait group (`form`, `size`, `light`, `water`, `soil`, `bloom`, `appearance`,
`wildlife`, `deer`, `spreadHabit`, `edible`, `toxic`, `cost`) has a `src`: a source id
from the manifest, or `"estimate"`. `estimated` lists single traits inside a sourced group
that are still estimates. Nativity always has at least one evidence record (source,
record id, URL, our own one-line claim). We cite Michigan Flora by record id and URL and
never copy its text, keys, maps or photos.

`nativity.regionNative` drives "native only" filters. Plants native elsewhere in the US
are allowed but labelled, e.g. American smoketree: "US native, not Michigan native".

Every species starts `review: "unreviewed"` until a regional reviewer signs off.

## Rules

Rules are editable defaults, always labelled `checkYourCity: true`:

- `overheadWireBands`: within X m of a wire, mature height must stay under Y m.
- `sightZoneHeight`: max plant height inside driveway / corner sight zones.
- `roadEdgeHeight`: keep plants taller than Y m back Z m from the road edge.

## CI checks

`regions/us-mi-se/test/pack.test.ts`: schema-valid (closed objects, so unknown fields
fail), unique ids and names, every trait sourced or estimated, nativity evidence from a
known source, the smoketree label, styles reference real species and fractions sum to 1,
rules and objects valid, and the pack matches the golden fixtures' species values.

## Adding a region

Copy the folder, change `packId`, coverage and sources, and replace the data. The engine
and app read the pack through the same schemas, so no code changes should be needed.

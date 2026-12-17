# Plant data: evidence loop

Four Seasons Total Gardening's plant pack starts with many authored estimates. The data loop
(`tools/data`) checks those against free, openly licensed sources and proposes changes for a
person to accept. Michigan first, both peninsulas.

- [RUNBOOK.md](RUNBOOK.md): commands, outputs, stop conditions, review and rollback.
- [FIRST-WEEK.md](FIRST-WEEK.md): the first dry run and its numbers.
- `tools/data/rights.yaml`: the licence allowlist. Only US federal public domain, CC0 and CC BY
  4.0 are used automatically. Everything else is link-only or reference-only.

## Claim states

| State      | Who sets it                                                                  | Meaning                                                               |
| ---------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| (no claim) |                                                                              | unknown                                                               |
| `estimate` | pack authors                                                                 | authored assumption or proxy (lives in `species.json`)                |
| `pending`  | the loop                                                                     | permitted direct evidence, exact name, two readers agree, no conflict |
| `held`     | the loop                                                                     | conflict, disagreement, rights or a person must decide                |
| `reviewed` | a named person, or `vivi-auto` under Nick's standing approval (`auto: true`) | applied by `data:apply`, with timestamp                               |

The loop can only propose `estimate` or unknown to `sourced`. It never overwrites a reviewed
value and never replaces a conflicting sourced value silently: both are kept and held.

## Sources the loop reads

| Source                                                  | Licence    | Used for                                                                 |
| ------------------------------------------------------- | ---------- | ------------------------------------------------------------------------ |
| Kew WCVP (archive)                                      | CC BY 4.0  | accepted names, synonyms, Michigan native list                           |
| USDA PLANTS checklist and characteristics               | US federal | symbols, pH, drought, salt, texture classes, shade, height, bloom season |
| USACE National Wetland Plant List 2022                  | US federal | wetland indicator (MW and NCNE)                                          |
| NatureServe Explorer (open slice)                       | CC BY 4.0  | Michigan state rank (human-gated if rare)                                |
| GBIF facets: CMU (CC BY), NYBG (CC0), Prairie Fen (CC0) | as listed  | county counts of specimens, no coordinates                               |
| USA-NPN Nature's Notebook                               | CC BY 4.0  | Michigan site-year counts                                                |
| SSURGO via Soil Data Access                             | US federal | site soil preview (never plant traits)                                   |
| LepTot (Dryad)                                          | CC0        | held: Dryad's API now needs a token                                      |

Michigan Flora, MNFI, the U-M Herbarium (CC BY-NC), iNaturalist, nursery sites and garden
references are link-only or reference-only: the loop does not extract from them.

## Privacy

The repo is public. The loop stores counts, never coordinates: NPN coordinates are converted to a
coarse peninsula band in memory and dropped before caching; GBIF is read through facets only;
SSURGO point lookups are never cached by point and the CLI only runs on synthetic points. Tests
scan every committed evidence and data-loop file for coordinate pairs.

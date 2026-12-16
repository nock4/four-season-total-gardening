# First-week dry run, 16 December 2026

A dry run of the Michigan data loop on 10 varied plants from the pack, plus the first-week checks
from the data-source survey. Nothing in `species.json` changed. Every proposal waits for a named
reviewer.

Commands:

```bash
pnpm data:nightly --taxa 10 --first-week --date 2026-12-16 \
  --ids red-maple,northern-white-cedar,black-chokeberry,tussock-sedge,pennsylvania-sedge,sensitive-fern,blue-flag-iris,butterfly-milkweed,little-bluestem,wild-ginger
pnpm data:nightly --taxa 10 --replay --offline --date 2026-12-16
pnpm data:soil --synthetic --date 2026-12-16
pnpm data:queue --date 2026-12-16
pnpm data:digest --week-ending 2026-12-16
```

The 10 plants: red maple and northern white cedar (trees; cedar strongly northern), black
chokeberry (shrub), tussock sedge (wet sedge), Pennsylvania sedge (dry-shade sedge), sensitive
fern (fern), blue flag iris (wet-site forb), butterfly milkweed (dry-site forb), little bluestem
(grass), wild ginger (woodland forb). Red maple, cedar, sensitive fern and blue flag run through
both peninsulas.

## 1. Baseline

80 records (79 Michigan native, one US native), 1,462 estimate leaves inventoried by field in
`regions/us-mi-se/data-loop/baseline.json` with the `species.json` checksum.

## 2. Name joins

| Set                   | Exact | Synonym | Ambiguous (quarantined) | Missing |
| --------------------- | ----- | ------- | ----------------------- | ------- |
| The 10 dry-run plants | 10    | 0       | 0                       | 0       |
| All 80, combined      | 76    | 0       | 4                       | 0       |
| All 80, WCVP only     | 78    | 0       | 2                       | 0       |
| All 80, USDA only     | 77    | 3       | 0                       | 0       |

Quarantined: wild columbine (`Aquilegia canadensis` has homonym rows in WCVP pointing at three
accepted taxa), American elderberry (`Sambucus canadensis` resolves to two accepted taxa; WCVP
lumps it under S. nigra), American highbush cranberry and wild mint (USDA accepts
`Viburnum opulus var. americanum` and `Mentha arvensis` where WCVP accepts `V. trilobum` and
`M. canadensis`). These need a person to pick the concept; the loop will not guess.

USDA PLANTS and USACE fields used are federal-authored (US public domain). Images and
partner-authored text are excluded.

## 3. Wetland list (NWPL 2022), all 80, exact names only

62 of 80 matched; 9 have different MW and NCNE ratings; 16 populated pack indicators have no exact
workbook match (synonyms not expanded, by design); 2 pack values differ from both columns
(gray dogwood FAC vs MW FACW; Solomon's seal UPL vs FACU). This reproduces the survey's 62/80 and 9. Nothing was overwritten. Full table: `reports/nwpl-comparison-2026-12-16.json`.

## 4. Proposals for the 10 plants

37 claims (at most 5 per plant this night):

- **5 estimate to sourced** (all drought tolerance, where USDA matches the pack's guess).
- **20 unknown to sourced** (gaps filled: pH range 6, salt tolerance 5, USDA texture classes 5,
  shade tolerance 1, Michigan state rank 3).
- **6 kit value confirmed** (wetland indicator where MW = NCNE = pack value).
- **6 held**:
  - Northern white cedar drought: pack guess "medium", USDA "Low" (one step apart).
  - Black chokeberry texture classes: pack guess lists clay, USDA says not adapted to fine soils.
  - Butterfly milkweed shade: USDA "High" shade tolerance vs pack "full sun only".
  - Black chokeberry and wild ginger wetland: MW and NCNE disagree; needs the Great Lakes
    subregion check.
  - Pennsylvania sedge state rank: the blind second reader disagreed (the search returned several
    Carex records), so it is held. This is the check doing its job.
- **0 rights holds** inside claims. Source-level holds: U-M Herbarium (CC BY-NC) excluded from
  voucher counts; LepTot (CC0) held because Dryad's file API now answers 401 without a token.

Replay of unchanged inputs: would add 0, change 0. Validation (rights, credits, states, no
coordinates): 0 issues.

A rollback was exercised for real: the first attempt was rolled back from its manifest (every file it wrote was removed), the classification was corrected, and the run was repeated.

## 5. Vouchers in three counties (cleared CC0 / CC BY specimens, GBIF facets)

Marquette (UP), Cheboygan (northern LP), Kalamazoo (southern LP). Statewide cleared specimen
records range from 2 (black chokeberry) to 103 (sensitive fern), but county facets only cover
georeferenced records, so the three counties show 0 or 1 for every plant. **Zero is not absence.**
Duplicate sheets across herbaria cannot be collapsed from facets; no cultivated records showed up
under `establishmentMeans=MANAGED`. Michigan Flora, MNFI and state orders still need the manual
check. Full counts: `reports/vouchers-2026-12-16.json`.

## 6. Soil preview (SSURGO, synthetic points only)

| Synthetic point        | Map unit                    | Dominant soil, drainage, pH top 30 cm |
| ---------------------- | --------------------------- | ------------------------------------- |
| UP forest              | Ruse-Ensign-Nykanen complex | Ruse 40%, poorly drained, 7.4-7.6     |
| Northern LP sand plain | Typic Udipsamments          | 60%, excessively drained, 4.6-5.1     |
| Southern LP till       | Celina loam, 2-6% slopes    | 90%, well drained, 6.5-6.7            |
| City centre            | Urban land                  | flagged urban/fill, no pH or drainage |
| Lakeshore dunes        | no map unit returned        | reported as a gap, not guessed        |

Labels only are stored, not coordinates. Caveats ship with every result. Site soil never
backfills what a plant tolerates.

## 7. USA-NPN site-years (Michigan, 2015-2025)

Only red maple has enough flowering sites to consider bloom months in any band (UP 4 sites, north
LP 1, south LP 12). Butterfly milkweed has 2 southern LP flowering sites; most others have none in
Michigan. No bloom months are proposed. Full counts: `reports/npn-2026-12-16.json`.

## 8. Statewide candidates (output only)

WCVP lists 1,945 accepted species as native to Michigan (TDWG MIC, not introduced); 1,872 are not
in the pack. 20 were checked for cleared vouchers; 13 had some, and 9 of those went to the
UP/northern reserve (target 10 of 30, so the reserve is under-filled and says so). Known issue:
this first list breaks score ties alphabetically, so it is A-heavy; the tie-break now rotates
weekly by hash and the next `data:queue` run will spread out.

## 9. Digest

`regions/us-mi-se/data-loop/digests/2026-12-16.md`:

> MI plants | week ending 2026-12-16 | native ready 0/300 | candidates UP 7 / north LP 7 / south
> LP 11 | estimates → sourced 5 (water.drought 5); unknowns filled 20; kit values confirmed 6 |
> human approvals 0 | held: conflicts 5, rights 0, stale 0 | ...

"Native ready" is 0 because no plant yet has sourced or reviewed light, water, soil and size in
the pack itself; it moves only when a person accepts proposals.

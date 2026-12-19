# Michigan plant data loop: runbook

The loop gathers evidence for plant traits from free, openly licensed sources, proposes changes,
shows them as a review pack (plant cards before and after), and applies the accepted ones to the
pack. Three commands write, and only these:

| Command               | Writes                                                                         |
| --------------------- | ------------------------------------------------------------------------------ |
| `data:nightly`        | evidence sidecars, proposals, run log. Never `species.json`.                   |
| `data:add-species`    | a new-species proposals file. Never `species.json`.                            |
| `data:apply`          | `species.json`, the sidecars it applies, credits, an apply log. Nothing else.  |
| `data:review-pack`    | `tools/data/.review/<date>/` only (gitignored). Simulates the apply on a copy. |
| `data:queue`/`digest` | candidates list / weekly digest.                                               |

All commands run from the repo root after `pnpm install --frozen-lockfile`.

## Who may approve

While the basic version is being built, Nick's standing approval (2026-12-16: "assume all are
approved once you've performed a visual analysis") lets the reviewing agent apply proposals as
`--reviewer vivi-auto`. That writes `reviewedBy: "vivi-auto (Nick standing approval 2026-12-16)"`
and `auto: true` on every applied leaf (`species.json` `traitReview`) and claim (sidecar
`review.auto`), so a later human review can find and re-check them. A person applies with their
full name instead (`--reviewer "Full Name"`, `auto: false`), and an agent reviewer can never pass
for a human: the validator rejects `auto` without `vivi-auto`, and the reverse.

What never applies, whoever the reviewer is:

- held items: conflicts with the pack, the two readers disagreeing, rights holds, MW vs NCNE
  wetland splits, sensitive conservation ranks (S1-S3, SH, SX);
- nativity, legal and safety (edible, toxic) claims unless a fresh source-match passes (the cached
  snapshot still has the same checksum and a second reader re-derives the same value). Only WCVP
  Michigan nativity has a checker today; anything else in those groups stays held;
- a leaf a named human reviewed, a species marked `review: reviewed`, or a leaf whose pack value
  changed since the proposal was made (stale).

## Nightly sequence (unattended cron agent, 02:00 America/Detroit)

One dedicated worktree, never Nick's main checkout. Set `WT` to that worktree's path.

```bash
set -euo pipefail
WT=<the data worktree>            # e.g. a worktree made with: git worktree add <path> origin/main
cd "$WT"
D=$(TZ=America/Detroit date +%F)

# 1. Claim the worktree (stop if someone else holds it).
~/.hermes/bin/checkout-lock claim "$WT" "fstg-data-nightly: $D"

# 2. Fresh branch from origin/main. Stop if the worktree has uncommitted changes.
test -z "$(git status --porcelain)"
git fetch origin
git switch -C "data-loop/$D" origin/main
pnpm install --frozen-lockfile

# 3. Gather evidence and prove it is reproducible.
pnpm data:nightly --taxa 10
pnpm data:nightly --taxa 10 --replay --offline          # must print: would add 0, change 0

# 4. Review pack: summary + contact sheets of the real plant card, now vs after.
pnpm data:review-pack "$D"
#    -> tools/data/.review/$D/summary.md and contact-sheet-*.png
```

5. Visual check (the agent looks at every contact sheet and reads the summary). Apply only if all
   of these hold; otherwise go to "Stop without applying":
   - every card renders (title, Michigan native tag, all rows, no blank card, no `NaN`,
     `undefined` or `[object Object]`);
   - changed values are plausible: pH 3-9 and min below max, heights under 40 m, salt/drought one
     of low/medium/high, wetland one of OBL/FACW/FAC/FACU/UPL;
   - new plants say "Michigan native" with WCVP and voucher evidence, have a TreeGen proxy note
     (vines say they are drawn as a shrub placeholder), and an unchecked toxic row is stored as
     unknown (`toxic: null`, "Not checked yet"), never yes or no; known poisonous groups, invasive
     look-alikes and separate-sex plants carry a `cautions` entry;
   - estimates never contradict sourced values: light follows a sourced shade tolerance
     (low = full sun; medium = full/part; high = full/part/shade), water levels and drainage follow
     the NWPL rating (OBL wet; FACW/FAC average-wet; FACU dry-average; UPL dry), wind-pollinated
     plants and ferns say "not grown for flowers", and no bloom month comes from a USDA season word;
   - county lists read "documented in" (reusable georeferenced specimens only, never absence);
   - nothing in "Will not apply" is a safety, legal or nativity item that the summary says changed.

```bash
# 6. Apply every proposals file of the night (trait runs, then new species).
for f in regions/us-mi-se/data-loop/proposals/"$D"*.json; do
  pnpm data:apply "$f" --reviewer vivi-auto              # runs schema + pack/engine tests itself
done

# 7. Gates and the privacy grep (both must pass; the grep must print nothing).
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
git add regions
git diff --cached | grep -inE "<owner address/town/parcel/home-path patterns>" && exit 1 || true

# 8. Commit, push, PR, merge only when CI is green.
git commit -m "data loop $D: nightly evidence + applied proposals (vivi-auto)"
git push -u origin "data-loop/$D"
gh pr create --base main --head "data-loop/$D" --title "Data loop $D" \
  --body "Nightly evidence and applied proposals for $D. Review pack checked visually by the agent (standing approval 2026-12-16). Applied leaves carry reviewedBy vivi-auto."
gh pr checks "data-loop/$D" --watch --fail-fast
gh pr merge "data-loop/$D" --squash --delete-branch

# 9. Release the worktree.
~/.hermes/bin/checkout-lock release "$WT" fstg-data-nightly
```

Stop without applying (visual check failed, replay not 0/0, or a gate failed after apply):

```bash
# If data:apply already ran, undo it (the manifest path is printed by data:apply).
pnpm data:apply --rollback ~/.cache/fstg-data/runs/apply-<date>-<stamp>/manifest.json
git add regions && git commit -m "data loop $D: evidence only (not applied: <reason>)"
git push -u origin "data-loop/$D"
gh pr create --draft --base main --title "Data loop $D (needs a look)" --body "<reason>"
~/.hermes/bin/checkout-lock release "$WT" fstg-data-nightly
```

Then tell Nick the reason in one line. Never merge a draft.

### Stop conditions (whole loop)

- `data:nightly` exits 1 two nights in a row, or the replay is not `would add 0, change 0`.
- `data:apply` exits 1 (it has already rolled itself back; the pack is unchanged).
- CI red after a retry; a merge conflict on `species.json` (rebase is not automatic: stop).
- A rights entry would need changing, or a source starts asking for an account or payment.
- `species.json` changes during a nightly run (the runner aborts on this).

### Exit codes

`0` ok. `1` failed: validation issue, gate failure (rolled back), or unexpected error; nothing is
left half-written. `2` refused: lock exists for that date, or bad arguments.

## Weekly (Sunday, after the nightly sequence, same branch and PR flow)

```bash
pnpm data:weekly                                              # queue -> add-species (10, dossier-first) -> review-pack
# same as, step by step:
#   pnpm data:queue --enrich 30                               # refresh statewide candidates
#   pnpm data:add-species --limit 10 --dossier-first          # -> proposals/<date>-species.json
#   pnpm data:review-pack "$D"                                # summary.md + contact sheets
# visual check of EVERY sheet (new species fail more often than trait updates), then:
pnpm data:apply regions/us-mi-se/data-loop/proposals/"$D"-species.json --reviewer vivi-auto
pnpm data:digest
```

`data:weekly` never applies. Candidates without a garden dossier are skipped (dossier-first) and
listed under "Source failures" in `proposals/<date>-species.md`. When the skipped list grows, run
the research step in `docs/data/DOSSIER-PROMPT.md` (a research worker writes dossiers for the
next candidates), add the entries to `regions/us-mi-se/dossiers/dossiers.json`, run the tests, and
the next weekly run picks them up. The weekly run uses up to 200 requests per host (GBIF record
pages); `--max-per-host` on `data:add-species` changes it.

### Garden dossiers (source `fstg-garden-dossier-2026-12`)

Project-authored research in `regions/us-mi-se/dossiers/` (CC0 like the pack's compiled facts;
each fact cites 1-3 sources). `tools/data/src/dossier.ts` reads it:

- high confidence: may set the leaf as sourced (claim `pending`, eligible for vivi-auto apply);
- medium: sets the leaf as an estimate (listed in `estimated` or a group `src: "estimate"`) with
  its citations in `record.fieldCitations`; the claim is `held` so it is never applied as sourced;
- low or `unknown`: left unknown (listed in the item's `notes`).
- Where a dossier (high or medium) and USDA / NWPL disagree on light, bloom, height in flower,
  soil pH or texture (acid-lovers, calcicoles), the dossier wins and the item's `conflicts` list
  logs both values.
- Safety: a documented hazard is `toxic: true` with the hazard text even at medium (caution wins);
  "not toxic" needs high confidence; edible is true only at high confidence with the part, the
  preparation and a do-not-forage note. Unknown stays `null` "Not checked yet".
  `validateSafety` (apply, add-species and the pack test) rejects `toxic: false` without a
  high-confidence source.
- A form check rejects a dossier that describes another kind of plant (tree heights on a sedge);
  `dossiers/errata.json` records corrections applied on read (2026-12-16: yellow birch and Gray's
  sedge values had been written under each other's names). High-confidence dossier claims for
  toxic/edible are source-matched again at apply time by re-reading the dossier file.
- Existing pack species: no dossier overlaps the 80 pack plants today (dossiers cover picks not
  yet in the pack), so trait updates from dossiers are not wired into the nightly run yet.

### Which candidates come first

`data:queue` ranks WCVP Michigan natives not yet in the pack. On top of the role-gap score it reads
`tools/data/garden-picks.json`: an editorial list of common garden natives (+60), a yes/no flag
for "on a Michigan native nursery list" (+15; the list is linked with the date it was checked and
nothing from it is copied: no descriptions, no prices), editorial wildlife tags (+4 each) and a
"grows in the north" flag (+8). Weedy pioneers and groups with risky invasive look-alikes
(boxelder, bentgrasses, poison ivy, ragweed, Phragmites, cattails ...) get -60, annuals -25. To add
a nursery list, add it to `nurseryLists` and set the per-pick booleans by hand after checking.
The `weekly` boosts in `tools/data/priorities.yaml` then add points for candidates that would fill
a starter-plan gap (see "Steering the loop"); `candidates.md` shows a Gap and a Dossier column and
lists boosted candidates that still need a dossier. `data:add-species` then takes a third of the
batch from the UP/northern reserve, then one plant of each garden role not yet in the batch, then
the best of the rest with at most two per role.

### What a new record contains

`data:add-species` builds a complete record per candidate: accepted name, IPNI id and Michigan
nativity from WCVP (index reader plus a raw-file reader; source-matched again at apply time);
USDA PLANTS traits (pH, salt, drought, texture classes, shade tolerance, mature height; bloom
season is kept as evidence only); NWPL wetland rating; NatureServe Michigan rank; "documented in"
counties and peninsula flags (UP, northern LP, southern LP) from one GBIF facet per cleared voucher
dataset, under the accepted name plus up to five unique WCVP synonyms (counts only); the nearest
existing TreeGen preset by habit, form and height, marked as a proxy (a conifer gets a conifer
preset, a broadleaf never does; vines: an explicit shrub placeholder; no conifer preset of the kind
-> the note says so); nursery `listed` when a pick is on a checked list, else `unknown`. Trees
also read the Silvics of North America shade class (USDA Forest Service, federal PD; archived web
edition). Counties combine the GADM county facet with the county written on each specimen
(record-level reads of `stateProvince` + `county` only, for the cleared herbaria including
Harvard; coordinates and all other fields are stripped before anything is stored).

Every other leaf is an explicit estimate (`estimated` or a group `src: "estimate"`), built so it
never contradicts a sourced leaf: light from the sourced shade tolerance (else a habit default),
water levels, drainage and flood from the NWPL rating (a split MW/NCNE rating uses both), year-3
size from the pick's growth class (`size.yr3Note` says how, or that only the planting size is
shown), bloom months from the pick's window or a broad habit default (never USDA season words),
`[]` for wind-pollinated plants and ferns. Vines use the climbing height, not USDA's unsupported
sprawl. Spacing for trees and large shrubs is a garden planting distance (0.6 x spread, capped at
9 m for trees and 3 m for shrubs), not the crown width. `form.lifespan` comes from the dossier,
else woody for trees and shrubs. Unchecked safety leaves are `null` ("Not checked yet").
`cautions` lists invasive look-alikes (e.g. Oriental bittersweet), poisonous groups and
separate-sex plants (editorial, `src: "estimate"`). Synonyms must be unique across the pack, the
batch and WCVP accepted names, and are checked against the whole WCVP names file: a name that is
accepted elsewhere (Carex alba Scop.), points at two accepted taxa (Asclepias obtusifolia) or is
only illegitimate/invalid is quarantined and listed in the item's holds. Infraspecific synonyms keep
their rank ("X y var. z"), never a bare binomial.

A candidate is held (never applied) when WCVP does not record it as Michigan native, the two readers
disagree, no cleared Michigan voucher exists, or its name is quarantined.

## Steering the loop

The cron jobs always run plain `pnpm data:nightly` and `pnpm data:weekly`; never edit the jobs or
their prompts to aim the loop. Edit `tools/data/priorities.yaml` on a branch instead, run the
gates, and merge it like any other change; the next 02:00 run reads it. The file only changes the
ORDER of work. It never supplies a plant value: every value still needs a cleared source with a
record URL (`tools/data/rights.yaml`), and nothing is inferred from habitat.

Nightly (`nightly.tiers`, existing species). A species joins the first tier it matches; tiers fill
tonight's `--taxa` slots in file order, then the default rotation (fewest claims) fills the rest.
Conditions: `maxHeightInches` (mature height), `light` / `water` (any of the listed levels),
`nativeOnly` (default true), and the required `unknownAny`: at least one of `soil.ph`,
`soil.salt`, `water.drought` has no evidence claim yet and the pack value is null or an estimate.
Optional `max` caps one tier per night. Inside a tier, plants tried fewer times go first.
`cooldownDays` hands a plant back to the default rotation for a while after a tier picked it, and
after `maxAttempts` runs it leaves the tiers for good: the sources we have simply lack that value,
so re-asking them every night would waste the run. Raise `maxAttempts` when a new source lands.

Weekly (`weekly.boosts`, new species). Each boost adds `score` to a candidate when every condition
it names is met: `genera`, `roles`, `light`, `water`, `maxHeightInches`, `salt` (USDA PLANTS
Salinity Tolerance). `genera: [Quercus, Salix]` matches either exact genus from the accepted WCVP
species name, never a synonym or unknown genus. It can stand alone without a USDA lookup. Only
Michigan natives missing from the pack enter the pool. Site traits come from the candidate's cited garden dossier first, then from a USDA
PLANTS lookup (`usdaLookups` per week, dossier candidates first; 2 requests each, cached 7 days).
Unknown never matches. `gapEnrichSlots` reserves that many voucher checks for boosted candidates so
they can be selected at all. The 1-in-3 UP/northern reserve is untouched. Boosted candidates with
no dossier are listed at the bottom of `candidates.md`: give that list to the next dossier
research batch (`docs/data/DOSSIER-PROMPT.md`), since the weekly batch builds dossier plants only.

The file fails closed: an unknown key, field or level stops the run with a message, so a typo
can't silently do nothing. Delete a tier or boost to stop steering for it.

```bash
# See tonight's pick and why, without touching the network or writing anything:
pnpm data:nightly --select-only --taxa 10
# Compare with the unsteered rotation:
pnpm data:nightly --select-only --taxa 10 --priorities none
# Try an edited copy before committing it:
pnpm data:nightly --select-only --taxa 10 --priorities /path/to/priorities.yaml
```

Current steering (2026-12): the salt-tolerant hellstrip starter fits only 3 natives and no plant
30 in or under has a sourced medium/high salt value, and the dry-shade starter fits only 4. So the
nightly tiers are (1) natives 30 in or under with salt unknown, (2) shade + dry/mesic natives with
pH, salt or drought unknown; the starter boosts are `dry-shade` and `salt-curb` (+40 each).
`keystone-woody` (+60) uses the ten high outliers in [Narango, Tallamy & Shropshire (2020),
Fig. 2b](https://doi.org/10.1038/s41467-020-19565-4) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)).
This published genus-level finding guides order only, not species counts. Separately, `sunflowers`
(+30) targets Helianthus, absent from the 96-species pack unlike Solidago and Symphyotrichum. Which
sources can and can't supply salt tolerance is in `docs/data/SALT-SOURCES.md`.

## Extra runs on one date

`--label <x>` gives a run its own lock, run log and proposals file
(`proposals/<date>-<x>.json`), e.g. a hand-picked batch:

```bash
pnpm data:nightly --ids wild-columbine,wild-mint --label joins
pnpm data:nightly --ids wild-columbine,wild-mint --label joins --replay --offline
```

`data:review-pack <date>` and the apply loop above pick up every `<date>*.json`.

## Names the join quarantines

`tools/data/name-overrides.json` records documented concept decisions (WCVP row by id and author,
whether USDA's concept is the same plant or broader, and why). An override only applies while the
sources still match it. A broader USDA concept resolves the name but uses no USDA traits (wild mint).

## What the nightly run does, in order

1. Takes a per-date lock in the cache (`locks/<date>[-label].lock`). A second run refuses with 2.
2. Loads `tools/data/rights.yaml` (fails closed on anything malformed).
3. Picks 10 plants: first the priority tiers in `tools/data/priorities.yaml` (see "Steering the
   loop"), then the fewest claims so far (pack order breaks ties); `--ids` picks by hand. The run
   log records each pick's tier and reason under `picks`.
4. Reuses cached WCVP, USDA checklist and NWPL snapshots, then matches names: exact or unique
   synonym, or a documented override. Other ambiguous names are quarantined and skipped.
5. Reads USDA characteristics, NWPL ratings and NatureServe ranks. Two independent readers must
   agree.
6. Applies the conflict rules and the rights gate; at most 5 claims per plant per night.
7. Validates the would-be state; any issue = nothing written, exit 1.
8. Writes atomically with a rollback manifest and backups in the cache.

Polite limits: one request at a time per host, 2 s apart, at most 100 per host per run, at most two
retries (Retry-After honoured); a 401/403 stops that source for the run.

### Files

| Path                                                | What                                                |
| --------------------------------------------------- | --------------------------------------------------- |
| `regions/us-mi-se/evidence/<speciesId>.json`        | Evidence sidecar: every claim, source cell, licence |
| `regions/us-mi-se/evidence/_credits.json`           | Credits for every dataset that contributed a claim  |
| `regions/us-mi-se/data-loop/proposals/<date>*.json` | Trait and new-species proposals (+ `.md`)           |
| `regions/us-mi-se/data-loop/applied/<date>-*.json`  | Apply log: reviewer, each item applied or why not   |
| `regions/us-mi-se/data-loop/runs/<date>*.json`      | Run log: counts, joins, requests per host           |
| `regions/us-mi-se/data-loop/recheck.json`           | Values flagged for a second source (in the digest)  |
| `tools/data/garden-picks.json`                      | Editorial ranking aid + nursery yes/no flags        |
| `tools/data/test/fixtures/pre-apply-2026-12-16/`    | Frozen pack copy the tests run on (never edited)    |
| `tools/data/.review/<date>/`                        | Review pack (gitignored): summary + contact sheets  |
| `regions/us-mi-se/photos/credits.json`              | Plant photos: credits, licences, sha256 per file    |
| `tools/data/photo-overrides.json`                   | Photos rejected on review, iNaturalist taxon names  |
| `~/.cache/fstg-data/snapshots/`                     | Source snapshots with checksums (never committed)   |
| `~/.cache/fstg-data/runs/<runId>/manifest.json`     | Rollback manifests and backups (never committed)    |

`FSTG_DATA_CACHE=/some/dir` moves the cache.

## Plant photos

`pnpm data:photos [--ids a,b] [--max 2] [--offline]` picks up to two photos per species and
stores them in `regions/us-mi-se/photos/` with `credits.json`; `--check` only validates,
`--sheets` only rebuilds the contact sheets. It needs ImageMagick 7 (`magick`, with WebP).

- Sources, in order: iNaturalist research-grade observations with a CC0 or CC BY photo
  (Michigan first, then MI/OH/IN/IL/WI/MN/Ontario, then anywhere; the plant's flowering
  stage first, best-voted first, the observer's lead photo), then the species category on
  Wikimedia Commons (CC0, CC BY 2.0/3.0/4.0, public domain; herbarium sheets, maps and
  drawings skipped by title). Primary = flower or most recognisable feature; secondary =
  fruit for woody plants, otherwise another observer's photo. Datasets
  `inaturalist-photos` and `wikimedia-commons-photos` in `rights.yaml` (field `image`,
  per-image licences in `imageLicenses`). USDA PLANTS images are not used: their licence is
  per image and mostly copyrighted by named photographers.
- Polite: 1.1 s between requests per host, snapshot cache in `~/.cache/fstg-data`.
- Files: 640x480 WebP (4:3 centre crop, quality 72 or lower to stay under 90 KB) and a
  160x120 thumbnail, `-strip` (no EXIF/GPS). `credits.json` carries author, attribution,
  licence + URL, source page, original URL, date and sha256 per file.
- Correct ID: every run writes labelled contact sheets to
  `tools/data/.review/photos/<date>/sheet-N.png` (gitignored). Look at every sheet: wrong
  plant, herbarium sheet, map, person in front, blurry. Reject a photo by adding its key
  (`inat-photo:N`, `inat-obs:N` or `commons:File:...`) under `skip.<species-id>` in
  `tools/data/photo-overrides.json` and rerun with `--ids`; `none.<species-id>` leaves a
  species without photos on purpose. Where iNaturalist's species concept differs from the
  pack's, `inatTaxa.<species-id>` names the iNaturalist taxa to search instead (gray dogwood
  is iNaturalist's Cornus racemosa; its Cornus foemina is the southern stiff dogwood).
- Validation (also a unit test on the live pack): schema, species exists, credit present,
  licence allowed for the dataset, file exists, sha256 matches, size cap, WebP, no EXIF/XMP.
- The app serves the files at `./photos/<id>/<n>.webp`; they are not precached, the
  service worker caches each one the first time a card shows it.

## Rollback

```bash
pnpm data:nightly --rollback ~/.cache/fstg-data/runs/<date>-us-mi-se/manifest.json   # a nightly run
pnpm data:apply --rollback ~/.cache/fstg-data/runs/apply-<date>-<stamp>/manifest.json # an apply
```

Each restores every file the step overwrote and deletes every file it created (only under
`regions/`). After a merge, `git revert` the merge commit instead. To re-run a nightly date, delete
`~/.cache/fstg-data/locks/<date>.lock` after checking it, or use `--force`.

## Review by a person

A person can re-check any `auto: true` leaf: find them with
`grep -l '"auto": true' regions/us-mi-se/evidence/*.json`, then apply or reject with their own
name. Review a random 10% of applied items plus every conservation, nativity, toxicity or edibility
item. To reject, set the sidecar claim to `rejected` with a `review` record and restore the leaf.

## Writing and testing notes

- `data:apply` writes `species.json` in its committed layout (two-space `JSON.stringify` plus a
  final newline; the file is prettier-ignored), so a diff shows only the values that changed.
- The data-loop tests run on the frozen copy in `tools/data/test/fixtures/pre-apply-2026-12-16/`,
  never on the live pack, so applying proposals cannot break them. The committed-evidence test
  accepts `pending`, `held` and `reviewed` claims (reviewed ones must name the reviewer).

## Known holds

- USDA PLANTS shade tolerance in its newer Low/High wording is held: for every tree checked
  (balsam fir, black maple, boxelder) "Low" contradicts the USDA Forest Service Silvics classes
  ("very tolerant"/"tolerant"). Medium still applies. A second source is needed before Low/High
  values apply; earlier applied ones are on the recheck list.
- County coverage: CMU, NYBG, Prairie Fen and (since 2026-12-16) Harvard University Herbaria are
  cleared, with the county facet plus record-level county fields. The big Michigan herbaria
  (University of Michigan, Michigan State) publish under CC BY-NC, which the allowlist excludes, so
  counts stay low for many plants: "documented in", never absence.

- LepTot genus totals (Dryad, CC0): no token-free download (API 401, web stream 403, no mirror).
  Held until a person adds a Dryad API token to the loop's environment or commits a hand-downloaded
  copy with its checksum.
- Michigan Flora record ids: link-only source with unknown reuse terms; new species cite WCVP and
  cleared vouchers, and a person adds the Michigan Flora record id later.
- USDA `Leaf Retention`, `Flower Color`, `Toxicity` and `Palatable Browse Animal` are not in the
  rights allowlist fields, so evergreen, bloom colour, toxicity and deer stay estimates until a
  person extends `rights.yaml`.

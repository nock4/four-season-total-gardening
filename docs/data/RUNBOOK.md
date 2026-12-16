# Michigan plant data loop: runbook

The loop gathers evidence for plant traits from free, openly licensed sources and
proposes changes for a person to accept. It never edits `regions/us-mi-se/species.json`,
never marks anything `reviewed`, and never adds a species.

All commands run from the repo root after `pnpm install`.

## Nightly run (02:00 America/Detroit)

```bash
pnpm data:nightly --taxa 10
```

What it does, in order:

1. Takes a per-date lock in the cache (`locks/<date>.lock`). A second run for the same date refuses
   with exit code 2.
2. Loads `tools/data/rights.yaml` (fails closed on anything malformed).
3. Picks 10 plants that have the fewest claims so far (pack order breaks ties). `--ids a,b,c`
   picks them by hand.
4. Reuses cached snapshots of WCVP, the USDA PLANTS checklist and the 2022 NWPL workbook
   (conditional GET at most monthly/weekly), then matches names: exact or unique synonym only.
   Ambiguous names are quarantined and skipped.
5. Reads USDA PLANTS characteristics, NWPL ratings and NatureServe ranks for each plant. Two
   independent readers (structured parse and raw-text scan) must agree.
6. Applies the conflict rules (ranges 25% midpoint, pH 0.5, bloom one month, categories,
   MW vs NCNE wetland ratings, human gate for conservation/legal/safety) and the rights gate.
   At most 5 claims per plant per night; fields claimed on earlier nights are skipped so the next
   fields come up.
7. Validates the would-be state (rights, credits, states, no coordinates). Any issue = nothing is
   written, exit 1.
8. Stages and writes atomically, with a rollback manifest and backups in the cache.

Polite limits: one request at a time per host, at least 2 s apart, at most 100 per host per run,
retries at most twice (Retry-After honoured), and a 401/403 stops that source for the run.
User-Agent names this repo.

### What it writes

| Path                                               | What                                                     |
| -------------------------------------------------- | -------------------------------------------------------- |
| `regions/us-mi-se/evidence/<speciesId>.json`       | Evidence sidecar: every claim, its source cell, licence  |
| `regions/us-mi-se/evidence/_credits.json`          | Credits for every dataset that contributed a claim       |
| `regions/us-mi-se/data-loop/proposals/<date>.json` | Review file: proposed provenance changes + held items    |
| `regions/us-mi-se/data-loop/proposals/<date>.md`   | Same, as a readable table                                |
| `regions/us-mi-se/data-loop/runs/<date>.json`      | Run log: counts, name joins, requests per host, failures |
| `~/.cache/fstg-data/snapshots/`                    | Source snapshots with checksums (never committed)        |
| `~/.cache/fstg-data/runs/<runId>/manifest.json`    | Rollback manifest and backups (never committed)          |

`FSTG_DATA_CACHE=/some/dir` moves the cache. `tools/data/.cache/` is gitignored if you point it
there.

### Exit codes and stop conditions

- `0` run complete. `1` failed: validation issue, or an unexpected error. Nothing was staged.
  `2` refused: lock already exists for that date, or bad arguments.
- A source is stopped (others continue) on: HTTP 401/403, licence drift (observed licence differs
  from the allowlist), unexpected columns, checksum anomaly in the cache, more than two failed
  retries. Each appears under "Source failures" in the proposals file and in the run log.
- Stop the whole loop and tell a person if: the run exits 1 two nights in a row, the replay check
  fails, a rights entry needs changing, or `species.json` checksum changes during a run (the
  runner aborts on this).
- Stop rather than spend: the loop never needs an API key or account. If a source starts
  requiring one (LepTot on Dryad already does), it stays held.

### Replay check (run after each nightly, or any time)

```bash
pnpm data:nightly --taxa 10 --replay --offline --date <same date as the run>
```

Recomputes the same run from cached snapshots and writes nothing. It must report `would add 0,
change 0`; exit 1 otherwise.

## Weekly digest (Sunday)

```bash
pnpm data:queue
pnpm data:digest
```

`data:queue` refreshes `regions/us-mi-se/data-loop/candidates.json` and `.md` (new Michigan species
candidates, output only, at least one in three slots for UP and northern Lower Peninsula). It uses
GBIF facets, so run it on a different night from heavy nightly runs, or with `--enrich 10`.

`data:digest` writes `regions/us-mi-se/data-loop/digests/<date>.md`. Its first lines are what to
send Nick: safety/withdrawals first, then the one-line summary in the survey's format, then three
decisions in plain words.

## Other commands

```bash
pnpm data:nightly --taxa 10 --first-week   # also: baseline, names report for all 80, NWPL comparison,
                                           # vouchers in 3 counties, USA-NPN site-years, LepTot status
pnpm data:soil --synthetic                 # SSURGO preview on synthetic points only
npx tsx tools/data/src/cli/prefetch.ts     # warm the archive cache by hand
```

## How a person marks a claim reviewed

The loop writes claims as `pending` (passed every check, proposed) or `held`. Only a person may
set `reviewed` or `rejected`, by editing the sidecar in a pull request:

```json
"state": "reviewed",
"review": { "reviewer": "Full Name", "at": "2026-12-20T15:04:00-05:00", "decision": "approved", "note": "matches PLANTS profile" }
```

Rules: a named person and an ISO timestamp are required (the validator and CI reject a `reviewed`
or `rejected` claim without them). The loop never touches a reviewed or rejected claim again. To
apply an approved claim to the pack, the same pull request changes the matching leaf in
`species.json` and its `src` / `estimated` labels. That pack edit is a separate, human-made change;
the loop only proposes it. Review a random 10% of `pending` claims plus every conservation,
legal, nativity, toxicity or edibility item.

## How to roll back

Every run prints its manifest path. To undo a run's writes:

```bash
pnpm data:nightly --rollback ~/.cache/fstg-data/runs/<date>-us-mi-se/manifest.json
```

This restores every file the run overwrote and deletes every file it created (only under
`regions/`). Then delete the date's lock (`~/.cache/fstg-data/locks/<date>.lock`) if you want to
re-run that date, or re-run with `--force` after checking the lock. If the run was already
committed, `git revert` the commit instead.

## Scheduling (for the parent agent)

One cron entry, 02:00 America/Detroit, in a dedicated worktree on its own branch:

```bash
pnpm data:nightly --taxa 10 && pnpm data:nightly --taxa 10 --replay --offline
```

On Sundays add `pnpm data:queue --enrich 10 && pnpm data:digest`. Commit the outputs to a
`data-loop/<date>` branch and open or update one draft PR; never merge automatically.

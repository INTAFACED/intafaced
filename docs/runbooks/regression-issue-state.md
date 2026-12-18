# Runbook: the state of a regression issue on main

Read by people and, through the GitHub REST API, by the finish plan's `ready` check (planning repository).

## The state line

A regression issue (title `Journey broken on main: ` or `Broken on main: `, opened by `tooling/ci/post-merge-trust.mjs` or by hand) carries one line in a comment:

```
Regression state: fixed <the PR, and the main run that passed it>
Regression state: reverted <the revert PR>
Regression state: parked — <the named blocker>
```

- **parked** names what is missing and the lane that picks it up; no blocker after the dash is no state.
- **fixed** and **reverted** only once a finished run on `main` passed what the issue names, named on the line. A merged fix not yet proved on `main` stays parked.
- Only comments by `OWNER`, `MEMBER` or `COLLABORATOR` count; the newest first-matching `^Regression state: (fixed|reverted|parked)\b` line outside code fences wins; parked must match `^Regression state: parked\s+[—–-]+\s*(\S.*)$`. An open issue with none has no state.

## The journeys baseline

[`journey-baseline.json`](journey-baseline.json) lists the steps that may fail on `main`, from one finished run it names. A run on `main` is green exactly when every failing step is in `steps` by these rules and nothing that passed in the named run is skipped or missing (`tooling/ci/journey-verdict.mjs`). Up to the named run, an `unbuilt` entry rests on the PR that wrote it; after it, the verdict reads every finished run on `main` itself, and a pass there ends the entry. A run off `main` is red only when a step in [`proven-steps.json`](../../tooling/ci/proven-steps.json) fails, is skipped or missing, or a money step fails (`judgeOwn`, project-state #4385).

Entry `state`:

- **unbuilt**: no passing result in any run in `runsRead` (includes a test ahead of the code).
- **regression**: passed on `main` before; only a non-money step named by an open issue whose state line is `parked` with a blocker.

**Money.** A step is money when a slice in `docs/roadmap/journeys.json` has a `touches` entry in `docs/roadmap/slices.json` naming `packages/ledger-client` or a package depending on it (`dependsOnLedgerClient`); a step missing from `journeys.json` counts as money. Every step in `journeys.json` carries its own `money: true` or `false`, and goes by that instead (project-state decision PR #5008). `tooling/scripts/roadmap.mjs` writes it from the step's own words: money when they move a balance, send a payment, handle an order or check that the books agree. A money step may be in `steps` only as `unbuilt`, so a failing money step is red (the lead's bar, 1 Nov 2026, project-state #926 change 1). `tooling/ci/baseline-money.mjs` checks this on every PR.

**Test ahead of code.** Unbuilt when its current test never passed on `main` (the lead's calls of 1 Nov 2026). Required fields are enforced by `tooling/ci/journey-baseline-guard.mjs`: `strengthenedBy` (full sha on `main`), `blocker`, `lane`, `lastPassedRun`, and `priorTestProof` `{mainSha, command, log}` (log in [`journey-baseline-proof/`](journey-baseline-proof/)) when that commit changes non-test product code. If the weaker test fails there it is a real regression: fixed or reverted, never baselined; delete the `Z-prior-*.pw.mjs` copy afterwards. A pass on `main` from `strengthenedBy` on ends the rule.

- A stricter TEST venue counts only for J-derivatives-07 #6 #7 and J-derivatives-27 #9 #10 (project-state decision PR #4573, Nino, 8 Dec 2026); other steps need their own decision. The entry names `realVenueLacks`, its `strengthenedBy` changes `packages/venue-sim/`, no `priorTestProof`.
- State line: `Regression state: parked — test ahead of code: <strengthenedBy> (#<pr>) made <step> stricter; <blocker>. Lane <lane>.`, other steps appended as `Also <step>: <blocker>.` With `strengthenedIn` the line names that PR as `<pr>` and drops `<strengthenedBy>`.
- The stricter test and its entries may land in one PR with `strengthenedIn` (the PR number) instead, if it changes no product code; the merge seal holds it when a listed step passes on its own head (`judgeOwn`). Nino's word: project-state decision PR #4591.

**`notBaselined`** lists failed steps that may not be baselined; they count as failing until they pass. The file is rewritten only from a finished run on `main`, by a PR that names the run. A step that has passed on `main` is never added as `unbuilt`, except one whose test is ahead of the code.

# Runbook: the state of a regression issue on main

Read by people and, through the GitHub REST API, by the finish plan's `ready` check (in the planning repository).

## Which issues

A regression issue's title starts with `Journey broken on main: ` or `Broken on main: ` (opened by Main trust, `tooling/ci/post-merge-trust.mjs`), or it is an issue opened by hand about a red on `main` that the reading script lists. Count each by number once; skip items with a `pull_request` key; a duplicate across pages is counted once and reported.

## The state line

One line of its own in an issue comment:

```
Regression state: fixed <the PR, and the main run that passed it>
Regression state: reverted <the revert PR>
Regression state: parked — <the named blocker>
```

- **parked** is the default while building is paused. The blocker names what is missing, checkable by a person (the unbuilt part, the owner decision, or the stack profile), and the lane that picks it up. No blocker after the dash is no state.
- **fixed** and **reverted** are written only once a finished run on `main` has passed what the issue names, and that run is named on the line. Then close the issue, if Main trust has not (it closes a journey issue once every step it names passes again). A merged fix not yet proved on `main` stays parked or unstated.
- A later line replaces an earlier one. A break that returns after its issue closed gets a new issue and its own line.
- There is no label: the blocker is free text, and one place for the state can't disagree with a second.

## Reading it

1. List the issue's comments, oldest first (`GET /repos/INTAFACED/intafaced/issues/<n>/comments?per_page=100`, every page).
2. Keep only comments whose `author_association` is `OWNER`, `MEMBER` or `COLLABORATOR` (the repository is public).
3. In each, remove every `\r`, skip lines inside fenced code blocks, and take the first line matching `^Regression state: (fixed|reverted|parked)\b`.
4. The newest such comment is the issue's state. For `parked` the line must match `^Regression state: parked\s+[—–-]+\s*(\S.*)$`.
5. An open issue with no state line, or a `parked` line without a blocker, has no state.

Example, from #7034:

```
Regression state: parked — J-portfolio-03 #1 is BLOCKED convert_kind: svc-bank has no convert activity kind. Lane B8.
```

## The journeys baseline

The Real-app journeys run on `main` runs every written step, built or not, so it is never fully green while building is paused. [`journey-baseline.json`](journey-baseline.json) lists the steps that may fail on `main`, from one finished run that it names. Main is healthy when CI and Customer Money browser checks are green and the newest finished Real-app journeys run has no failing step outside the baseline's `steps`. Any new failure is red, and so is a step that passed in the named run and is skipped or missing in a later one. So is any failing money step, unless the baseline lists it as unbuilt (the lead's bar, 1 Nov 2026, project-state #926 change 1).

A run on `main` applies this itself (`tooling/ci/journey-verdict.mjs`): green exactly when every failing step is in `steps` by the rules below and nothing that passed in the named run is skipped or missing; red otherwise, or when a shard sent no report or an input can't be read. Up to the named run, an `unbuilt` entry rests on the PR that wrote it; after it, the verdict reads every finished run on `main` itself, and a pass there ends the entry. A skipped step that never passed in the named run is not a failure. A run off `main` (a pull request's) reads none of `main`'s runs: it is red only when a step in [`proven-steps.json`](../../tooling/ci/proven-steps.json) fails, is skipped or is missing in a journey it ran, or a money step fails against these rules (`judgeOwn`, project-state #4385).

A step is keyed `J-<module>-NN#<n>` (`stepStates` in `post-merge-trust.mjs`); `file` is the file of the test that failed in the named run. Each entry in `steps` has a `state`:

- **unbuilt**: no passing result in any run in `runsRead` (every completed, non-cancelled run on `main` in its range; `noReport` names those whose report expired). A step whose test is ahead of the code is unbuilt too.
- **regression**: the step passed on `main` before. Allowed only for a non-money step named by an open regression issue whose state line is `parked` with a blocker; the entry names that issue.

**Money.** A step is money when any of its slices (`steps[].slices` in `docs/roadmap/journeys.json`) has a `touches` entry in `docs/roadmap/slices.json` naming `packages/ledger-client` or a package that depends on it (AGENTS.md's money code). `packages/ledger-client` is money by name; for others the test is `dependsOnLedgerClient` in `journey-verdict.mjs` (dependencies, devDependencies, peerDependencies or optionalDependencies). A touch maps to a folder: `svc-<x>` is `services/svc-<x>`, `packages/<x>` is itself, `customer: ...` is `apps/customer`, `admin: ...` is `apps/admin`. A touch with no `package.json` depends on nothing, so is not money. A step missing from `journeys.json` counts as money; a step with no slice is not. `moneyRuleAt` names the commit the rule was computed on and `moneyPackages` lists the packages. A reader recomputes `money` and refuses a disagreeing entry; the `baseline-money` Doctrine gate (`tooling/ci/baseline-money.mjs`) does so on every pull request, and `--write` resets stale flags. A money step may be in `steps` only as `unbuilt`.

**Test ahead of code.** A step is unbuilt when its current test has never passed on `main`. The current test dates from the last commit that made the step stricter, so an earlier, weaker pass proved a smaller claim (the lead's calls of 1 Nov 2026, 11:00 and 11:04 UTC). Such an entry carries, and a reader checks:

1. `strengthenedBy`: the full 40-character sha of the last commit that made the step stricter; it must be on `main` and change the entry's `file`. Also `blocker`, `lane`, and `lastPassedRun` (the last run on `main` that passed the earlier, weaker test).
2. Product code is any file under `apps/`, `services/` or `packages/` matching none of `**/test/**`, `**/tests/**`, `**/__tests__/**`, `**/testing/**`, `**/*.test.*`, `**/*.spec.*`, `**/*.pw.mjs`, `**/*.journey.ts`. The commit's files come from `GET /repos/INTAFACED/intafaced/commits/<sha>`.
3. `priorTestProof`, required only when the `strengthenedBy` commit contains product code: `{ "mainSha": <40-char sha of main the weaker test ran against>, "command": <exact command>, "log": <repository path of the saved output> }`. The log is committed in [`journey-baseline-proof/`](journey-baseline-proof/) and starts with the commit the weaker test came from. The command runs on a running local stack (`pnpm local:stack`, with the journeys job's setup) and leaves a `Z-prior-*.pw.mjs` copy: delete it afterwards, or a later whole-suite run runs it. If the weaker test fails there, the step is a real regression: fixed or reverted, never baselined.
4. No completed run on `main` from `strengthenedBy` on passed the step. A pass ends the rule: from then on a failure is a regression.
5. A stricter TEST venue counts as a stricter test only for the four steps project-state decision PR #4573 names (Nino, 8 Dec 2026): J-derivatives-07 #6 #7 and J-derivatives-27 #9 #10 (the guard's `VENUE_STEPS`); any other step needs its own decision. The entry names `realVenueLacks` (issue numbers showing the real venue serves no such data); its `strengthenedBy` changes `packages/venue-sim/` instead of `file`; no `priorTestProof`. Item 4 holds. The verdict (`strongerPassesOnly`) counts a pass against such an entry only in a run containing that commit. The entry comes off when a venue serves the data and the step passes on `main`.
6. The issue stays open with state line `Regression state: parked — test ahead of code: <strengthenedBy> (#<pr>) made <step> stricter; <blocker>. Lane <lane>.` where `<pr>` is the pull request that merged `strengthenedBy` (`GET /repos/INTAFACED/intafaced/commits/<sha>/pulls`). Other baselined steps on the same issue follow as `Also <step>: <blocker>.` on the same line.

**The stricter test and its entries in one pull request.** The entry may name `strengthenedIn` (the pull request's number) in place of `strengthenedBy`. Every rule holds, with the pull request's changed files standing for the commit's, except: that pull request changes no product code (beside the TEST venue for decision-named steps), with no `priorTestProof`; a product change lands first, on its own. Earlier passes on `main` don't count; instead the merge seal holds the pull request when a step it lists passes on its own head (`judgeOwn`), and reads the entries only once Rules from main has passed them (`journey-baseline-guard.mjs`). The state line names the pull request as `<pr>` and drops `<strengthenedBy>`. Nino's word for it: project-state decision PR #4591.

**`notBaselined`** lists steps that failed in the named run but may not be baselined: money steps that passed on `main` before (unless their test is ahead of the code), and steps with no open issue carrying a state. They count as failing until they pass.

The file is rewritten only from a finished run on `main`, by a PR that names the run. A step that has passed on `main` is never added as `unbuilt`, except a step whose test is ahead of the code.

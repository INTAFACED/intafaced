# Testing: the keep bar

Which tests a change keeps, and how review asks for them (project-state#4595, after Theo's t3code `docs/internals/15_testing.md`). `AGENTS.md` wins. Journey tests (`*.pw.mjs`, or a test titled `J-<id> #<n>`) are apart: every journey step keeps its test ([`build-slice.md`](build-slice.md)), and which other tests stay is the 90-day rule's (`tooling/ci/ci-review/REVIEW.md`).

## Proof is not a permanent test

Every fix records its proof in the PR body: a repro command, a temporary test, a journey run, a trace, or before and after captures. Delete a temporary proof test before committing unless it clears the keep bar. Zero new tests is a valid, expected outcome: `Tests kept: none`. A new or changed check is proven by a planted fault the same way, and the planted test goes too.

## The keep bar

Commit a new test, or a table row, only when both hold:

1. It catches a realistic regression that types, schemas, lint and existing tests miss.
2. A person using the product would hit it and we would drop work to fix it, or it guards a high-consequence area: money (floor 3's failure-branch and invariant tests), custody, sign-in, permissions, identity, sanctions, freeze and the kill switch, secrets, data loss, migrations, the proof count and the merge seal. A `bug` fix's regression test clears it (the Bug test on the base job runs it there).

Each kept case names it in a comment just above it, back to the previous case: `// Catches: <the regression> (#<bug>, if any); <why types, schemas, lint and existing tests miss it>` (held by `tooling/ci/test-delta.mjs` in CI's Rules from main job: a file whose cases grow needs that many named; a change past +8 cases, +150 test lines or with a new test file is named on its run).

## Leave out

What types or schemas already guarantee, trivial logic, smoke runs, mock-call mirrors, callback wiring, props rendered to static markup, exotic edges with harmless outcomes, copy, ordering, threshold, focus and other cosmetic tweaks, one-off typo or null guards, dev and CI tooling scripts (prove them with a planted fault, recorded in the PR body), and `.each` rows taking the same branch as a kept row.

## Extend before you add

When an existing test or table covers the behaviour, add a row or an assertion there, not a new `it`. Almost never add a test file for a single fix. Test at one layer, the lowest that fails on main; when a shared helper fixes several callers, test one of them.

## In review

Asking for a test names the realistic regression and why types, schemas, lint and existing tests miss it. A test that fails the bar above is named with its fix: delete it, fold it into an existing case or table, or keep one layer.

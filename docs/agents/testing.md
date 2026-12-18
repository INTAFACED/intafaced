# Which tests a change keeps

Journey tests (`*.pw.mjs`, or a test titled `J-<id> #<n>`) are apart: every journey step keeps its test ([`build-slice.md`](build-slice.md)). An older test may go by the 90-day rule in `tooling/ci/ci-review/REVIEW.md`.

## Proof is not a permanent test

Every fix puts its proof in the pull request: a command that shows the fault, a temporary test, a journey run, a trace, or pictures from before and after. Delete a temporary test before you commit, unless it passes the keep bar. No new test at all is a good result: write `Tests kept: none`. Prove a new or changed check with a planted fault, then remove the fault.

## The keep bar

Keep a new test, or a new row in a table, only when both are true:

1. It catches a realistic mistake that types, schemas, lint and the tests we have would miss.
2. Someone using the product would run into that mistake and we would stop work to fix it, or it guards something where a mistake costs a lot: money (the failure branches and invariants of floor 3), custody, sign-in, permissions, identity, sanctions, freezes and the kill switch, secrets, lost data, migrations, the proof count and the merge seal.

The regression test of a `bug` fix passes the bar.

Put a comment just above each kept case: `// Catches: <the regression> (#<bug>, if any); <why types, schemas, lint and existing tests miss it>`. Held by `tooling/ci/test-delta.mjs`.

## What to leave out

- what types or schemas already guarantee, and trivial logic
- tests that only repeat a mock's calls, check that a callback is wired, or print props as static markup
- rare edges whose outcome harms nobody
- wording, order, thresholds, focus and other cosmetic details
- one-off guards against a typo or a null
- scripts for developers and CI: prove those with a planted fault, and put that in the pull request
- a row that takes the same branch as a row you keep

## Extend before you add

When a test already covers the behaviour, add a row or an assertion to it. A single fix almost never needs a new test file. Test at one layer, the lowest that fails on main. When one shared helper fixes several callers, test one of them.

## In review

A request for a test names the realistic mistake, and why types, schemas, lint and the tests we have miss it. A test that fails the bar gets a fix by name: delete it, fold it into an existing case or table, or keep one layer of it.

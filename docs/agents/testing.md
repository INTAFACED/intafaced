# Which tests a change keeps

**A passing test stays only if it guards money, sign-in, permissions, a launch journey or a fault a real person met** (Nino, 22 Dec 2026, project-state decision PR #5314). Any other test may go whole, with nothing in its place. Never remove a failing test to get green.

- Judge a test by the code it runs, not by its name or folder. Rounding, queues, retries and order messages that a balance depends on are money.
- Each money path keeps a test of its failures and an invariant test.
- Custody, identity, sanctions, freezes, the kill switch, secrets, lost data, the proof count and the merge seal count as money or permissions.
- A journey that isn't in the launch gets its test when its turn comes ([`build-slice.md`](build-slice.md)).

## Proof is not a permanent test

Every fix puts its proof in the pull request: a command that shows the fault, a temporary test, a journey run, a trace, or pictures from before and after. Delete a temporary test before you commit, unless it passes the keep bar. No new test at all is a good result: write `Tests kept: none`. Prove a new or changed check with a planted fault, then remove the fault.

## The keep bar

Keep a new test, or a new row in a table, only when both are true:

1. It catches a realistic mistake that types, schemas, lint and the tests we have would miss.
2. It guards one of the five things above.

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

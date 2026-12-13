# Testing: keep bar

`AGENTS.md` wins (project-state#4595). Journey tests (`*.pw.mjs`, `J-<id> #<n>`) always stay ([`build-slice.md`](build-slice.md)); older tests follow the 90-day rule (`tooling/ci/ci-review/REVIEW.md`).

## Proof ≠ permanent test

Log proof in PR body (repro, temp test, journey run, trace, captures); delete temp/planted-fault tests unless clearing keep bar. `Tests kept: none` is valid.

## Keep bar

Keep a test/row only if both hold:

1. Catches realistic regression types, schemas, lint, existing tests miss.
2. User-facing urgent fix, or guards money (floor 3 failure-branch/invariant tests), custody, sign-in, permissions, identity, sanctions, freeze/kill switch, secrets, data loss, migrations, proof count, merge seal. `bug` regressions qualify.

Above each kept case: `// Catches: <regression> (#<bug>); <why checks miss it>` (`tooling/ci/test-delta.mjs`; flags >+8 cases, >+150 lines, new files).

## Leave out

Type/schema guarantees, trivial logic, smoke runs, mock mirrors, callback wiring, static props, harmless edges, cosmetic/copy/order/threshold/focus tweaks, typo/null guards, dev/CI scripts (planted-fault proof in PR), duplicate-branch `.each` rows.

## Extend before add

Extend existing tests/tables; rarely add files. Test once at lowest failing layer (one caller for shared helpers). Review asks name regression/gap; weak tests get delete/fold/single-layer fix.

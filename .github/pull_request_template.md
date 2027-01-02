<!--
Title: <type>(<scope>): <what changed>, or <service>: <journey> <what a person gets> (<steps>).
Delete these comments and every empty heading. Rules: AGENTS.md.
A gate file (GATE_PATHS in tooling/scripts/gate-files.mjs) needs the CI review's PASS on its exact head.
-->

## What changed and why

<!-- "Fixes #n" only when every path the report names works, else "Part of #n". -->

## Proof

<!-- Each path: what you ran and saw, or why you couldn't. Tests kept, and what each guards.
     Deleted, skipped or loosened one? Say why on its own line, starting with "Test-change:". -->

## Left or replaced

<!-- Paths still open, what this replaces, and what reverting it doesn't undo
     (a migration, a published event, state written elsewhere). -->

## Money paths

<!-- Only if value moves. -->

- [ ] Value moves only through `packages/ledger-client` recipes, each with an invariant test
- [ ] Failure branches tested: insufficient funds, retry, partial, cancel
- [ ] Idempotency keys are business keys, not `randomUUID()`
- [ ] Answered: _if this crashes exactly here, whose funds are stranded?_

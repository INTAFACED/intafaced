# Testing: keep bar

`AGENTS.md` wins (project-state#4595). Journey tests (`*.pw.mjs`, `J-<id> #<n>`) stay ([`build-slice.md`](build-slice.md)); older tests follow 90d rule (`tooling/ci/ci-review/REVIEW.md`).

- **Proof ≠ permanent test:** log proof in PR body; delete temp/planted-fault tests unless clearing keep bar (`Tests kept: none` is valid).
- **Keep bar (both required):** (1) catches regression types/schemas/lint/existing tests miss; (2) user-facing urgent fix, `bug` regression, or guards money (floor 3 failure/invariant), custody, sign-in, permissions, identity, sanctions, freeze/kill switch, secrets, data loss, migrations, proof count, merge seal. Annotate: `// Catches: <regression> (#<bug>); <why checks miss it>` (`tooling/ci/test-delta.mjs`).
- **Leave out:** type/schema guarantees, trivial/cosmetic/copy/order/threshold tweaks, mocks, smoke runs, dev/CI scripts (planted-fault proof in PR), duplicate `.each` rows.
- **Extend before add:** test once at lowest failing layer.

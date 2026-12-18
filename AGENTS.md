# Agents

Wins over repo; acceptance wins.

Agent knowledge (our system, trading rules, product evidence) lives in the private INTAFACED/knowledge repo; start at kb/README.md.

## The floor

1. **Money:** `packages/ledger-client` recipes in `svc-ledger` only (`garden/no-raw-ledger-post`); no module-balances/second-money-book/external-ledger-truth/own-order-book/`ccxt` (adapters: markets/wallets/FIX/SBE/Greeks); ledger=obligations-only; launch=INTAFACED-money-only; custody off (`LEDGER_CUSTODY_LAYER`, `docs/adr/2026-11-10-launch-money-model.md`).
2. **No `number` money:** wire decimal-strings, in-memory scaled-bigint (`garden/no-number-money`).
3. **Business idempotency keys**, never `randomUUID()` (`garden/no-random-request-key`); test failure-branches+invariants.
4. **Money state:** [`docs/agents/shape.md`](docs/agents/shape.md) #3.
5. **`main` protected/green:** never push `main`; Never bypass required checks/alter `main` ruleset (empty-bypass-list); revert/fix breaks immediately; PRs adding no new red merge past main's (money too, #4578).
6. **Never skip/disable/quarantine/weaken tests/safeguards** (fix wrong tests w/PR-evidence); machine-only flaky non-money main set-aside (fail→pass same-commit, time-limited, owned; `journey-verdict.mjs`), never proven.
7. **Owner alone:** deploys/real-funds/live-creds/secrets/keys/purchases/outside-contact; public repo: zero private-details; merge≠launch.
8. **Honest product/claims:** no fake balances/books/prices/limits/metrics; illustrative=TEST; blank owner-settings (price/limit/fee/sanctions/provider) stay blank+refuse w/typed-errors (TEST=test-stacks only); PR claims carry output.

## Flow

- React; parked rooms honest (no "coming soon"); never Base=INTACHAIN-mainnet/`audited: true`; dark-beta kit.
- 1 outcome (`journeys.json`), branch/worktree; [`build-slice.md`](docs/agents/build-slice.md), [`testing.md`](docs/agents/testing.md), squash-automerge, `design` label, `Left-or-replaced:`.
- Merge: CI+journeys, no CI-review FAIL (gate=PASS; `project-state decision PR #N`); manual-runs never override red (#4482); reds: `why-red.mjs`.
- `403 or 429` stops action (honour-resets, no bypass/retry/account switch); never delete branches or force-push others'; `git worktree remove <path>` (never `--force`); [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

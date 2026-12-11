# Agent protocol

Cited by section number (`AGENT_PROTOCOL §0`, `§1`, `§2`, `§3`, `§5`, `§8`). Rules: [`AGENTS.md`](../../AGENTS.md).

## 0 · Before you touch anything

Read `AGENTS.md` and the target service's `README.md`. If ambiguous, ship refuse-closed: an unset price, limit, provider or list refuses with a typed error. Never guess on money, custody or sanctions.

## 1 · Scope of a task

One PR may carry one whole journey: every `services/*`, `packages/contracts` and `packages/events` change it needs (owner decision 2026-11-06, AGENTS.md, "The owner's decisions"). Money recipes in `packages/ledger-client` and the security services and packages (`services/svc-edge`, `svc-ops`, `svc-protocol`, `packages/auth`, `packages/config`, `packages/db`) still go in their own PR (same section).

## 2 · Hard prohibitions

A PR that does any of these is rejected.

- Raw SQL against another service's tables: use tRPC through `packages/contracts` or an event through `packages/events`.
- Moving value or assembling ledger entries outside `packages/ledger-client` (add a recipe in `src/recipes/`); a second money book; a column named `balance` or any running total, unless it is a denormalised cache with a documented reconciliation job.
- Money in a `number`: use `parseAmount` / `formatAmount`, `numeric(38,18)`.
- An undeclared NATS subject: add it to `packages/events/src/catalog.ts` first.
- Partner or model vendor names in user-facing copy (`pnpm scan:brand`).
- `ledger-client` write recipes from a Protocol Plane service: use `ReadOnlyLedgerClient` (`pnpm scan:custody`).
- Invented mids, depth, prices or balances: real feeds or an honest empty state.
- A PSP orchestrator as pay connectivity: a thin adapter behind `RailAdapter` (`docs/adr/2026-08-04-pay-rails-and-psp-socket.md`).
- One migrate-on-startup test Postgres shared across worktrees: a dedicated database per worktree (`pnpm scan:test-db`).
- An event consumer not wrapped in `idempotent(handler, store, scope)` (delivery is at least once), or a breaking payload change without a new version, both running until consumers migrate.
- A user-facing operation without `checkAccess(...)` or `scopedProcedure(...)`; and any KYC or account gate on a Protocol Plane service (the platform never holds the asset).

## 3 · Verify the change

Run checks that exercise the changed behavior, and `pnpm exec prettier --check` on changed files. Report unrelated baseline failures and checks that could not run. `pnpm gates`, `pnpm verify` and `pnpm gate` run `tooling/ci/gates.mjs`. A red gate is not a discussion: fix the cause, never weaken the gate.

A 403 or 429 from GitHub means stop GitHub requests and report the response: no retry loop, account switch or new token. Resume only after `Retry-After` or `X-RateLimit-Reset`; if neither, wait at least 60 seconds. Actions run only this repo's build, test and publish.

## 5 · Money paths

A money path is any code that leads to a ledger post.

- At least 95% unit coverage; every recipe has an invariant test (sum to zero, no negative available, no stranded funds); every failure branch is tested.
- Idempotency keys are business keys (`deposit:crypto-native:0xabc`), never `crypto.randomUUID()`.
- Trace attribute `intafaced.money_path=true`.

## 8 · Definition of Done

A module ships when `pnpm gate <service>` is green and its printed manual checklist is signed. A merge is not a launch: deploys, live credentials and real funds need the owner.

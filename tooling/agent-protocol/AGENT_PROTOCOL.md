# Agent protocol

Other files cite this by section number (`AGENT_PROTOCOL §0`, `§1`, `§2`, `§3`, `§5`, `§8`). Rules: [`AGENTS.md`](../../AGENTS.md).

## 0 · Before you touch anything

Read `AGENTS.md` and the target service's `README.md`. If ambiguous, ship refuse-closed: an unset price, limit, provider or list refuses with a typed error. Never guess on money, custody or sanctions.

## 1 · Scope of a task

One PR may carry one whole journey: every `services/*`, `packages/contracts` and `packages/events` change it needs (owner decision 2026-11-06, AGENTS.md, "The owner's decisions"). Money recipes in `packages/ledger-client` and the security services and packages (`services/svc-edge`, `svc-ops`, `svc-protocol`, `packages/auth`, `packages/config`, `packages/db`) still go in their own PR (AGENTS.md, "The owner's decisions").

## 2 · Hard prohibitions

A PR that does any of these is rejected.

- Raw SQL against another service's tables: use tRPC through `packages/contracts` or an event through `packages/events`.
- Moving value, holding a balance, or assembling ledger entries outside `packages/ledger-client`: add a recipe in `packages/ledger-client/src/recipes/`.
- Adopting a second money book (service balances, an outside system of record).
- Money in a `number`: use `parseAmount` / `formatAmount`, `numeric(38,18)`.
- Publishing an undeclared NATS subject: add it to `packages/events/src/catalog.ts` first.
- Naming a partner or model vendor in user-facing copy (`pnpm scan:brand`).
- Importing `ledger-client` write recipes from a Protocol Plane service: use `ReadOnlyLedgerClient` (`pnpm scan:custody`).
- Inventing mids, depth, prices or balances so a screen looks live: real feeds or an honest empty state.
- Adopting a PSP orchestrator as pay connectivity: a thin adapter behind `RailAdapter` (`docs/adr/2026-08-04-pay-rails-and-psp-socket.md`).
- Sharing one migrate-on-startup test Postgres across concurrent worktrees: a dedicated test database per worktree (`pnpm scan:test-db`).

## 3 · Verify the change

Run checks that exercise the changed behavior, and `pnpm exec prettier --check` on changed files. Report unrelated baseline failures and checks that could not run; do not claim unverified behavior works. `pnpm gates`, `pnpm verify` and `pnpm gate` run `tooling/ci/gates.mjs`. A red gate is not a discussion: fix the cause, never weaken the gate.

A 403 or 429 from GitHub means stop GitHub requests and report the response: no retry loop, account switch or new token. Resume only after `Retry-After` or `X-RateLimit-Reset`; if neither, wait at least 60 seconds. Independent local work continues. Actions run only this repo's build, test and publish; operational polling runs on our own machines.

## 5 · Money paths

A money path is any code that leads to a ledger post.

- At least 95% unit coverage.
- Every recipe has an invariant test (sum to zero, no negative available, no stranded funds); every failure branch is tested.
- Idempotency keys are business keys (`deposit:crypto-native:0xabc`), never `crypto.randomUUID()`.
- Trace attribute `intafaced.money_path=true`.

If it crashes exactly here and anyone's funds are stranded, the design is wrong.

## 8 · Definition of Done

A module ships when `pnpm gate <service>` is green and its printed manual checklist is signed. A merge is not a launch: deploys, live credentials and real funds need the owner.

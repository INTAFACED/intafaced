# svc-agents

The agent fleet runtime and model gateway, with exact per-user metering billed through the ledger. Compose builds its image (`Dockerfile`) and runs `svc-agents migrate` once before it. It replaced the TypeScript service (deleted in #9811; read it in git history). The recorders in `scripts/` read that TypeScript service, so they run only on a checkout from before #9811. Each ported test's doc comment names the TypeScript tests it carries over.

Every backticked path in this file must exist (`tests/readme_paths.rs`), and it states no migration count (`tests/readme_counts.rs`); `src/migrate.rs` lists the migrations.

## The door

`src/door/` holds every call, who may call it, its middleware checks, its input check (`src/door/schemas.json`, `src/refines.rs`) and its handler's first person checks. `tests/wire_replay.rs` sends every request recorded from the TypeScript router (`tests/fixtures/wire-replay.golden/`) and every answer must match byte for byte.

Checks run in the TypeScript's middleware order (`src/door/mod.rs`): route and method (GET for a query, POST for a mutation; no batching); who may call; the call's own middleware before its input; the input; the handler's first person checks; the slice.

- A scoped call needs a signed-in principal (401), then `scopedProcedure`'s guards: with `person: true` a service on the request is refused, then the scope, then the region (`module: 'agents'`).
- `usage.settle` and `usage.settleSession` accept only a verified service that is svc-agents itself; `own.policy.forService` only svc-trade.
- `health`, the six `policy` reads and `own.identity.agentCall` (its handler checks the agent's own token) are not checked at the door.
- Keys and sub-accounts are refused by the call's own code (`agents.*_person_only`); a session without `identity:write` is refused as "A signed-in user session is required" at the handler's person checks.
- A service on the request is judged as `createEdgeContext` does: by its own key when `S2S_AUTH_MODE` is on, else by the shared secret (at least 32 characters).

## What the calls share

- Metering charges through svc-ledger's `postRecipe` door with the ledger-client recipe it names, once per window, with the window's business key as the idempotency key; svc-agents holds no balance and builds no entry (`feeCharge` custodial; otherwise `chargeEarn`, svc-bank's partner collect, `chargeCollect`). svc-ledger's door accepts these three from svc-agents (#9468).
- Owner values: a blank one stays blank and its call refuses with its own code (`agents.*_unset`, `owner.decision`); none is invented. `AGENTS_TIER_LAWS` gates the scanner, navigator and support doors.
- No vendor is named in code or answers (`pnpm scan:brand`). The gateway's upstream is described only by `AGENTS_UPSTREAM_*`.
- Events go out only through the outbox (`service_kit::outbox`): written to `agents.event_outbox` in the transaction of the change they announce, sent after commit, relayed by the unpublished sweep; a bus fault never fails the call. `crates/service-kit/tests/one_outbox.rs` refuses any other publish.
- The two consumed bus events (`selfFreezeApplied`, `fillSettled`) are acked only once their work has committed, are idempotent in Postgres, and are checked by `tests/bus.rs` against `packages/events/src/catalog.ts`.
- Calls out, each signed as svc-agents: svc-ledger (`LEDGER_URL`), svc-identity (`IDENTITY_URL`), svc-academy (`ACADEMY_URL`), svc-support (`SUPPORT_URL`), svc-trade (`TRADE_URL`), svc-pay (`PAY_URL`), svc-bank (`BANK_URL`; a failed team read refuses `agents.membership_unavailable`, never an empty team).
- `DATABASE_SSL=true` refuses to start: the kit's pool has no TLS.
- A background step's call holds its run's row lock on one connection while the call uses others, so the pool needs two connections at least.
- Copy-Intel and other `i`-flagged patterns run on lowercased text, as the kit's matcher reads no flags.
- Tests against Postgres use `TEST_DATABASE_URL_AGENTS` or `TEST_DATABASE_URL`.

## Where the port is not the TypeScript's

- A JSON syntax error in `AGENTS_UPSTREAM_HEADERS` or `AGENTS_UPSTREAM_MODELS` (other than empty) and a refused `AGENTS_ROUTING_TABLE` stop the boot with this crate's words.
- tRPC batching is not served.
- The gateway's streaming call is not ported: nothing in the TypeScript calls `gateway.stream`. The engine spans (`withEngineSpan`) are not emitted.
- `AGENTS_PORTFOLIO_ENABLED` is read once at boot, not per call.
- The webhook resolver is the system's (`getaddrinfo`, reads `/etc/hosts`, four-second bound), every answer still vetted; webhook delivery posts connect only to the vetted addresses.
- Dates read as ISO or a bare date only; an amount past 128 bits is refused, never read in part.

## Slices

`tests/wire_replay.rs` per slice: `cargo test -p svc-agents --test it -- wire_replay:: --nocapture` prints each slice's answers and any that differ. Each call's slice is `scripts/record-door.mjs`'s `SLICES`, written into `src/door/calls.rs`. All tables are in the `agents` schema.

`store`, `gateway`, `metering`, `runtime`, `background`, `navigator`, `factories`, `advisors`, `ops`, `team`, `own-builder`, `own-runs`, `own-controls`, `own-sharing`, `webhooks`: each is the module of that name under `src/` (`own-*` under `src/own/`), and its database tests are the files in `tests/` named for it.

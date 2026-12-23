# svc-agents

The agent fleet runtime and model gateway, with exact per-user metering billed through the ledger. It replaced the TypeScript service (deleted in #9811, in git history); its recorders went with it, and the files they wrote are the reference.

Every backticked path here must exist (`tests/readme_paths.rs`) and no migration count is stated (`tests/readme_counts.rs`); `src/migrate.rs` lists the migrations.

- Checks run in the TypeScript's middleware order (`src/door/mod.rs`); `tests/wire_replay.rs` replays the recorded requests byte for byte. A scoped call needs a signed-in principal (401); `usage.settle` and `usage.settleSession` accept only svc-agents itself, `own.policy.forService` only svc-trade; keys and sub-accounts are refused by the call's own code (`agents.*_person_only`).
- Metering posts through svc-ledger's `postRecipe` once per window, the window's business key as idempotency key (`chargeEarn`, svc-bank's partner collect, `chargeCollect`; accepted from svc-agents, #9468). It holds no balance and takes nothing from one: usage that only a customer balance could pay refuses `ledger.custody_layer_off` and stays owed (project-state decision PR #5488).
- A person's own agent gets its first limits (which let it spend) or a higher one (`own.save`, `own.limits.set`, `own.usageLimits.set`), or loses its hard limit, only with their confirmation, bound to the old and new values and counted once (`src/own/confirm.rs`).
- A blank owner value stays blank and its call refuses with its own code (`agents.*_unset`, `owner.decision`). `AGENTS_TIER_LAWS` gates the scanner, navigator and support doors. No vendor is named in code or answers (`pnpm scan:brand`).
- Events go only through the outbox (`service_kit::outbox`), enforced by `crates/service-kit/tests/one_outbox.rs`; the consumed events (`selfFreezeApplied`, `fillSettled`) are acked only after commit.
- A failed svc-bank team read refuses `agents.membership_unavailable`, never an empty team. `DATABASE_SSL=true` refuses to start; the pool needs at least two connections; `i`-flagged patterns run on lowercased text. Postgres tests use `TEST_DATABASE_URL_AGENTS` or `TEST_DATABASE_URL`.
- Not the TypeScript's: no tRPC batching, no `gateway.stream`, no engine spans; `AGENTS_PORTFOLIO_ENABLED` is read once at boot; the webhook resolver is the system's (four-second bound, every answer vetted); an amount past 128 bits is refused.

## Slices

Each call's slice is named in `src/door/calls.rs`; each slice is the `src/` module of that name (`own-*` under `src/own/`). All tables are in the `agents` schema.

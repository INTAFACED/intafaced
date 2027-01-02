# The one to copy for each kind of thing

Reference. Much of the code is older than these examples: it is what we are changing, not the pattern. A check that holds a rule names itself when it fails.

## A call between two parts is one record

Who may call whom: [the decision](../adr/2026-10-22-service-access-calls.md).

1. Write it with `defineProcedure` (`packages/contracts/src/procedure.ts`) in the service's records file, with at least one `accept` and one `refuse` sample. Copy `packages/contracts/src/identity-recovery-procedures.ts`.
2. Mount it with one handler in the service's `mountRecords` call. Copy `services/svc-identity/src/api-version-default.ts`, or `crates/svc-bank/src/door/calls.rs` for Rust. In a router that isn't made from records yet, use `mountRecord(RECORD, handler, refusalOf)` from `@intafaced/contracts/procedure-mount`.
3. Run `pnpm --filter @intafaced/contracts procedures:write`. It refuses a record that no server mounts. Never edit what it writes.
4. Call it from the app with `api.call(RECORD, input)`. Copy `apps/customer/src/next/live/usual.ts`. A check on the reply that every caller needs goes in the record's `accept`, one that only this caller needs in `api.call`'s.

What a refusal may name: [the decision](../adr/2026-08-04-authority-and-refusal-shape.md). Refusals come from one catalogue, with a typed error from the first commit.

## A screen

A folder in `apps/customer/src/next/ui/`. What it reads or does is a field of `plug.ts`, filled by `live/`; a field nobody has yet is added as optional, with a comment. From `features/` it takes only plain code: calls, sums and the sign-in. `next/wall.test.ts` holds that, and says what else may not come in. A page gets its address in `next/places.ts`, one with an address of its own also in `app/next-paths.ts`, so that its files are fetched at once.

## State has one owner

- **A service owns its tables and its settings.** Another one asks through a record or an event in `packages/events/src/catalog.ts`. Stored money is `numeric` with 18 decimal places, and a row has an id that belongs to one user or organisation.
- **Only the ledger posts,** through `packages/ledger-client/src/recipes/`, by each recipe's `postRecipe` door.
- **A post whose reply failed** is judged only by `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`). Anything else is an unknown outcome, and its key decides it once `POST_IN_FLIGHT_BOUND_SECONDS` have passed.
- **`svc-identity`** owns people and freezes a single account. **`svc-ledger`** owns the freeze on all posting.

Held by `tooling/ci/boundary-scan.mjs` (another service's tables or code), `pnpm scan:custody`, `LedgerClient` itself (it has no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome` and `garden/no-unlocked-read-modify-write`.

## A service

It makes its stores and clients once, when it starts, in `services/<service>/src/index.ts`. Copy `services/svc-ops/src/index.ts`, or `crates/svc-ledger/src/boot.rs` for Rust. No module installs itself by being imported. Its settings for the local stack are in `tooling/scripts/local-stack-services/<name>.mjs`. Where an owner's setting is blank, a value marked TEST goes in `tooling/profiles/test-owner-values/<service>.json`.

## A list

Code makes it, with a `--check` that fails when it is out of date. Copy `packages/contracts/scripts/procedure-registry.mjs`.

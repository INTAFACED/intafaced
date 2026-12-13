# The shape

Copy examples below, not older code; failing checks name themselves.

## 1. Inter-part calls: one record

App/service calls are one record (address, I/O, refusals, callers, samples) generating route, client, schema:

1. `defineProcedure` (`packages/contracts/src/procedure.ts`; copy `packages/contracts/src/tax-procedures.ts`, ≥1 `accept` + `refuse` sample).
2. `pnpm --filter @intafaced/contracts procedures:write`; never edit output.
3. Mount via `mountRecords` (`services/svc-blueprint/src/router.ts`; Rust: `crates/svc-tax/src/wire.rs`) or `mountRecord(RECORD, handler, refusalOf)` (`@intafaced/contracts/procedure-mount`).
4. App calls `api.call(RECORD, input)` (`apps/customer/src/features/money/screen/pnl-source.ts`); shared checks in record `accept`, caller-only in `api.call` `accept`. Never `api.query`/`api.mutate` or second schema (unrecorded console calls unchecked).

## 2. Feature: one folder, one entry

Rooms: `apps/customer/src/features/<area>/` (`apps/customer/src/app/screens.ts` screens in `screen/`). External imports only via `features/<area>/index.ts` (`apps/customer/src/features/pay/index.ts`, re-exports/types only); lazy loaders in feature (`features/trade/loaders.ts`).

## 3. State: one owner

Services own tables/settings; others call via record (rule 1) or `packages/events/src/catalog.ts`. Only ledger posts via `packages/ledger-client/src/recipes/` (`postRecipe`). Failed post replies read only via `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`; else unknown until `POST_IN_FLIGHT_BOUND_SECONDS`). Money read-decide-write locks first via `claimRow` (`packages/db/src/claim.ts`), posting from recorded state. `svc-identity` owns people and single-account freeze; `svc-ledger` owns platform-wide posting freeze.

Held by (Floor 4): `tooling/ci/boundary-scan.mjs`, `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`), `LedgerClient` (no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome`, `garden/no-unlocked-read-modify-write`.

## 4. App patterns

- **Data:** `useSource` (`apps/customer/src/data/hooks.ts`) or `useResource` (`apps/customer/src/shared/resource.ts`).
- **Routes:** area routes (`apps/customer/README.md`); add new top-level ids in `ScreenId` (`apps/customer/src/app/screen-types.ts`) first.
- **UI:** `packages/ui` + role tokens (`.claude/rules/design.md`); moves keep exact output.
- **Wallet:** `useTradingAddress()`/`useTradingWallet()` (`apps/customer/src/features/trade/venue/VenueKit.tsx`) + `WalletBar`; streams via `useLiveSocket`.

## 5. Service wiring

Wire stores/clients once in `services/<service>/src/index.ts` (`services/svc-quant/src/index.ts`; Rust: `crates/svc-tax/src/service.rs`). Layer onto classes via `layered()` (`withFokPlace`, `services/svc-trade/src/spot/fok-place.ts`). (Import self-install unchecked.)

## 6. Generated lists

Generate known lists (records, services, routes) with `--check` (`packages/contracts/scripts/procedure-registry.mjs`). (Hand-kept lists unchecked.)

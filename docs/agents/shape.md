# The shape: the one way to add each thing

Copy the example named here, not the nearest file: much of the code is older than this page and is the work list, not the pattern. The checks that hold each rule name themselves when they fail; where nothing checks a rule yet, it says so.

## 1. A call between two parts: one record

Every call from the app to a service, or between services, is one record: address, input, output, every refusal, who may call, and samples. The route, client and published schema are made from it.

1. Write it with `defineProcedure` (`packages/contracts/src/procedure.ts`) in the service's records file; copy `packages/contracts/src/tax-procedures.ts`, with at least one `accept` and one `refuse` sample.
2. Run `pnpm --filter @intafaced/contracts procedures:write`; never edit what it writes.
3. Mount it: one handler in the service's `mountRecords` call (copy `exampleRouter` and `exampleRefusal` in `packages/contracts/src/procedure-mount.test.ts`; Rust: `crates/svc-tax/src/wire.rs`), or in a router not made from records yet, `mountRecord(RECORD, handler, refusalOf)` from `@intafaced/contracts/procedure-mount` in place of a hand-written `scopedProcedure(...)`.
4. The app calls `api.call(RECORD, input)` (copy `apps/customer/src/features/money/screen/pnl-source.ts`). A reply check every caller needs goes in the record's `accept`; one only this caller needs, in `api.call`'s `accept` option.

Never call by name (`api.query(...)`, `api.mutate(...)`) or write a second schema; in the console nothing checks a call by name to a call with no record yet.

## 2. A feature: one folder, one entry

Every room goes in `apps/customer/src/features/<area>/`, its screens, calls and words together; a screen whose id is in `apps/customer/src/app/screens.ts` is that feature's `screen/` folder. Other code imports a feature only through `features/<area>/index.ts` (copy `apps/customer/src/features/pay/index.ts`), which holds only re-exports and types; a lazy loader lives in a file of the feature (`features/trade/loaders.ts`).

## 3. Each piece of state: one owner

Each service owns its tables and settings; another asks it through a record (rule 1) or an event in `packages/events/src/catalog.ts`. Only the ledger posts, through `packages/ledger-client/src/recipes/`, named on its `postRecipe` door. A post whose reply failed is read only by `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`; else an unknown outcome, decided from its key once `POST_IN_FLIGHT_BOUND_SECONDS` have passed). Money code that reads a row, decides and writes it back locks it first with `claimRow` (`packages/db/src/claim.ts`) and posts from what it recorded. Only svc-identity owns people and freezes one account; the platform-wide posting freeze is svc-ledger's.

Held by (floor 4 takes these in): `tooling/ci/boundary-scan.mjs` (another service's schema or code), `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`), `LedgerClient` itself (no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome` and `garden/no-unlocked-read-modify-write`.

## 4. One way to do each thing in the app

- **Load data** with `useSource` (`apps/customer/src/data/hooks.ts`) or `useResource` (`apps/customer/src/shared/resource.ts`).
- **Route** through the area's routes file named in `apps/customer/README.md`; a new top-level screen id goes in `ScreenId` (`apps/customer/src/app/screen-types.ts`) first.
- **Draw** with `packages/ui` and its role tokens (`.claude/rules/design.md`); a part being moved keeps its exact output, bugs included.
- **The trading wallet:** `useTradingAddress()` or `useTradingWallet()` from `apps/customer/src/features/trade/venue/VenueKit.tsx`, and the one `WalletBar`; live streams only through `useLiveSocket`.

## 5. A service is put together in one place

A service makes its stores and clients once, at start-up, in `services/<service>/src/index.ts` (copy `services/svc-quant/src/index.ts`; Rust: `crates/svc-tax/src/service.rs`). Behaviour added to another module's class is a layer (copy `withFokPlace` in `services/svc-trade/src/spot/fok-place.ts`) applied there with `layered()`. Nothing checks yet for a module that installs itself by being imported.

## 6. A list is made by code

A list of what the code already knows (records, services, routes) is generated with a `--check` that fails when stale: copy `packages/contracts/scripts/procedure-registry.mjs`. Nothing checks yet for a new hand-kept list.

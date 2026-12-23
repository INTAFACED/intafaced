# The one way to add each kind of thing

Copy the example named here, not the nearest file. Much of the code is older than this page: it is what we are changing, not the pattern. The checks that hold a rule name themselves when they fail. Where nothing checks a rule yet, this page says so.

## 1. A call between two parts is one record

Every call from the app to a service, or from one service to another, is one record. It holds the address, the input, the output, every way it can refuse, who may call it, and samples. The route, the client and the published schema are made from it.

1. Write it with `defineProcedure` (`packages/contracts/src/procedure.ts`) in the service's records file. Copy `packages/contracts/src/tax-procedures.ts`, and give it at least one `accept` and one `refuse` sample.
2. Mount it with one handler in the service's `mountRecords` call. Copy `services/svc-identity/src/saved-recipients.router.ts`, or `crates/svc-tax/src/wire.rs` for Rust. In a router that isn't made from records yet, use `mountRecord(RECORD, handler, refusalOf)` from `@intafaced/contracts/procedure-mount`.
3. Run `pnpm --filter @intafaced/contracts procedures:write`. It refuses a record that no server mounts. Never edit what it writes.
4. Call it from the app with `api.call(RECORD, input)`. Copy `apps/customer/src/features/money/screen/pnl-source.ts`. A check on the reply that every caller needs goes in the record's `accept`. One that only this caller needs goes in `api.call`'s `accept` option.

Never call by name (`api.query(...)`, `api.mutate(...)`), and never write a second schema. Nothing checks yet for a call by name.

## 2. A feature is one folder with one entry

Every room lives in `apps/customer/src/features/<area>/`, with its screens, calls and words together. A screen whose id is in `apps/customer/src/app/screens.ts` is that feature's `screen/` folder.

Other code imports a feature only through `features/<area>/index.ts`. Copy `apps/customer/src/features/pay/index.ts`: it holds only re-exports and types. A lazy loader lives in a file of its own inside the feature, such as `features/trade/loaders.ts`.

## 3. Each piece of state has one owner

- **A service owns its tables and its settings.** Another service asks for them through a record (part 1) or an event in `packages/events/src/catalog.ts`.
- **Only the ledger posts,** through `packages/ledger-client/src/recipes/`, by each recipe's `postRecipe` door.
- **A post whose reply failed** is judged only by `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`). Anything else is an unknown outcome, and its key decides it once `POST_IN_FLIGHT_BOUND_SECONDS` have passed.
- **Money code that reads a row, decides, and writes it back** locks the row first with `claimRow` (`packages/db/src/claim.ts`), and posts from what it recorded.
- **`svc-identity`** owns people and freezes a single account. **`svc-ledger`** owns the freeze on all posting.

Held by these, which floor 4 includes: `tooling/ci/boundary-scan.mjs` (another service's tables or code), `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`), `LedgerClient` itself (it has no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome` and `garden/no-unlocked-read-modify-write`.

## 4. There is one way to do each thing in the app

- **Load data** with `useSource` (`apps/customer/src/data/hooks.ts`) or `useResource` (`apps/customer/src/shared/resource.ts`).
- **Add a page** in two places: its row in `apps/customer/src/app/rooms/<area>.ts`, and its branch in the area's `features/*/<Area>Routes.tsx` (`person` is `AccountRoutes`, `web3` is `ProtocolRoutes`). A row with a `screen` id is drawn by that feature's `screen/` folder instead; a new id goes in `app/screen-types.ts` and `app/screens.ts` first. The beta shows only the pages in `app/beta-screens.json`, which `apps/customer/scripts/beta-screens.mjs` writes from a run of the launch journeys.
- **Fix a screen that exists** with the parts it already uses. The look of a new one is open: [`.claude/rules/design.md`](../../.claude/rules/design.md). A part you only move keeps its exact output, bugs included.
- **Reach the trading wallet** with `useTradingAddress()` or `useTradingWallet()` (`apps/customer/src/features/trade/venue/VenueKit.tsx`) and the one `WalletBar`. Open live streams only with `useLiveSocket`.

## 5. A service is put together in one place

A service makes its stores and clients once, when it starts, in `services/<service>/src/index.ts`. Copy `services/svc-quant/src/index.ts`, or `crates/svc-tax/src/service.rs` for Rust.

Behaviour that you add to another module's class is a layer, applied there with `layered()`. Copy `withFokPlace` in `services/svc-trade/src/spot/fok-place.ts`. Nothing checks yet for a module that installs itself by being imported.

## 6. Code makes the lists

A list of what the code already knows (records, services, routes) is generated, with a `--check` that fails when it is out of date. Copy `packages/contracts/scripts/procedure-registry.mjs`. Nothing checks yet for a new list kept by hand.

# The shape: the one way to add each thing

Copy the example named here, not the nearest file: much of the code is older than this page and is the work list, not the pattern. Each rule says what fails if you take another way; where nothing fails yet, it says so.

## 1. A call between two parts: one record

Every call from the app to a service, or from one service to another, is written once as a record. The record holds the address, what goes in, what comes out, every refusal, who may call, and sample inputs. The route, the app's client and the published schema are made from it.

1. Write the record with `defineProcedure` (`packages/contracts/src/procedure.ts`) in the service's records file in `packages/contracts/src/`. Copy `packages/contracts/src/tax-procedures.ts`: `name`, `service`, `module`, `transport`, `kind`, `path`, `access`, `refusals`, `input`, `output`, `samples` (at least one `accept` and one `refuse`).
2. Run `pnpm --filter @intafaced/contracts procedures:write`. It writes `packages/contracts/src/procedure-registry.ts` and one `packages/contracts/procedures/<service>.schema.json` per service; never edit them by hand.
3. The service mounts it: a service whose router is made from records adds one handler to its `mountRecords` call (copy `exampleRouter` in `packages/contracts/src/procedure-mount.test.ts`; a Rust service mounts its records the way `crates/svc-tax/src/wire.rs` does); in a router not made from records yet, the one call is `mountRecord(RECORD, handler, refusalOf)` from `@intafaced/contracts/procedure-mount`, in place of a hand-written `scopedProcedure(...)`. `refusalOf` reads the service's own error type, written once per service (copy `exampleRefusal` in `packages/contracts/src/procedure-mount.test.ts`).
4. The app calls `api.call(RECORD, input)`, importing the record from its `@intafaced/contracts/<file>` subpath (copy `apps/customer/src/features/money/screen/pnl-source.ts`). A check every caller needs on the reply goes in the record's `accept`; one only this caller needs goes in `api.call`'s `accept` option.

Never call by name (`api.query('bank', 'spaces.list', ...)`, `api.mutate(...)`), and never write a second schema for a call's input or reply.

What fails the other way: `apps/customer/src/app/recorded-calls.test.ts` (a recorded call named by its module and path in the app), `packages/contracts/src/procedure-registry.test.ts` (a stale registry or schema file), the record's own sample test (`crates/svc-tax/tests/procedure_samples.rs`), and `garden/no-hand-schema` (a schema copied by hand). The customer app's client has no call by name, only `api.call` (`apps/customer/src/shared/api.ts`), so one there fails its typecheck; in the console a call by name to a call with no record yet fails nothing yet.

## 2. A feature: one folder, one entry

Every room goes in `apps/customer/src/features/<area>/`, with its screens, calls and words together; a screen whose id is in `apps/customer/src/app/screens.ts` is that feature's `screen/` folder (`apps/customer/src/features/<id>/screen/index.tsx`). The screens `tooling/shape/feature-folders.mjs` lists as waiting stay in `apps/customer/src/screens/` until what it names lands. Other code imports a feature only through its entry, `apps/customer/src/features/<area>/index.ts` (copy `apps/customer/src/features/pay/index.ts`), never a file inside it.

What fails the other way: `garden/no-cross-feature-import` (an import that reaches a file inside another feature, in the customer app or the console), `apps/customer/src/feature-folders.test.ts` (a customer file outside `features/`, `app/`, `data/` and `shared/`, the waiting screens aside), and `garden/entry-only-reexports` (an entry holding anything but re-exports, types and lazy loaders: the build treats an entry as free of side effects).

## 3. Each piece of state: one owner

Each service owns its tables and its settings; another service asks it through a record (rule 1) or an event declared in `packages/events/src/catalog.ts`. Only the ledger posts, and only through `packages/ledger-client/src/recipes/`: a service names the recipe and its inputs on the ledger's `postRecipe` door (`packages/ledger-client/src/post-recipe-client.ts`), never a post it built. A post whose reply failed is read only by `packages/ledger-client/src/post-outcome.ts`: `refusedWith` to branch on a refusal, `provesPostNotCommitted` to free a claim; anything else is an unknown outcome, decided from its key (`getTxByKey`) once `POST_IN_FLIGHT_BOUND_SECONDS` have passed. Money code that reads a row, decides and writes it back takes the row's lock first, through `claimRow` (`packages/db/src/claim.ts`): lock, decide and record what it decided in one transaction, and post from that record. Only svc-identity owns people and freezes one account; the platform-wide posting freeze belongs to svc-ledger.

What fails the other way: `tooling/ci/boundary-scan.mjs` (one service's SQL on another's schema, a dependency on or import from another service), `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`: a Protocol Plane service importing a ledger write recipe), `LedgerClient` itself (which exposes `postRecipe` and no raw `post`, so a raw `ledger.post(` fails typecheck), `garden/no-raw-ledger-post` (any raw `<ledger>.post(` in product code; ceiling zero across services and packages), `garden/no-hand-post-outcome` (a post's refusal code, socket code or in-flight wait read by hand; the same ceiling), `garden/no-unlocked-read-modify-write` (a row read without its lock in a function that posts to the ledger and writes that table; the same ceiling).

## 4. One way to do each thing in the app

- **Load data** with a data hook from `apps/customer/src/data/hooks.ts` (`useSource`) or `useResource` (`apps/customer/src/shared/resource.ts`); never a `useEffect` that fetches.
- **Route** through the area's routes file named in `apps/customer/README.md`; a new top-level screen id goes in `ScreenId` (`apps/customer/src/app/screen-types.ts`) first.
- **Draw** with `packages/ui` and its role tokens (`.claude/rules/design.md`); a part being moved keeps its exact output, bugs included.
- **Read the trading wallet** with `useTradingAddress()` (or `useTradingWallet()`) from `apps/customer/src/features/trade/venue/VenueKit.tsx` (`features/trade` outside trade), and show the wallet bar with the one `WalletBar` (`apps/customer/src/features/trade/venue/WalletBar.tsx`). Keep `useOwner()` in signing and session files only.

What fails the other way: `garden/no-effect-in-product` (an effect in product code), `apps/customer/src/app/one-main.test.ts` (a page with two main landmarks), `tooling/ci/look-drift.mjs` (a raw colour, size or physical side), `garden/no-restyled-kit-part`, `garden/no-raw-control` and `garden/no-raw-type-class` (a kit part given colour, type, radius or shadow; a raw `<button>` or `<input>`; a raw `text-sm`: use the part's variant, the kit's control or `Text`), each room file held under its count in `apps/customer/kit-ceilings.json` (`tooling/lint/kit-ceilings.test.mjs`). `garden/no-raw-stream` fails a live stream opened anywhere but `useLiveSocket` (`apps/customer/src/shared/live-socket.ts`). `garden/no-read-only-use-owner` fails `useOwner()` outside signing and session files, and `garden/no-duplicate-wallet-bar` fails a second `WalletBar` definition.

## 5. A service is put together in one place

A service builds its parts and passes them in once, at start-up, in `services/<service>/src/index.ts` (copy `services/svc-quant/src/index.ts`: each store and client is made there and handed to the service's constructor; a Rust service does the same in `crates/<service>/src/service.rs`, as `crates/svc-tax/src/service.rs` does). No module replaces another's function after start-up (`proto.placeOrder = ...`) or installs itself by being imported: behaviour added to another module's class is a layer, a function from the class to a subclass (copy `withFokPlace` in `services/svc-trade/src/spot/fok-place.ts`), applied in `index.ts` with `layered()` (`services/svc-trade/src/layered.ts`).

What fails the other way: `garden/no-runtime-swap` (a method replaced on another module's class; none are left, so any new one fails the lint ratchet). A module that installs itself by being imported some other way fails nothing yet.

## 6. A list is made by code

A list of things the code already knows (records, services, packages, routes) is generated from them and checked for staleness; nobody keeps it by hand. Copy `packages/contracts/scripts/procedure-registry.mjs` (a file written from what it finds, with a `--check` that fails when stale).

What fails the other way: `packages/contracts/src/procedure-registry.test.ts`, `tooling/scripts/services-map.test.mjs` (`docs/SERVICES.md`), `tooling/ci/architecture-map.test.mjs` (`docs/ARCHITECTURE.md`, and every path this page names). A new hand-kept list fails nothing yet.

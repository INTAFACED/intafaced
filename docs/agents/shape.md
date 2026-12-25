# The one way to add each kind of thing

Copy the example named here, not the nearest file. Much of the code is older than this page: it is what we are changing, not the pattern. The checks that hold a rule name themselves when they fail. Where nothing checks a rule yet, this page says so.

## 1. A call between two parts is one record

Every call from the app to a service, or from one service to another, is one record. It holds the address, the input, the output, every way it can refuse, who may call it, and samples. The route, the client and the published schema are made from it. Who may call whom: [the decision](../adr/2026-10-22-service-access-calls.md).

1. Write it with `defineProcedure` (`packages/contracts/src/procedure.ts`) in the service's records file. Copy `packages/contracts/src/tax-procedures.ts`, and give it at least one `accept` and one `refuse` sample.
2. Mount it with one handler in the service's `mountRecords` call. Copy `services/svc-identity/src/saved-recipients.router.ts`, or `crates/svc-tax/src/wire.rs` for Rust. In a router that isn't made from records yet, use `mountRecord(RECORD, handler, refusalOf)` from `@intafaced/contracts/procedure-mount`.
3. Run `pnpm --filter @intafaced/contracts procedures:write`. It refuses a record that no server mounts. Never edit what it writes.
4. Call it from the app with `api.call(RECORD, input)`. Copy `apps/customer/src/next/live/usual.ts`. A check on the reply that every caller needs goes in the record's `accept`. One that only this caller needs goes in `api.call`'s `accept` option.

## 2. A screen lives in `next/` and knows only the plug

The app is `apps/customer/src/next/`, and [its page](../../apps/customer/src/next/AGENTS.md) says what a change there may import and how it reaches the beta. The app before it left (project-state decision PR #5630) and waits in git at the tag `before-old-app-2026-12-25`: bring a page back by building it here, never by copying its screen.

- **A screen** is a folder in `ui/`. It reads and acts only through `plug.ts`, and takes shared parts from `base/`.
- **What it reads or does** is a field of the plug, filled by `live/`. A field nobody has yet is added as optional, with a comment.
- **What it takes from `features/`** is plain code: calls, sums and the sign-in (`next/wall.test.ts`). A new screen never goes there.

## 3. Each piece of state has one owner

- **A service owns its tables and its settings.** Another service asks for them through a record (part 1) or an event in `packages/events/src/catalog.ts`.
- **Only the ledger posts,** through `packages/ledger-client/src/recipes/`, by each recipe's `postRecipe` door.
- **A post whose reply failed** is judged only by `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`). Anything else is an unknown outcome, and its key decides it once `POST_IN_FLIGHT_BOUND_SECONDS` have passed.
- **Money code that reads a row, decides, and writes it back** locks the row first with `claimRow` (`packages/db/src/claim.ts`), and posts from what it recorded.
- **`svc-identity`** owns people and freezes a single account. **`svc-ledger`** owns the freeze on all posting.

Held by these, which floor 4 includes: `tooling/ci/boundary-scan.mjs` (another service's tables or code), `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`), `LedgerClient` itself (it has no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome` and `garden/no-unlocked-read-modify-write`.

## 4. There is one way to do each thing in the app

- **Load a person's data** with `own` (`next/live/account.ts`), so that it belongs to one account and leaves with it. Copy `next/live/usual.ts`.
- **Add a page** in `next/places.ts`, which gives every room its address. A page with an address of its own also goes in `app/next-paths.ts`, so that its files are fetched at once.
- **A part you only move** keeps its exact output, bugs included.

## 5. A service is put together in one place

A service makes its stores and clients once, when it starts, in `services/<service>/src/index.ts`. Copy `services/svc-quant/src/index.ts`, or `crates/svc-tax/src/service.rs` for Rust.

Never let a module install itself by being imported: whatever it adds is applied there, where a reader can see it. Nothing checks this yet.

## 6. Code makes the lists

A list of what the code already knows (records, services, routes) is generated, with a `--check` that fails when it is out of date. Copy `packages/contracts/scripts/procedure-registry.mjs`. Nothing checks yet for a new list kept by hand.

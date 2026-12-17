# Shape

1. **Calls:** `defineProcedure` (`packages/contracts/src/procedure.ts`)→`procedures:write`→`mountRecords`/`mountRecord`→`api.call`.
2. **Features:** external imports via `features/<area>/index.ts` only.
3. **State (one owner):** services own tables/settings; cross-service via record or `packages/events/src/catalog.ts`. Ledger posts only via `packages/ledger-client/src/recipes/` (`postRecipe`); read failed posts only via `packages/ledger-client/src/post-outcome.ts` (`refusedWith`, `provesPostNotCommitted`; else unknown until `POST_IN_FLIGHT_BOUND_SECONDS`). Money read-decide-write locks first via `claimRow` (`packages/db/src/claim.ts`), posting from recorded state. `svc-identity` owns people/single-account freeze; `svc-ledger` owns platform posting freeze. Held by (Floor 4): `tooling/ci/boundary-scan.mjs`, `pnpm scan:custody` (`tooling/ci/custody-scan.mjs`), `LedgerClient` (no raw `post`), `garden/no-raw-ledger-post`, `garden/no-hand-post-outcome`, `garden/no-unlocked-read-modify-write`.
4. **App/service:** `useSource`/`useResource`, `ScreenId`, `WalletBar`, `useLiveSocket`; wire via `layered()`.

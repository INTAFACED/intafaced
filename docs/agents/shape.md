# Shape

1. **Calls:** `defineProcedure` (`packages/contracts/src/procedure.ts`)→`procedures:write`→`mountRecords`/`mountRecord`→`api.call`.
2. **Features:** external imports via `features/<area>/index.ts` only.
3. **State (Floor 4):** services own tables; ledger via `postRecipe` only (no raw `post`, `garden/no-raw-ledger-post`); failures via `packages/ledger-client/src/post-outcome.ts` (`refusedWith`/`provesPostNotCommitted`, else unknown); money RMW locks first via `claimRow` (`packages/db/src/claim.ts`), posting from recorded state; `svc-identity`=account freeze, `svc-ledger`=platform freeze.
4. **App/service:** `useSource`/`useResource`, `ScreenId`, `WalletBar`, `useLiveSocket`; wire via `layered()`.

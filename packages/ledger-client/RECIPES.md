# Ledger recipes

Every value path is a pure recipe here; services call `ledger.post(recipes.<name>(…))`, never entries by hand. The list of recipes, with module and reason, is the registry in `src/recipes/index.ts`.

## Sealed notes

- **Chargeback** (`src/recipes/chargeback.ts`) `chargebackOpen`, `chargebackShortfall`, `chargebackWon`, and `chargebackShortfallRecovered` are live in `src/recipes/live-path-inventory.ts`. All four are posted from `services/svc-pay/src/chargeback-ledger.ts`. No dispute fee is configured, so none is posted.
- **Market listing / premium fees** are §13 unwired (D26-P1-M2): recipes exist so the vendor lifecycle can book owner-published fees without inventing magnitudes; no svc-market writer yet (VendorService moves no value; commerce wire is M1).
- **Market purchase** (`marketPurchase`) is live via svc-market commerce — commission bps still owner-gated upstream.
- Conformance + MemoryLedger prove sum-to-zero; Postgres proves CHECK constraints.
- **orderHoldAmend** is qty-up extra size on the existing `orderHold` pot (sequenced key). Not a second hold. §13: `services/svc-trade/src/spot/qty-up-amend.ts` only reduces remaining quantity and does not post it.
- **D26-P2-11 live-path closure:** every registry key is `live` (production caller) or an explicit §13 socket — machine inventory in `src/recipes/live-path-inventory.ts` (executed by `live-path-inventory.test.ts`). `chargebackOpen`, `chargebackShortfall`, `chargebackWon`, and `chargebackShortfallRecovered` are live in that inventory. `chargebackOpen` is posted from `services/svc-pay/src/chargeback-ledger.ts`. Do not invent recipes to close a path; socket it.
- **Key spaces for `bankTransfer`:** name the operation with `keySpace`, one of `BANK_TRANSFER_KEY_SPACES` in `src/recipes/bank.ts`. The key is `bank.transfer.<space>:<id>:<occurrence>` (`bankTransferKey`), so two operations can never share a key even if a caller hands them one id. A call with no `keySpace` still posts the legacy `bank.transfer:` key (`legacyBankTransferKey`) and is the collision this closes; new callers always name a space. Read a key back with the builder, never a hand-written string.
- **Lost replies:** one shared classifier, `classifyPostOutcome(err)` → `refused` | `unsent` | `unknown` (`src/post-outcome.ts`), and `provesPostNotCommitted(err)` for "may I release my claim?". The HTTP client stamps how many attempts a failed post took. Only a refusal or failed connect on a single attempt, and the first post ever made under that key, frees the claim. After a retry, or on a re-post under a key already posted once, keep the claim, wait `POST_IN_FLIGHT_BOUND_SECONDS` since the last attempt, and read the key back (`getTxByKey`). `ledger.idempotency_conflict` and every other failure are `unknown`.

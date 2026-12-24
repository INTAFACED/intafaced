# Ledger recipes

Every value path is a pure recipe here; services call `ledger.postRecipe({ recipe: '<name>', input })`, never entries by hand. The list of recipes, with module and reason, is the registry in `src/recipes/index.ts`.

## Sealed notes

- Conformance + MemoryLedger prove sum-to-zero; Postgres proves CHECK constraints.
- **D26-P2-11 live-path closure:** every registry key is `live` (production caller) or an explicit §13 socket — machine inventory in `src/recipes/live-path-inventory.ts` (executed by `live-path-inventory.test.ts`). Do not invent recipes to close a path; socket it.
- **Lost replies:** one shared classifier, `classifyPostOutcome(err)` → `refused` | `unsent` | `unknown` (`src/post-outcome.ts`), and `provesPostNotCommitted(err)` for "may I release my claim?". The HTTP client stamps how many attempts a failed post took. Only a refusal or failed connect on a single attempt, and the first post ever made under that key, frees the claim. After a retry, or on a re-post under a key already posted once, keep the claim, wait `POST_IN_FLIGHT_BOUND_SECONDS` since the last attempt, and read the key back (`getTxByKey`). `ledger.idempotency_conflict` and every other failure are `unknown`.

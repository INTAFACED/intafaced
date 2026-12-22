# ADR: who may call whom

Use the first rule that fits:

1. Public data: read it publicly.
2. The signed-in user's own data: forward their Edge-signed principal (`forwardedPrincipalHeaders`); never log or store it; useless for a background job.
3. An existing event on an existing publisher and consumer pair, if the payload carries no credential or link token.
4. A named service call: one procedure in `serviceProcedureFor(CALLERS)`, with `CALLERS` exported from `packages/contracts`. Never a new blanket `serviceProcedure`, or a raw route that accepts any verified service (identity's `/internal/account/:userId` is one: give it no new caller).
5. A ledger post grant: one recipe, one module, one citing file, in `caller-allowlist.ts`, in the same PR as its first caller. Never share one recipe between two services: it blurs whose module a post belongs to. Keep the poster off the read doors in `door-callers.ts` except `txByKey`.

The Protocol Plane (dex, protocol, indexer) gets no ledger grant (`pnpm scan:custody`), and no new service identity or `INTERNAL_SERVICE_SECRET` beyond what svc-protocol already holds.

Decisions about single doors:

- svc-dex holds no key; the wallet-signed order session lives in svc-identity (owner decision, 2026-10-22).
- The ledger lookups (`/operator/transactions/:txId`, `/operator/trace`) take a founder's own `admin:read` with a second factor; every other ledger operator route stays on `admin:treasury` (owner decision, 2026-10-23).
- svc-bank's `ops.customerBalances` takes `admin:read` or `admin:treasury`, never with a PAN, CVC, PIN or address; `ops.customerBalanceEntries` stays on `admin:treasury` (owner decision, 2026-11-06).
- A staff hold moves value only between one owner's available and held balances. Confirming it moves at most the held amount, only to the account the owner named; blank refuses.
- svc-notify's guest rows carry their producer, and a producer reads and erases only its own.

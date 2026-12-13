# ADR: who may call whom, for the service-access calls left open on 2026-10-22

Custody (OWNER 226), in part: staff holds over a customer's available and held balances apply when the custodial layer is switched on.

Use the first rule that fits:

1. Public data: read it publicly.
2. The signed-in user's own data: forward their Edge-signed principal (`forwardedPrincipalHeaders`); never log or store it; useless for a background job.
3. An existing event on an existing publisher and consumer pair, if the payload carries no credential or link token.
4. A named service call: one procedure in `serviceProcedureFor(CALLERS)`, `CALLERS` exported from `packages/contracts` and checked against `SERVICE_NAMES` by a test. Never a new blanket `serviceProcedure` or raw route accepting any verified service. Why: any service in `SERVICE_NAMES` passes every blanket `serviceProcedure` and any raw internal route that only checks some service verified (e.g. identity `/internal/account/:userId`).
5. A ledger post grant: one recipe, one module, one citing file, in `caller-allowlist.ts`, in the same PR as its first caller, after the recipe PR in `packages/ledger-client`. Keep the poster off the read doors in `door-callers.ts` except `txByKey`, with a grant test like `mining-pool-grant.test.ts`.

The Protocol Plane (dex, protocol, indexer, blueprint) gets no S2S identity, no `INTERNAL_SERVICE_SECRET`, no ledger grant (`pnpm scan:custody`). svc-protocol keeps its existing secret (founding-badge stuck-mint approval, `badge.stuck_approval_unwired` in keypair-only mode) until the launch keypair switch.

Decisions:

- 3.1 svc-protocol needs no key: card tier, `ownerOf` and Lane A totals forward the principal (no scope: `pay.lane_a_unavailable`, never a partial total).
- 3.2 svc-dex needs no key; the wallet-signed order session lives in svc-identity. The owner chose this on 2026-10-22.
- 3.3 svc-academy: recipes `academyPurchase`, `academyRefund`, module `academy`, plus `txByKey`; not `marketPurchase`. Blank course price means not purchasable, never free. Not `marketPurchase`: one recipe shared by two services blurs whose module a post belongs to.
- 3.4 svc-p2p reads svc-trade's public price (`TRADE_URL`, blank refuses floating offers). `null` unless the quote is fresh (owner-set maximum age), the market listed and active, and the price inside the owner's guard band; no FX rate is invented.
- 3.5 svc-notify: `guestVerification.send` for `serviceProcedureFor(['svc-support'])`; the link must start with the customer app origin and is never stored; resend takes the next ordinal. Key `support:guest-verify:<guestRequestId>:<n>`. Opening svc-notify's guest route to svc-support would let either producer read or erase the other's rows, so rows are tagged with the producer and get and erase see only the caller's own.
- 3.6 svc-bank forwards the principal to `tax.lotBook` (`TAX_URL`); without `tax:read`, blank URL or failed read, cost cells are `null` with `tax.cost_basis_unavailable`.
- 3.7 svc-ops: `staffHoldPlace`, `staffHoldRelease`, `staffHoldConfirm`, module `ops`, plus `txByKey`. Confirm moves at most the remaining held amount, only to the owner-named account (blank refuses `owner.decision`). The second approver is enforced in svc-ops via identity's action approval. Recipes are pure entry builders and carry the approval id for audit only, so a compromised svc-ops can at worst move a held amount to the one owner-named account; place and release move value only between the same owner's available and held balances.
- 3.8 svc-bank: `feeCharge`, module `bank`, with the PR that first posts a fee; amount from the owner's approved fee schedule (blank refuses `bank.card_fee_unset`). Key `bank:card-fee:<cardId>:<feeEventId>`.
- 3.9 `ledger.transactionGet` (#5786): svc-ledger serves one raw operator route `GET /operator/transactions/:txId` behind `guarded` treasury authentication, one access log line naming operator and id; svc-edge forwards it as `GET /admin/ledger/transactions/:txId`. Order: svc-ledger, then svc-edge. svc-ledger serves no tRPC router, never mount one; `txId` is checked against the ledger id format at both svc-ledger and svc-edge.
  - Owner decision, 2026-10-23: the lookups (`/operator/transactions/:txId`, `/operator/trace`) take a founder's own `admin:read` with a second factor; every other operator route stays on `admin:treasury`.
  - Owner decision, 2026-11-06 ("I approve admin:read for the operator's customer cards and balances reads in svc-bank, with no PAN, CVC, PIN or address"): `ops.customerBalances` takes `admin:read` or `admin:treasury`, never with a PAN, CVC, PIN or address; `ops.customerBalanceEntries` stays on `admin:treasury`.
- 3.10 Edge row `{ prefix: '/api/v1/announcements', module: 'notify', envVar: 'NOTIFY_URL', preservePath: true }` goes in after the svc-notify handler PR, which mounts only `GET /api/v1/announcements`.
- 3.11 svc-bank's account-frozen check is a named identity procedure with `CALLERS = ['svc-bank']`. The any-service account-state route `/internal/account/:userId` is not reused for new callers.
- 3.12 svc-ops reads reconciliation evaluations through ledger door `reconciliationEvaluations`, results only, svc-ops alone in `LEDGER_DOOR_CALLERS`.
- 3.13 svc-ops checks corrective transactions through `transactionsExist` (at most 20 ids, ids only), svc-ops alone in `LEDGER_DOOR_CALLERS`.

New questions of this kind are decided by the rules above and added here as 3.x.

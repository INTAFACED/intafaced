# ADR: who may call whom, for the service-access calls left open on 2026-10-22

Custody (OWNER 226), in part: the staff holds over a customer's available and held balances apply when the custodial layer is switched on.

## Rules every service call follows

Use the first rule that fits.

1. Public data: read it publicly.
2. The signed-in user's own data: forward their Edge-signed principal (`forwardedPrincipalHeaders`); the receiver checks that user's scope. Do not log or store it. It is useless for a background job.
3. An existing event on an existing publisher and consumer pair, when the payload carries no credential. A link token or credential never goes on the event bus.
4. A named service call: one procedure wrapped in `serviceProcedureFor(CALLERS)`, with `CALLERS` exported from `packages/contracts` beside the schemas and checked against `SERVICE_NAMES` by a test. Never a new blanket `serviceProcedure`, never a new raw route that accepts any verified service (any key in `SERVICE_NAMES` passes those).
5. A ledger post grant: one recipe, one module, one citing file, in `caller-allowlist.ts`. The grant PR keeps the new poster off the read doors in `door-callers.ts` except `txByKey`, and a test proves it is refused on `balance`, `balances`, `history` and `historyPage`.

Standing rules:

- The Protocol Plane (dex, protocol, indexer, blueprint) gets no S2S identity, no `INTERNAL_SERVICE_SECRET` and no ledger grant (`pnpm scan:custody`). svc-protocol keeps the secret it holds (founding-badge stuck-mint approval, failing closed with `badge.stuck_approval_unwired` in keypair-only mode) until the launch keypair switch. A Protocol Plane service may get a key only after blanket doors refuse it.
- A ledger grant lands in the same PR as its first caller (the caller-binding test turns main red otherwise), with its `door-callers.ts` exclusion and a grant test like `mining-pool-grant.test.ts`. The recipe PR in `packages/ledger-client` goes first.

## Decisions

- 3.1 svc-protocol needs no key: the card tier, `ownerOf` and Lane A totals forward the principal (a token without the scope refuses `pay.lane_a_unavailable`, never a partial total).
- 3.2 svc-dex needs no key: the wallet-signed order session lives in svc-identity, which issues the session; svc-dex calls no one. The owner chose this on 2026-10-22.
- 3.3 svc-academy gets two recipes, `academyPurchase` and `academyRefund`, module `academy`, plus `txByKey`. Not `marketPurchase`. A blank course price means not purchasable, never free.
- 3.4 svc-p2p reads svc-trade's public price (`TRADE_URL`, blank refuses floating offers). The source returns `null` unless the quote is fresh (owner-set maximum age), the market is listed and active, and the price is inside the owner's guard band. A fiat with no listed market returns `null`; no FX rate is invented.
- 3.5 svc-notify gets its own procedure `guestVerification.send` for `serviceProcedureFor(['svc-support'])`; the guest route stays svc-ops only. The link must start with the configured customer app origin, is never stored (token id and expiry only), and a resend takes a fresh link under the next ordinal. Key `support:guest-verify:<guestRequestId>:<n>`.
- 3.6 svc-bank forwards the user's principal to `tax.lotBook` (`TAX_URL`); without `tax:read`, a blank URL or a failed read the cost cells are `null` with `tax.cost_basis_unavailable`.
- 3.7 svc-ops gets `staffHoldPlace`, `staffHoldRelease`, `staffHoldConfirm`, module `ops`, plus `txByKey`. Confirm moves at most the remaining held amount and only to the owner-named account (blank refuses `owner.decision`). The second approver is enforced in svc-ops through identity's action approval, not by the ledger.
- 3.8 svc-bank gets `feeCharge` in module `bank`, with the PR that first posts a fee. The amount comes from the owner's approved fee schedule (blank refuses `bank.card_fee_unset`). Key `bank:card-fee:<cardId>:<feeEventId>`.
- 3.9 `ledger.transactionGet` (#5786): svc-ledger serves no tRPC router; one raw operator route `GET /operator/transactions/:txId` behind `guarded` treasury authentication, id format checked, one access log line naming operator and id. svc-edge forwards it through one named admin route `GET /admin/ledger/transactions/:txId`. Order: svc-ledger, then svc-edge.
  - Owner decision, 2026-10-23: the lookups (`/operator/transactions/:txId`, `/operator/trace`) take a founder's own `admin:read` with a second factor; every other operator route stays on `admin:treasury`.
  - Owner decision, 2026-11-06 ("I approve admin:read for the operator's customer cards and balances reads in svc-bank, with no PAN, CVC, PIN or address"): svc-bank's operator reads of one customer's cards and balances by coin (`ops.customerBalances`) take `admin:read` or `admin:treasury`, never with a PAN, CVC, PIN or address. `ops.customerBalanceEntries` stays on `admin:treasury`.
- 3.10 Edge row `{ prefix: '/api/v1/announcements', module: 'notify', envVar: 'NOTIFY_URL', preservePath: true }` goes in after the svc-notify handler PR, which mounts only `GET /api/v1/announcements`.
- 3.11 svc-bank's account-frozen check is a named identity procedure with `CALLERS = ['svc-bank']`; the any-verified-service account-state route is not reused.
- 3.12 svc-ops reads reconciliation evaluations through one named ledger door `reconciliationEvaluations`, svc-ops alone in `LEDGER_DOOR_CALLERS`, answering results only, never a balance or entry.
- 3.13 svc-ops checks corrective transactions through `transactionsExist` (at most 20 ids, answers which are booked, ids only), svc-ops alone in `LEDGER_DOOR_CALLERS`.

New questions of this kind are decided by the rules above and added here as 3.x.

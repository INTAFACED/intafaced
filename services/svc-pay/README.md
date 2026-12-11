# svc-pay

The payments core (§6.1): merchants, the payment lifecycle, settlement into the ledger, and the `RailAdapter` interface every external rail sits behind.

It holds no balances (the ledger does), does not choose between rails, and knows no processor by name. Every rail implements one interface; `src/rails/conformance.ts` keeps that true, and any new adapter must pass it before merge.

## The lifecycle

`payment_events` is the append-only state history, enforced by a database trigger. `payments.status` is a projection of it, and captured and refunded totals are summed from it. There is deliberately no `captured_amount` column: a running total beside an event log is a second source of truth for money. Order events by `seq`, not `ts` (one transaction shares one timestamp). `webhook.<type>` rows carry a unique `rail_event_id`, which is the dedupe.

Where value is: `captured` is in `pay:clearing:<merchantId>`; `settled` is the merchant's `available` minus the fee; `created` and `authorized` are nowhere in the book.

## API

Internal tRPC (`src/router.ts`). Money is a decimal string in both directions; a JSON number is rejected, even in a correctly signed webhook.

- Reads of a merchant's own account also accept `pay:onboard` (`src/own-merchant-read.ts`), so an owner whose KYB is not approved still sees every portal room restricted. Both scopes are rechecked against the live merchant. Business profile writes also accept `pay:onboard`; second approval stays the owner's alone (`profileWrite` in `src/merchant-portal/router.ts`).
- Refunds and payouts carry their own scopes. Bad destinations refuse (`pay.invalid_destination_ref`, `pay.destination_kind_mismatch`) before any hold.
- `merchant.statement.list`: window at most 92 days and 2000 candidate ledger keys are technical safety bounds, not retention, fee or quota. Without a ledger `balanceAsOf` the response says `runningBalances: "within_range"`, `opening: null`. One scan per merchant (row in `pay.merchant_statement_leases`, at most 60 s) and two per process; beyond that `pay.statement_busy`. TODO: svc-ledger should grow a cursor that pages entries by account; this procedure should then stop guessing ledger keys from pay rows.
- `settlement.lifecycle` adds one synthetic event `{ at: null, timeKnown: false }` when the status column is ahead of its timestamps (migration 0073 did not backfill them).
- HTTP: `POST /webhooks/:railId` (public, signature-authenticated), `GET /health`, `GET /ready`, hosted checkout `GET /checkout?token=` and `GET /pay/link/:token`.
- `sandboxFunds.fund`: where a sandbox's TEST balances are kept is the owner's decision; until it is made every call refuses `pay.sandbox_funds_unset` and writes nothing.

### Error mapping

`pay.submerchant_out_of_scope` (not yours to look at) and `pay.submerchant_permission_denied` (yours to look at, not to act on) are FORBIDDEN and differ on purpose. `pay.submerchant_user_already_merchant`, `pay.submerchant_cycle`, `pay.settlement_in_flight`, `pay.settlement_desynced`, `pay.deposit_conflict` and `pay.withdrawal_conflict` are CONFLICT: nothing the caller resends fixes them. `pay.rail_not_live` is SERVICE_UNAVAILABLE, never a 500: retrying can never fix it.

### User money in and out

- `deposit.credit` needs `admin:treasury` (interactive-only: no API key, no session without 2FA). `pay:write` would let any merchant credit any user. `creditedBy` comes from the token. Only rails on `PAY_OPERATOR_CREDIT_RAILS` (blank refuses; owner may set `card-sandbox` explicitly; a misconfiguration fails at boot). A hand-typed `crypto-native` credit would break reconciliation. No jurisdiction or tier check on the payee: money that reached a rail must always be bookable.
- `withdrawal.create` needs `trade:withdraw` (interactive-only; `auth.stepUp` in svc-identity mints the five-minute token). It is gated as `{ module: 'ledger' }`, not `pay`: gating a withdrawal above the tier that admitted the value would be a one-way door. `clientRef` is required (a retry without one is a second debit). The account comes from the token. The withdrawal lives here, not in svc-trade, because `trade:withdraw` must never be reachable by bot API keys.
- A send out of the platform needs `networkId` and an accepted `quoteRef`, and passes in order: a custody signer for the network, a named quote, a saved, approved, cooled address from svc-bank (`ramps.destinations.sendable`; svc-pay never reads its tables), then the quote accepted inside the claim. No live signer exists anywhere. `PAY_TEST_WITHDRAW_SIGNER_NETWORKS`, `PAY_TEST_CHAIN_SEND_DELAY_MS` (at most 12000, under svc-edge's 15 s timeout), `PAY_TEST_CHAIN_REFUSE_AMOUNT` and `PAY_TEST_CHAIN_BLOCK_MS` refuse to boot unless `APP_ENV` is exactly `dev` or `test`.
- The outbound travel rule gate (`assertMayBroadcast`, W-withdraw-16) is not wired to the send: deferred by the owner (owner decision 2026-10-27: no compliance work before launch).
- The fee rides `withdrawHold` / `withdrawSettle` / `withdrawReverse` from the stored row on every attempt, never from a quote read again. The rail is asked for the amount alone, and `pay.rail_amount_mismatch` compares against the amount alone. The 24-hour limit counts amount plus fee; the per-withdrawal limit is the amount.
- Advance worker: `PAY_MIN_CONFIRMATIONS`, `PAY_WITHDRAW_ADVANCE_INTERVAL_MS` and `PAY_WITHDRAW_ADVANCE_BATCH_LIMIT` are owner-set; a blank interval or batch limit turns the worker off with a named blocker. A depth the chain cannot say leaves the hold and is never reversed.
- `RailAdapter.payout` takes a merchant-shaped `SettlementInstruction`. Adapters use `settlementId` only as the idempotency key and never read `merchantId`, so a user withdrawal passes its own id and the user id. Generalising it is a reviewed contract change.

Owner-set policy, each changed through `founderAdmin.*`, append-only, latest row wins; blank or unset refuses by name, never a guessed default:

- Withdrawal limits (D-148, W-withdraw-05): per tier, per transaction and rolling 24 h, per asset. Off unless `PAY_WITHDRAWAL_LIMITS=required`. Setting or raising needs a second founder bound to the exact change (`limits.preview` returns the hash); cutting or clearing needs one. `PAY_WITHDRAWAL_LIMITS_BY_TIER` is retired and stops boot if set. The rolling sum counts every state except `failed` and `canceled`. Tier is read per request from identity (`IDENTITY_URL`); never a guessed tier. A founder per-customer override is read from identity too (J-ops-console-04 #12).
- Screening (W-compliance-notices-02): a held withdrawal becomes a case in `pay.screening_cases`. A release needs a second person bound to the case and reason, is refused when `PAY_SCREENING_RELEASE_TTL_SECONDS` is unset, and is spent once.
- Custody (W-custody-ops-*, founder-only): fee caps and gas policy (-10), transaction policy versions published only through the approver quorum (-07; guard on by default, so a local stack cannot send until a policy is published or `PAY_CUSTODY_POLICY=off`), sweep policy needing a second founder (-05), UTXO consolidation triggers (-13), stuck threshold and reverse needing a second person (-12), timeouts and confirmation overrides (-11). Ports with no adapter (chain estimator, signer, node, broadcaster) refuse `rail.crypto` and invent nothing.
- Withdrawal quote fee mode and lifetime (`withdrawalQuotes.*`, W-withdraw-04); network rules per asset and network (`withdrawalNetworkRules.*`, W-withdraw-02; publishing, lowering a minimum, raising a maximum or dropping a required tag takes a second founder); purchase-hold release period (W-withdraw-13); multi-approval policy (W-withdraw-11; `PAY_WITHDRAWAL_APPROVAL_SWEEP_MS` never defaulted).
- Travel rule (W-compliance-notices-04/-05): the owner decides every figure and list. Production deposits wait (`travel_rule_unset`) until the owner sets a rule for each asset. `PAY_TRAVEL_RULE_MESSAGE_KEY` unset means `travel_rule.cipher_unwired` and nothing is stored.

Other traps:

- Internal settlement (W-withdraw-14): a withdrawal to another account's deposit address settles in the book through svc-bank's `transfers.settleWithdrawal` keyed `withdraw:<id>`; without `BANK_URL` it refuses `pay.internal_settlement_unwired` before a claim. A frozen address is never disclosed to the customer.
- Cancel (W-withdraw-07): a `held` row whose send was journalled `requested` stays held until the original outcome is known. Returned funds are recredited only by a second founder.
- Purchase holds refuse `pay.withdrawal_amount_held` under a per-customer-and-asset lock; a retry of an existing row is never refused by a later hold.
- `POST /internal/closure-check` answers svc-identity only (other signed services 403); a failed read is 503, never an empty list.
- `workItems.list` read failures are errors, never an empty list. `merchantControl.topUp.options` always refuses `pay.topup_unconfigured` (no inbound business rail).

### Which rails are real

`card-sandbox` is `sandbox` permanently and its payout reference is invented. `bank-payout` is `absent` and refuses `pay.rail_not_live` before any hold (sponsor bank is a commercial socket). `crypto-native` is live only when the chain port is configured. Never believe a `sent` without checking `mode` (`/ready` and `railHealth` carry it); a sandbox withdrawal debits the real ledger balance and writes a fabricated `rail_ref`.

Live `crypto-native` needs `PAY_CRYPTO_RPC_URL`, `PAY_CRYPTO_CHAIN_ID`, `PAY_CRYPTO_DEPOSIT_SOURCE`, `PAY_CRYPTO_SIGNER` (`testnet` on test chains only; a provider is injected at boot), `PAY_CRYPTO_ASSETS` (`ETH:native` or `ETH:native,USDT:0x…:6`), and `PAY_CRYPTO_WEBHOOK_SECRET` for the watcher. With `LEDGER_CUSTODY_LAYER` unset or `off` the chain is watch-only: sends refuse `pay.signer_unset`, our addresses refuse `pay.deposit_source_unset`.

Two sandbox gates (`src/rails/posture.ts`): boot refuses `staging`/`prod` with any sandbox rail registered unless `PAY_ALLOW_SANDBOX_RAILS=true`; `payout` and `refund` recheck before the ledger moves (`pay.rail_not_live`). Staging/prod live chain refuses to build without `PostgresBroadcastStore` (two replicas on the in-memory journal can double-send).

The owner must still obtain for production money: a production or public-testnet RPC, a real hot-wallet signer and deposit-address provider (no key or seed is a setting; testnet implementations refuse mainnet, staging, prod), and card acquiring (sponsor bank / BIN; `socket.psp-partners`).

### PayFac sub-merchant trees (§6.1)

`merchants.parent_merchant_id` is the tree; `merchants.settling_party` accepts `'self'` only (`pay.submerchant_settling_party_unsupported`; settling out of our account is acquiring, on the owner's list). The tree decides who may ask, never where money sits.

Two checks, not the same: scope (structural; the caller's node must be an ancestor of the subject or the subject; no grant widens it) and area (a permission; a merchant holds every area over its own node, over a descendant only if it is the tree's root or has a live grant). The acting node comes from the token; there is no `actorMerchantId` on the wire. Delegation flows down and only what you hold: no self, lateral or ungiven grants. Money and merchant procedures call `assertMerchantAreaAccess` with their area; a parent without a grant is `pay.submerchant_permission_denied`. `pay.merchant_permission_events` is append-only (trigger); a revoke is a new row. The "14 permission areas" list never existed; `PERMISSION_AREAS` in `src/submerchants.ts` is eleven, every one naming a surface this service has. Do not pad it to match a title.

## Events

Every transition appends a `payment_events` row (see lifecycle). svc-pay owns stream `INTAFACED_PAY` and publishes one subject, `intafaced.pay.deposit_credit.posted` (key `pay:deposit-credit:posted:<depositId>`), sent in the background and recorded in `credit_notified_at`; a pass every 60 s resends what a down bus left owed. The bus connects on first need, so svc-pay serves without NATS. New subjects land in the `packages/events` catalog first. It consumes nothing.

## Ledger

Every value movement is a recipe; the service holds no balance. Recipes: `paymentCapture`, `merchantSettlement`, `paymentRefund`, `paymentRefundReverse`, `withdrawHold`, `withdrawSettle`, `withdrawReverse`, `deposit`, `depositReverse`. The three `withdraw*` recipes serve both merchant payouts (keyed `<settlementId>:<attempt>`) and user withdrawals (`<withdrawalId>:<attempt>`). `bank-payout` refuses before the hold. `sum(merchantClearing(m))` is what svc-pay owes merchant `m`, readable from the ledger alone, which is what makes reconciliation meaningful.

Idempotency keys are business keys, never random. `payment.refund:<paymentId>:<refundId>` needs a caller-supplied `refundId` on tRPC (a retry must carry the same id). The settlement key `settlement:<merchantId>:<window>:<assetId>` includes the asset: without it a second asset's settlement would find the first's transaction and strand its takings in clearing. `deposit:<rail>:<railRef>` credits a reference once; `deposit.reverse:<depositId>` reverses once.

Order of operations: inbound (capture) rail first, ledger second; outbound (refund, payout) ledger first, rail second, and a rail refusal reverses the posting in the same call. A refund id already in flight is refused, not re-sent (`refund.posted` with no terminal `refunded` / `refund.reversed`).

Stranded funds: a deposit claimed but not booked is the user's, at the rail (`pending`; re-run the same `(rail, railRef)`). A withdrawal held but rail never asked is the user's, immobilised (`held`; re-run on the same `clientRef`, `withdrawals_status_idx` lists them). Rail sent but settle not posted leaves the platform short; re-run posts the settle once and does not re-ask the rail. A rail refusal reverses to `available` in the same call.

## Rails

`crypto-native`: authorize means a transfer reached `minConfirmations` (below it `pending`); capture is an accounting act that re-reads the chain. Payments in parts add up; an underpayment stays pending; a wrong token to the right address fails the payment reporting address, transaction and sender; an overpayment is booked at what arrived; a refund of a payment paid from several addresses refuses (`refund.destination_ambiguous`). `card-sandbox` is a mock acquirer, not a mock adapter.

Webhook verification is constant-time over the raw body plus timestamp; check length first (`timingSafeEqual` throws), reject non-hex signatures, treat stale timestamps as replays, never throw.

Adding a rail: call `runRailAdapterConformance(name, factory)` from `@intafaced/svc-pay/rails` with a factory returning `adapter`, `reset`, `primeAuthorization`, `signWebhook`, `signRaw`, `failNext` and `payoutDestination`.

## USD → USDT conversion (sandbox)

Live mode refuses to boot; with no testnet key, quote and execute refuse and never invent a fill. `PAY_CONVERSION_MODE` defaults to off. Orphan holds: `founderAdmin.conversion.holds.sweep` (also every 5 minutes, one replica under a session try-lock); run it after any resolve and after a crash. Late fills: a timer runs `sweepLateFills` each minute (or `founderAdmin.conversion.lateFill.sweep`), at most 8 rows per tick; the venue search window is `placing_at` minus 1 minute to plus 10 minutes; checks back off 1, 5, 15, 60 minutes; after 7 days a row is final and a later fill is not auto-detected. A found fill writes `pay.conversion_late_fill`, blocks quotes and executes (`pay.conversion_late_fill_halt`), and books nothing. Acknowledging it takes two founders (`lateFill.propose`, then `confirm` with the hash by another founder); booking takes two founders (`lateFill.book.propose` and `.confirm`, which refetches the venue and posts `fxConversionLateFill` only if the evidence still matches). Confirming the book also lifts the quote halt. A cleared conversion halt does not lift the late-fill block.

## Kill-switch and halts

`module.pay` in the admin console beats every other flag (`packages/config/src/flags.ts`); off, nothing here serves. A halt stops one operation (intake, conversion, payout, settlement) for everyone, one merchant, one user's withdrawal, or one rail. Auto-trip stays off until `PAY_HALT_AUTOTRIP_FAILURES` or `PAY_HALT_AUTOTRIP_RAIL_FAILURES` is a positive integer; there is no default. Adapter throws count per occurrence, so N retries of one stuck payout can trip the merchant: fail-closed and intended.

## Running it

```bash
pnpm --filter @intafaced/svc-pay db:migrate      # apply, --down to reverse
pnpm --filter @intafaced/svc-pay test            # needs Postgres on :5433; skips cleanly without it
pnpm gate svc-pay
```

Tests run against real Postgres (`postgres://svc_pay:svc_pay@localhost:5433/intafaced`) with `MemoryLedger`. The two Postgres suites bring the schema up under a shared advisory lock and own disjoint tables; both re-asserting the same CHECK constraints at once deadlocks.

### Configuration worth knowing

Owner data with no default; blank refuses by name (or refuses boot when malformed): `PAY_KYB_APPLICATION_DUE_DAYS` (1 to 365), `PAY_DESTINATION_HOLD_SECONDS` (`pay.destination_hold_unset`, J-merchant-02 #5), `PAY_PRODUCT_IMAGE_MAX_BYTES` (1 to 700000), `PAY_CHECKOUT_LOGO_MAX_BYTES` (1 to 200000), `PAY_SETTLEMENT_ASSETS` (ledger asset ids, e.g. `USDT,EUR`). Also blank-refuses: `PAY_KYB_DOC_KEY` (32 bytes hex), `PAY_KYB_MALWARE_SCANNER` (`local-test-eicar` only in `dev`/`test`; no real scanner connected), `PAY_SCREENING_SCREENER` (blank refuses every custodial send `pay.guard_screening_unavailable`; `opensanctions` needs `OPENSANCTIONS_API_KEY`, read once at boot, never logged, else boot refuses; `local-test` only in `dev`/`test`; a withdrawal stays unavailable until svc-identity publishes the person's verified name).

Payout destinations (J-merchant-02 #5): `merchant.payoutDestinations.add` saves one unverified; `merchant.setPayoutDestination` verifies it with a step-up into a hold (`activates_at`, fails closed); reads promote a row whose hold passed. `cancelHold` (owner only, interactive, never an API key) returns a held destination to unverified; repeat is a no-op, an active one refuses `pay.payout_destination_not_held`.

## Founder merchant controls and admitted payout recovery

`accountControls.*` and legacy `merchantState.set` need the original signed founder principal, live identity entitlement and an active interactive MFA session; service contexts, non-founders, API keys, subaccount credentials and supplied actor fields never give founder authority. Either founder acts alone. Closed merchants cannot be restored; a restricted pending merchant restores to pending. A payout freezes its settlement, key, user, net amount, asset, rail and destination in an immutable record before funds are held; recovery loads that record, never a mutable destination. An old hold without one is `pay.payout_admission_missing` and needs an attributed recovery decision.

Identity decisions: production boot always installs the identity decision client; a missing identity URL or pay-owner admission key refuses fresh operations (`pay.identity_admission_unavailable`). `IDENTITY_PAY_ADMISSION_SECRET` must match pay's `IDENTITY_ADMISSION_SECRET` and be distinct from the generic read/service and trade keys. A merchant restriction or PayFac permission revoke drains and cancels pending marked intents before committing; a failed drain refuses it. There is no service reparenting path; any future ancestry writer must adopt this guard and drain protocol.

Operation:

1. Apply `0018_pay_founder_controls_admission.sql` before boot. Preserve an encrypted verified backup before reversing populated storage.
2. Configure identity's real URL, matching edge-principal secret and general service credential.
3. Investigate unresolved prepared/requested records through restricted service operations. Never delete them or release a hold because a request timed out; resolve the original identity decision and use the recorded original payout.
4. Set the operator-history retention/export policy and prove backup restore before live launch. Corrections are new attributed actions.

## Service keys

The ledger client and the internal doors (due-subscription run, subscription cycle journal, capture reconcile, merchant team email claim, owner pay scopes, pay step-up grant, merchant watch metrics) use the service key when `S2S_AUTH_MODE` and the signing settings (`S2S_SIGNING_KID`, `S2S_SIGNING_KEY`; inbound `S2S_KEYRING`) are set: `dual` also accepts the shared secret, `keypair` the key only. Unset, the shared secret works as before. A key-signed call that fails is refused and never retried against the shared secret. Other outgoing calls still use the shared secret. Setup and rotation: `crates/svc-ledger/CALLER-BINDING.md`.

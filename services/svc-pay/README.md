# svc-pay

The payments core (§6.1): merchants, the payment lifecycle, settlement into the ledger, and the `RailAdapter` interface every external rail sits behind.

No balances (the ledger holds them), no choosing between rails, no processor named. Captured money sits in `pay:clearing:<merchantId>`: ours to hold, the merchant's to receive, not yet theirs to spend; a new adapter must pass `runRailAdapterConformance` (`src/rails/conformance.ts`) before merge.

- `payment_events` is the append-only history (trigger); `payments.status` is a projection. There is deliberately no `captured_amount` column. Order events by `seq`, not `ts`.
- Idempotency keys are business keys, never random: `payment.refund:<paymentId>:<refundId>` needs a caller-supplied `refundId`; `settlement:<merchantId>:<window>:<assetId>` includes the asset or a second asset strands its takings in clearing.
- Order: inbound rail first, ledger second; outbound ledger first, rail second, and a rail refusal reverses the posting in the same call. A refund id already in flight is refused, not re-sent.
- Stranded funds: a deposit claimed but not booked is the user's at the rail (re-run the same `(rail, railRef)`); a withdrawal held but rail never asked is immobilised (re-run on the same `clientRef`); rail sent but settle not posted leaves the platform short, and re-run posts the settle once without re-asking the rail.
- Webhook verification is constant-time over raw body plus timestamp: check length before `timingSafeEqual`, reject non-hex, stale timestamps are replays, never throw.
- Outgoing merchant webhooks: a claim (`claimed_at`) fences each attempt's outcome. A claim that ends with no outcome is counted by the next (`lost_claims`); it costs no try, but more lost in a row than the tries allowed sets the delivery dead with `webhook_attempt_lost`. A resend refuses and a recovery skips a delivery while it is claimed.
- `module.pay` in the admin console beats every other flag. Halt auto-trip stays off until `PAY_HALT_AUTOTRIP_FAILURES` or `PAY_HALT_AUTOTRIP_RAIL_FAILURES` is a positive integer; adapter throws count per occurrence, fail-closed and intended.

## API

Internal tRPC (`src/router.ts`). Money is a decimal string both ways; a JSON number is rejected, even in a signed webhook.

- Reads of a merchant's own account also accept `pay:onboard`; second approval stays the owner's alone.
- `merchant.statement.list`: 92 days and 2000 candidate ledger keys are safety bounds, not retention or quota; beyond the scan leases `pay.statement_busy`. TODO: svc-ledger should page entries by account.
- `pay.submerchant_out_of_scope` and `pay.submerchant_permission_denied` are FORBIDDEN and differ on purpose; the conflict codes are CONFLICT; `pay.rail_not_live` is SERVICE_UNAVAILABLE, never a 500.
- `sandboxFunds.fund`: where sandbox TEST balances are kept is the owner's decision; until made every call refuses `pay.sandbox_funds_unset`.
- `deposit.credit` needs `admin:treasury` (interactive-only). Only rails on `PAY_OPERATOR_CREDIT_RAILS` (blank refuses; owner may set `card-sandbox`). No jurisdiction or tier check on the payee: money that reached a rail must be bookable.
- `withdrawal.create` needs `trade:withdraw` (interactive-only, step-up token), gated as `{ module: 'ledger' }`, not `pay`, because gating a withdrawal above the admitting tier is a one-way door. It lives here, not in svc-trade, so bot API keys never reach `trade:withdraw`. `clientRef` is required. A send needs `networkId`, an accepted `quoteRef`, a custody signer and a saved, approved, cooled address from svc-bank. No live signer exists. `PAY_TEST_*` chain knobs refuse to boot unless `APP_ENV` is exactly `dev` or `test`.
- The outbound travel rule gate (`assertMayBroadcast`, W-withdraw-16) is not wired: deferred by the owner (owner decision 2026-10-27: no compliance work before launch).
- The fee rides `withdrawHold`/`withdrawSettle`/`withdrawReverse` from the stored row, never a re-read quote; the rail is asked for the amount alone. The 24-hour limit counts amount plus fee.
- `PAY_MIN_CONFIRMATIONS`, `PAY_WITHDRAW_ADVANCE_INTERVAL_MS`, `PAY_WITHDRAW_ADVANCE_BATCH_LIMIT` are owner-set; blank turns the worker off with a named blocker. A depth the chain cannot say leaves the hold, never reversed.
- `RailAdapter.payout` takes a merchant-shaped `SettlementInstruction`; adapters use `settlementId` only as the idempotency key. Generalising it is a reviewed contract change.
- Owner-set policy, changed through `founderAdmin.*`, append-only, blank refuses by name, never a guessed default: withdrawal limits (D-148, W-withdraw-05; off unless `PAY_WITHDRAWAL_LIMITS=required`; setting or raising needs a second founder; `PAY_WITHDRAWAL_LIMITS_BY_TIER` is retired and stops boot); screening release (W-compliance-notices-02; second person, `PAY_SCREENING_RELEASE_TTL_SECONDS`); custody policy (W-custody-ops-*, founder-only, second founder where noted; guard on by default); withdrawal quotes, network rules and approval policy (W-withdraw-02/-04/-11/-13); travel rule (W-compliance-notices-04/-05: the owner decides every figure and list; production deposits wait with `travel_rule_unset`; `PAY_TRAVEL_RULE_MESSAGE_KEY` unset means nothing stored).
- Internal settlement (W-withdraw-14) without `BANK_URL` refuses `pay.internal_settlement_unwired`. Cancel (W-withdraw-07): a `held` row whose send was journalled stays held until the original outcome is known; returned funds are recredited only by a second founder.
- `POST /internal/closure-check` answers svc-identity only; a failed read is 503, never an empty list. `merchantControl.topUp.options` always refuses `pay.topup_unconfigured`.
- Config with no default, blank refuses by name: `PAY_KYB_APPLICATION_DUE_DAYS`, `PAY_DESTINATION_HOLD_SECONDS` (J-merchant-02 #5), `PAY_PRODUCT_IMAGE_MAX_BYTES`, `PAY_CHECKOUT_LOGO_MAX_BYTES`, `PAY_SETTLEMENT_ASSETS`, `PAY_KYB_DOC_KEY`, `PAY_WEBHOOK_SECRET_KEY` (encrypts webhook signing secrets; blank also sends no event), `PAY_KYB_MALWARE_SCANNER` (no real scanner connected), `PAY_SCREENING_SCREENER` (blank refuses every custodial send).
- Provider terms (PH-merchant-01, `founderAdmin.providerTerms.*`, `src/provider-terms/`): each payment provider's fee schedule (per settlement asset: minor-unit decimals, percent, fixed), rounding rule and reserve terms (`none`, or a rolling percent held for N days on the gross or net). The owner records them; every part may stay blank and refuses by name only where it is used (`pay.provider_terms_unset`, `pay.provider_fee_schedule_unset`, `pay.provider_fee_asset_unset`, `pay.provider_rounding_unset`, `pay.provider_reserve_terms_unset`), never at start-up. One founder per edit, versioned, append-only history. Contract terms only: nothing here posts.

### Which rails are real

`card-sandbox` is `sandbox` permanently with an invented payout reference; `bank-payout` is `absent` (sponsor bank is a commercial socket); `crypto-native` is live only when the chain port is configured. Never believe a `sent` without checking `mode`: a sandbox withdrawal debits the real ledger balance and writes a fabricated `rail_ref`. Boot refuses `staging`/`prod` with a sandbox rail unless `PAY_ALLOW_SANDBOX_RAILS=true`, and a live chain without `PostgresBroadcastStore` (two replicas on the in-memory journal can double-send). With `LEDGER_CUSTODY_LAYER` unset or `off` the chain is watch-only.

The owner must still obtain for production money: a production or public-testnet RPC, a real hot-wallet signer and deposit-address provider, and card acquiring (`socket.psp-partners`).

### PayFac sub-merchant trees (§6.1)

`merchants.settling_party` accepts `'self'` only (settling out of our account is acquiring, on the owner's list). The acting node comes from the token; delegation flows down and only what you hold. Money and merchant procedures call `assertMerchantAreaAccess`. `PERMISSION_AREAS` in `src/submerchants.ts` is eleven; there is no "14 permission areas" list. The tree decides who may ask, never where money sits. So no payout destination write takes a tree grant: set, add and change need the owner or a team admin, and the default, removal and cancelling a hold the owner alone; each needs an interactive session and refuses an API key. Seeing a merchant's destinations (a read role, a tree grant) never lets you change them.

### Founder merchant controls and payout recovery

`accountControls.*` and `merchantState.set` need the original signed founder principal, live identity entitlement and an interactive MFA session; either founder acts alone. A payout freezes its details in an immutable record before funds are held; an old hold without one is `pay.payout_admission_missing` and needs an attributed recovery decision. `IDENTITY_PAY_ADMISSION_SECRET` must match `IDENTITY_ADMISSION_SECRET` and be distinct from the generic keys. Never delete prepared/requested records or release a hold because a request timed out. The identity grant is the final checkpoint: a suspension that lands before it cancels the attempt (nothing held or sent), the attempt closes and the settlement stays `posted` and payable once the merchant is restored; one that lands after it does not stop the payout. `PAY_PAYOUT_RAIL_WAIT_MS` (owner-set, blank waits as long as the rail takes) bounds the wait on the rail: past it the payout refuses `pay.rail_outcome_unknown`, the hold and the dispatched key stay, and the payout reconciler asks the rail. Set the operator-history retention policy and prove backup restore before live launch.

## USD → USDT conversion (sandbox)

Live mode refuses to boot; `PAY_CONVERSION_MODE` defaults to off. A found late fill books nothing, halts quotes and executes, and needs two founders to acknowledge and two to book; a cleared conversion halt does not lift the late-fill block. After 7 days a row is final and a later fill is not auto-detected. Run `founderAdmin.conversion.holds.sweep` after any resolve and after a crash.

## Events

Owns stream `INTAFACED_PAY`; publishes `intafaced.pay.deposit_credit.posted`, resent every 60 s if the bus was down. Consumes nothing. New subjects land in the `packages/events` catalog first.

## Ledger

The `withdraw*` recipes serve merchant payouts and user withdrawals. `sum(merchantClearing(m))` is what svc-pay owes merchant `m`. Custody sweeps (`founderAdmin.custody.sweeps.*`) move coins on chain only; they never post to the ledger or change a customer balance.

## Service keys

With `S2S_AUTH_MODE` and signing set, a failed key-signed call is never retried on the shared secret. Setup: `crates/svc-ledger/CALLER-BINDING.md`.

Tests need Postgres on :5433 with `MemoryLedger`; the two Postgres suites own disjoint tables because re-asserting the same CHECK constraints at once deadlocks.

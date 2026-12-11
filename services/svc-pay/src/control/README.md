# W1 merchant control room (svc-pay)

Tiers, caps, layered pricing, reserves and payout maker-checker, behind `PAY_MERCHANT_CONTROLS`. Guards live in `guards.ts`, registered by `seams/slots/w1-control.ts`. All numbers in tests are TEST VALUES.

Intake caps count captured volume (in `afterPaymentCaptureBooked`, after the ledger post), not created payments: public checkout lets anyone create one. Approver is `payout.approve` on the merchant team (owner, admin, finance).

## A capture is never refused by a cap

A capture is classified fresh even when the payer's money has already moved (rolled-back ledger post, a `captured` webhook, a chain-watcher event); refusing would strand money in `authorized`. So it is always counted and, over a cap, flagged: `pay.control_audit` row `kind = 'payment.captured_over_cap'`, `scope_id` the merchant, `after.paymentId`, `after.exceeded` (`per_payment`, `daily_intake`, `monthly_intake`, `config_missing`). Ops should watch that kind. Create-time is the only gate, so a cap can be overshot by payments created before it filled.

## Locks

Capture counters are taken last in the capture transaction (merchant row, payment row, rail, ledger, counters) with a 2 s lock timeout; a timeout is `pay.guard_unavailable` and the retry finishes the capture. Payout and withdrawal admissions take the treasury advisory lock first, then the counters (`seams/lock-order.db.test.ts`).

## Settlement credit

Settlement credits `merchantProceeds(merchantId)`, not `userAvailable(merchant.userId)`; the payout trio debits that pot and `beforePayoutAdmit` is its cap, beneficiary and maker-checker hook. Personal `withdrawal.create` is held to those caps only while the owner still has a pre-cutover settlement of that asset (ledger transaction `settlement:<merchant>:<window>:<asset>` debits `userAvailable`). Windows settled before the proceeds account existed stay on the personal balance. Card spend, bank transfer, trading, P2P, stake, earn, sub-account moves and pay-by-handle still debit `userAvailable` and do not name `pay:proceeds:`. A global payout halt refuses every personal withdrawal, including a recovery that would call the rail.

## Boot rule

`PAY_MERCHANT_CONTROLS` has no default. Unset, blank or `off` refuses boot (`pay.merchant_controls_unset`, `pay.merchant_controls_off_refused`) unless `APP_ENV` is exactly `dev` or `test` (an unset `APP_ENV` is a real deployment). `required` is the value for every real deployment and a release gate. Any other value fails boot everywhere; the guard registry applies the same rule.

## Pre-enable checklist (before setting `PAY_MERCHANT_CONTROLS=required`)

1. Counters and old keys: `SELECT count(*) FROM pay.control_cap_events WHERE event_key LIKE 'payment.create:%'` must be 0. Earlier builds counted intake at create; if any rows exist, reset the intake counters (`pay.control_cap_usage` rows of kind `daily_intake` and `monthly_intake`, and their events) so captured volume starts clean.
2. Configuration: every merchant owner with settlements needs a tier with caps (`per_payment`, `daily_intake`, `monthly_intake`, `daily_payout`, `beneficiaries_per_day`), approval and founder thresholds for each asset they settled, and a pricing rule. Unconfigured means refused (`pay.tier_unassigned`, `pay.caps_unconfigured`, `pay.approval_threshold_unconfigured`, `pay.pricing_unconfigured`), including their user-money withdrawals.
3. Team: at least one active `finance` or `admin` member besides the owner, or no payout at or above the threshold can be approved (the owner cannot approve their own request).
4. Withdrawals at or above the approval threshold are refused outright (no approval object exists for a withdrawal).
5. Refunds do not reduce captured volume: a refunded payment still counts against the day and month caps and the pricing band. Decide whether that is intended.
6. Ops: watch `pay.control_audit` for `payment.captured_over_cap` (`founderAdmin.control.audit.list`).
7. Approval lists return a masked destination and the rail. `founderAdmin.approvals.destination` is the one founder-only read of the exact address, and each read appends `payout.destination_read` on `pay.control_audit`.
8. Boot: with `required`, `APP_ENV` and the variable are both set on the host; an unset or `off` value on a non-dev host is refused at start, not at the first payout.
9. Prove it on the stack you are enabling: request a payout at or above the approval threshold with no approval and expect `pay.approval_required` with no row in `pay.payout_admissions`; after a different team member approves, expect one `payout.approval_consumed` audit row and the payout admitted once.

# W1 merchant control room (svc-pay)

Tiers, caps, layered pricing, reserves and payout maker-checker, behind `PAY_MERCHANT_CONTROLS`. Intake caps count captured volume, not created payments. Approver is `payout.approve` on the merchant team.

- A capture is never refused by a cap, even when the payer's money already moved; it is counted and, over a cap, flagged as `pay.control_audit` kind `payment.captured_over_cap`. Ops should watch that kind. Refusing would strand the payer's money in `authorized`; only create refuses, on used headroom, so payments created before a cap filled can overshoot it.
- Settlement credits `merchantProceeds(merchantId)`, not `userAvailable`. Personal `withdrawal.create` is held to those caps only while the owner has a pre-cutover settlement of that asset. A global payout halt refuses every personal withdrawal.
- `PAY_MERCHANT_CONTROLS` has no default. Unset, blank or `off` refuses boot unless `APP_ENV` is exactly `dev` or `test`; `required` is the value for every real deployment.

## Pre-enable checklist (before `PAY_MERCHANT_CONTROLS=required`)

1. `SELECT count(*) FROM pay.control_cap_events WHERE event_key LIKE 'payment.create:%'` must be 0; otherwise reset the `daily_intake` and `monthly_intake` counters and their events.
2. Every merchant owner with settlements needs a tier with caps, approval and founder thresholds per settled asset, and a pricing rule; unconfigured is refused, including their user-money withdrawals.
3. At least one active `finance` or `admin` member besides the owner, or no payout at or above the threshold can be approved.
4. Withdrawals at or above the approval threshold are refused outright.
5. Refunds do not reduce captured volume; decide whether that is intended.
6. `founderAdmin.approvals.destination` is the one founder-only read of the exact address and is audited as `payout.destination_read`.
7. Prove it on the target stack: a payout at or above the threshold with no approval gives `pay.approval_required` and no `pay.payout_admissions` row; after another member approves, one `payout.approval_consumed` row and one admission.

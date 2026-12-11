// Fee rebate coupon accrual readiness for J-campaigns-09 #5.

/**
 * Summarizes a fee rebate coupon's accrual and owed-redemption readiness as `vouchers.mine` reports it.
 *
 * `FeeRebateService.accrue()` commits each new accrual (`fee_rebate_accruals`, `reward_intents` in `qualified`, and
 * `vouchers.state = 'used'` once the face is exhausted) before `PayoutSaga.attempt()` moves the intent to `posting`,
 * posts `campaignBudgetFund` + `rewardOwe` to `svc-ledger`, and records it `owed` with its `owe_tx_id`. Because
 * `vouchers.mine` counts `qualified` and `posting` intents in `used`, `remaining` hits `'0'` (and `feeRebate.accruals`
 * includes the new fill) while the redemption reward is still `qualified` or `posting`.
 *
 * Polling this summary waits until every accrued redemption has settled to `owed` with its ledger transaction id, both
 * before restarting `svc-campaigns` after the first sell and before asserting the exhausted coupon after the second.
 */
export function rebateAccrualProgress(coupon) {
  const accruals = coupon.feeRebate.accruals.length;
  const redemptions = coupon.redemptions.length;
  const pending = coupon.redemptions
    .filter((r) => r.reward.state !== 'owed' || !r.reward.owed?.txId)
    .map((r) => `${r.reward.rewardKey}:${r.reward.state}`);
  return {
    remaining: coupon.remaining,
    accruals,
    redemptionsMatched: redemptions === accruals && accruals > 0,
    pending,
  };
}

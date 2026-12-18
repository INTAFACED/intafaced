// Coupon readiness for J-campaigns-09: a claim that has answered (#1, #5), and a fee rebate's accruals (#5).

const CLAIM_PATH = '/api/campaigns/trpc/vouchers.claim';

/**
 * Presses "Claim this voucher" and returns once svc-campaigns has answered the claim, so a read of `vouchers.mine` after it
 * finds the coupon. A refused claim throws with the service's answer.
 */
export async function claimVoucher(page, form) {
  const [answer] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === CLAIM_PATH && r.request().method() === 'POST', { timeout: 30_000 }),
    form.getByRole('button', { name: 'Claim this voucher', exact: true }).click(),
  ]);
  if (!answer.ok()) throw new Error(`vouchers.claim refused (${answer.status()}): ${(await answer.text()).slice(0, 300)}`);
}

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

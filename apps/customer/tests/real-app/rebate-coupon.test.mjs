import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rebateAccrualProgress } from './rebate-coupon.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const JOURNEY = readFileSync(join(HERE, 'J-campaigns-09.pw.mjs'), 'utf8');

const VOUCHER_ID = 'vch_9cc51e51-032f-4f7e-9587-5e31911b5339';
const ACCOUNT_ID = 'd4cb1b46-c5a6-41a6-8c95-328109bd579e';
const rewardKey = (seq) => `voucher:${VOUCHER_ID}:${ACCOUNT_ID}:${seq}`;

function couponOf({ remaining, accruals, redemptions }) {
  return {
    id: VOUCHER_ID,
    state: remaining === '0' ? 'used' : accruals.length > 0 ? 'partially_used' : 'claimed',
    remaining,
    feeRebate: { rebateBps: 5000, delaySeconds: 7200, accruals },
    redemptions,
  };
}

const redemption = (sequence, state, txId = state === 'owed' ? `tx-${sequence}` : null) => ({
  sequence,
  reward: {
    rewardKey: rewardKey(sequence),
    state,
    owed: txId ? { txId, at: '2026-12-02T08:00:00.000Z' } : null,
    payout: null,
  },
});

describe('rebateAccrualProgress (J-campaigns-09 #5, flaky #12510)', () => {
  it('stays pending on run 46834290894 attempt 1’s snapshot: remaining is 0 while redemption #2 is still posting', () => {
    const snapshot = couponOf({
      remaining: '0',
      accruals: [{ sequence: 1 }, { sequence: 2 }],
      redemptions: [redemption(1, 'owed'), redemption(2, 'posting')],
    });
    expect(rebateAccrualProgress(snapshot)).toEqual({
      remaining: '0',
      accruals: 2,
      redemptionsMatched: true,
      pending: [`${rewardKey(2)}:posting`],
    });
  });

  it('stays pending right after FeeRebateService.accrue() commits qualified before PayoutSaga.attempt() begins', () => {
    const snapshot = couponOf({
      remaining: '0',
      accruals: [{ sequence: 1 }, { sequence: 2 }],
      redemptions: [redemption(1, 'owed'), redemption(2, 'qualified')],
    });
    expect(rebateAccrualProgress(snapshot).pending).toEqual([`${rewardKey(2)}:qualified`]);
  });

  it('stays pending after the first sell while redemption #1 is posting, before svc-campaigns restarts', () => {
    const snapshot = couponOf({
      remaining: '0.0005',
      accruals: [{ sequence: 1 }],
      redemptions: [redemption(1, 'posting')],
    });
    expect(rebateAccrualProgress(snapshot)).toEqual({
      remaining: '0.0005',
      accruals: 1,
      redemptionsMatched: true,
      pending: [`${rewardKey(1)}:posting`],
    });
  });

  it('stays pending when owed has no ledger txId, or when accruals and redemptions do not match', () => {
    const noTx = couponOf({
      remaining: '0',
      accruals: [{ sequence: 1 }],
      redemptions: [redemption(1, 'owed', null)],
    });
    expect(rebateAccrualProgress(noTx).pending).toEqual([`${rewardKey(1)}:owed`]);

    const unmatched = couponOf({
      remaining: '0.002',
      accruals: [],
      redemptions: [],
    });
    expect(rebateAccrualProgress(unmatched).redemptionsMatched).toBe(false);

    const short = couponOf({
      remaining: '0',
      accruals: [{ sequence: 1 }, { sequence: 2 }],
      redemptions: [redemption(1, 'owed')],
    });
    expect(rebateAccrualProgress(short).redemptionsMatched).toBe(false);
  });

  it('clears once every accrued redemption is owed with its ledger txId', () => {
    const settled = couponOf({
      remaining: '0',
      accruals: [{ sequence: 1 }, { sequence: 2 }],
      redemptions: [redemption(1, 'owed'), redemption(2, 'owed')],
    });
    expect(rebateAccrualProgress(settled)).toEqual({
      remaining: '0',
      accruals: 2,
      redemptionsMatched: true,
      pending: [],
    });
  });

  it('J-campaigns-09 #5 polls rebateAccrualProgress instead of remaining or accruals.length alone', () => {
    const code = JOURNEY.replace(/\/\/.*$/gm, '');
    expect(code).toContain('rebateAccrualProgress(');
    expect(code).not.toMatch(/\.poll\([\s\S]{0,120}rebateCoupon\([^)]*\)\)\.remaining\b/);
    expect(code).not.toMatch(/\.poll\([\s\S]{0,120}rebateCoupon\([^)]*\)\)\.feeRebate\.accruals\.length\b/);
  });
});

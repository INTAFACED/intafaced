/**
 * DIRECTION:33 listing gate — empty fund → no real-money futures list.
 * Does not invent a capitalisation target; any positive balance passes.
 */
import { describe, expect, it } from 'vitest';
import { MemoryLedger, insuranceFund, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { checkInsuranceFundedForListing } from './insurance-listing-gate.js';

const USER = '11111111-1111-4111-8111-111111111111';

async function ledgerWithInsurance(amount: string) {
  const ledger = new MemoryLedger();
  if (amount === '0') return ledger;
  const seed = amt(amount);
  await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: seed, rail: 'test', railRef: `d-${amount}` }));
  await ledger.post(
    recipes.feeCharge({
      chargeId: `fee-${amount}`,
      userId: USER,
      module: 'trade',
      mode: 'asset',
      assetId: 'USDT',
      amount: seed,
    }),
  );
  await ledger.post(recipes.futuresInsuranceTopup({ topupId: `top-${amount}`, assetId: 'USDT', amount: seed }));
  expect((await ledger.balance(insuranceFund('USDT'))).amount).toBe(seed);
  return ledger;
}

describe('checkInsuranceFundedForListing', () => {
  it('passes when the fund holds any positive balance — no invented target size', async () => {
    const ledger = await ledgerWithInsurance('0.000000000000000001');
    const check = await checkInsuranceFundedForListing({
      kind: 'futures',
      status: 'active',
      paper: false,
      quoteAsset: 'USDT',
      balance: (ref) => ledger.balance(ref),
    });
    expect(check.ok).toBe(true);
    if (!check.ok) throw new Error('expected ok');
    expect(check.available).toBe(1n);
  });
});

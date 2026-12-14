import { beforeEach, describe, expect, it } from 'vitest';
import { rewardsEngine } from '../accounts.js';
import { movesCustomerBalance } from '../custody-layer.js';
import { MemoryLedger } from '../memory-ledger.js';
import { formatAmount, parseAmount as amt } from '../money.js';
import { InsufficientFundsError, InvalidEntryError } from '../types.js';
import { recipes } from './index.js';
import type { OwnFundsPlace } from './own-funds.js';
import { BUILDER_FEE_POT } from './builder-fee.js';
import { rewardOwedAccount, type RewardCeiling, type RewardOweInput } from './reward-owed.js';

const VENUE = 'test-venue';
const USER = '11111111-1111-4111-8111-1111111111f0';
const CAMPAIGN = 'test-cashback';
const WALLET: OwnFundsPlace = { kind: 'treasury-wallet', walletId: 'base:ops' };
const BUILDER: OwnFundsPlace = { kind: 'venue-builder-account', venueId: VENUE };
const CUSTOMER_WALLET = '0x00000000000000000000000000000000000000c1';
const TEST_CEILING: RewardCeiling = { perCampaign: amt('50'), total: amt('80') };

let ledger: MemoryLedger;
beforeEach(() => {
  ledger = new MemoryLedger();
});
const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);

let seq = 0;
async function ourMoneyAtTheWallet(amount: string) {
  const n = ++seq;
  await ledger.post(
    recipes.builderFeeEarn({
      venueId: VENUE,
      venueAccount: '0xowner',
      fillId: `f${n}`,
      assetId: 'USDC',
      amount: amt(amount),
      userId: USER,
    }),
  );
  await ledger.post(recipes.builderFeeReceive({ venueId: VENUE, claimId: `c${n}`, assetId: 'USDC', amount: amt(amount) }));
  await ledger.post(recipes.ownFundsMove({ from: BUILDER, to: WALLET, assetId: 'USDC', amount: amt(amount), reference: `0xsweep${n}` }));
}

async function fundBudget(amount: string, campaignId = CAMPAIGN) {
  const n = ++seq;
  await ledger.post(recipes.sweepFeesToRewards({ windowId: `w${n}`, sourceModule: BUILDER_FEE_POT, assetId: 'USDC', amount: amt(amount) }));
  await ledger.post(recipes.campaignBudgetFund({ campaignId, decisionId: `approval-${n}`, assetId: 'USDC', amount: amt(amount) }));
}

const owe = (over: Partial<RewardOweInput> = {}) =>
  recipes.rewardOwe({
    campaignId: CAMPAIGN,
    rewardId: `campaign:${CAMPAIGN}:${USER}:first-trade`,
    userId: USER,
    kind: 'cashback',
    assetId: 'USDC',
    amount: amt('10'),
    ceiling: TEST_CEILING,
    owedSoFar: { campaign: 0n, total: 0n },
    ...over,
  });

const pay = (amount: string, chainTx: string, rewardId = `campaign:${CAMPAIGN}:${USER}:first-trade`, from: OwnFundsPlace = WALLET) =>
  recipes.rewardPayOut({ rewardId, from, toWallet: CUSTOMER_WALLET, chainTx, assetId: 'USDC', amount: amt(amount) });

describe('Reclaim: a reward we owe and have not paid, cancelled by a risk decision (J-campaigns-18 #4)', () => {
  const rewardId = `campaign:${CAMPAIGN}:${USER}:first-trade`;
  const reclaim = (amount: string, over: Partial<Parameters<typeof recipes.rewardReclaim>[0]> = {}) =>
    recipes.rewardReclaim({ campaignId: CAMPAIGN, rewardId, caseId: 'risk-1', assetId: 'USDC', amount: amt(amount), ...over });

  it('moves what is still owed back to the rewards engine once, under campaigns:reclaim:', async () => {
    await ourMoneyAtTheWallet('10');
    await fundBudget('10');
    await ledger.post(owe());
    const engineBefore = await bal(rewardsEngine('USDC'));
    const first = await ledger.post(reclaim('10'));
    expect(reclaim('10').idempotencyKey).toBe(`campaigns:reclaim:${rewardId}`);
    const again = await ledger.post(reclaim('10'));
    expect(again.id).toBe(first.id);
    expect(await bal(rewardOwedAccount(rewardId))).toBe('0');
    expect(formatAmount(amt(await bal(rewardsEngine('USDC'))) - amt(engineBefore))).toBe('10');
    expect(movesCustomerBalance(reclaim('10').entries)).toBe(false);
  });

  it('never reclaims more than is still owed: the owed pot cannot go below zero', async () => {
    await ourMoneyAtTheWallet('10');
    await fundBudget('10');
    await ledger.post(owe());
    await expect(ledger.post(reclaim('11'))).rejects.toThrow(InsufficientFundsError);
    expect(await bal(rewardOwedAccount(rewardId))).toBe('10');
  });

  it('a reward paid to the wallet leaves nothing owed, so a reclaim after it is refused and nothing moves', async () => {
    await ourMoneyAtTheWallet('10');
    await fundBudget('10');
    await ledger.post(owe());
    await ledger.post(pay('10', '0xpaid'));
    await expect(ledger.post(reclaim('10'))).rejects.toThrow(InsufficientFundsError);
    expect(await bal(rewardOwedAccount(rewardId))).toBe('0');
  });

  it('refuses bad inputs before anything is built', () => {
    expect(() => reclaim('0')).toThrow(InvalidEntryError);
    expect(() => reclaim('1', { assetId: 'USDT' })).toThrow(InvalidEntryError);
    expect(() => reclaim('1', { caseId: 'a:b' })).toThrow(InvalidEntryError);
    expect(() => reclaim('1', { rewardId: `campaign:other:${USER}:x` })).toThrow(/own campaign/);
  });

  it('reclaims, once, a reward whose owe key is the full 200 characters', async () => {
    const campaignId = '22222222-2222-4222-8222-222222222222';
    const authorizationId = '33333333-3333-4333-8333-333333333333';
    const longId = `campaign:${campaignId}:task-${campaignId}-${USER}-earn-card-spend-cashback-${authorizationId}`;
    const otherId = `${longId.slice(0, -1)}4`;
    await ourMoneyAtTheWallet('10');
    await fundBudget('10', campaignId);
    const posted = await ledger.post(owe({ campaignId, rewardId: longId }));
    expect(posted.idempotencyKey).toHaveLength(200);
    const engineBefore = await bal(rewardsEngine('USDC'));

    const long = (rewardId = longId) => reclaim('10', { campaignId, rewardId });
    const key = long().idempotencyKey;
    expect(key.length).toBeLessThanOrEqual(200);
    expect(long().idempotencyKey).toBe(key);
    expect(long(otherId).idempotencyKey).not.toBe(key);
    const first = await ledger.post(long());
    expect((await ledger.post(long())).id).toBe(first.id);
    expect(await bal(rewardOwedAccount(longId))).toBe('0');
    expect(formatAmount(amt(await bal(rewardsEngine('USDC'))) - amt(engineBefore))).toBe('10');
  });
});

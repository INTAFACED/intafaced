import { describe, expect, it } from 'vitest';
import { bridgeBoundary, burnAccount, houseFees, loanReserve, railBoundary, rewardsEngine, userAvailable } from '../index.js';
import { RECIPE_REQUIRED_CODE, assertKnownRecipePost, recipeCandidates, recipeGateSamples } from './recipe-gate.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('recipe-gate', () => {
  it('keeps each sample name among the candidates for that sample', () => {
    for (const sample of recipeGateSamples()) {
      expect(recipeCandidates(sample.post), sample.name).toContain(sample.name);
    }
  });

  it('refuses assembled entries that are not a known recipe', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'evil',
        reason: 'second.book',
        entries: [
          { account: userAvailable(USER, 'USDT'), direction: 'credit' },
          { account: userAvailable(USER2, 'USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        code: RECIPE_REQUIRED_CODE,
      }),
    );
  });

  it('refuses a stolen deposit.credited reason with user-to-user legs', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'ledger',
        reason: 'deposit.credited',
        entries: [
          { account: userAvailable(USER, 'USDT'), direction: 'credit' },
          { account: userAvailable(USER2, 'USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: RECIPE_REQUIRED_CODE }));
  });

  it('refuses a reward paid into a customer balance, whatever its reason', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'token',
        reason: 'bank.card.cashback',
        entries: [
          { account: rewardsEngine('USDT'), direction: 'credit' },
          { account: userAvailable(USER, 'USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: RECIPE_REQUIRED_CODE }));
  });

  it('does not treat a house-fees credit as feeCharge', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'evil',
        reason: 'steal',
        entries: [
          { account: houseFees('trade', 'USDT'), direction: 'credit' },
          { account: userAvailable(USER, 'USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: RECIPE_REQUIRED_CODE }));
  });

  it('refuses a flex-reason post that debits treasury and credits an arbitrary account', () => {
    const treasury = railBoundary('card-sandbox', 'USDT');
    const arbitrary = { ...userAvailable(USER2, 'USDT'), purpose: 'not-a-recipe' };
    const raids: ReadonlyArray<{ module: string; reason: string; legs: number }> = [
      { module: 'trade', reason: 'trade.fill', legs: 4 },
      { module: 'pay', reason: 'pay.settled', legs: 2 },
      { module: 'bank', reason: 'loan.repaid', legs: 2 },
      { module: 'token', reason: 'token.emission', legs: 2 },
      { module: 'market', reason: 'market.purchase', legs: 2 },
      { module: 'trade', reason: 'trade.fill.mm_maker', legs: 4 },
      { module: 'p2p', reason: 'p2p.escrow.release', legs: 2 },
      { module: 'trade', reason: 'futures.loss.realized', legs: 2 },
      { module: 'pay', reason: 'pay.chargeback.opened', legs: 2 },
      { module: 'pay', reason: 'pay.chargeback.won', legs: 2 },
      { module: 'bank', reason: 'bank.transfer.manual', legs: 2 },
      { module: 'bank', reason: 'bank.transfer.scheduled', legs: 2 },
      { module: 'bank', reason: 'bank.business.approval.held', legs: 2 },
      { module: 'bank', reason: 'bank.business.approval.released', legs: 2 },
      { module: 'bank', reason: 'bank.business.approval.settled', legs: 2 },
      { module: 'bank', reason: 'bank.business.payroll.settled', legs: 2 },
      { module: 'bank', reason: 'bank.earn.interest', legs: 2 },
      { module: 'bank', reason: 'bank.earn.pool.funded', legs: 2 },
      { module: 'bank', reason: 'loan.reserve.funded', legs: 2 },
      { module: 'bank', reason: 'loan.liquidated', legs: 4 },
      { module: 'token', reason: 'token.burn', legs: 2 },
      { module: 'token', reason: 'token.emission', legs: 3 },
    ];
    for (const raid of raids) {
      const entries = Array.from({ length: raid.legs }, (_, index) =>
        index % 2 === 0 ? { account: treasury, direction: 'debit' as const } : { account: arbitrary, direction: 'credit' as const },
      );
      let threw = false;
      try {
        assertKnownRecipePost({ module: raid.module, reason: raid.reason, entries });
      } catch (err) {
        threw = true;
        expect(err).toMatchObject({ code: RECIPE_REQUIRED_CODE });
      }
      if (!threw) {
        expect.fail(`${raid.module}/${raid.reason} accepted a treasury debit and an arbitrary credit`);
      }
    }
  });

  it('refuses token.emission that credits a rail or bridge boundary instead of the mint', () => {
    for (const creditAccount of [railBoundary('card-sandbox', 'USDT'), bridgeBoundary('eth', 'USDT')]) {
      expect(() =>
        assertKnownRecipePost({
          module: 'token',
          reason: 'token.emission',
          entries: [
            { account: creditAccount, direction: 'credit' },
            { account: userAvailable(USER, 'USDT'), direction: 'debit' },
          ],
        }),
      ).toThrow(expect.objectContaining({ name: 'LedgerError', code: RECIPE_REQUIRED_CODE }));
    }
  });

  it('refuses pay.settled that credits loanReserve instead of merchant clearing', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'pay',
        reason: 'pay.settled',
        entries: [
          { account: loanReserve('USDT'), direction: 'credit' },
          { account: userAvailable(USER, 'USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ name: 'LedgerError', code: RECIPE_REQUIRED_CODE }));
  });

  it('refuses a house pot that is not the recipe account', () => {
    expect(() =>
      assertKnownRecipePost({
        module: 'bank',
        reason: 'loan.bad_debt.covered',
        entries: [
          { account: burnAccount('USDT'), direction: 'credit' },
          { account: loanReserve('USDT'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ name: 'LedgerError', code: RECIPE_REQUIRED_CODE }));

    expect(() =>
      assertKnownRecipePost({
        module: 'token',
        reason: 'token.burn',
        entries: [
          { account: rewardsEngine('IFC'), direction: 'credit' },
          { account: houseFees('trade', 'IFC'), direction: 'debit' },
        ],
      }),
    ).toThrow(expect.objectContaining({ name: 'LedgerError', code: RECIPE_REQUIRED_CODE }));
  });
});

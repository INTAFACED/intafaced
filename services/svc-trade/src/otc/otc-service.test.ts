import { OtcDeskService } from '../controls/test-admission.js';
import { tradeLedgerOver } from '../ledger-client.js';
import { describe, expect, it } from 'vitest';
import { MemoryLedger, formatAmount, marketMaker, parseAmount, recipes, userAvailable } from '@intafaced/ledger-client';

import { FixedOtcStake } from './stake-source.js';
import { UNPUBLISHED_OTC_DESK_LAW, type OtcDeskLaw } from './desk-law.js';
import { OtcError } from './errors.js';
import { createObservedOtcMidSource } from './mid-source.js';

const USER = '00000000-0000-4000-8000-000000000001';
const principal = { userId: USER, tier: 'basic' } as import('@intafaced/auth').Principal;

const published: OtcDeskLaw = {
  published: true,
  spreadBps: 50,
  minStake: parseAmount('500'),
  counterparty: 'platform',
  quoteTtlMs: 60_000,
  maxMidAgeSeconds: 60,
  minNotional: { USDT: 0n },
  assets: ['BTC'],
  minTier: 'basic',
};

function freshMids(now: () => Date) {
  return createObservedOtcMidSource('BTC/USDT:200', now);
}

describe('OtcDeskService', () => {
  it('deskStatus refuse-closed when law blank', () => {
    const svc = new OtcDeskService(tradeLedgerOver(new MemoryLedger()), new FixedOtcStake(parseAmount('0')), {
      makerDirectory: { published: true, makers: [{ id: 'house', name: 'House desk', route: 'platform' }], selectCap: 1 },
      law: UNPUBLISHED_OTC_DESK_LAW,
    });
    const s = svc.deskStatus();
    expect(s.published).toBe(false);
    expect(s.residual).toContain('not available yet');
    expect(s.makerRouting.socket).toBe('socket.otc-maker-routing');
    expect(s.makerRouting.published).toBe(false);
  });

  it('a stranger accept matches a missing quote', async () => {
    let now = new Date('2026-08-07T12:00:00.000Z');
    const svc = new OtcDeskService(tradeLedgerOver(new MemoryLedger()), new FixedOtcStake(parseAmount('1000')), {
      makerDirectory: { published: true, makers: [{ id: 'house', name: 'House desk', route: 'platform' }], selectCap: 1 },
      law: published,
      midSource: freshMids(() => now),
      now: () => now,
    });
    const quote = await svc.quote(principal, { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });
    const stranger = { userId: '00000000-0000-4000-8000-000000000002', tier: 'basic' } as import('@intafaced/auth').Principal;
    const missing = await svc.accept(stranger, { quoteId: '00000000-0000-4000-8000-000000000099' }).then(
      () => null,
      (err: unknown) => err,
    );
    const foreign = await svc.accept(stranger, { quoteId: quote.quoteId }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(missing).toBeInstanceOf(OtcError);
    expect(foreign).toBeInstanceOf(OtcError);
    expect((foreign as OtcError).code).toBe((missing as OtcError).code);
    expect((foreign as OtcError).message).toBe((missing as OtcError).message);
  });

  // Catches: a settle that posts after its window, posts twice, or moves another amount than the person accepted.
  it('settles the accepted amounts once, and after its window refuses and moves nothing', async () => {
    let now = new Date('2026-08-07T12:00:00.000Z');
    const ledger = new MemoryLedger();
    await ledger.post(recipes.deposit({ userId: USER, assetId: 'USDT', amount: parseAmount('1000'), rail: 'test', railRef: 'otc-settle' }));
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: parseAmount('10'), seedId: 'otc-settle' }));
    const svc = new OtcDeskService(tradeLedgerOver(ledger), new FixedOtcStake(parseAmount('1000')), {
      makerDirectory: { published: true, makers: [{ id: 'house', name: 'House desk', route: 'platform' }], selectCap: 1 },
      law: { ...published, settleWindowMs: 120_000 },
      midSource: freshMids(() => now),
      now: () => now,
    });
    const accepted = async () => {
      const { quoteId } = await svc.quote(principal, { side: 'buy', baseAsset: 'BTC', quoteAsset: 'USDT', qty: '1', makerIds: ['house'] });
      await svc.accept(principal, { quoteId });
      return quoteId;
    };
    const balances = async () =>
      Promise.all(
        [userAvailable(USER, 'BTC'), userAvailable(USER, 'USDT'), marketMaker('BTC'), marketMaker('USDT')].map(async (account) =>
          formatAmount((await ledger.balance(account)).amount),
        ),
      );

    const soon = await accepted();
    const late = await accepted();
    now = new Date(now.getTime() + 120_000);
    const first = await svc.settle(principal, { quoteId: soon });
    expect(await balances()).toEqual(['1', '799', '9', '201']);
    expect((await svc.settle(principal, { quoteId: soon })).fillId).toBe(first.fillId);
    expect(await balances()).toEqual(['1', '799', '9', '201']);

    now = new Date(now.getTime() + 1);
    await expect(svc.settle(principal, { quoteId: late })).rejects.toMatchObject({ code: 'trade.rfq_window_passed' });
    expect(await balances()).toEqual(['1', '799', '9', '201']);
  });
});

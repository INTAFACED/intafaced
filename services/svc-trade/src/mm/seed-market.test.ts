import { describe, expect, it } from 'vitest';
import { tradeLedgerOver } from '../ledger-client.js';
import {
  formatAmount,
  marketMaker,
  marketMakerOrderHoldAccount,
  MemoryLedger,
  parseAmount as amt,
  recipes,
} from '@intafaced/ledger-client';
import type { EngineCancelResult, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import { cancelSeedMarket, MM_MATCHING_ACCOUNT_ID, seedMarket, type SeedOrders, type SeedTradableMarket } from './seed-market.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from '../spot/testing.js';

async function fundMm(ledger: MemoryLedger, asset: string, amount: string, seedId: string) {
  await ledger.post(recipes.marketMakerSeedFund({ assetId: asset, amount: amt(amount), seedId }));
}

const ACTIVE_SPOT: SeedTradableMarket = {
  symbol: 'BTC/USDT',
  assetClass: 'crypto',
  kind: 'spot',
  status: 'active',
};

const ACTIVE_FUTURES: SeedTradableMarket = {
  symbol: 'BTC/USDT-PERP',
  assetClass: 'crypto',
  kind: 'futures',
  status: 'active',
};

const nothing = async () => undefined;
const SEED_ORDERS: SeedOrders = { record: nothing, held: nothing, refused: nothing, cancelled: nothing };

const readySeedDeps = (market: SeedTradableMarket, marketId = 'btc-usdt') => ({
  marketLifecycle: READY_MARKET_LIFECYCLE,
  lifecycleMarket: readyMarket(marketId, { kind: market.kind }),
  now: READY_MARKET_NOW,
  orders: SEED_ORDERS,
});

class SeedStubMatching implements Pick<MatchingClient, 'submit' | 'cancel'> {
  readonly submitted: Array<{ marketId: string; request: EngineSubmitRequest }> = [];
  readonly cancelled: Array<{ marketId: string; orderId: string }> = [];
  readonly live = new Set<string>();
  private seq = 0;
  private readonly scripts: Array<(req: EngineSubmitRequest) => EngineSubmitResult> = [];
  cancelThrows = false;

  script(fn: (req: EngineSubmitRequest) => EngineSubmitResult): this {
    this.scripts.push(fn);
    return this;
  }

  async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submitted.push({ marketId, request });
    const scripted = this.scripts.shift();
    if (scripted) return scripted(request);
    const sequence = ++this.seq;
    this.live.add(request.orderId);
    return {
      accepted: true,
      sequence,
      fills: [],
      resting: {
        kind: 'book',
        orderId: request.orderId,
        accountId: request.accountId,
        side: request.side,
        price: request.price ?? '0',
        remaining: request.qty,
        sequence,
      },
      rejected: null,
      cancellations: [],
      triggered: [],
    };
  }

  async cancel(marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancelled.push({ marketId, orderId });
    if (this.cancelThrows) throw new Error('matching down');
    if (!this.live.has(orderId)) {
      return { cancelled: false, orderId, sequence: null, cancellation: null };
    }
    this.live.delete(orderId);
    const sequence = ++this.seq;
    return {
      cancelled: true,
      orderId,
      sequence,
      cancellation: {
        orderId,
        accountId: MM_MATCHING_ACCOUNT_ID,
        remainingQty: '1',
        sequence,
        reason: 'requested',
      },
    };
  }
}

describe('seedMarket', () => {
  it('refuses futures when futuresEnabled is omitted and the published flag is off', async () => {
    const previous = process.env.TRADE_FUTURES_ENABLED;
    process.env.TRADE_FUTURES_ENABLED = 'false';
    try {
      const ledger = tradeLedgerOver(new MemoryLedger());
      const matching = new SeedStubMatching();
      const result = await seedMarket(
        {
          marketId: 'btc-usdt-perp',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          midPrice: '100',
          halfSpreadBps: 100,
          stepBps: 0,
          levels: 1,
          qtyPerLevel: '1',
          runId: 'run-fut-default',
        },
        { ledger, matching, market: ACTIVE_FUTURES, orders: SEED_ORDERS },
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('trade.futures_disabled');
      expect(matching.submitted).toHaveLength(0);
    } finally {
      if (previous === undefined) delete process.env.TRADE_FUTURES_ENABLED;
      else process.env.TRADE_FUTURES_ENABLED = previous;
    }
  });
});

describe('cancelSeedMarket', () => {
  it('not-live cancel leaves a positive hold in place (levels already off the book)', async () => {
    const ledger = tradeLedgerOver(new MemoryLedger());
    await fundMm(ledger, 'USDT', '1000', 'fund-nl');
    await fundMm(ledger, 'BTC', '10', 'fund-nl-b');
    const matching = new SeedStubMatching();

    const seeded = await seedMarket(
      {
        marketId: 'btc-usdt',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        midPrice: '100',
        halfSpreadBps: 100,
        stepBps: 0,
        levels: 1,
        qtyPerLevel: '1',
        runId: 'run-nl',
      },
      { ledger, matching, market: ACTIVE_SPOT, ...readySeedDeps(ACTIVE_SPOT) },
    );
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;
    matching.live.clear();

    const cancelled = await cancelSeedMarket(
      {
        marketId: 'btc-usdt',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        levels: 1,
        runId: 'run-nl',
      },
      { ledger, matching, orders: SEED_ORDERS },
    );

    expect(cancelled.ok).toBe(true);
    expect(cancelled.placements.every((p) => p.engineCancelled === false)).toBe(true);
    expect(cancelled.placements.every((p) => p.status === 'not_live_hold_kept')).toBe(true);
    expect(formatAmount((await ledger.balance(marketMaker('USDT'))).amount)).toBe('901');
    expect(formatAmount((await ledger.balance(marketMaker('BTC'))).amount)).toBe('9');
    for (const placement of seeded.placements) {
      const hold = await ledger.balance(marketMakerOrderHoldAccount(placement.holdAsset, placement.orderId));
      expect(formatAmount(hold.amount)).not.toBe('0');
    }
    expect(ledger.journal().some((tx) => tx.reason === 'order.hold.mm.released')).toBe(false);
  });

  it('does not release a positive hold when matching answers cancelled false', async () => {
    const ledger = tradeLedgerOver(new MemoryLedger());
    await fundMm(ledger, 'USDT', '1000', 'fund-filled');
    await fundMm(ledger, 'BTC', '10', 'fund-filled-b');
    const matching = new SeedStubMatching();

    const seeded = await seedMarket(
      {
        marketId: 'btc-usdt',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        midPrice: '100',
        halfSpreadBps: 100,
        stepBps: 0,
        levels: 1,
        qtyPerLevel: '1',
        runId: 'run-filled',
      },
      { ledger, matching, market: ACTIVE_SPOT, ...readySeedDeps(ACTIVE_SPOT) },
    );
    expect(seeded.ok).toBe(true);
    if (!seeded.ok) return;

    const holds = await Promise.all(
      seeded.placements.map(async (placement) => ({
        orderId: placement.orderId,
        asset: placement.holdAsset,
        amount: formatAmount((await ledger.balance(marketMakerOrderHoldAccount(placement.holdAsset, placement.orderId))).amount),
      })),
    );
    expect(holds.every((hold) => hold.amount !== '0')).toBe(true);

    const answeredNotCancelled: Pick<MatchingClient, 'cancel'> = {
      async cancel(_marketId, orderId) {
        return { cancelled: false, orderId, sequence: null, cancellation: null };
      },
    };

    const cancelled = await cancelSeedMarket(
      {
        marketId: 'btc-usdt',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        levels: 1,
        runId: 'run-filled',
      },
      { ledger, matching: answeredNotCancelled, orders: SEED_ORDERS },
    );

    expect(cancelled.ok).toBe(true);
    if (!cancelled.ok) return;
    expect(cancelled.placements).toHaveLength(2);
    expect(cancelled.placements.every((p) => p.engineCancelled === false)).toBe(true);
    expect(cancelled.placements.every((p) => p.status === 'not_live_hold_kept')).toBe(true);
    expect(formatAmount((await ledger.balance(marketMaker('USDT'))).amount)).toBe('901');
    expect(formatAmount((await ledger.balance(marketMaker('BTC'))).amount)).toBe('9');
    for (const hold of holds) {
      expect(formatAmount((await ledger.balance(marketMakerOrderHoldAccount(hold.asset, hold.orderId))).amount)).toBe(hold.amount);
    }
    expect(ledger.journal().some((tx) => tx.reason === 'order.hold.mm.released')).toBe(false);
  });
});

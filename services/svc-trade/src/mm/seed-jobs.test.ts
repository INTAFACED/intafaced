import { afterEach, describe, expect, it, vi } from 'vitest';
import { tradeLedgerOver } from '../ledger-client.js';
import { formatAmount, marketMaker, MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import type { EngineCancelResult, EngineDepth, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import { startMmSeedJobs, type MmSeedJobsDeps } from './seed-jobs.js';
import { AcceptedMmMid } from './accepted-mid.js';
import { MM_MATCHING_ACCOUNT_ID, type SeedOrders, type SeedTradableMarket } from './seed-market.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from '../spot/testing.js';

afterEach(() => {
  vi.useRealTimers();
});

async function within(done: Promise<void>, ms: number, why: () => string): Promise<void> {
  let settled = false;
  const watched = done.finally(() => {
    settled = true;
  });
  for (let elapsed = 0; elapsed < ms && !settled; elapsed += 5) await vi.advanceTimersByTimeAsync(5);
  if (!settled) throw new Error(why());
  await watched;
}

const marketForActive = (): SeedTradableMarket => readyMarket('btc-usdt');

const nothing = async () => undefined;
const SEED_ORDERS: SeedOrders = { record: nothing, held: nothing, refused: nothing, cancelled: nothing };

const startReadyMmSeedJobs = (deps: Omit<MmSeedJobsDeps, 'marketLifecycle' | 'now' | 'orders'>) =>
  startMmSeedJobs({ ...deps, orders: SEED_ORDERS, marketLifecycle: READY_MARKET_LIFECYCLE, now: READY_MARKET_NOW });

class JobStubMatching implements Pick<MatchingClient, 'submit' | 'depth' | 'cancel'> {
  readonly submitted: Array<{ marketId: string; request: EngineSubmitRequest }> = [];
  readonly cancelled: string[] = [];
  readonly live = new Set<string>();
  depthReply: EngineDepth = { bids: [], asks: [], sequence: 0 };
  private seq = 0;
  trackDepthFromLive = false;

  async depth(_marketId: string, _limit?: number): Promise<EngineDepth> {
    if (this.trackDepthFromLive) {
      if (this.live.size === 0) return { bids: [], asks: [], sequence: this.seq };
      return { bids: [['99', '1']], asks: [['101', '1']], sequence: this.seq };
    }
    return this.depthReply;
  }

  async submit(marketId: string, request: EngineSubmitRequest): Promise<EngineSubmitResult> {
    this.submitted.push({ marketId, request });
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

  async cancel(_marketId: string, orderId: string): Promise<EngineCancelResult> {
    this.cancelled.push(orderId);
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

describe('startMmSeedJobs', () => {
  it('cancel+reseed when book empty after levels cleared — new runId, holds redrawn', async () => {
    const matching = new JobStubMatching();
    matching.trackDepthFromLive = true;
    const ledger = tradeLedgerOver(new MemoryLedger());
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'USDT', amount: amt('10000'), seedId: 'rs1' }));
    await ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: amt('100'), seedId: 'rs2' }));

    let seedCount = 0;
    let cancelCount = 0;
    const runIds: string[] = [];

    vi.useFakeTimers();
    await within(
      new Promise<void>((resolve, reject) => {
        const h = startReadyMmSeedJobs({
          ledger,
          matching,
          midSource: () => AcceptedMmMid.configured('100'),
          marketFor: marketForActive,
          config: {
            enabled: true,
            intervalMs: 25,
            halfSpreadBps: 100,
            stepBps: 0,
            levels: 1,
            qtyPerLevel: '1',
            targets: [{ marketId: 'btc-usdt', baseAsset: 'BTC', quoteAsset: 'USDT' }],
          },
          runIdFor: (marketId) => {
            const id = `ops-seed:${marketId}:g${runIds.length + 1}`;
            runIds.push(id);
            return id;
          },
          onCancelResult: () => {
            cancelCount += 1;
          },
          onResult: async (_id, result) => {
            try {
              if ('skipped' in result) {
                return;
              }
              if (!('ok' in result) || !result.ok) {
                h.stop();
                reject(new Error(`unexpected seed fail: ${'reason' in result ? result.reason : '?'}`));
                return;
              }
              seedCount += 1;
              if (seedCount === 1) {
                expect(matching.submitted).toHaveLength(2);
                expect(matching.live.size).toBe(2);
                matching.live.clear();
                return;
              }
              if (seedCount === 2) {
                expect(cancelCount).toBeGreaterThanOrEqual(1);
                expect(runIds[0]).not.toBe(runIds[1]);
                expect(matching.submitted.length).toBe(4);
                expect(matching.cancelled.length).toBe(2);
                expect(formatAmount((await ledger.balance(marketMaker('USDT'))).amount)).toBe('9802');
                expect(formatAmount((await ledger.balance(marketMaker('BTC'))).amount)).toBe('98');
                h.stop();
                resolve();
              }
            } catch (e) {
              h.stop();
              reject(e);
            }
          },
        });
      }),
      3_000,
      () => `reseed timeout seedCount=${seedCount} cancelCount=${cancelCount}`,
    );
  });
});

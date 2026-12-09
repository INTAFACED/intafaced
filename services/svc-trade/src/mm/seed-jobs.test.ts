import { afterEach, describe, expect, it, vi } from 'vitest';
import { tradeLedgerOver } from '../ledger-client.js';
import { formatAmount, marketMaker, MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import type { EngineCancelResult, EngineDepth, EngineSubmitRequest, EngineSubmitResult, MatchingClient } from '../spot/matching-client.js';
import { startMmSeedJobs, type MmSeedJobsDeps } from './seed-jobs.js';
import { AcceptedMmMid } from './accepted-mid.js';
import { MM_MATCHING_ACCOUNT_ID, type SeedTradableMarket } from './seed-market.js';
import { READY_MARKET_LIFECYCLE, READY_MARKET_NOW, readyMarket } from '../spot/testing.js';

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Runs the job's fake clock forward until `done` settles, at most `ms`; fails with `why()` if it never does.
 * The jobs tick on `setInterval`, so the clock is the test's, not the wall's.
 */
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

const startReadyMmSeedJobs = (deps: Omit<MmSeedJobsDeps, 'marketLifecycle' | 'now'>) =>
  startMmSeedJobs({ ...deps, marketLifecycle: READY_MARKET_LIFECYCLE, now: READY_MARKET_NOW });

class JobStubMatching implements Pick<MatchingClient, 'submit' | 'depth' | 'cancel'> {
  readonly submitted: Array<{ marketId: string; request: EngineSubmitRequest }> = [];
  readonly cancelled: string[] = [];
  readonly live = new Set<string>();
  depthReply: EngineDepth = { bids: [], asks: [], sequence: 0 };
  private seq = 0;
  /** When true, depth follows live set (empty when no live orders). */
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
                // book_not_empty between first seed and clear is fine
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
                // Book empty and the orders are gone, so cancel answers cancelled false.
                // Those holds stay for the fill; the next run draws again.
                matching.live.clear();
                return;
              }
              if (seedCount === 2) {
                expect(cancelCount).toBeGreaterThanOrEqual(1);
                expect(runIds[0]).not.toBe(runIds[1]);
                // second seed used new order ids (4 submits total)
                expect(matching.submitted.length).toBe(4);
                expect(matching.cancelled.length).toBe(2);
                // first holds were not returned; second seed drew another 99 USDT and 1 BTC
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

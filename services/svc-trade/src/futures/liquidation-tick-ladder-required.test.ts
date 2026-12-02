/**
 * Unit card — liquidation without published ladder refuses (no silent flatten)
 *
 * 1. Promise: omitted deps.ladder does not run planLiquidation full close.
 * 2. Break: `if (deps.ladder) { runLadderRung; continue }` then planLiquidation.
 * 3. Done bar: omitted ladder → skipped_d3_unset / trade.ladder_unset, zero posts,
 *    closer idle. The legacy planner is never called, with or without a ladder.
 * 4. Class N
 * 5. Paths: futures/liquidation-tick.ts
 * 6. RED: underwater position without ladder posts a full close
 */
import { describe, expect, it, vi } from 'vitest';
import { parseAmount as amt, type AccountRef, type Amount, type Balance, type PostRequest } from '@intafaced/ledger-client';
import { memoryLiquidationAttemptStore, runLiquidationTick, type LiquidationPositionRow } from './liquidation-tick.js';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { deepFullCloseLadder } from './ladder-policy.test-harness.js';
import type { LiquidationLadderDeps } from './liquidation-tick.js';
import * as planner from './liquidation-planner.js';
import { tradeLedgerOver } from '../trade-ledger.js';

// The legacy planner, its real code still running, with every call recorded.
vi.mock('./liquidation-planner.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./liquidation-planner.js')>();
  return { ...real, planLiquidation: vi.fn(real.planLiquidation), summarizeLiquidation: vi.fn(real.summarizeLiquidation) };
});

const USER = '11111111-1111-4111-8111-111111111111';

function underwaterLong(): LiquidationPositionRow {
  return {
    positionId: 'pos-1',
    userId: USER,
    side: 'long',
    size: amt('1'),
    entryPrice: amt('100'),
    margin: amt('10'),
    marginAsset: 'USDT',
    marketId: 'm1',
    symbol: 'BTC/USDT-PERP',
  };
}

describe('liquidation tick without published ladder refuses', () => {
  it('omitted ladder skips an underwater position — no post, no close', async () => {
    const posts: PostRequest[] = [];
    const closed: string[] = [];
    const result = await runLiquidationTick({
      marks: {
        async markPrice() {
          return '80';
        },
        async quote({ marketId, symbol, at }) {
          return { marketId, symbol, price: amt('80'), asOf: at, quality: 'mid' };
        },
      },
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated(id) {
          closed.push(id);
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver({
        async post(req: PostRequest) {
          posts.push(req);
          return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
        },
        async balance(ref: AccountRef): Promise<Balance> {
          return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount: 0n as Amount };
        },
      }),
    });
    expect(result.liquidated).toBe(0);
    expect(result.partial).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_d3_unset');
    expect(result.items[0]!.reason).toBe('trade.ladder_unset');
    expect(result.items[0]!.summary).toMatch(/will not flatten/);
    expect(posts).toHaveLength(0);
    expect(closed).toHaveLength(0);
  });
});

describe('the tick never falls through to the legacy planner, ladder or none', () => {
  it('planLiquidation and summarizeLiquidation are never called: no ladder, a ladder with no policy, or a published one', async () => {
    const ladders: Array<[string, LiquidationLadderDeps | undefined]> = [
      ['no ladder', undefined],
      ['ladder without policy', deepFullCloseLadder({ policy: undefined })],
      ['published ladder', deepFullCloseLadder()],
    ];
    for (const [name, ladder] of ladders) {
      vi.mocked(planner.planLiquidation).mockClear();
      vi.mocked(planner.summarizeLiquidation).mockClear();
      const posts: PostRequest[] = [];
      const result = await runLiquidationTick({
        marks: {
          async markPrice() {
            return '80';
          },
          async quote({ marketId, symbol, at }) {
            return { marketId, symbol, price: amt('80'), asOf: at, quality: 'mid' };
          },
        },
        positions: {
          async listOpen() {
            return [underwaterLong()];
          },
        },
        closer: { async markLiquidated() {} },
        attempts: memoryLiquidationAttemptStore(),
        acceptedMarks: memoryAcceptedMarkStore(),
        ledger: tradeLedgerOver({
          async post(req: PostRequest) {
            posts.push(req);
            return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
          },
          async balance(ref: AccountRef): Promise<Balance> {
            return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount: 0n as Amount };
          },
        }),
        ...(ladder ? { ladder } : {}),
      });
      expect(result.items, name).toHaveLength(1);
      expect(planner.planLiquidation, name).not.toHaveBeenCalled();
      expect(planner.summarizeLiquidation, name).not.toHaveBeenCalled();
      if (!ladder?.policy) {
        expect(result.items[0]!.outcome, name).toBe('skipped_d3_unset');
        expect(posts, name).toEqual([]);
      }
    }
  });
});

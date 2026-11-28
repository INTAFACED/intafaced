/**
 * Unit card — liquidation without published ladder refuses (no silent flatten)
 *
 * 1. Promise: omitted deps.ladder does not run planLiquidation full close.
 * 2. Break: `if (deps.ladder) { runLadderRung; continue }` then planLiquidation.
 * 3. Done bar: omitted ladder → skipped_d3_unset / trade.ladder_unset, zero posts,
 *    closer idle. Source has no planLiquidation call.
 * 4. Class N
 * 5. Paths: futures/liquidation-tick.ts
 * 6. RED: underwater position without ladder posts a full close
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseAmount as amt, type AccountRef, type Amount, type Balance, type PostRequest } from '@intafaced/ledger-client';
import { memoryLiquidationAttemptStore, runLiquidationTick, type LiquidationPositionRow } from './liquidation-tick.js';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Every call the tick makes to the old full-close planner. It must make none, on any path. */
const planner = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('./liquidation-planner.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./liquidation-planner.js')>();
  return {
    ...actual,
    planLiquidation: (...args: Parameters<typeof actual.planLiquidation>) => {
      planner.calls.push('planLiquidation');
      return actual.planLiquidation(...args);
    },
    summarizeLiquidation: (...args: Parameters<typeof actual.summarizeLiquidation>) => {
      planner.calls.push('summarizeLiquidation');
      return actual.summarizeLiquidation(...args);
    },
  };
});

const POLICY: FuturesLadderPolicy = {
  tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 }],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};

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
      ledger: {
        async post(req: PostRequest) {
          posts.push(req);
          return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
        },
        async balance(ref: AccountRef): Promise<Balance> {
          return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount: 0n as Amount };
        },
      },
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

describe('liquidation tick never falls through to the full-close planner', () => {
  it('no ladder, a ladder with no policy, and a published ladder: planLiquidation and summarizeLiquidation never run', async () => {
    planner.calls.length = 0;
    const posts: PostRequest[] = [];
    const run = (ladder: Parameters<typeof runLiquidationTick>[0]['ladder']) =>
      runLiquidationTick({
        marks: {
          async markPrice() {
            return '80';
          },
          async quote({ marketId, symbol, at }) {
            return { marketId, symbol, price: amt('80'), asOf: at, quality: 'mid' };
          },
        },
        // Bankrupt (margin 10), under maintenance (25) and margin call (25.5) at mark 80.
        positions: {
          listOpen: async () => [
            underwaterLong(),
            { ...underwaterLong(), positionId: 'pos-2', margin: amt('25') },
            { ...underwaterLong(), positionId: 'pos-3', margin: amt('25.5') },
          ],
        },
        closer: { async markLiquidated() {} },
        attempts: memoryLiquidationAttemptStore(),
        acceptedMarks: memoryAcceptedMarkStore(),
        ledger: {
          async post(req: PostRequest) {
            posts.push(req);
            return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
          },
          async balance(ref: AccountRef): Promise<Balance> {
            return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount: amt('1000000') };
          },
        },
        ...(ladder ? { ladder } : {}),
      });
    const depth = { depthNotional: async () => amt('1000000') };
    const reducer = { reduce: async () => undefined } as never;
    const none = await run(undefined);
    expect(none.items.map((i) => i.reason)).toEqual(['trade.ladder_unset', 'trade.ladder_unset', 'trade.ladder_unset']);
    const noPolicy = await run({ depth, reducer });
    expect(noPolicy.items.map((i) => i.outcome)).toEqual(['skipped_d3_unset', 'skipped_d3_unset', 'skipped_d3_unset']);
    const published = await run({ depth, reducer, policy: POLICY });
    // The published ladder acts on them (so the planner was not reached because the ladder answered, not because nothing ran).
    expect(published.items.map((i) => i.outcome)).not.toContain('skipped_d3_unset');
    expect(posts.length).toBeGreaterThan(0);
    expect(planner.calls).toEqual([]);
  });
});

// Kept source pins: what these read is wired where no test can call it yet, or on paths a behaviour test does not drive.
// Each pin stays until a behaviour test holds the same property on every path.
describe('kept source pins', () => {
  it('liquidation-tick.ts does not fall through to planLiquidation (kept source pin)', () => {
    const src = readFileSync(join(HERE, 'liquidation-tick.ts'), 'utf8');
    expect(src).not.toMatch(/planLiquidation\(/);
    expect(src).not.toMatch(/summarizeLiquidation/);
    expect(src).toMatch(/trade\.ladder_unset/);
    expect(src).toMatch(/if \(!deps\.ladder\)/);
  });
});

/**
 * Unit card — liquidation tick never starts a D3 grace clock
 * 1. Promise: on a margin-call rung the tick asks the seize-from-grace seal with graceExpiresAt: null only
 * 2. Break: the tick invents graceExpiresAt from now + a duration, or takes a grace duration from its deps
 * 3. Done bar: a real margin-call tick, delivered or not, hands the seal null and seizes nothing
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/liquidation-tick.ts
 */

import { parseAmount, type LedgerClient, type PostRequest } from '@intafaced/ledger-client';
import { describe, expect, it, vi } from 'vitest';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import {
  memoryLiquidationAttemptStore,
  runLiquidationTick,
  type LiquidationPositionRow,
  type QuotedMarkSource,
} from './liquidation-tick.js';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';

const seal = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('./maintenance-ladder.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./maintenance-ladder.js')>();
  return {
    ...original,
    mayLiquidateFromExpiredMarginCallGrace: (input: Parameters<typeof original.mayLiquidateFromExpiredMarginCallGrace>[0]) => {
      seal.calls.push(input);
      return original.mayLiquidateFromExpiredMarginCallGrace(input);
    },
  };
});

const AT = new Date('2026-08-12T12:00:00.000Z');
const amt = (s: string) => parseAmount(s);
const POLICY: FuturesLadderPolicy = {
  tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 }],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 2_500,
};
const ROW: LiquidationPositionRow = {
  positionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: '11111111-1111-4111-8111-111111111111',
  side: 'long',
  size: amt('10'),
  entryPrice: amt('100'),
  margin: amt('100'),
  marginAsset: 'USDT',
  marketId: 'm1',
  symbol: 'BTC/USDT-PERP',
};
const MARKS: QuotedMarkSource = {
  async markPrice() {
    return '95';
  },
  async quote({ marketId, symbol }) {
    return { marketId, symbol, price: amt('95'), asOf: AT, quality: 'mid' };
  },
};

async function marginCallTick(delivered: boolean) {
  seal.calls.length = 0;
  const posts: PostRequest[] = [];
  const closed: string[] = [];
  const ledger: Pick<LedgerClient, 'post' | 'balance'> = {
    async post(req) {
      posts.push(req);
      return { id: 'tx' } as never;
    },
    async balance() {
      return { account: {} as never, accountId: 'x', amount: 1_000_000n * 10n ** 18n };
    },
  };
  const result = await runLiquidationTick({
    marks: MARKS,
    positions: {
      async listOpen() {
        return [ROW];
      },
    },
    closer: {
      async markLiquidated(id) {
        closed.push(id);
      },
    },
    attempts: memoryLiquidationAttemptStore(),
    acceptedMarks: memoryAcceptedMarkStore(),
    ledger,
    now: () => AT,
    notifyMarginCall: {
      async notifyMarginCall() {
        return { delivered };
      },
    },
    ladder: {
      depth: {
        async depthNotional() {
          return amt('1000000');
        },
      },
      reducer: {
        async reduce() {
          throw new Error('must not reduce on margin-call');
        },
      },
      policy: POLICY,
    },
  });
  return { result, posts, closed };
}

describe('liquidation tick does not invent a grace clock', () => {
  it('passes graceExpiresAt: null into the C15 seize seal', async () => {
    for (const delivered of [true, false]) {
      const { result, posts, closed } = await marginCallTick(delivered);
      expect(result.items[0]!.outcome).toBe('margin_call');
      expect(seal.calls).toEqual([{ delivered, graceExpiresAt: null, now: AT }]);
      expect(posts).toEqual([]);
      expect(closed).toEqual([]);
    }
  });

  it('does not name a grace duration', async () => {
    const deps = {} as Parameters<typeof runLiquidationTick>[0];
    // @ts-expect-error the tick's deps have no grace duration slot.
    void deps.graceDurationMs;
    // @ts-expect-error nor a grace clock.
    void deps.graceMs;
    // A delivered call on a later tick still hands the seal no clock: no grace started earlier.
    const { result } = await marginCallTick(true);
    expect(result.items[0]).not.toHaveProperty('graceExpiresAt');
    expect(seal.calls.every((c) => (c as { graceExpiresAt: unknown }).graceExpiresAt === null)).toBe(true);
  });
});

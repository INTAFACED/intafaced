/**
 * Unit card — liquidation tick never starts a D3 grace clock
 * 1. Promise: seize-from-grace is asked with graceExpiresAt: null only
 * 2. Break: tick invents graceExpiresAt from now+duration or a named ms default
 * 3. Done bar: every call the tick makes to the C15 seal carries graceExpiresAt null; no grace duration is accepted;
 *    a delivered call days old still seizes nothing
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/liquidation-tick.ts
 * 6. RED: graceExpiresAt: new Date(at.getTime() + …)
 * 7. Collision: none — liquidation-tick.test.ts drives the margin-call rung; this records what it asks the seal
 */
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { parseAmount as amt, type MemoryLedgerBook, type PostRequest } from '@intafaced/ledger-client';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';
import type { LiquidationPositionRow, QuotedMarkSource } from './liquidation-tick.js';
import { tradeLedgerOver } from '../trade-ledger.js';

const seal = vi.hoisted(() => ({ asked: [] as Array<{ delivered: boolean; graceExpiresAt: Date | null; now: Date }> }));

vi.mock('./maintenance-ladder.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./maintenance-ladder.js')>();
  return {
    ...real,
    mayLiquidateFromExpiredMarginCallGrace: (input: { delivered: boolean; graceExpiresAt: Date | null; now: Date }) => {
      seal.asked.push({ ...input });
      return real.mayLiquidateFromExpiredMarginCallGrace(input);
    },
  };
});

const { memoryLiquidationAttemptStore, runLiquidationTick } = await import('./liquidation-tick.js');
const { memoryAcceptedMarkStore } = await import('./accepted-mark.js');

const USER = '11111111-1111-4111-8111-111111111111';
const CALLED = new Date('2026-08-12T12:00:00.000Z');
const POLICY: FuturesLadderPolicy = {
  tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 }],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 2_500,
};

const marginCallLong = (): LiquidationPositionRow => ({
  positionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  userId: USER,
  side: 'long',
  size: amt('10'),
  entryPrice: amt('100'),
  margin: amt('100'),
  marginAsset: 'USDT',
  marketId: 'm1',
  symbol: 'BTC/USDT-PERP',
});

const quotedAt = (price: string, at: Date): QuotedMarkSource => ({
  async markPrice() {
    return price;
  },
  async quote({ marketId, symbol }) {
    return { marketId, symbol, price: amt(price), asOf: at, quality: 'mid' };
  },
});

async function tickAt(now: Date, delivered: boolean) {
  const posts: PostRequest[] = [];
  const closed: string[] = [];
  const ledger: Pick<MemoryLedgerBook, 'post' | 'balance'> = {
    async post(req) {
      posts.push(req);
      return { id: 'tx' } as never;
    },
    async balance() {
      return { account: {} as never, accountId: 'x', amount: 1_000_000n * 10n ** 18n };
    },
  };
  const result = await runLiquidationTick({
    marks: quotedAt('95', now),
    positions: { listOpen: async () => [marginCallLong()] },
    closer: { markLiquidated: async (id) => void closed.push(id) },
    attempts: memoryLiquidationAttemptStore(),
    acceptedMarks: memoryAcceptedMarkStore(),
    ledger: tradeLedgerOver(ledger),
    now: () => now,
    notifyMarginCall: {
      async notifyMarginCall() {
        return { delivered };
      },
    },
    ladder: {
      depth: { depthNotional: async () => amt('1000000') },
      reducer: {
        async reduce() {
          throw new Error('must not reduce on a margin call');
        },
      },
      policy: POLICY,
    },
  });
  return { result, posts, closed };
}

describe('liquidation tick does not invent a grace clock', () => {
  it('passes graceExpiresAt: null into the C15 seize seal on every margin call it makes', async () => {
    seal.asked.length = 0;
    const later = [CALLED, new Date(CALLED.getTime() + 8 * 3_600_000), new Date(CALLED.getTime() + 30 * 86_400_000)];
    for (const now of later) {
      for (const delivered of [true, false] as const) {
        const { result, posts, closed } = await tickAt(now, delivered);
        expect(result.items[0]).toMatchObject({ outcome: 'margin_call', delivered });
        expect(result.liquidated).toBe(0);
        expect(posts).toEqual([]);
        expect(closed).toEqual([]);
      }
    }
    expect(seal.asked).toHaveLength(later.length * 2);
    expect(seal.asked.map((a) => a.graceExpiresAt)).toEqual(seal.asked.map(() => null));
    expect(seal.asked.map((a) => a.now)).toEqual(later.flatMap((now) => [now, now]));
  });

  it('does not name a grace duration: the tick takes none, and a delivered call a month old still seizes nothing', async () => {
    seal.asked.length = 0;
    const month = new Date(CALLED.getTime() + 31 * 86_400_000);
    const { result, posts } = await tickAt(month, true);
    expect(result.items[0]!.outcome).toBe('margin_call');
    expect(posts).toEqual([]);
    expect(seal.asked).toEqual([{ delivered: true, graceExpiresAt: null, now: month }]);
    // The tick's deps name no grace duration or clock of any spelling, so none can be handed to it.
    type TickDeps = Parameters<typeof runLiquidationTick>[0];
    expectTypeOf<Extract<keyof TickDeps, `${string}${'grace' | 'Grace' | 'GRACE'}${string}`>>().toBeNever();
  });
});

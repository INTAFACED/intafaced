import { describe, expect, it } from 'vitest';
import { LedgerError, parseAmount as amt, type AccountRef, type Amount, type Balance, type PostRequest } from '@intafaced/ledger-client';
import { memoryLiquidationAttemptStore, runLiquidationTick, type LiquidationPositionRow, type QuotedMarkSource } from './liquidation-tick.js';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { deepFullCloseLadder } from './ladder-policy.test-harness.js';
import { loadsRefusing } from './testing/module-fence.js';
import { tradeLedgerOver } from '../trade-ledger.js';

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


function recordingLedger(opts?: { insuranceAvailable?: Amount }) {
  const posts: PostRequest[] = [];
  const insuranceAvailable = opts?.insuranceAvailable ?? amt('1000000');
  return {
    posts,
    ledger: tradeLedgerOver({
      async post(req: PostRequest) {
        posts.push(req);
        return { id: `tx-${posts.length}`, idempotencyKey: req.idempotencyKey } as never;
      },
      async balance(ref: AccountRef): Promise<Balance> {
        const amount =
          ref.ownerType === 'house' && ref.ownerId === 'insurance-fund'
            ? insuranceAvailable
            : ref.kind === 'collateral'
              ? amt('1000000')
              : 0n;
        return { account: ref, accountId: `${ref.ownerType}:${ref.ownerId}`, amount };
      },
    }),
  };
}

function fixedMark(price: string | null): QuotedMarkSource {
  return {
    async markPrice() {
      return price;
    },
    async quote({ marketId, symbol, at }) {
      if (price == null || price.trim() === '') return null;
      return { marketId, symbol, price: amt(price), asOf: at, quality: 'mid' };
    },
  };
}



describe('runLiquidationTick — one position cannot stop the others', () => {
  const rowFor = (positionId: string): LiquidationPositionRow => ({ ...underwaterLong(), positionId });

  it('a throwing post on the first position leaves the next two liquidated and reports one errored item', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [rowFor('pos-a'), rowFor('pos-b'), rowFor('pos-c')];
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
        ...ledger,
        async post(req: PostRequest) {
          if (req.idempotencyKey.includes('pos-a'))
            throw new LedgerError('refused: key reused with a different body', 'ledger.idempotency_conflict');
          return ledger.post(req);
        },
      }),
      ladder: deepFullCloseLadder(),
    });

    expect(closed).toEqual(['pos-b', 'pos-c']);
    expect(posts.map((p) => p.idempotencyKey).join(' ')).not.toContain('pos-a');
    expect(result.scanned).toBe(3);
    expect(result.liquidated).toBe(2);
    expect(result.errored).toBe(1);
    const errored = result.items.filter((i) => i.outcome === 'errored');
    expect(errored).toEqual([
      {
        positionId: 'pos-a',
        outcome: 'errored',
        reason: 'ledger.idempotency_conflict',
        summary: 'refused: key reused with a different body',
      },
    ]);
  });

  it('an error with no code reports trade.liquidation_tick_error', async () => {
    const { ledger } = recordingLedger();
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [rowFor('pos-a')];
        },
      },
      closer: { async markLiquidated() {} },
      attempts: {
        ...memoryLiquidationAttemptStore(),
        async isDone() {
          throw new Error('attempt store unreachable');
        },
      },
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      ladder: deepFullCloseLadder(),
    });
    expect(result.errored).toBe(1);
    expect(result.items[0]).toMatchObject({
      outcome: 'errored',
      reason: 'trade.liquidation_tick_error',
      summary: 'attempt store unreachable',
    });
  });
});

describe('runLiquidationTick — a parked rung is counted', () => {
  it('a claim that exists while the position is still open is skipped_already and counted as parked', async () => {
    const attempts = memoryLiquidationAttemptStore();
    await attempts.tryClaim('liq:pos-1');
    const { ledger, posts } = recordingLedger();
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: { async markLiquidated() {} },
      attempts,
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      ladder: deepFullCloseLadder(),
    });
    expect(result.parked).toBe(1);
    expect(result.liquidated).toBe(0);
    expect(result.items[0]).toMatchObject({ positionId: 'pos-1', outcome: 'skipped_already' });
    expect(posts).toHaveLength(0);
  });

  it('a tick with nothing parked reports parked: 0', async () => {
    const { ledger } = recordingLedger();
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: { async markLiquidated() {} },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      ladder: deepFullCloseLadder(),
    });
    expect(result.parked).toBe(0);
  });
});



describe('the tick has no placeholder ladder to fall back to', () => {
  it('liquidation-tick.ts loads with the test-only ladder numbers refused, so no omitted policy can become them', async () => {
    const fence = await loadsRefusing('futures/liquidation-tick.ts', ['futures/ladder-policy.test-harness.ts']);
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    expect(fence.notInForce).toEqual([]);
  }, 60_000);
});

import { describe, expect, it, vi } from 'vitest';
import { LedgerError, parseAmount as amt, type AccountRef, type Amount, type Balance, type PostRequest } from '@intafaced/ledger-client';
import {
  memoryLiquidationAttemptStore,
  runLiquidationTick,
  stubMarginCallNotifier,
  type LiquidationPositionRow,
  type MarkSource,
  type MarginCallNotifier,
  type QuotedMarkSource,
} from './liquidation-tick.js';
import { DEFAULT_FUTURES_MARK_POLICY, type FuturesQuotedMark } from './mark-policy.js';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { ADL_UNCONFIGURED } from './adl-last-resort.js';
import { type FuturesLadderPolicy } from './maintenance-ladder.js';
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

function healthyLong(): LiquidationPositionRow {
  return {
    ...underwaterLong(),
    positionId: 'pos-healthy',
    entryPrice: amt('100'),
    margin: amt('50'),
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

function markPriceOnly(price: string | null): MarkSource {
  return {
    async markPrice() {
      return price;
    },
  };
}

describe('runLiquidationTick', () => {
  it('skips when mark source returns null (never invents)', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const result = await runLiquidationTick({
      marks: fixedMark(null),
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
      ledger: tradeLedgerOver(ledger),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_no_mark');
    expect(posts).toHaveLength(0);
    expect(closed).toHaveLength(0);
  });

  it('skips healthy positions', async () => {
    const { ledger, posts } = recordingLedger();
    const result = await runLiquidationTick({
      marks: fixedMark('100'),
      positions: {
        async listOpen() {
          return [healthyLong()];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('should not close');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      ladder: deepFullCloseLadder(),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_healthy');
    expect(posts).toHaveLength(0);
  });

  it('omitted ladder is skipped_d3_unset — not a silent flatten', async () => {
    const { ledger, posts } = recordingLedger();
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated() {
          throw new Error('should not close');
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_d3_unset');
    expect(result.items[0]!.reason).toBe('trade.ladder_unset');
    expect(posts).toHaveLength(0);
  });

  it('liquidates underwater long: posts loss recipe + closer', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: { id: string; reason: string }[] = [];
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated(id, meta) {
          closed.push({ id, reason: meta.reason });
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      now: () => new Date('2026-07-31T12:00:00.000Z'),
      liquidationIdFor: (row) => `liq-test:${row.positionId}`,
      ladder: deepFullCloseLadder(),
    });
    expect(result.liquidated).toBe(1);
    expect(result.items[0]!.outcome).toBe('liquidated');
    expect(posts.length).toBeGreaterThan(0);
    expect(closed).toEqual([{ id: 'pos-1', reason: expect.any(String) }]);
  });

  it('second tick same liquidationId is skipped_already', async () => {
    const attempts = memoryLiquidationAttemptStore();
    const { ledger, posts } = recordingLedger();
    const deps = {
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: { async markLiquidated() {} },
      attempts,
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      liquidationIdFor: () => 'liq-once',
      ladder: deepFullCloseLadder(),
    };
    await runLiquidationTick(deps);
    const second = await runLiquidationTick(deps);
    expect(second.items[0]!.outcome).toBe('skipped_already');
    expect(posts.length).toBeGreaterThan(0);
    const countAfterFirst = posts.length;
    await runLiquidationTick(deps);
    expect(posts).toHaveLength(countAfterFirst);
  });

  it('asks labelled quote with marketId + clock + authorisesSize', async () => {
    const fixed = new Date('2026-07-31T12:00:00.000Z');
    const quote = vi.fn(async ({ marketId, symbol }: { marketId: string; symbol?: string }) => ({
      marketId,
      symbol,
      price: amt('80'),
      asOf: fixed,
      quality: 'mid' as const,
    }));
    const { ledger } = recordingLedger();
    await runLiquidationTick({
      marks: {
        markPrice: async () => '80',
        quote,
      },
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: { async markLiquidated() {} },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      now: () => fixed,
    });
    expect(quote).toHaveBeenCalledWith(
      expect.objectContaining({
        marketId: 'm1',
        symbol: 'BTC/USDT-PERP',
        at: fixed,
        authorisesSize: amt('1'),
      }),
    );
  });

  it('two concurrent ticks on one position: one liquidates, one skipped_already, one post set', async () => {
    const { ledger, posts } = recordingLedger();
    const attempts = memoryLiquidationAttemptStore();
    const closed: string[] = [];
    const deps = {
      marks: fixedMark('80'),
      positions: {
        async listOpen() {
          return [underwaterLong()];
        },
      },
      closer: {
        async markLiquidated(id: string) {
          closed.push(id);
        },
      },
      attempts,
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger,
      liquidationIdFor: (row: { positionId: string }) => `liq:${row.positionId}`,
      ladder: deepFullCloseLadder(),
    };

    const [a, b] = await Promise.all([runLiquidationTick(deps), runLiquidationTick(deps)]);
    const outcomes = [a.items[0]!.outcome, b.items[0]!.outcome].sort();
    expect(outcomes).toEqual(['liquidated', 'skipped_already']);
    expect(a.liquidated + b.liquidated).toBe(1);
    expect(closed).toEqual(['pos-1']);
    expect(posts.length).toBeGreaterThan(0);
    const postsAfter = posts.length;
    await runLiquidationTick(deps);
    expect(posts).toHaveLength(postsAfter);
    expect(await attempts.isDone('liq:pos-1')).toBe(true);
  });

  it('default liquidation id is stable per position (not minute-bucketed)', async () => {
    const { defaultLiquidationId } = await import('./liquidation-tick.js');
    expect(defaultLiquidationId('pos-1')).toBe('liq:pos-1');
    expect(defaultLiquidationId('pos-1')).toBe(defaultLiquidationId('pos-1'));
  });

  it('empty insurance fund parks a bankrupt liquidation — no post, position stays open', async () => {
    const { ledger, posts } = recordingLedger({ insuranceAvailable: 0n });
    const closed: string[] = [];
    const attempts = memoryLiquidationAttemptStore();
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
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
      attempts,
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      liquidationIdFor: () => 'liq-empty-insurance',
      ladder: deepFullCloseLadder(),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_insurance_underfunded');
    expect(result.items[0]!.reason).toBe(ADL_UNCONFIGURED);
    expect(result.items[0]!.summary).toMatch(/refusing rather than overdrawing/);
    expect(posts).toHaveLength(0);
    expect(closed).toHaveLength(0);
    expect(await attempts.isDone('liq-empty-insurance')).toBe(false);
  });
});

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

describe('runLiquidationTick — mark gates', () => {
  const AT = new Date('2026-08-06T12:00:00.000Z');

  function quotedMark(overrides: Partial<FuturesQuotedMark> = {}): QuotedMarkSource {
    return {
      async markPrice() {
        return '80';
      },
      async quote({ marketId, symbol }) {
        return { marketId, symbol, price: amt('80'), asOf: AT, quality: 'mid', ...overrides };
      },
    };
  }

  function missingMark(): QuotedMarkSource {
    return {
      async markPrice() {
        return null;
      },
      async quote() {
        return null;
      },
    };
  }

  async function tick(marks: MarkSource, extra: Partial<Parameters<typeof runLiquidationTick>[0]> = {}) {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const result = await runLiquidationTick({
      marks,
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
      ledger: tradeLedgerOver(ledger),
      now: () => AT,
      ladder: deepFullCloseLadder(),
      ...extra,
    });
    return { result, posts, closed };
  }

  it('liquidates an underwater long on a fresh mid mark (the control)', async () => {
    const { result, posts, closed } = await tick(quotedMark());
    expect(result.liquidated).toBe(1);
    expect(closed).toEqual(['pos-1']);
    expect(posts.length).toBeGreaterThan(0);
  });

  it('refuses to liquidate on a `last` mark, and nothing moves', async () => {
    const { result, posts, closed } = await tick(quotedMark({ quality: 'last' }));
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_mark_unusable');
    expect(result.items[0]!.reason).toBe('trade.mark_unusable');
    expect(result.items[0]!.summary).toContain('not a liquidation basis');
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('liquidates on `last` only when the policy is explicitly widened', async () => {
    const { result } = await tick(quotedMark({ quality: 'last' }), {
      markPolicy: { ...DEFAULT_FUTURES_MARK_POLICY, liquidationQualities: ['index', 'mid', 'last'] },
    });
    expect(result.liquidated).toBe(1);
  });

  it('a missing mark liquidates nobody — it is not a zero mark', async () => {
    const { result, posts, closed } = await tick(missingMark());
    expect(result.items[0]!.outcome).toBe('skipped_no_mark');
    expect(result.liquidated).toBe(0);
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('refuses an explicit zero mark rather than treating it as a price', async () => {
    const { result, posts, closed } = await tick(quotedMark({ price: 0n }));
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_mark_unusable');
    expect(result.items[0]!.reason).toBe('trade.mark_invalid');
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('refuses a mark stale past the liquidation limit while marking would still accept it', async () => {
    const stale = new Date(AT.getTime() - 90_000);
    const { result, posts } = await tick(quotedMark({ asOf: stale }));
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.summary).toContain('liquidation limit');
    expect(posts).toEqual([]);
  });

  it('does not liquidate through the deviation breaker', async () => {
    const { result, posts } = await tick(quotedMark(), {
      acceptedMarks: memoryAcceptedMarkStore({ 'pos-1': amt('200') }),
    });
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.summary).toContain('not liquidating through it');
    expect(posts).toEqual([]);
  });

  it('a source with no quote() cannot liquidate — bare markPrice must not invent mid', async () => {
    const { result, posts } = await tick(markPriceOnly('80'));
    expect(result.liquidated).toBe(0);
    expect(result.items[0]!.outcome).toBe('skipped_no_mark');
    expect(result.items[0]!.summary).toMatch(/no labelled quote/);
    expect(posts).toEqual([]);
  });
});

describe('runLiquidationTick — C15 margin-call transport + grace non-start', () => {
  const AT = new Date('2026-08-09T12:00:00.000Z');
  const POLICY: FuturesLadderPolicy = {
    tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 }],
    marginCallBps: 12_000,
    targetBps: 15_000,
    maxTrancheBps: 2_500,
  };

  function marginCallLong(): LiquidationPositionRow {
    return {
      positionId: 'pos-mc',
      userId: USER,
      side: 'long',
      size: amt('10'),
      entryPrice: amt('100'),
      margin: amt('100'),
      marginAsset: 'USDT',
      marketId: 'm1',
      symbol: 'BTC/USDT-PERP',
    };
  }

  function quotedAt(price: string): QuotedMarkSource {
    return {
      async markPrice() {
        return price;
      },
      async quote({ marketId, symbol }) {
        return { marketId, symbol, price: amt(price), asOf: AT, quality: 'mid' };
      },
    };
  }

  it('undelivered margin call: notifies, never posts, never closes (not grace-expired)', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const reduced: string[] = [];
    const notified: Array<{ positionId: string; delivered: boolean }> = [];

    const notifier: MarginCallNotifier = {
      async notifyMarginCall(input) {
        notified.push({ positionId: input.positionId, delivered: false });
        return { delivered: false };
      },
    };

    const result = await runLiquidationTick({
      marks: quotedAt('95'),
      positions: {
        async listOpen() {
          return [marginCallLong()];
        },
      },
      closer: {
        async markLiquidated(id) {
          closed.push(id);
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      now: () => AT,
      notifyMarginCall: notifier,
      ladder: {
        depth: {
          async depthNotional() {
            return amt('1000000');
          },
        },
        reducer: {
          async reduce(id) {
            reduced.push(id);
          },
        },
        policy: POLICY,
      },
    });

    expect(result.items[0]!.outcome).toBe('margin_call');
    expect(result.items[0]!.delivered).toBe(false);
    expect(result.marginCalls).toBe(1);
    expect(result.liquidated).toBe(0);
    expect(result.partial).toBe(0);
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
    expect(reduced).toEqual([]);
    expect(notified).toEqual([{ positionId: 'pos-mc', delivered: false }]);
  });

  it('stub notifier (default transport): still margin_call, never seizes', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];

    const result = await runLiquidationTick({
      marks: quotedAt('95'),
      positions: {
        async listOpen() {
          return [marginCallLong()];
        },
      },
      closer: {
        async markLiquidated(id) {
          closed.push(id);
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      now: () => AT,
      notifyMarginCall: stubMarginCallNotifier,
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

    expect(result.items[0]!.outcome).toBe('margin_call');
    expect(result.items[0]!.delivered).toBe(false);
    expect(result.liquidated).toBe(0);
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('delivered=true still does not seize today — grace clock not implemented (D3)', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const notifier: MarginCallNotifier = {
      async notifyMarginCall() {
        return { delivered: true };
      },
    };

    const result = await runLiquidationTick({
      marks: quotedAt('95'),
      positions: {
        async listOpen() {
          return [marginCallLong()];
        },
      },
      closer: {
        async markLiquidated(id) {
          closed.push(id);
        },
      },
      attempts: memoryLiquidationAttemptStore(),
      acceptedMarks: memoryAcceptedMarkStore(),
      ledger: tradeLedgerOver(ledger),
      now: () => AT,
      notifyMarginCall: notifier,
      ladder: {
        depth: {
          async depthNotional() {
            return amt('1000000');
          },
        },
        reducer: {
          async reduce() {
            throw new Error('must not reduce — no grace escalate path yet');
          },
        },
        policy: POLICY,
      },
    });

    expect(result.items[0]!.outcome).toBe('margin_call');
    expect(result.items[0]!.delivered).toBe(true);
    expect(result.liquidated).toBe(0);
    expect(posts).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('ladder without owner D3 policy skips — never seizes on DEFAULT placeholders', async () => {
    const { ledger, posts } = recordingLedger();
    const closed: string[] = [];
    const depth = vi.fn(async () => amt('1000000'));
    const result = await runLiquidationTick({
      marks: fixedMark('80'),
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
      ledger: tradeLedgerOver(ledger),
      ladder: {
        depth: { depthNotional: depth },
        reducer: {
          async reduce() {
            throw new Error('must not reduce on unset D3');
          },
        },
      },
    });
    expect(result.items[0]!.outcome).toBe('skipped_d3_unset');
    expect(result.items[0]!.reason).toBe('trade.ladder_d3_unset');
    expect(result.liquidated).toBe(0);
    expect(result.partial).toBe(0);
    expect(posts).toHaveLength(0);
    expect(closed).toHaveLength(0);
    expect(depth).not.toHaveBeenCalled();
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

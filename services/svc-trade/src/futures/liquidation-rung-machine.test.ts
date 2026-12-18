import { describe, expect, it } from 'vitest';
import {
  formatAmount,
  InsufficientFundsError,
  parseAmount as amt,
  stampPostAttempts,
  type AccountRef,
  type Amount,
  type PostRequest,
} from '@intafaced/ledger-client';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import {
  memoryLiquidationAttemptStore,
  runLiquidationTick,
  type LiquidationPositionRow,
  type LiquidationTickDeps,
} from './liquidation-tick.js';
import { decodeRungPlan, encodeRungPlan, memoryLiquidationRungStore, type RungPlan, type RungRowBook } from './liquidation-rungs.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { postRecipeRequest } from '@intafaced/ledger-client/post-recipe';
import { futuresLossCall, futuresReleaseCall } from './close-calls.js';
import type { MemoryLedgerBook } from '@intafaced/ledger-client';

const USER = '11111111-1111-4111-8111-111111111111';
const AT = new Date('2026-08-12T14:00:00.000Z');
const WIDE_POLICY = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 500 },
    { uptoDepthBps: 5_000, maintenanceBps: 800 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 1_500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};

const built = (plan: RungPlan) => plan.calls.map((c) => postRecipeRequest(c).request);
const body = (req: PostRequest) => JSON.stringify(req, (_k, v) => (typeof v === 'bigint' ? `${v}n` : v));

function firstAttempt<E extends Error>(err: E): E {
  stampPostAttempts(err, 1);
  return err;
}

function harness(opts: { insurance?: Amount; pot?: Amount } = {}) {
  const row = {
    positionId: 'pos-1',
    userId: USER,
    side: 'long' as const,
    size: amt('10'),
    entryPrice: amt('100'),
    margin: amt('100'),
    marginAsset: 'USDT',
    marketId: 'm1',
    symbol: 'BTC/USDT-PERP',
    status: 'open' as 'open' | 'liquidated',
  };
  const price = { current: '93' };
  const insurance = { available: opts.insurance ?? amt('1000000') };
  const pot = { amount: opts.pot ?? amt('1000000') };
  const posts: PostRequest[] = [];
  const booked = new Map<string, PostRequest>();
  const reduces: { sizeClosed: string; marginRemaining: string }[] = [];
  const announced: string[] = [];
  const hooks: { beforePost?: (req: PostRequest) => void | Promise<void>; balance?: (ref: AccountRef) => Amount | undefined } = {};

  const book: RungRowBook = {
    read: (id) => (id === row.positionId ? { status: row.status, size: row.size, margin: row.margin } : null),
    reduce: (_id, closed, newMargin) => {
      reduces.push({ sizeClosed: formatAmount(closed), marginRemaining: formatAmount(newMargin) });
      row.size -= closed;
      row.margin = newMargin;
    },
    close: () => {
      row.status = 'liquidated';
    },
  };
  const rungs = memoryLiquidationRungStore(book);
  const attempts = memoryLiquidationAttemptStore();
  let n = 0;

  const snapshot = (): LiquidationPositionRow => {
    const { status: _s, ...rest } = row;
    return { ...rest };
  };
  const deps: LiquidationTickDeps = {
    marks: {
      async markPrice() {
        return price.current;
      },
      async quote({ marketId, symbol, at }) {
        return { marketId, symbol, price: amt(price.current), asOf: at, quality: 'mid' };
      },
    },
    positions: {
      async listOpen() {
        return row.status === 'open' ? [snapshot()] : [];
      },
    },
    closer: {
      async markLiquidated() {
        throw new Error('the rung path closes the row inside apply, never through markLiquidated');
      },
      async announceLiquidated(id) {
        announced.push(id);
      },
    },
    attempts,
    rungs,
    newRungId: () => `rung-${++n}`,
    acceptedMarks: memoryAcceptedMarkStore(),
    ledger: tradeLedgerOver({
      async post(req) {
        await hooks.beforePost?.(req);
        const insuranceLeg = req.entries.find(
          (e) => e.direction === 'credit' && e.account.ownerType === 'house' && e.account.ownerId === 'insurance-fund',
        );
        if (insuranceLeg && !booked.has(req.idempotencyKey) && insuranceLeg.amount > insurance.available) {
          throw firstAttempt(
            new InsufficientFundsError(
              'house:insurance-fund',
              'USDT',
              formatAmount(insuranceLeg.amount),
              formatAmount(insurance.available),
            ),
          );
        }
        const potTake = req.entries
          .filter((e) => e.direction === 'credit' && e.account.kind === 'collateral')
          .reduce((sum, e) => sum + e.amount, 0n);
        const firstTime = !booked.has(req.idempotencyKey);
        if (potTake > 0n && firstTime && potTake > pot.amount) {
          throw firstAttempt(new InsufficientFundsError('user:position-pot', 'USDT', formatAmount(potTake), formatAmount(pot.amount)));
        }
        if (firstTime) pot.amount -= potTake;
        posts.push(req);
        const old = booked.get(req.idempotencyKey);
        if (old && body(old) !== body(req)) {
          throw Object.assign(new Error(`idempotency key ${req.idempotencyKey} reused with a different body`), {
            code: 'ledger.idempotency_conflict',
          });
        }
        booked.set(req.idempotencyKey, req);
        return { id: `tx:${req.idempotencyKey}`, idempotencyKey: req.idempotencyKey } as never;
      },
      async balance(ref: AccountRef) {
        const override = hooks.balance?.(ref);
        if (override !== undefined) return { account: ref, accountId: 'x', amount: override };
        const amount =
          ref.ownerType === 'house' && ref.ownerId === 'insurance-fund'
            ? insurance.available
            : ref.kind === 'collateral'
              ? pot.amount
              : amt('1000000');
        return { account: ref, accountId: 'x', amount };
      },
      async getTxByKey() {
        throw new Error('getTxByKey is not exposed over the internal ledger API — query svc-ledger directly');
      },
    } as Pick<MemoryLedgerBook, 'post' | 'balance'>),
    now: () => AT,
    ladder: {
      depth: {
        async depthNotional() {
          return amt('1114000');
        },
      },
      policy: WIDE_POLICY,
      reducer: {
        async reduce() {
          throw new Error('the rung path reduces the row inside apply, never through the reducer port');
        },
      },
    },
  };
  const marginTaken = () =>
    [...booked.values()]
      .filter((p) => p.reason === 'futures.loss.realized')
      .reduce(
        (sum, p) =>
          sum + p.entries.filter((e) => e.direction === 'credit' && e.account.ownerType === 'user').reduce((s, e) => s + e.amount, 0n),
        0n,
      );
  const lossKeys = () => [...booked.keys()].filter((k) => k.startsWith('futures.loss:'));
  return { deps, row, price, posts, booked, reduces, announced, hooks, rungs, attempts, marginTaken, lossKeys, snapshot, insurance, pot };
}

describe('probe L: the margin release comes up short (the position must never stay open after its loss is booked)', () => {
  async function storedRung(h: ReturnType<typeof harness>) {
    const loss = futuresLossCall({
      lossId: 'liq:pos-1:rung:r1:loss',
      positionId: 'pos-1',
      userId: USER,
      assetId: 'USDT',
      fromMargin: amt('70'),
      fromInsurance: 0n,
    });
    const release = futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30') });
    const plan: RungPlan = {
      calls: [loss, release],
      sizeClosed: amt('10'),
      marginRemaining: 0n,
      marginTaken: amt('70'),
      releaseShort: 0n,
      lossShort: 0n,
      reason: 'ladder_full_close',
      fromInsurance: 0n,
      marginAsset: 'USDT',
    };
    const r = await h.rungs.begin({
      rungId: 'r1',
      positionId: 'pos-1',
      liquidationId: 'liq:pos-1',
      kind: 'closing',
      fromSize: amt('10'),
      fromMargin: amt('100'),
      plan,
    });
    expect(r.status).toBe('created');
  }
  const releaseOf = (h: ReturnType<typeof harness>) => h.booked.get('futures.margin.release:pos-1:rung:r1');

  it('a refusal that is NOT a short pot (the pot holds enough) is not amended: it errors and the rung stays live', async () => {
    const h = harness({ pot: amt('1000') });
    await storedRung(h);
    h.hooks.beforePost = (req) => {
      if (req.idempotencyKey.includes('margin.release')) {
        throw firstAttempt(new InsufficientFundsError('user:available', 'USDT', '30', '0'));
      }
    };
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'errored' });
    expect(h.row.status).toBe('open');
    expect((await h.rungs.findLive('pos-1'))!.plan.releaseShort).toBe(0n);
  });
  it('a short pot refusing a RETRIED release is not amended: its earlier attempt may still book, so it errors and the rung stays live', async () => {
    const h = harness({ pot: amt('95') });
    await storedRung(h);
    h.row.margin -= amt('5');
    let retried = true;
    h.hooks.beforePost = (req) => {
      if (retried && req.idempotencyKey.includes('margin.release')) {
        retried = false;
        const err = new InsufficientFundsError('user:position-pot', 'USDT', '30', '25');
        stampPostAttempts(err, 2);
        throw err;
      }
    };
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'errored' });
    expect(h.row.status).toBe('open');
    const live = (await h.rungs.findLive('pos-1'))!;
    expect(live.plan.releaseShort).toBe(0n);
    expect(built(live.plan).find((r) => r.reason === 'futures.margin.release')!.entries[0]!.amount).toBe(amt('30'));
    expect(releaseOf(h)).toBeUndefined();
  });
});

describe('probes M / N: the pot shrank after planning and the LOSS is refused', () => {
  async function store(
    h: ReturnType<typeof harness>,
    o: { kind: 'closing' | 'partial'; potLeg: string; insLeg?: string; release?: string; sizeClosed?: string },
  ) {
    const ins = amt(o.insLeg ?? '0');
    const calls = [
      futuresLossCall({
        lossId: 'liq:pos-1:rung:r1:loss',
        positionId: 'pos-1',
        userId: USER,
        assetId: 'USDT',
        fromMargin: amt(o.potLeg),
        fromInsurance: ins,
      }),
      ...(o.release
        ? [futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt(o.release) })]
        : []),
    ];
    const r = await h.rungs.begin({
      rungId: 'r1',
      positionId: 'pos-1',
      liquidationId: 'liq:pos-1',
      kind: o.kind,
      fromSize: amt('10'),
      fromMargin: amt('100'),
      plan: {
        calls,
        sizeClosed: amt(o.sizeClosed ?? '10'),
        marginRemaining: 0n,
        marginTaken: amt(o.potLeg),
        releaseShort: 0n,
        lossShort: 0n,
        reason: o.kind === 'closing' ? 'ladder_full_close' : 'ladder_partial',
        fromInsurance: ins,
        marginAsset: 'USDT',
      },
    });
    expect(r.status).toBe('created');
  }

  it('a loss refusal where the pot holds enough and insurance holds enough is neither: it errors as itself and is not amended', async () => {
    const h = harness({ pot: amt('1000') });
    await store(h, { kind: 'closing', potLeg: '100', insLeg: '60' });
    h.hooks.beforePost = () => {
      throw firstAttempt(new InsufficientFundsError('user:other', 'USDT', '1', '0'));
    };
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'errored', reason: 'ledger.insufficient_funds' });
    expect((await h.rungs.findLive('pos-1'))!.plan.fromInsurance).toBe(amt('60'));
  });
});

describe('refused insurance leg on replay (kind-specific): a PARTIAL rung re-amends to pot-only, a CLOSING rung stays live', () => {
  async function storeRung(h: ReturnType<typeof harness>, kind: 'partial' | 'closing') {
    const r = await h.rungs.begin({
      rungId: 'r1',
      positionId: 'pos-1',
      liquidationId: 'liq:pos-1',
      kind,
      fromSize: amt('10'),
      fromMargin: amt('100'),
      plan: {
        calls: [
          futuresLossCall({
            lossId: 'liq:pos-1:rung:r1:loss',
            positionId: 'pos-1',
            userId: USER,
            assetId: 'USDT',
            fromMargin: amt('20'),
            fromInsurance: amt('5'),
          }),
        ],
        sizeClosed: kind === 'partial' ? amt('2') : amt('10'),
        marginRemaining: kind === 'partial' ? amt('80') : 0n,
        marginTaken: amt('20'),
        releaseShort: 0n,
        lossShort: 0n,
        reason: kind === 'partial' ? 'ladder_partial' : 'ladder_full_close',
        fromInsurance: amt('5'),
        marginAsset: 'USDT',
      },
    });
    expect(r.status).toBe('created');
  }

  it('PARTIAL, the refusal is NOT the fund (it holds enough): not amended, errors as itself, plan untouched', async () => {
    const h = harness();
    await storeRung(h, 'partial');
    let once = true;
    h.hooks.beforePost = () => {
      if (once) {
        once = false;
        throw firstAttempt(new InsufficientFundsError('house:insurance-fund', 'USDT', '5', '4'));
      }
    };
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'errored', reason: 'ledger.insufficient_funds' });
    expect(h.rungs.all()[0]!.plan).toMatchObject({ fromInsurance: amt('5'), lossShort: 0n });
    expect((await h.rungs.findLive('pos-1'))!.state).toBe('planned');
  });
});

describe('plan codec', () => {
  const storedBodies = (bodies: PostRequest[]) => ({
    recipes: bodies.map((b) => ({ ...b, entries: b.entries.map((e) => ({ ...e, amount: e.amount.toString() })) })),
    sizeClosed: amt('10').toString(),
    marginRemaining: '0',
    marginTaken: amt('70').toString(),
    releaseShort: '0',
    lossShort: '0',
    reason: 'ladder_full_close',
    fromInsurance: amt('5').toString(),
    marginAsset: 'USDT',
  });

  it('#12346: a stored insurance-only loss (two house entries, no user entry) decodes to its door call with the position owner', () => {
    const call = futuresLossCall({
      lossId: 'liq:pos-1:rung:r1:loss',
      positionId: 'pos-1',
      userId: USER,
      assetId: 'USDT',
      fromMargin: 0n,
      fromInsurance: amt('160'),
    });
    const loss = postRecipeRequest(call).request;
    expect(loss.entries.map((e) => e.account.ownerType)).toEqual(['house', 'house']);
    const back = decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([loss]))), USER);
    expect(back.calls).toEqual([call]);
    expect(back.bodiesNotCalls).toBeUndefined();
    expect(decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([loss])))).bodiesNotCalls).toEqual([loss.idempotencyKey]);
  });

  const previousReleaseReader = (encoded: {
    recipes: (Omit<PostRequest, 'entries'> & { entries: (Omit<PostRequest['entries'][number], 'amount'> & { amount: string })[] })[];
  }): PostRequest[] => encoded.recipes.map((r) => ({ ...r, entries: r.entries.map((e) => ({ ...e, amount: BigInt(e.amount) })) }));

  it('#12346: a rung this code writes is read by the reader before #12262 as the exact bodies the door builds', () => {
    const plan: RungPlan = {
      calls: [
        futuresLossCall({
          lossId: 'liq:pos-1:rung:r1:loss',
          positionId: 'pos-1',
          userId: USER,
          assetId: 'USDT',
          fromMargin: amt('70'),
          fromInsurance: 0n,
        }),
        futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30'), fee: amt('1') }),
      ],
      sizeClosed: amt('10'),
      marginRemaining: 0n,
      marginTaken: amt('70'),
      releaseShort: 0n,
      lossShort: 0n,
      reason: 'ladder_full_close',
      fromInsurance: 0n,
      marginAsset: 'USDT',
    };
    const stored = JSON.parse(JSON.stringify(encodeRungPlan(plan)));
    expect(previousReleaseReader(stored).map(body)).toEqual(built(plan).map(body));
    expect(decodeRungPlan(stored)).toEqual(plan);
  });
});

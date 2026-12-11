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
import { memoryLiquidationAttemptStore, runLiquidationTick, type LiquidationPositionRow, type LiquidationTickDeps } from './liquidation-tick.js';
import {
  decodeRungPlan,
  encodeRungPlan,
  memoryLiquidationRungStore,
  RUNG_BODY_NOT_A_CALL,
  type RungPlan,
  type RungRowBook,
} from './liquidation-rungs.js';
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

const show = (t: { items: { outcome: string; reason: string }[] }) => t.items.map((i) => `${i.outcome}/${i.reason}`).join(',');


describe('probe A: a stale unfinished plan must never cut a healthy position', () => {



  it('a rung that crashed before anything booked (planned) posts its STORED bodies at a different mark, not a re-plan', async () => {
    const h = harness();
    h.price.current = '60';
    h.hooks.beforePost = () => {
      throw new Error('died before the first post landed');
    };
    const t1 = await runLiquidationTick(h.deps);
    expect(show(t1)).toBe('errored/trade.liquidation_tick_error');
    const planned = (await h.rungs.findLive('pos-1'))!;
    expect(planned.state).toBe('planned');

    h.hooks.beforePost = undefined;
    h.price.current = '55';
    const t2 = await runLiquidationTick(h.deps);
    expect(t2.items.map((i) => i.outcome)).toEqual(['liquidated']);
    expect(h.row.status).toBe('liquidated');
    expect([...h.booked.values()].map(body)).toEqual(built(planned.plan).map(body));
    expect(h.lossKeys()).toHaveLength(1);
  });
});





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




  it('an empty pot: the release is skipped, the row still closes, the whole release is the shortfall', async () => {
    const h = harness({ pot: amt('70') });
    await storedRung(h);
    h.row.margin = 0n;
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({
      outcome: 'liquidated',
      releaseShort: { amount: '30' },
    });
    expect(h.row.status).toBe('liquidated');
    expect(releaseOf(h)).toBeUndefined();
    expect((await h.rungs.all())[0]!.plan.calls).toHaveLength(1);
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










describe('plan codec', () => {
  it('amounts beyond 2^53 round-trip exactly through the jsonb shape', () => {
    const big = 2n ** 53n + 1n;
    const huge = 123456789012345678901234567890n;
    const plan: RungPlan = {
      calls: [
        futuresLossCall({
          lossId: 'liq:p:rung:r:loss',
          positionId: 'p',
          userId: USER,
          assetId: 'USDT',
          fromMargin: big,
          fromInsurance: huge,
        }),
      ],
      sizeClosed: huge,
      marginRemaining: big,
      marginTaken: huge,
      releaseShort: 0n,
      lossShort: 0n,
      reason: 'ladder_partial',
      fromInsurance: huge,
      marginAsset: 'USDT',
    };
    const viaJson = JSON.parse(JSON.stringify(encodeRungPlan(plan)));
    const back = decodeRungPlan(viaJson);
    expect(back).toEqual(plan);
    expect(built(back)[0]!.entries[0]!.amount).toBe(big);
    expect(back.sizeClosed).toBe(huge);
  });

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

  it('a rung stored with built bodies decodes to the door calls that build exactly those bodies', () => {
    const calls = [
      futuresLossCall({
        lossId: 'liq:pos-1:rung:r1:loss',
        positionId: 'pos-1',
        userId: USER,
        assetId: 'USDT',
        fromMargin: amt('70'),
        fromInsurance: amt('5'),
      }),
      futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30') }),
    ];
    const back = decodeRungPlan(JSON.parse(JSON.stringify(storedBodies(calls.map((c) => postRecipeRequest(c).request)))));
    expect(back.calls).toEqual(calls);
    expect(back.bodiesNotCalls).toBeUndefined();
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

  it('a stored body no door call rebuilds exactly is named, never replayed as something else', async () => {
    const release = postRecipeRequest(
      futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30') }),
    ).request;
    const odd: PostRequest = { ...release, entries: [release.entries[0]!, { ...release.entries[1]!, amount: amt('29') }] };
    const back = decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([odd]))));
    expect(back.calls).toEqual([]);
    expect(back.bodiesNotCalls).toEqual(['futures.margin.release:pos-1:rung:r1']);
  });

  it('the tick never replays a stored body no door call rebuilds: the rung errors by name, nothing posts and the row stays open', async () => {
    const h = harness();
    const release = postRecipeRequest(
      futuresReleaseCall({ releaseId: 'rung:r1', positionId: 'pos-1', userId: USER, assetId: 'USDT', amount: amt('30') }),
    ).request;
    const odd: PostRequest = { ...release, entries: [release.entries[0]!, { ...release.entries[1]!, amount: amt('29') }] };
    const r = await h.rungs.begin({
      rungId: 'r1',
      positionId: 'pos-1',
      liquidationId: 'liq:pos-1',
      kind: 'closing',
      fromSize: amt('10'),
      fromMargin: amt('100'),
      plan: decodeRungPlan(JSON.parse(JSON.stringify(storedBodies([odd])))),
    });
    expect(r.status).toBe('created');
    const t = await runLiquidationTick(h.deps);
    expect(t.items[0]).toMatchObject({ outcome: 'errored', reason: RUNG_BODY_NOT_A_CALL });
    expect(h.posts).toEqual([]);
    expect(h.row.status).toBe('open');
    expect((await h.rungs.findLive('pos-1'))!.state).toBe('planned');
  });
});

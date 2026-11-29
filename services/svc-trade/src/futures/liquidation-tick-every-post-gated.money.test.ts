/**
 * EVERY LEDGER POST THE LIQUIDATION TICK MAKES PASSES THE SUB-ACCOUNT LOSS GATE FIRST (TRD-0289), ON EVERY PATH.
 *
 * The tick posts from five places:
 *   1. the claim-based path (no rung store): a fresh decision's recipes;
 *   2. a rung's stored recipes, posted as planned;
 *   3. a margin release amended to what the pot holds (probe L);
 *   4. a closing rung's loss re-split when the pot shrank (probe M);
 *   5. a partial rung's loss re-amended to the pot leg when the fund refuses its insurance leg.
 * Each is reached here the way liquidation-rung-machine.test.ts reaches it. The gate keeps its real code; every call
 * is recorded with the tick line that asked, and the recording ledger checks that the recipe it is handed is the one
 * the gate passed just before. A gate that refuses at a path's own site posts nothing from that site.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatAmount,
  InsufficientFundsError,
  parseAmount as amt,
  type AccountRef,
  type Amount,
  type PostRequest,
} from '@intafaced/ledger-client';
import { memoryAcceptedMarkStore } from './accepted-mark.js';
import { memoryLiquidationAttemptStore, runLiquidationTick, type LiquidationTickDeps } from './liquidation-tick.js';
import { memoryLiquidationRungStore, type RungPlan, type RungRowBook } from './liquidation-rungs.js';

/** The tick line that called the gate: the frame below `postGuarded`, which is the first liquidation-tick frame. */
function callSite(stack: string | undefined): string {
  const frames = (stack ?? '').split('\n').filter((l) => l.includes('/futures/liquidation-tick.ts:'));
  const site = frames[1] ?? '';
  return /liquidation-tick\.ts:(\d+)/.exec(site)?.[1] ?? `unknown: ${site.trim()}`;
}

const gate = vi.hoisted(() => ({
  calls: [] as Array<{ recipe: unknown; site: string; ok: boolean }>,
  refuseAt: null as string | null,
}));

vi.mock('./sub-account-loss.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sub-account-loss.js')>();
  return {
    ...actual,
    gateLiquidationRecipe: (row: Parameters<typeof actual.gateLiquidationRecipe>[0], recipe: PostRequest) => {
      const site = callSite(new Error().stack);
      const answer =
        gate.refuseAt === site
          ? { ok: false as const, code: actual.SIBLING_SUB_ACCOUNT_LOSS, reason: 'refused in test' }
          : actual.gateLiquidationRecipe(row, recipe);
      gate.calls.push({ recipe, site, ok: answer.ok });
      return answer;
    },
  };
});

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
const potAccount: AccountRef = { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'collateral', purpose: 'position:pos-1' };
const avail: AccountRef = { ownerType: 'user', ownerId: USER, assetId: 'USDT', kind: 'available' };
const fees: AccountRef = { ownerType: 'house', ownerId: 'fees:trade', assetId: 'USDT', kind: 'available' };
const insAcct: AccountRef = { ownerType: 'house', ownerId: 'insurance-fund', assetId: 'USDT', kind: 'available' };

/** The rung machine's harness (liquidation-rung-machine.test.ts), with a ledger that checks each post was just gated. */
function harness(opts: { insurance?: Amount; pot?: Amount; rungStore?: boolean } = {}) {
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
  const posts: Array<{ recipe: PostRequest; site: string }> = [];
  const ungated: string[] = [];
  const booked = new Map<string, PostRequest>();
  const book: RungRowBook = {
    read: (id) => (id === row.positionId ? { status: row.status, size: row.size, margin: row.margin } : null),
    reduce: (_id, closed, newMargin) => {
      row.size -= closed;
      row.margin = newMargin;
    },
    close: () => {
      row.status = 'liquidated';
    },
  };
  const rungs = memoryLiquidationRungStore(book);
  let n = 0;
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
        if (row.status !== 'open') return [];
        const { status: _s, ...rest } = row;
        return [{ ...rest }];
      },
    },
    closer: {
      async markLiquidated() {
        row.status = 'liquidated';
      },
    },
    attempts: memoryLiquidationAttemptStore(),
    ...(opts.rungStore === false ? {} : { rungs, newRungId: () => `rung-${++n}` }),
    acceptedMarks: memoryAcceptedMarkStore(),
    ledger: {
      async post(req: PostRequest) {
        // The recipe handed to the ledger must be the one the gate passed just before, at the same site.
        const last = gate.calls.at(-1);
        if (!last || last.recipe !== req || !last.ok) ungated.push(req.idempotencyKey);
        const site = last?.recipe === req ? last.site : 'ungated';
        const insuranceLeg = req.entries.find((e) => e.direction === 'credit' && e.account.ownerId === 'insurance-fund');
        if (insuranceLeg && !booked.has(req.idempotencyKey) && insuranceLeg.amount > insurance.available) {
          throw new InsufficientFundsError(
            'house:insurance-fund',
            'USDT',
            formatAmount(insuranceLeg.amount),
            formatAmount(insurance.available),
          );
        }
        const potTake = req.entries
          .filter((e) => e.direction === 'credit' && e.account.kind === 'collateral')
          .reduce((sum, e) => sum + e.amount, 0n);
        const firstTime = !booked.has(req.idempotencyKey);
        if (potTake > 0n && firstTime && potTake > pot.amount) {
          throw new InsufficientFundsError('user:position-pot', 'USDT', formatAmount(potTake), formatAmount(pot.amount));
        }
        if (firstTime) pot.amount -= potTake;
        posts.push({ recipe: req, site });
        booked.set(req.idempotencyKey, req);
        return { id: `tx:${req.idempotencyKey}`, idempotencyKey: req.idempotencyKey } as never;
      },
      async balance(ref: AccountRef) {
        const amount =
          ref.ownerType === 'house' && ref.ownerId === 'insurance-fund'
            ? insurance.available
            : ref.kind === 'collateral'
              ? pot.amount
              : amt('1000000');
        return { account: ref, accountId: 'x', amount };
      },
    } as LiquidationTickDeps['ledger'],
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
  return { deps, row, price, posts, ungated, rungs, insurance };
}

type Harness = ReturnType<typeof harness>;

async function storeRung(h: Harness, kind: 'closing' | 'partial', recipes: PostRequest[], plan: Partial<RungPlan>) {
  const r = await h.rungs.begin({
    rungId: 'r1',
    positionId: 'pos-1',
    liquidationId: 'liq:pos-1',
    kind,
    fromSize: amt('10'),
    fromMargin: amt('100'),
    plan: {
      recipes,
      sizeClosed: amt('10'),
      marginRemaining: 0n,
      marginTaken: 0n,
      releaseShort: 0n,
      lossShort: 0n,
      reason: kind === 'closing' ? 'ladder_full_close' : 'ladder_partial',
      fromInsurance: 0n,
      marginAsset: 'USDT',
      ...plan,
    },
  });
  expect(r.status).toBe('created');
}

const loss = (potLeg: string, insLeg = '0', meta?: Record<string, string>): PostRequest => {
  const ins = amt(insLeg);
  return {
    idempotencyKey: 'futures.loss:liq:pos-1:rung:r1:loss',
    module: 'trade',
    reason: 'futures.loss.realized',
    ...(meta ? { meta } : {}),
    entries: [
      { account: potAccount, direction: 'credit', amount: amt(potLeg) },
      ...(ins > 0n ? [{ account: insAcct, direction: 'credit' as const, amount: ins }] : []),
      { account: fees, direction: 'debit', amount: amt(potLeg) + ins },
    ],
  };
};
const release = (amount: string): PostRequest => ({
  idempotencyKey: 'futures.margin.release:pos-1:rung:r1',
  module: 'trade',
  reason: 'futures.margin.release',
  entries: [
    { account: potAccount, direction: 'credit', amount: amt(amount) },
    { account: avail, direction: 'debit', amount: amt(amount) },
  ],
});

/** The five posting paths, each set up as liquidation-rung-machine.test.ts sets it up. */
const PATHS: Array<{ name: string; setUp: () => Promise<Harness> }> = [
  {
    name: 'claim-based close (no rung store)',
    setUp: async () => {
      const h = harness({ rungStore: false });
      h.price.current = '60';
      return h;
    },
  },
  {
    name: 'a rung posts its stored recipes',
    setUp: async () => harness(),
  },
  {
    name: 'probe L: the release is amended to what the pot holds',
    setUp: async () => {
      const h = harness({ pot: amt('95') });
      await storeRung(h, 'closing', [loss('70'), release('30')], { marginTaken: amt('70') });
      h.row.margin -= amt('5');
      return h;
    },
  },
  {
    name: 'probe M: a closing rung re-splits its loss when the pot shrank',
    setUp: async () => {
      const h = harness({ pot: amt('99') });
      await storeRung(h, 'closing', [loss('100', '60')], { marginTaken: amt('100'), fromInsurance: amt('60') });
      h.row.margin = amt('99');
      return h;
    },
  },
  {
    name: 'a partial rung re-amends its loss to the pot leg when the fund refuses the insurance leg',
    setUp: async () => {
      const h = harness({ insurance: 0n });
      await storeRung(h, 'partial', [loss('20', '5', { fromMargin: amt('20').toString(), fromInsurance: amt('5').toString() })], {
        sizeClosed: amt('2'),
        marginRemaining: amt('80'),
        marginTaken: amt('20'),
        fromInsurance: amt('5'),
      });
      return h;
    },
  },
];

beforeEach(() => {
  gate.calls = [];
  gate.refuseAt = null;
});

describe('every post the liquidation tick makes passes the sub-account loss gate first, on every path', () => {
  it('each of the five posting paths posts only recipes the gate passed just before, and together they reach five distinct posting sites', async () => {
    const sitesByPath: string[][] = [];
    for (const path of PATHS) {
      gate.calls = [];
      const h = await path.setUp();
      const t = await runLiquidationTick(h.deps);
      expect(t.items[0]!.outcome, path.name).not.toBe('errored');
      expect(h.posts.length, path.name).toBeGreaterThan(0);
      expect(h.ungated, path.name).toEqual([]);
      // Every post is gated, and the gate was asked once per post (a refused stored post is retried amended).
      expect(
        h.posts.every((p) => gate.calls.some((c) => c.recipe === p.recipe && c.ok)),
        path.name,
      ).toBe(true);
      sitesByPath.push([...new Set(h.posts.map((p) => p.site))]);
    }
    // Each path after the first two reaches a posting site the stored-recipe path does not.
    const all = new Set(sitesByPath.flat());
    expect(all.has('ungated')).toBe(false);
    expect(all.size).toBe(5);
    const [claim, stored, amendedRelease, resplitLoss, partialPotLeg] = sitesByPath;
    expect(claim).toHaveLength(1);
    expect(stored).toHaveLength(1);
    for (const own of [amendedRelease, resplitLoss, partialPotLeg]) expect(own!.filter((s) => !stored!.includes(s))).toHaveLength(1);
    expect(stored).not.toEqual(claim);
  });

  it('a gate that refuses at a path’s own posting site lets nothing post from that site', async () => {
    // Learn each path's own site, then run the path again with the gate refusing there.
    const own: string[] = [];
    for (const path of PATHS) {
      gate.calls = [];
      const h = await path.setUp();
      await runLiquidationTick(h.deps);
      own.push(h.posts.at(-1)!.site);
    }
    expect(new Set(own).size).toBe(5);
    for (const [i, path] of PATHS.entries()) {
      gate.calls = [];
      gate.refuseAt = own[i]!;
      const h = await path.setUp();
      const t = await runLiquidationTick(h.deps);
      expect(
        gate.calls.some((c) => c.site === own[i] && !c.ok),
        path.name,
      ).toBe(true);
      expect(
        h.posts.filter((p) => p.site === own[i]),
        path.name,
      ).toEqual([]);
      expect(h.ungated, path.name).toEqual([]);
      expect(t.liquidated + t.partial, path.name).toBe(0);
    }
  });
});

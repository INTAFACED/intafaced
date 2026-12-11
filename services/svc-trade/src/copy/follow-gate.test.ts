import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readyTestAdmission } from '../controls/test-admission.js';
import { CopyService, type VenueFollowsPort } from './copy-service.js';
import { copyFollowIdFor } from './follow-gate.js';
import { MemoryCopyFollowStore, SqlCopyFollowStore, type CopyFollowStore } from './follow-store.js';
import { sqlLeaderDirectory } from './leader-directory.js';
import type { Sql } from 'postgres';
import type { CopyFeeShareLaw, CopyJurisdictionLaw } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const FOLLOWER = '00000000-0000-4000-8000-0000000000f1';
const LEADER = '00000000-0000-4000-8000-0000000000c1';
const SESSION = '00000000-0000-4000-8000-0000000000d1';
const NOW = new Date('2026-10-23T00:00:00.000Z');
const fee: CopyFeeShareLaw = {
  published: true,
  leaderShareBps: 1337,
  earningsCapPerFollower: '100',
  decayRoundTrips: 0,
  decayShareBps: 4321,
};
const jur: CopyJurisdictionLaw = { published: true, allowedRegions: ['SG'] };

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: FOLLOWER,
    userId: FOLLOWER,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'full',
    mfa: false,
    expiresAt: new Date(NOW.getTime() + 60_000),
    ...overrides,
  } as Principal;
}

const input = (over: Record<string, unknown> = {}) => ({
  leaderId: LEADER,
  region: 'SG',
  permittedMarkets: ['BTC/USDT'],
  maxNotionalPerOrder: '100',
  maxAggregateExposure: '500',
  fixedOrderSize: '25',
  expiresAt: '2099-12-01T00:00:00.000Z',
  clientRequestId: 'start-copy-0001',
  ...over,
});

async function setup(
  opts: {
    store?: CopyFollowStore;
    minTier?: 'basic' | 'full' | null;
    usdt?: string;
    sqlDirectory?: Sql;
    gridUnusedReserves?: (userId: string, asset: string) => Promise<bigint>;
    venueFollows?: VenueFollowsPort;
  } = {},
) {
  const ledger = new MemoryLedger();
  if (opts.usdt) {
    await ledger.post(
      recipes.deposit({ userId: FOLLOWER, assetId: 'USDT', amount: parseAmount(opts.usdt), rail: 'test', railRef: 'gate-fund' }),
    );
  }
  const store = opts.store ?? new MemoryCopyFollowStore();
  const copy = new CopyService(ledger, {
    accountAdmission: readyTestAdmission(),
    feeShareLaw: fee,
    jurisdictionLaw: jur,
    minTier: opts.minTier === undefined ? 'full' : opts.minTier,
    minInvestment: { published: true, amount: parseAmount('10') },
    store,
    ...(opts.gridUnusedReserves ? { gridUnusedReserves: opts.gridUnusedReserves } : {}),
    ...(opts.venueFollows ? { venueFollows: opts.venueFollows } : {}),
    ...(opts.sqlDirectory ? { directory: sqlLeaderDirectory(opts.sqlDirectory, { now: () => NOW, feeShareLaw: fee }) } : {}),
    now: () => NOW,
  });
  return { copy, ledger, store };
}

async function refusedWithNothingWritten(ctx: Awaited<ReturnType<typeof setup>>, run: () => Promise<unknown>, code: string): Promise<void> {
  const journalBefore = (await ctx.ledger.balances('user', FOLLOWER)).map((b) => `${b.accountId}:${b.amount}`);
  await expect(run()).rejects.toMatchObject({ code });
  expect(await ctx.store.listFollowsByFollower(FOLLOWER)).toEqual([]);
  expect(await ctx.store.sumUnusedReserves(FOLLOWER, 'USDT')).toBe(0n);
  expect((await ctx.ledger.balances('user', FOLLOWER)).map((b) => `${b.accountId}:${b.amount}`)).toEqual(journalBefore);
}





describe('the reserve row on Postgres', () => {
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    const raw = process.env.TEST_DATABASE_URL?.trim();
    if (!raw) throw new Error('TEST_DATABASE_URL is unset. The copy reserve test does not start Docker.');
    const url = new URL(raw);
    if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
    db = await createTestDatabase({ service: 'trade', url: url.toString(), migrations });
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);





  it('two Start copying on the venue presses with one key at once both answer the one follow, never a 23505 or Already following (#8875)', async () => {
    const follower = '00000000-0000-4000-8000-0000000000f5';
    const p = principal({ sub: follower, userId: follower });
    const binds: string[] = [];
    const port: VenueFollowsPort = {
      bind: async (_follower, followId, accountId) => {
        binds.push(`${followId}:${accountId}`);
      },
      copiedOrders: async () => null,
      openCopies: async () => null,
      followResult: async () => null,
    };
    const ctx = await setup({ store: new SqlCopyFollowStore(db!.sql), sqlDirectory: db!.sql, venueFollows: port });
    const venue = {
      ...input({ permittedMarkets: ['BTC-USDC'], clientRequestId: 'venue-race-0001' }),
      agentAccountId: '00000000-0000-4000-8000-0000000000a5',
    };
    for (let round = 0; round < 20; round += 1) {
      const press = { ...venue, clientRequestId: `venue-race-${String(round).padStart(4, '0')}` };
      const results = await Promise.allSettled(Array.from({ length: 4 }, () => ctx.copy.startVenueFollow(p, press)));
      const followId = copyFollowIdFor(follower, LEADER, press.clientRequestId);
      expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
      expect(new Set(results.map((r) => (r as PromiseFulfilledResult<{ followId: string }>).value.followId))).toEqual(new Set([followId]));
      const rows = await db!.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM copy_follows WHERE follower_id = ${follower} AND relationship_state IN ('ACTIVE', 'PAUSED')
      `;
      expect(rows).toEqual([{ n: 1 }]);
      await expect(ctx.copy.startVenueFollow(p, { ...press, clientRequestId: `venue-other-${round}` })).rejects.toMatchObject({
        code: 'trade.copy_already_following',
      });
      await ctx.copy.unfollow(p, { followId });
    }
  });

  it('a second new follow of the same leader waits for the first to commit before it writes, so the two inserts never deadlock', async () => {
    const follower = '00000000-0000-4000-8000-0000000000f6';
    const p = principal({ sub: follower, userId: follower });
    let releaseFirst!: () => void;
    const firstHolds = new Promise<void>((resolve) => (releaseFirst = resolve));
    let firstBound!: () => void;
    const firstInside = new Promise<void>((resolve) => (firstBound = resolve));
    let binds = 0;
    const port: VenueFollowsPort = {
      bind: async () => {
        binds += 1;
        if (binds === 1) {
          firstBound();
          await firstHolds;
        }
      },
      copiedOrders: async () => null,
      openCopies: async () => null,
      followResult: async () => null,
    };
    const ctx = await setup({ store: new SqlCopyFollowStore(db!.sql), sqlDirectory: db!.sql, venueFollows: port });
    const press = {
      ...input({ permittedMarkets: ['BTC-USDC'], clientRequestId: 'venue-wait-0001' }),
      agentAccountId: '00000000-0000-4000-8000-0000000000a6',
    };
    const first = ctx.copy.startVenueFollow(p, press);
    await firstInside;
    const second = ctx.copy.startVenueFollow(p, press);
    for (;;) {
      if (binds > 1) break;
      const waiting = await db!.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
      `;
      if (waiting[0]!.n > 0) break;
    }
    expect(binds).toBe(1);
    releaseFirst();
    const [a, b] = await Promise.all([first, second]);
    const followId = copyFollowIdFor(follower, LEADER, press.clientRequestId);
    expect([a.followId, b.followId]).toEqual([followId, followId]);
    const rows = await db!.sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM copy_follows WHERE follower_id = ${follower} AND relationship_state IN ('ACTIVE', 'PAUSED')
    `;
    expect(rows).toEqual([{ n: 1 }]);
    await ctx.copy.unfollow(p, { followId });
  });

});

describe('start copying on the venue, checked first (J-copy-bots-otc-01 #5 #7)', () => {
  function venueDesk() {
    const binds: string[] = [];
    const port: VenueFollowsPort = {
      bind: async (_follower, followId, accountId) => {
        binds.push(`${followId}:${accountId}`);
      },
      copiedOrders: async () => null,
      openCopies: async () => null,
      followResult: async () => null,
    };
    return { binds, port };
  }
  const ACCOUNT = '00000000-0000-4000-8000-0000000000a1';
  const venueInput = (over: Record<string, unknown> = {}) => input({ permittedMarkets: ['BTC-USDC'], ...over });

  it('refuses each gate and term by its code, binding nothing and writing nothing', async () => {
    const desk = venueDesk();
    const ctx = await setup({ venueFollows: desk.port });
    const sub = principal({ sub_account: '00000000-0000-4000-8000-0000000000e1' } as Partial<Principal>);
    for (const [who, over, code] of [
      [principal({ tier: 'basic' }), {}, 'trade.tier_insufficient'],
      [sub, {}, 'trade.copy_subaccount_refused'],
      [principal(), { region: 'US' }, 'trade.copy_jurisdiction_blocked'],
      [principal(), { fixedOrderSize: '0' }, 'trade.copy_envelope_invalid'],
      [principal(), { fixedOrderSize: '100.01' }, 'trade.copy_fixed_size_above_cap'],
    ] as const) {
      await refusedWithNothingWritten(ctx, () => ctx.copy.checkVenueFollow(who, venueInput(over)), code);
    }
    const blank = new CopyService(new MemoryLedger(), {
      accountAdmission: readyTestAdmission(),
      feeShareLaw: fee,
      jurisdictionLaw: { published: false },
      minTier: 'full',
      venueFollows: desk.port,
    });
    await expect(blank.checkVenueFollow(principal(), venueInput())).rejects.toMatchObject({ code: 'trade.copy_jurisdiction_blank' });
    expect(desk.binds).toEqual([]);
  });

  it('passes a follow that would start, writing nothing; once started, the same key answers that follow', async () => {
    const desk = venueDesk();
    const ctx = await setup({ venueFollows: desk.port });
    const checked = await ctx.copy.checkVenueFollow(principal(), venueInput());
    expect(checked).toEqual({
      followId: copyFollowIdFor(FOLLOWER, LEADER, 'start-copy-0001'),
      follow: null,
      quoteAsset: 'USDC',
      maxAggregateExposure: '500',
    });
    expect(await ctx.store.listFollowsByFollower(FOLLOWER)).toEqual([]);
    expect(desk.binds).toEqual([]);
    const started = await ctx.copy.startVenueFollow(principal(), { ...venueInput(), agentAccountId: ACCOUNT });
    expect(desk.binds).toEqual([`${checked.followId}:${ACCOUNT}`]);
    const again = await ctx.copy.checkVenueFollow(principal(), venueInput());
    expect(again.followId).toBe(checked.followId);
    expect(again.follow).toMatchObject({ followId: started.followId, fixedOrderSize: '25' });
  });

  it('refuses while copy on the venue is not connected', async () => {
    const ctx = await setup();
    await expect(ctx.copy.checkVenueFollow(principal(), venueInput())).rejects.toMatchObject({ code: 'trade.copy_unavailable' });
  });
});

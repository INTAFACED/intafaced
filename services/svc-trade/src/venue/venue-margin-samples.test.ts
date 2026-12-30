import { tradeAdminUrl } from '../trade-database.testkit.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { createTestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, UserVenueAccount, UserVenueAccountSummary } from '@intafaced/venue-contracts';
import { VenueMarginSamples } from './venue-margin-samples.js';

const a = parseAmount;
const VENUE_ID = 'hyperliquid-testnet';
const OWNER = '0x00000000000000000000000000000000000000a1';

function accountOf(over: Partial<UserVenueAccount> = {}): UserVenueAccount {
  return { venueId: VENUE_ID, owner: OWNER, subAccount: null, ...over };
}

function readOf(
  over: Partial<UserVenueAccountSummary> = {},
  asOf: Date = new Date('2026-12-25T05:00:00.000Z'),
): AsOf<UserVenueAccountSummary> {
  return {
    venueId: VENUE_ID,
    asOf,
    value: {
      asset: 'USDC',
      equity: a('1000'),
      free: a('700'),
      usedMargin: a('300'),
      maintenanceMargin: a('50'),
      marginRatio: { known: true, value: a('0.05') },
      ...over,
    },
  };
}

const confirmed = [{ confirmed: 1 }];

function fakeSql(handler: () => Promise<unknown[]> = () => Promise.resolve(confirmed)): {
  sql: Sql;
  queries: () => number;
} {
  let count = 0;
  const tag = (_strings: TemplateStringsArray, ..._values: unknown[]) => {
    count += 1;
    return handler();
  };
  return { sql: tag as never, queries: () => count };
}

interface Deferred {
  promise: Promise<unknown[]>;
  resolve: () => void;
  reject: (err: Error) => void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<unknown[]>((res, rej) => {
    resolve = () => res(confirmed);
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('VenueMarginSamples in-memory deduplication', () => {
  // Catches: a timestamp conflict or late insert hiding the next change in margin history (#18621).
  // Both statements succeed, so the fake database cannot tell which value is actually newest.
  it('keeps the next current reading after a timestamp conflict and after a backfill', async () => {
    const drizzle = fileURLToPath(new URL('../../drizzle/', import.meta.url));
    const migrations = readdirSync(drizzle)
      .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
      .sort()
      .map((f) => readFileSync(join(drizzle, f), 'utf8'));
    const db = await createTestDatabase({ url: await tradeAdminUrl(), service: 'trade', migrations });
    try {
      const samples = new VenueMarginSamples(db.sql);
      const account = accountOf();
      const start = Date.parse('2026-12-25T05:00:00.000Z');
      const record = (ms: number, equity: string) => samples.record(account, readOf({ equity: a(equity) }, new Date(start + ms)));
      await record(2, '1000');
      await record(2, '1100'); // Same timestamp. PostgreSQL keeps the first reading.
      await record(3, '1100');
      await record(1, '900'); // Inserted, but older than the latest reading.
      await record(4, '900');
      await record(5, '900');
      const history = await samples.history(account);
      expect(history.map((row) => [row.asOf.getTime() - start, row.equity])).toEqual([
        [4, a('900')],
        [3, a('1100')],
        [2, a('1000')],
        [1, a('900')],
      ]);
    } finally {
      await db.drop();
    }
  });

  it('skips SQL on consecutive identical samples even as asOf, non-sampled fields, owner casing, or empty subAccount vary', async () => {
    const { sql, queries } = fakeSql();
    const samples = new VenueMarginSamples(sql);
    const acc = accountOf();

    await samples.record(acc, readOf({}, new Date('2026-12-25T05:00:00.000Z')));
    expect(queries()).toBe(1);

    await samples.record(acc, readOf({}, new Date('2026-12-25T05:00:02.000Z')));
    await samples.record(acc, readOf({ free: a('600'), usedMargin: a('400') }, new Date('2026-12-25T05:00:04.000Z')));
    await samples.record(accountOf({ owner: OWNER.toUpperCase() }), readOf({}, new Date('2026-12-25T05:00:06.000Z')));
    await samples.record(accountOf({ subAccount: '' }), readOf({}, new Date('2026-12-25T05:00:08.000Z')));
    await samples.keep(acc, readOf({}, new Date('2026-12-25T05:00:10.000Z')));
    expect(queries()).toBe(1);

    // Unsampled portfolio-margin reads neither hit SQL nor disturb the cached fingerprint.
    await samples.record(acc, readOf({ whole: { known: false }, equity: a('999') }));
    await samples.record(acc, readOf({}, new Date('2026-12-25T05:00:12.000Z')));
    expect(queries()).toBe(1);
  });

  it('writes to SQL whenever asset, equity, maintenanceMargin, marginRatio, or crossState changes', async () => {
    const { sql, queries } = fakeSql();
    const samples = new VenueMarginSamples(sql);
    const acc = accountOf();

    await samples.record(acc, readOf({ marginRatio: { known: false } }));
    expect(queries()).toBe(1);

    // Unknown marginRatio -> known zero must not collide on empty vs '0'.
    await samples.record(acc, readOf({ marginRatio: { known: true, value: a('0') } }));
    expect(queries()).toBe(2);

    // Known zero -> known non-zero.
    await samples.record(acc, readOf({ marginRatio: { known: true, value: a('0.12') } }));
    expect(queries()).toBe(3);

    // Known -> unknown.
    await samples.record(acc, readOf({ marginRatio: { known: false } }));
    expect(queries()).toBe(4);

    // Asset change.
    await samples.record(acc, readOf({ asset: 'USDT', marginRatio: { known: false } }));
    expect(queries()).toBe(5);

    // Equity change.
    await samples.record(acc, readOf({ asset: 'USDT', equity: a('1001'), marginRatio: { known: false } }));
    expect(queries()).toBe(6);

    // Maintenance margin change.
    await samples.record(acc, readOf({ asset: 'USDT', equity: a('1001'), maintenanceMargin: a('55'), marginRatio: { known: false } }));
    expect(queries()).toBe(7);

    // crossState null -> healthy -> margin_call -> null.
    const crossBase = {
      equity: a('1001'),
      maintenanceMargin: a('55'),
      marginRatio: { known: false } as const,
      liquidationEquity: a('100'),
      rule: 'cross',
    };
    await samples.record(acc, readOf({ asset: 'USDT', cross: { ...crossBase, state: 'healthy' } }));
    expect(queries()).toBe(8);

    await samples.record(acc, readOf({ asset: 'USDT', cross: { ...crossBase, state: 'margin_call' } }));
    expect(queries()).toBe(9);

    await samples.record(acc, readOf({ asset: 'USDT', cross: { ...crossBase, state: 'margin_call' } }));
    expect(queries()).toBe(9);

    await samples.record(
      acc,
      readOf({ asset: 'USDT', equity: a('1001'), maintenanceMargin: a('55'), marginRatio: { known: false }, cross: null }),
    );
    expect(queries()).toBe(10);
  });

  it('does not populate cache on SQL failure and invalidates stale cache if a subsequent write fails', async () => {
    let failNext = true;
    const { sql, queries } = fakeSql(() => {
      if (failNext) return Promise.reject(new Error('pg unavailable'));
      return Promise.resolve(confirmed);
    });
    const errors: unknown[] = [];
    const samples = new VenueMarginSamples(sql, (err) => errors.push(err));
    const acc = accountOf();
    const v1 = readOf({ equity: a('1000') });
    const v2 = readOf({ equity: a('1100') });

    await expect(samples.record(acc, v1)).rejects.toThrow('pg unavailable');
    expect(queries()).toBe(1);

    await samples.keep(acc, v1);
    expect(queries()).toBe(2);
    expect(errors).toHaveLength(1);

    // Succeed now: populates cache.
    failNext = false;
    await samples.record(acc, v1);
    expect(queries()).toBe(3);

    await samples.record(acc, v1);
    expect(queries()).toBe(3);

    // Failed write for v2 must clear cached v1 so a subsequent v1 still verifies against Postgres.
    failNext = true;
    await expect(samples.record(acc, v2)).rejects.toThrow('pg unavailable');
    expect(queries()).toBe(4);

    failNext = false;
    await samples.record(acc, v1);
    expect(queries()).toBe(5);
    await samples.record(acc, v1);
    expect(queries()).toBe(5);
  });

  it('never poisons the cache when concurrent writes finish out of order or race with a cached value', async () => {
    const pending: Deferred[] = [];
    const { sql, queries } = fakeSql(() => {
      const d = deferred();
      pending.push(d);
      return d.promise;
    });
    const samples = new VenueMarginSamples(sql);
    const acc = accountOf();
    const v1 = readOf({ equity: a('1000') }, new Date('2026-12-25T05:00:00.000Z'));
    const v2 = readOf({ equity: a('2000') }, new Date('2026-12-25T05:00:01.000Z'));

    // Start v1 (older) then v2 (newer); finish v2 before v1.
    const p1 = samples.record(acc, v1);
    const p2 = samples.record(acc, v2);
    expect(queries()).toBe(2);

    pending[1]!.resolve();
    await p2;

    // While p1 is still in flight, a read with v2 must NOT hit cache.
    const p3 = samples.record(acc, v2);
    expect(queries()).toBe(3);

    pending[0]!.resolve();
    await p1;
    pending[2]!.resolve();
    await p3;

    // Out-of-order p1 must NOT have cached v1; next v1 verifies against SQL and then caches cleanly.
    const p4 = samples.record(acc, v1);
    expect(queries()).toBe(4);
    pending[3]!.resolve();
    await p4;

    // Now v1 is cached cleanly.
    await samples.record(acc, v1);
    expect(queries()).toBe(4);

    // While a new write (v2) is in flight, a concurrent read matching the previously cached v1 must NOT skip SQL.
    const p5 = samples.record(acc, v2);
    const p6 = samples.record(acc, v1);
    expect(queries()).toBe(6);
    pending[4]!.resolve();
    pending[5]!.resolve();
    await Promise.all([p5, p6]);

    // After overlap drains, the next standalone write re-establishes caching.
    const p7 = samples.record(acc, v2);
    expect(queries()).toBe(7);
    pending[6]!.resolve();
    await p7;

    await samples.record(acc, v2);
    expect(queries()).toBe(7);
  });

  it('isolates different venueId, owner, and subAccount keys and evicts the least-recently-used entry past the bound', async () => {
    const { sql, queries } = fakeSql();
    const samples = new VenueMarginSamples(sql, undefined, 3);
    const sample = readOf();

    const a1 = accountOf({ venueId: 'v1', owner: OWNER, subAccount: null });
    const a2 = accountOf({ venueId: 'v2', owner: OWNER, subAccount: null });
    const a3 = accountOf({ venueId: 'v1', owner: '0x00000000000000000000000000000000000000a2', subAccount: null });
    const a4 = accountOf({ venueId: 'v1', owner: OWNER, subAccount: '0x00000000000000000000000000000000000000b1' });

    await samples.record(a1, sample);
    await samples.record(a2, sample);
    await samples.record(a3, sample);
    expect(queries()).toBe(3);

    // Refresh a1 so a2 becomes the least-recently-used key.
    await samples.record(a1, sample);
    expect(queries()).toBe(3);

    // Adding a4 evicts a2, keeping a3, a1, a4.
    await samples.record(a4, sample);
    expect(queries()).toBe(4);

    await samples.record(a1, sample);
    await samples.record(a3, sample);
    await samples.record(a4, sample);
    expect(queries()).toBe(4);

    // a2 was evicted, so it hits SQL again (and evicts the current oldest, a1).
    await samples.record(a2, sample);
    expect(queries()).toBe(5);
  });

  it('bounds the default in-memory cache at 5,000 entries', async () => {
    const { sql, queries } = fakeSql();
    const samples = new VenueMarginSamples(sql);
    const sample = readOf();
    const makeAcc = (i: number) => accountOf({ owner: `0x${i.toString(16).padStart(40, '0')}` });

    for (let i = 0; i < 5_001; i += 1) {
      await samples.record(makeAcc(i), sample);
    }
    expect(queries()).toBe(5_001);

    // Entry 1..5000 are still cached; entry 0 was evicted.
    await samples.record(makeAcc(5_000), sample);
    await samples.record(makeAcc(1), sample);
    expect(queries()).toBe(5_001);

    await samples.record(makeAcc(0), sample);
    expect(queries()).toBe(5_002);
  });
});

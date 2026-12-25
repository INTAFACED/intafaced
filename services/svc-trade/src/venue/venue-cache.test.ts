import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { feeScheduleHistory, feeScheduleRowAt, invalidateFeeScheduleCache } from '../spot/fee-schedule-store.js';
import { builderFeesAt } from './builder-fee-versions.js';
import { SqlVenueListingStore, type VenueLimitVersion, type VenueListingVersion } from './venue-listing-store.js';

function fakeSql(handler: (query: string, values: unknown[]) => unknown[] | Promise<unknown[]>): {
  sql: Sql;
  queries: () => number;
} {
  let count = 0;
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    count += 1;
    const text = strings.join('?');
    return Promise.resolve(handler(text, values));
  };
  const fn = Object.assign(tag, {
    unsafe: (raw: string) => raw,
    begin: async <T>(cb: (tx: unknown) => Promise<T>) => cb(fn),
  });
  return { sql: fn as never, queries: () => count };
}

describe('svc-trade DB read caches and parallelization', () => {
  it('SqlVenueListingStore routes list and single-symbol reads through the 5s cache with immediate write invalidation', async () => {
    let now = 10_000;
    let routing: 'show' | 'stop' = 'show';
    let maxOrderQty = '10';
    let limitVersion = 1;
    const listingRow = () => ({
      venue_id: 'v1',
      symbol: 'BTC-PERP',
      version: routing === 'show' ? 1 : 2,
      change: routing === 'show' ? 'listing' : 'routing',
      opens_at: new Date('2026-01-01T00:00:00Z'),
      delists_at: null,
      routing,
      approval_id: 'app-1',
      proposer_id: 'p',
      approver_id: 'a',
      executor_id: 'e',
      reason: 'r',
      recorded_at: new Date('2026-01-01T00:00:00Z'),
    });
    const limitRow = () => ({
      venue_id: 'v1',
      symbol: 'BTC-PERP',
      version: limitVersion,
      max_order_qty: maxOrderQty,
      max_order_notional: '100000',
      venue_max_order_qty: '100',
      venue_max_order_notional: '1000000',
      approval_id: 'lim-1',
      proposer_id: 'p',
      approver_id: 'a',
      executor_id: 'e',
      reason: 'r',
      recorded_at: new Date('2026-01-01T00:00:00Z'),
    });
    const { sql, queries } = fakeSql((q) => {
      if (q.includes('INSERT INTO trade.venue_listings')) {
        routing = 'stop';
        return [{ version: 2 }];
      }
      if (q.includes('INSERT INTO trade.venue_routed_limits')) {
        maxOrderQty = '5';
        limitVersion = 2;
        return [{ version: 2 }];
      }
      if (q.includes('venue_listings')) return [listingRow()];
      if (q.includes('venue_routed_limits')) return [limitRow()];
      return [];
    });

    // Default constructor enables the 5s cache in tests just like production
    const store = new SqlVenueListingStore(sql, { nowMs: () => now });
    const [a, b] = await Promise.all([store.latestListings('v1'), store.latestListings('v1')]);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(queries()).toBe(1);
    expect(await store.latestListings('v1')).toHaveLength(1);
    expect(queries()).toBe(1);

    await store.latestLimitsBySymbol('v1');
    await store.latestLimitsBySymbol('v1');
    expect(queries()).toBe(2);

    // Single-symbol reads reuse the warm 5s venue cache with zero extra SQL queries
    expect((await store.latestListing('v1', 'BTC-PERP'))?.routing).toBe('show');
    expect(await store.latestListing('v1', 'UNKNOWN-PERP')).toBeNull();
    expect((await store.latestLimits('v1', 'BTC-PERP'))?.maxOrderQty).toBe(parseAmount('10'));
    expect(await store.latestLimits('v1', 'UNKNOWN-PERP')).toBeNull();
    expect(queries()).toBe(2);

    const writeRow: VenueListingVersion = {
      venueId: 'v1',
      symbol: 'BTC-PERP',
      version: 2,
      change: 'routing',
      opensAt: new Date('2026-01-01T00:00:00Z'),
      delistsAt: null,
      routing: 'stop',
      approvalId: 'app-2',
      proposerId: 'p',
      approverId: 'a',
      executorId: 'e',
      reason: 'stop',
      recordedAt: new Date('2026-01-02T00:00:00Z'),
    };
    const beforeListingWrite = queries();
    expect(await store.appendListing(writeRow)).toBe('written');
    expect((await store.latestListing('v1', 'BTC-PERP'))?.routing).toBe('stop');
    expect((await store.latestListings('v1'))[0]?.routing).toBe('stop');
    expect(queries()).toBe(beforeListingWrite + 2);

    const limWrite: VenueLimitVersion = {
      venueId: 'v1',
      symbol: 'BTC-PERP',
      version: 2,
      maxOrderQty: parseAmount('5'),
      maxOrderNotional: parseAmount('50000'),
      venueMaxOrderQty: parseAmount('100'),
      venueMaxOrderNotional: parseAmount('1000000'),
      approvalId: 'lim-2',
      proposerId: 'p',
      approverId: 'a',
      executorId: 'e',
      reason: 'tighten',
      recordedAt: new Date('2026-01-02T00:00:00Z'),
    };
    const beforeLimitWrite = queries();
    expect(await store.appendLimits(limWrite)).toBe('written');
    expect((await store.latestLimits('v1', 'BTC-PERP'))?.maxOrderQty).toBe(parseAmount('5'));
    await store.latestLimitsBySymbol('v1');
    expect(queries()).toBe(beforeLimitWrite + 2);

    const beforeExpiry = queries();
    now += 6_000;
    expect((await store.latestListing('v1', 'BTC-PERP'))?.routing).toBe('stop');
    await store.latestListings('v1');
    expect(queries()).toBe(beforeExpiry + 1);

    // cacheMs: 0 disables caching for both list and single-symbol reads
    const uncached = new SqlVenueListingStore(sql, { cacheMs: 0, nowMs: () => now });
    const beforeUncached = queries();
    expect((await uncached.latestListing('v1', 'BTC-PERP'))?.routing).toBe('stop');
    expect((await uncached.latestListing('v1', 'BTC-PERP'))?.routing).toBe('stop');
    expect((await uncached.latestLimits('v1', 'BTC-PERP'))?.maxOrderQty).toBe(parseAmount('5'));
    expect(queries()).toBe(beforeUncached + 3);
  });

  it('feeScheduleRowAt and builderFeesAt collapse 200 sequential calls to 1 SQL query by default and invalidate on feeScheduleHistory', async () => {
    const versions = [
      {
        version: '1',
        schedule: { builderFees: { v1: { defaultGroup: 'perp', groups: { perp: '1' } } } },
        effective_at: new Date('2026-01-01T00:00:00Z'),
        operator_id: 'op',
        approver_id: 'ap',
        reason: 'init',
        approval_id: 'a1',
        created_at: new Date('2026-01-01T00:00:00Z'),
      },
      {
        version: '2',
        schedule: { builderFees: { v1: { defaultGroup: 'perp', groups: { perp: '2' } } } },
        effective_at: new Date('2026-06-01T00:00:00Z'),
        operator_id: 'op',
        approver_id: 'ap',
        reason: 'bump',
        approval_id: 'a2',
        created_at: new Date('2026-05-01T00:00:00Z'),
      },
    ];
    const { sql, queries } = fakeSql((q, vals) => {
      if (q.includes('UNION ALL')) {
        const atMs = Date.parse(String(vals[0]));
        const active = [...versions].reverse().find((v) => v.effective_at.getTime() <= atMs);
        const upcoming = versions.find((v) => v.effective_at.getTime() > atMs);
        const out = [];
        if (active) out.push({ version: active.version, schedule: active.schedule, effective_at: active.effective_at, upcoming: false });
        if (upcoming) out.push({ version: null, schedule: null, effective_at: upcoming.effective_at, upcoming: true });
        return out;
      }
      return versions;
    });

    const base = Date.parse('2026-03-01T00:00:00Z');
    let firstBook = null;
    for (let i = 0; i < 200; i += 1) {
      const res = await builderFeesAt(sql, new Date(base + i));
      expect(res.version).toBe('1');
      if (i === 0) firstBook = res.book;
      else expect(res.book).toBe(firstBook);
    }
    expect(queries()).toBe(1);

    const afterBoundary = await feeScheduleRowAt(sql, new Date('2026-06-01T00:00:00Z'));
    expect(afterBoundary?.version).toBe('2');
    expect(queries()).toBe(2);

    await feeScheduleHistory(sql);
    await feeScheduleRowAt(sql, new Date('2026-06-01T00:00:01Z'));
    expect(queries()).toBe(4);

    invalidateFeeScheduleCache(sql);
    await feeScheduleRowAt(sql, new Date('2026-06-01T00:00:02Z'));
    expect(queries()).toBe(5);
  });
});

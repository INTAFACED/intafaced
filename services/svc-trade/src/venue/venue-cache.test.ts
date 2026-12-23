import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, PlaceUserOrderIntent, UserVenueAccount, UserVenueAccountSummary } from '@intafaced/venue-contracts';
import { feeScheduleHistory, feeScheduleRowAt, invalidateFeeScheduleCache } from '../spot/fee-schedule-store.js';
import { builderFeesAt } from './builder-fee-versions.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { MemoryVenueListingStore, SqlVenueListingStore, type VenueLimitVersion, type VenueListingVersion } from './venue-listing-store.js';
import { VenueMarginSamples } from './venue-margin-samples.js';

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
  it('StoreVenueRoutingGate.admitPlace fetches latestListing and latestLimits concurrently', async () => {
    const at = new Date('2026-12-01T00:00:00Z');
    let releaseListing: (() => void) | undefined;
    let deferListing = false;
    let limitsStarted = false;
    class DeferredListingStore extends MemoryVenueListingStore {
      override async latestListing(venueId: string, symbol: string) {
        if (deferListing) {
          await new Promise<void>((r) => {
            releaseListing = r;
          });
        }
        return super.latestListing(venueId, symbol);
      }
      override async latestLimits(venueId: string, symbol: string) {
        limitsStarted = true;
        return super.latestLimits(venueId, symbol);
      }
    }
    const wrapped = new DeferredListingStore();
    await wrapped.appendListing({
      venueId: 'test-venue',
      symbol: 'BTC-PERP',
      version: 1,
      change: 'listing',
      opensAt: at,
      delistsAt: null,
      routing: 'show',
      approvalId: 'a1',
      proposerId: 'p',
      approverId: 'a',
      executorId: 'e',
      reason: 'r',
      recordedAt: at,
    });
    deferListing = true;
    const gate = new StoreVenueRoutingGate(wrapped);
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      amount: parseAmount('0.1'),
      price: parseAmount('60000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: 'k1',
      builderFee: null,
    };
    const pending = gate.admitPlace('test-venue', intent, at);
    await Promise.resolve();
    expect(limitsStarted).toBe(true);
    releaseListing?.();
    await pending;
  });

  it('SqlVenueListingStore caches list reads with write invalidation while single-symbol order-gate reads always hit SQL fresh', async () => {
    let now = 10_000;
    let routing: 'show' | 'stop' = 'show';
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
      version: 1,
      max_order_qty: '10',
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
      if (q.includes('INSERT INTO trade.venue_routed_limits')) return [{ version: 2 }];
      if (q.includes('venue_listings')) return [listingRow()];
      if (q.includes('venue_routed_limits')) return [limitRow()];
      return [];
    });

    // Default constructor enables list cache in tests just like production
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

    // Order-gate single-symbol reads (latestListing / latestLimits) MUST bypass cache and see an external stop immediately
    routing = 'stop';
    expect((await store.latestListing('v1', 'BTC-PERP'))?.routing).toBe('stop');
    expect((await store.latestLimits('v1', 'BTC-PERP'))?.maxOrderQty).toBe(parseAmount('10'));
    expect(queries()).toBe(4);
    routing = 'show';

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
    expect(await store.appendListing(writeRow)).toBe('written');
    expect((await store.latestListings('v1'))[0]?.routing).toBe('stop');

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
    await store.latestLimitsBySymbol('v1');
    expect(queries()).toBe(beforeLimitWrite + 2);

    const beforeExpiry = queries();
    now += 6_000;
    await store.latestListings('v1');
    expect(queries()).toBe(beforeExpiry + 1);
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

  it('VenueMarginSamples skips redundant SQL writes for unchanged readings and keeps DB truth on conflict', async () => {
    let now = 1_000;
    const latestInDb = {
      as_of: new Date('2026-11-23T06:00:00.000Z'),
      asset: 'USDC',
      equity: '297.75',
      maintenance_margin: '125',
      margin_ratio: '0.5',
      cross_state: null as 'healthy' | 'margin_call' | null,
    };
    const { sql, queries } = fakeSql((_q, vals) => {
      const incomingAsOf = vals[6] as Date;
      const incomingEquity = String(vals[8]);
      if (incomingAsOf.getTime() > latestInDb.as_of.getTime() && incomingEquity !== latestInDb.equity) {
        latestInDb.as_of = incomingAsOf;
        latestInDb.equity = incomingEquity;
      }
      return [{ ...latestInDb }];
    });
    const samples = new VenueMarginSamples(sql, () => undefined, { ttlMs: 30_000, nowMs: () => now });
    const acct: UserVenueAccount = { venueId: 'v1', owner: `0x${'a'.repeat(40)}`, subAccount: null };
    const mk = (at: string, equity: string): AsOf<UserVenueAccountSummary> => ({
      venueId: 'v1',
      asOf: new Date(at),
      value: {
        asset: 'USDC',
        equity: parseAmount(equity),
        free: parseAmount('0'),
        usedMargin: parseAmount('250'),
        maintenanceMargin: parseAmount('125'),
        marginRatio: { known: true, value: parseAmount('0.5') },
        cross: null,
      },
    });

    await samples.record(acct, mk('2026-11-23T06:00:00.000Z', '297.75'));
    for (let i = 1; i <= 10; i += 1) {
      now += 2_000;
      await samples.record(acct, mk(`2026-11-23T06:00:${String(i * 2).padStart(2, '0')}.000Z`, '297.75'));
    }
    expect(queries()).toBe(1);

    await samples.record(acct, mk('2026-11-23T06:00:00.000Z', '120'));
    expect(queries()).toBe(2);
    await samples.record(acct, mk('2026-11-23T06:00:22.000Z', '297.75'));
    expect(queries()).toBe(2);

    await samples.record(acct, mk('2026-11-23T06:00:24.000Z', '310'));
    expect(queries()).toBe(3);
    await samples.record(acct, mk('2026-11-23T06:00:26.000Z', '310'));
    expect(queries()).toBe(3);

    now += 31_000;
    await samples.record(acct, mk('2026-11-23T06:01:00.000Z', '310'));
    expect(queries()).toBe(4);
  });
});

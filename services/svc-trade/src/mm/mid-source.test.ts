import { describe, expect, it, vi } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { VenueBookSnapshot } from '@intafaced/venue-contracts';
import { chainMmMidSources, createConfigMmMidSource, createMmMidSourceFromConfig, createVenueMmMidSource } from './mid-source.js';
import { AcceptedMmMid } from './accepted-mid.js';

const priceOf = (mid: AcceptedMmMid | null): string | null => mid?.price ?? null;

const NOW = new Date('2026-08-08T12:00:00.000Z');
const readNow = () => NOW;

function venueBook(input: {
  bid?: readonly [string, string] | null;
  ask?: readonly [string, string] | null;
  observedAt?: Date;
}): VenueBookSnapshot {
  const side = (l: readonly [string, string] | null | undefined) =>
    l ? ([[parseAmount(l[0]), parseAmount(l[1])]] as [bigint, bigint][]) : ([] as [bigint, bigint][]);
  return {
    venueId: 'test-venue',
    symbol: 'BTC/USDT',
    bids: side(input.bid),
    asks: side(input.ask),
    sequence: 1,
    sequenced: true,
    observedAt: input.observedAt ?? new Date(NOW.getTime() - 1_000),
  };
}

function unstampedBook(input: { bid: readonly [string, string]; ask: readonly [string, string] }): VenueBookSnapshot {
  const { observedAt: _dropped, ...rest } = venueBook(input);
  return rest as VenueBookSnapshot;
}

const healthyBook = () => venueBook({ bid: ['100', '5'], ask: ['102', '5'] });

describe('createConfigMmMidSource', () => {
  it('returns mapped mid; never invents missing', async () => {
    const src = createConfigMmMidSource(new Map([['m1', '100.5']]));
    expect(priceOf(await src('m1'))).toBe('100.5');
    expect(await src('missing')).toBeNull();
  });

  it('treats blank mid as null', () => {
    const src = createConfigMmMidSource(new Map([['m1', '  ']]));
    expect(src('m1')).toBeNull();
  });
});

describe('createVenueMmMidSource', () => {
  it('mids two-sided book; null when unmapped or empty', async () => {
    const adapter = { snapshotBook: vi.fn(async () => healthyBook()) };

    const src = createVenueMmMidSource({
      adapter,
      resolveSymbol: (id) => (id === 'm1' ? 'BTC/USDT' : null),
      now: readNow,
    });
    const mid = await src('m1');
    expect(mid).not.toBeNull();
    expect(priceOf(mid)).toBe('101');

    expect(await src('no-map')).toBeNull();

    adapter.snapshotBook.mockResolvedValueOnce(venueBook({}));
    expect(await src('m1')).toBeNull();
  });

  it('null on venue error — never invent', async () => {
    const src = createVenueMmMidSource({
      adapter: {
        snapshotBook: vi.fn(async () => {
          throw new Error('down');
        }),
      },
      resolveSymbol: () => 'BTC/USDT',
    });
    expect(await src('m1')).toBeNull();
  });

  describe('a book nobody checked is not a price', () => {
    const midFor = (snapshot: VenueBookSnapshot) =>
      createVenueMmMidSource({
        adapter: { snapshotBook: vi.fn(async () => snapshot) },
        resolveSymbol: () => 'BTC/USDT',
        now: readNow,
      })('m1');

    it('refuses a dust book — two 1-wei orders do not mint a seed mid', async () => {
      const dust = venueBook({ bid: ['1000', '0.000000000000000001'], ask: ['3000', '0.000000000000000001'] });
      expect(await midFor(dust)).toBeNull();
    });

    it('refuses when only ONE side is dust — a one-sided book has one honest answer', async () => {
      const halfDust = venueBook({ bid: ['100', '5'], ask: ['102', '0.000000000000000001'] });
      expect(await midFor(halfDust)).toBeNull();
    });

    it('refuses a stale book — a four-hour-old snapshot is a memory, not a quote', async () => {
      const stale = venueBook({
        bid: ['100', '5'],
        ask: ['102', '5'],
        observedAt: new Date(NOW.getTime() - 4 * 60 * 60 * 1_000),
      });
      expect(await midFor(stale)).toBeNull();
    });

    it('refuses a snapshot with no observedAt — never substitutes our clock', async () => {
      expect(await midFor(unstampedBook({ bid: ['100', '5'], ask: ['102', '5'] }))).toBeNull();
    });

    it('refuses a book stamped in the future — a clock problem is how staleness passes', async () => {
      const future = venueBook({
        bid: ['100', '5'],
        ask: ['102', '5'],
        observedAt: new Date(NOW.getTime() + 10 * 60 * 1_000),
      });
      expect(await midFor(future)).toBeNull();
    });

    it('a deep, fresh book still yields its mid', async () => {
      const deep = venueBook({ bid: ['30000', '2'], ask: ['30010', '2'], observedAt: new Date(NOW.getTime() - 5_000) });
      expect(priceOf(await midFor(deep))).toBe('30005');
    });

    it('a book just inside the age limit still yields its mid', async () => {
      const nearlyStale = venueBook({ bid: ['100', '5'], ask: ['102', '5'], observedAt: new Date(NOW.getTime() - 299_000) });
      expect(await midFor(nearlyStale)).not.toBeNull();
    });
  });

  it('honours an injected notional floor without a second constant', async () => {
    const adapter = { snapshotBook: vi.fn(async () => healthyBook()) };
    const strict = createVenueMmMidSource({
      adapter,
      resolveSymbol: () => 'BTC/USDT',
      depthPolicy: { minBestLevelNotional: '10000' },
      now: readNow,
    });
    expect(await strict('m1')).toBeNull();
  });
});

describe('chainMmMidSources', () => {
  it('prefers first non-null', async () => {
    const chain = chainMmMidSources(
      () => null,
      () => AcceptedMmMid.configured('50'),
      () => AcceptedMmMid.configured('99'),
    );
    expect(priceOf(await chain('x'))).toBe('50');
  });
});

describe('createMmMidSourceFromConfig', () => {
  it('config only when midFromVenue off', async () => {
    const src = createMmMidSourceFromConfig({
      midsEnv: 'm1:42',
      midFromVenue: false,
      venueAdapter: {
        snapshotBook: vi.fn(async () => {
          throw new Error('should not call');
        }),
      },
      resolveVenueSymbol: () => 'BTC/USDT',
    });
    expect(priceOf(await src('m1'))).toBe('42');
    expect(await src('m2')).toBeNull();
  });

  it('falls through to venue when config missing and midFromVenue on', async () => {
    const src = createMmMidSourceFromConfig({
      midsEnv: '',
      midFromVenue: true,
      venueAdapter: { snapshotBook: vi.fn(async () => venueBook({ bid: ['200', '5'], ask: ['200', '5'] })) },
      resolveVenueSymbol: (id) => (id === 'm1' ? 'BTC/USDT' : null),
      now: readNow,
    });
    expect(await src('m1')).not.toBeNull();
    expect(await src('m2')).toBeNull();
  });

  it('config beats venue', async () => {
    const src = createMmMidSourceFromConfig({
      midsEnv: 'm1:10',
      midFromVenue: true,
      venueAdapter: { snapshotBook: vi.fn(async () => venueBook({ bid: ['999', '5'], ask: ['999', '5'] })) },
      resolveVenueSymbol: () => 'BTC/USDT',
      now: readNow,
    });
    expect(priceOf(await src('m1'))).toBe('10');
  });

  it('null venue adapter with midFromVenue → config only', async () => {
    const src = createMmMidSourceFromConfig({
      midsEnv: '',
      midFromVenue: true,
      venueAdapter: null,
      resolveVenueSymbol: () => 'BTC/USDT',
    });
    expect(await src('m1')).toBeNull();
  });

  it('leaves the ops mid map ungated — a typed price has no book to check', async () => {
    const src = createMmMidSourceFromConfig({
      midsEnv: 'm1:0.000000000000000001',
      midFromVenue: false,
      venueAdapter: null,
      resolveVenueSymbol: () => null,
    });
    expect(priceOf(await src('m1'))).toBe('0.000000000000000001');
  });
});

describe('createVenueMmMidSource from MaintainedBook port', () => {
  const twoSided = {
    bestBid: parseAmount('100'),
    bestAsk: parseAmount('102'),
    bestBidQty: parseAmount('5'),
    bestAskQty: parseAmount('5'),
    spread: parseAmount('2'),
    mid: parseAmount('101'),
  };
  const observedAt = new Date(NOW.getTime() - 1_000);

  it('mids a servable sequenced top and does not poll snapshotBook', async () => {
    const snapshotBook = vi.fn(async () => healthyBook());
    const src = createVenueMmMidSource({
      adapter: { snapshotBook },
      resolveSymbol: () => 'BTC/USDT',
      now: readNow,
      bookForSymbol: () => ({
        servable: true,
        top: () => twoSided,
        observedAt: () => observedAt,
      }),
    });
    expect(await src('m1')).not.toBeNull();
    expect(snapshotBook).not.toHaveBeenCalled();
  });

  it('withholds while the feed is desynced — never invents a seed mid from a gap', async () => {
    const src = createVenueMmMidSource({
      adapter: { snapshotBook: vi.fn(async () => healthyBook()) },
      resolveSymbol: () => 'BTC/USDT',
      now: readNow,
      bookForSymbol: () => ({
        servable: false,
        top: () => twoSided,
        observedAt: () => observedAt,
      }),
    });
    expect(await src('m1')).toBeNull();
  });

  it('refuses an Invalid Date observedAt and still mids a finite one', async () => {
    const maintained = (at: Date) =>
      createVenueMmMidSource({
        adapter: { snapshotBook: vi.fn(async () => healthyBook()) },
        resolveSymbol: () => 'BTC/USDT',
        now: readNow,
        bookForSymbol: () => ({
          servable: true,
          top: () => twoSided,
          observedAt: () => at,
        }),
      });

    expect(await maintained(new Date(Number.NaN))('m1')).toBeNull();

    const finite = await maintained(observedAt)('m1');
    expect(finite).not.toBeNull();
    expect(priceOf(finite)).toBe('101');
    expect(finite?.provenance).toBe('venue');
  });
});

import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { VenueBookSnapshot } from '@intafaced/venue-contracts';
import { markSourceFromBook } from './mark-source.js';
import { markSourceFromDepth } from './mark-from-depth.js';
import { markSourceFromVenuePublicBook, markSourcePrefer } from './mark-from-venue.js';
import type { EngineDepth } from '../spot/matching-client.js';
import { DEFAULT_FUTURES_MARK_POLICY, acceptableForLiquidation, acceptableForMarking } from './mark-policy.js';

const AT = new Date('2030-01-01T00:00:00.000Z');
const seconds = (n: number) => n * 1_000;
const agoBy = (ms: number) => new Date(AT.getTime() - ms);

function venueBook(observedAt: unknown, over?: { bids?: [string, string][]; asks?: [string, string][] }): VenueBookSnapshot {
  const level = ([p, q]: [string, string]) => [parseAmount(p), parseAmount(q)] as const;
  return {
    venueId: 'binance-spot',
    symbol: 'BTC/USDT',
    bids: (over?.bids ?? [['99000', '1']]).map(level),
    asks: (over?.asks ?? [['101000', '1']]).map(level),
    sequence: 1,
    sequenced: true,
    observedAt: observedAt as Date,
  };
}

function venueSource(snapshot: VenueBookSnapshot | (() => VenueBookSnapshot)) {
  return markSourceFromVenuePublicBook({
    adapter: { snapshotBook: async () => (typeof snapshot === 'function' ? snapshot() : snapshot) },
    resolveSymbol: () => 'BTC/USDT',
  });
}

describe('the venue mark carries the venue book’s own observation time', () => {
  it('a four-hour-old book is REFUSED — it used to clear a sixty-second gate', async () => {
    const src = venueSource(venueBook(agoBy(4 * 60 * 60 * 1000)));

    const q = await src.quote({ marketId: 'm1', at: AT });
    expect(q).not.toBeNull();
    expect(q!.asOf.getTime()).toBe(AT.getTime() - 4 * 60 * 60 * 1000);
    expect(q!.asOf.getTime()).not.toBe(AT.getTime());

    const liq = acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY);
    expect(liq.ok).toBe(false);
    expect(liq.code).toBe('trade.mark_unusable');
    expect(liq.reason).toContain('mark is 14400s old, limit 300s');
    expect(acceptableForMarking(q!, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(false);

    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('a book observed one second ago still passes both gates and still prices', async () => {
    const src = venueSource(venueBook(agoBy(seconds(1))));

    const q = await src.quote({ marketId: 'm1', at: AT });
    expect(q!.quality).toBe('mid');
    expect(acceptableForMarking(q!, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(true);
    expect(acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(true);
    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBe('100000');
  });

  it('at two minutes old it may value a position but may not liquidate one', async () => {
    const src = venueSource(venueBook(agoBy(seconds(120))));
    const q = await src.quote({ marketId: 'm1', at: AT });

    expect(acceptableForMarking(q!, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(true);
    const liq = acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY);
    expect(liq.ok).toBe(false);
    expect(liq.reason).toContain('liquidation limit 60s');
    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('a snapshot with no observedAt is refused, not stamped with ours', async () => {
    const src = venueSource(venueBook(undefined));
    expect(await src.quote({ marketId: 'm1', at: AT })).toBeNull();
    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('an Invalid Date observedAt is refused — NaN passes every age comparison', async () => {
    expect(await venueSource(venueBook(new Date('not-a-date'))).quote({ marketId: 'm1', at: AT })).toBeNull();
    expect(await venueSource(venueBook(AT.getTime())).quote({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('a stale venue book falls through to matching depth rather than going dark', async () => {
    const depth: EngineDepth & { observedAt: Date } = {
      bids: [['1999', '10']],
      asks: [['2001', '10']],
      sequence: 7,
      observedAt: AT,
    };
    const src = markSourcePrefer(
      venueSource(venueBook(agoBy(4 * 60 * 60 * 1000))),
      markSourceFromDepth(async () => depth),
    );

    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBe('2000');
    const q = await src.quote!({ marketId: 'm1', at: AT });
    expect(q!.asOf.getTime()).toBe(AT.getTime());
    expect(acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(true);
  });

  it('a venue book that clears marking but not liquidation still wins the preference', async () => {
    const depth: EngineDepth & { observedAt: Date } = {
      bids: [['1999', '10']],
      asks: [['2001', '10']],
      sequence: 7,
      observedAt: AT,
    };
    const src = markSourcePrefer(
      venueSource(venueBook(agoBy(seconds(120)))),
      markSourceFromDepth(async () => depth),
    );

    const q = await src.quote!({ marketId: 'm1', at: AT });
    expect(q!.asOf.getTime()).toBe(AT.getTime() - seconds(120));
    expect(acceptableForMarking(q!, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(true);
    expect(acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(false);
    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBe('2000');
  });

  it('both sources unusable → the primary’s quote survives so the refusal can say why', async () => {
    const empty: EngineDepth = { bids: [], asks: [], sequence: 1 };
    const src = markSourcePrefer(
      venueSource(venueBook(agoBy(4 * 60 * 60 * 1000))),
      markSourceFromDepth(async () => empty),
    );

    const q = await src.quote!({ marketId: 'm1', at: AT });
    expect(q).not.toBeNull();
    expect(acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY).reason).toContain('14400s old');
    expect(await src.markPrice({ marketId: 'm1', at: AT })).toBeNull();
  });
});

describe('markSourceFromBook precedence: the book’s stamp beats every clock', () => {
  it('observedAt outranks the injected now() override', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: '100', bestAsk: '102', last: null, observedAt: agoBy(seconds(90)) }),
      now: () => AT,
    });
    const q = await src.quote({ marketId: 'm1', at: AT });
    expect(q!.asOf.getTime()).toBe(AT.getTime() - seconds(90));
    expect(acceptableForLiquidation(q!, null, AT, DEFAULT_FUTURES_MARK_POLICY).ok).toBe(false);
  });

  it('a reader with no stamp of its own gets no quote — the injected clock is not stored', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: '100', bestAsk: '102', last: null }),
      now: () => agoBy(seconds(90)),
    });
    expect(await src.quote({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('a reader that hands back an unusable stamp gets no quote at all', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: '100', bestAsk: '102', last: null, observedAt: new Date(Number.NaN) }),
    });
    expect(await src.quote({ marketId: 'm1', at: AT })).toBeNull();
  });

  it('a one-sided book’s `last` quote carries the stamp as well', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: null, bestAsk: null, last: '77', observedAt: agoBy(seconds(200)) }),
    });
    const q = await src.quote({ marketId: 'm1', at: AT });
    expect(q!.quality).toBe('last');
    expect(q!.asOf.getTime()).toBe(AT.getTime() - seconds(200));
  });
});

describe('matching depth without an observation time is not a quote', () => {
  it('a depth book with no observedAt yields no quote', async () => {
    const depth: EngineDepth = { bids: [['1999', '10']], asks: [['2001', '10']], sequence: 1 };
    const q = await markSourceFromDepth(async () => depth).quote({ marketId: 'm1', at: AT });
    expect(q).toBeNull();
  });

  it('an hour of no sequence movement is not stamped fresh by the caller clock', async () => {
    let depth: EngineDepth = { bids: [['1999', '10']], asks: [['2001', '10']], sequence: 42 };
    const src = markSourceFromDepth(async () => depth);
    const first = await src.quote({ marketId: 'm1', at: agoBy(seconds(3600)) });
    depth = { ...depth };
    const later = await src.quote({ marketId: 'm1', at: AT });

    expect(first).toBeNull();
    expect(later).toBeNull();
  });
});

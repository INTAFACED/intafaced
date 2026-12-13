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
});

describe('markSourceFromBook precedence: the book’s stamp beats every clock', () => {
  it('a reader with no stamp of its own gets no quote — the injected clock is not stored', async () => {
    const src = markSourceFromBook({
      readBook: async () => ({ bestBid: '100', bestAsk: '102', last: null }),
      now: () => agoBy(seconds(90)),
    });
    expect(await src.quote({ marketId: 'm1', at: AT })).toBeNull();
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

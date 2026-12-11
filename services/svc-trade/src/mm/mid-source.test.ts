import { describe, expect, it, vi } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { VenueBookSnapshot } from '@intafaced/venue-contracts';
import { createVenueMmMidSource } from './mid-source.js';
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


const healthyBook = () => venueBook({ bid: ['100', '5'], ask: ['102', '5'] });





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

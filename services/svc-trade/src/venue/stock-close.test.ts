import { describe, expect, it } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { homeTermsAt } from '@intafaced/venue-hyperliquid';
import type { UserVenueDoor } from './user-venue-door.js';
import { VenueDayLines, type DayLineStore } from './venue-day-lines.js';

const HOUR = 3_600_000;
const SYMBOL = 'NVDA-PERP';
const priceAt = (openAt: number) => parseAmount(String(100 + ((openAt / HOUR) % 1000)));

type Shown = Awaited<ReturnType<UserVenueDoor['markets']>>['value'][number];

/** The keeper as the service runs it: the real calendar, and a venue whose candle prices say which hour they are of. */
function keeperAt(start: string) {
  let now = new Date(start);
  let answers = true;
  const store: DayLineStore = { all: async () => new Map(), save: async () => undefined };
  type Door = ConstructorParameters<typeof VenueDayLines>[0]['door'];
  const door = partial<Door>({
    markets: async () => ({
      venueId: 'venue',
      asOf: now,
      value: [
        partial<Shown>({
          symbol: SYMBOL,
          listing: partial<Shown['listing']>({ open: true, delisted: false }),
          ...homeTermsAt(now)('xyz:NVDA'),
        }),
      ],
    }),
    publicTickers: async () => ({ venueId: 'venue', asOf: now, test: true, value: {} }),
    marketCandles: async ({ limit }) => {
      if (!answers) throw new Error('no answer');
      const end = Math.floor(now.getTime() / HOUR) * HOUR;
      const value = Array.from({ length: limit }, (_, i) => {
        const openAt = end - (limit - 1 - i) * HOUR;
        const price = priceAt(openAt);
        return { openAt: new Date(openAt), openPrice: price, highPrice: price, lowPrice: price, closePrice: price, baseVolume: price };
      });
      return { venueId: 'venue', asOf: now, test: true, value };
    },
  });
  const lines = new VenueDayLines({ door, store, now: () => now });
  return {
    lines,
    to: (at: string) => (now = new Date(at)),
    silent: () => (answers = false),
    since: () => {
      const { session } = homeTermsAt(now)('xyz:NVDA');
      const closedAt = session.known ? session.value.schedule?.lastCloseAt : undefined;
      return closedAt ? lines.sinceClose('venue', SYMBOL, closedAt) : null;
    },
  };
}

const lastHourBefore = (close: string) => formatAmount(priceAt(Date.parse(close) - HOUR));

describe('what a US stock’s change counts from', () => {
  // Catches: a trader reading a change since the wrong day's close, after a holiday, a half day or a weekend, or against the price of another hour; both are only numbers, so nothing else notices.
  it.each([
    ['a Wednesday morning', '2026-12-16T15:10:00Z', '2026-12-15T21:00:00.000Z'],
    ['just before the close', '2026-12-16T20:59:00Z', '2026-12-15T21:00:00.000Z'],
    ['just after the close', '2026-12-16T21:01:00Z', '2026-12-16T21:00:00.000Z'],
    ['the Monday after Christmas, when Thursday closed at one', '2026-12-28T15:00:00Z', '2026-12-24T18:00:00.000Z'],
    ['the day after a Monday holiday', '2027-01-19T15:00:00Z', '2027-01-15T21:00:00.000Z'],
    ['summer time', '2027-06-22T15:00:00Z', '2027-06-21T20:00:00.000Z'],
  ])('%s', async (_, now, close) => {
    const keeper = keeperAt(now);
    await keeper.lines.tick();
    expect(keeper.since()).toEqual({ at: close, price: lastHourBefore(close) });
    const { lines } = await keeper.lines.answer();
    expect(lines[SYMBOL]!.openAt).toHaveLength(25);
  });

  // Catches: yesterday's price shown under today's close, or a day's change under the close's name, when the exchange doesn't answer after the bell.
  it('until the new close is read the one before stands with its own time, and after an hour the change is unknown', async () => {
    const keeper = keeperAt('2026-12-16T20:30:00Z');
    await keeper.lines.tick();
    const tuesday = { at: '2026-12-15T21:00:00.000Z', price: lastHourBefore('2026-12-15T21:00:00Z') };
    keeper.silent();
    keeper.to('2026-12-16T21:05:00Z');
    await expect(keeper.lines.tick()).rejects.toThrow('no answer');
    expect(keeper.since()).toEqual(tuesday);
    keeper.to('2026-12-16T22:05:00Z');
    expect(keeper.since()).toEqual({ at: '2026-12-16T21:00:00.000Z', price: null });
  });
});

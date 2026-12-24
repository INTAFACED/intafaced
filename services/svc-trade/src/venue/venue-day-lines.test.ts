import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import { VenueDayLines, type DayLineStore } from './venue-day-lines.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
type Door = ConstructorParameters<typeof VenueDayLines>[0]['door'];
type Markets = Awaited<ReturnType<Door['markets']>>;
type Candles = Awaited<ReturnType<Door['marketCandles']>>;
type Asked = Parameters<Door['marketCandles']>[0];

/**
 * One market that began `began`, whose price is the number of its hour or day since 1970. `quiet`: days in which nobody traded. `filled`:
 * from when the exchange shows higher prices that nobody traded at there.
 */
function exchange(began: number, quiet: readonly number[] = [], filled = began) {
  const asked: Asked[] = [];
  const it = { now: Date.parse('2026-12-24T10:20:00Z'), down: false, asked };
  const listed = partial<Markets['value'][number]>({
    symbol: 'BTC-PERP',
    listing: partial<Markets['value'][number]['listing']>({ open: true, delisted: false }),
    session: { known: false },
  });
  const door: Door = {
    markets: async () => partial<Markets>({ venueId: 'v', value: [listed] }),
    publicTickers: async () => partial<Awaited<ReturnType<Door['publicTickers']>>>({ value: {} }),
    marketCandles: async (read) => {
      asked.push(read);
      if (it.down) throw new Error('no answer');
      const step = read.interval === '1h' ? HOUR : DAY;
      const end = Math.min(read.openBefore?.getTime() ?? Infinity, (Math.floor(it.now / step) + 1) * step);
      const value: Candles['value'][number][] = [];
      for (let at = Math.max(filled, end - read.limit * step); at < end; at += step) {
        if (step === DAY && quiet.includes(at)) continue;
        const price = parseAmount(String(at / step));
        value.push({
          openAt: new Date(at),
          openPrice: price,
          highPrice: price + parseAmount(at < began ? '1000000' : '0.5'),
          lowPrice: price,
          closePrice: price,
          baseVolume: at < began ? 0n : 1n,
        });
      }
      return partial<Candles>({ value });
    },
  };
  return Object.assign(it, { door });
}
function memory(): DayLineStore {
  const kept = new Map<string, Parameters<DayLineStore['save']>[2]>();
  return { all: async () => new Map(kept), save: async (_venue, symbol, line) => void kept.set(symbol, line) };
}
const ticks = async (lines: VenueDayLines, many: number) => {
  for (let i = 0; i < many; i += 1) await lines.tick();
};
const daysOf = async (lines: VenueDayLines) => (await lines.days()).markets['BTC-PERP'];
const day = (iso: string) => Date.parse(iso) / DAY;

describe('the last three months of every market', () => {
  // Catches: a week, a month or a highest price worked out from the wrong day, or from before the market traded here, which types can't see.
  it('reads every day once, then only the day that ended, and leaves a day without a trade empty', async () => {
    const market = exchange(Date.parse('2023-03-01T00:00:00Z'), [Date.parse('2026-12-20T00:00:00Z')], Date.parse('2020-08-19T00:00:00Z'));
    const store = memory();
    const lines = new VenueDayLines({ door: market.door, store, now: () => new Date(market.now) });
    // The hours and two pages of days, one read each. The days say nothing until the third page finds the market's first one.
    await ticks(lines, 3);
    expect(market.asked.map((one) => one.interval)).toEqual(['1h', '1d', '1d']);
    expect(await daysOf(lines)).toBeUndefined();
    await ticks(lines, 3);
    expect(market.asked).toHaveLength(4);
    const now = (await daysOf(lines))!;
    expect(now.since).toBe('2023-03-01T00:00:00.000Z');
    expect(now.close).toHaveLength(92);
    expect(now.close.at(-1)).toBe(String(day('2026-12-23T00:00:00Z')));
    expect(now.close.at(-4)).toBeNull();
    expect(now.top).toEqual({ at: '2026-12-23T00:00:00.000Z', price: String(day('2026-12-23T00:00:00Z') + 0.5) });
    // 24 December 10:20 less seven days lies in the hour from 10 to 11, so the last price known then is the close of the one before.
    expect(now.weekAgo).toEqual({ at: '2026-12-17T10:00:00.000Z', price: String(Date.parse('2026-12-17T09:00:00Z') / HOUR) });

    market.now += DAY;
    market.asked.length = 0;
    const later = new VenueDayLines({ door: market.door, store, now: () => new Date(market.now) });
    await ticks(later, 3);
    expect(market.asked.filter((one) => one.interval === '1d')).toEqual([{ symbol: 'BTC-PERP', interval: '1d', limit: 2 }]);
    const next = (await daysOf(later))!;
    expect(next.close).toHaveLength(92);
    expect(next.close.at(-1)).toBe(String(day('2026-12-24T00:00:00Z')));
    expect(next.close.at(-5)).toBeNull();
    expect(next.since).toBe(now.since);
  });

  // Catches: an exchange that doesn't answer turning a known past into an empty one, or an old price into the price of a week ago.
  it('keeps the days that are over when the exchange stops answering, and no longer says what it cost a week ago', async () => {
    const market = exchange(Date.parse('2026-12-01T00:00:00Z'));
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now) });
    market.down = true;
    await expect(lines.tick()).rejects.toThrow('no answer');
    expect(await lines.days()).toEqual({ kept: true, markets: {} });
    market.down = false;
    market.now += 60_000;
    await ticks(lines, 2);
    const before = (await daysOf(lines))!;
    expect(before.close).toHaveLength(23);
    market.down = true;
    market.now += 30 * HOUR;
    await expect(lines.tick()).rejects.toThrow('no answer');
    expect(await daysOf(lines)).toEqual({ ...before, weekAgo: null });
  });

  // Catches: a day that wasn't over when its page was read, kept with the price of that moment as its close.
  it('begins a market again when midnight passes between two of its pages', async () => {
    const market = exchange(Date.parse('2025-03-01T00:00:00Z'));
    market.now = Date.parse('2026-12-24T23:59:00Z');
    const lines = new VenueDayLines({ door: market.door, store: memory(), now: () => new Date(market.now) });
    await ticks(lines, 2);
    market.now += 2 * 60_000;
    market.asked.length = 0;
    await ticks(lines, 2);
    expect(market.asked.map((one) => one.openBefore?.toISOString() ?? null)).toEqual([null, '2025-11-21T00:00:00.000Z']);
    expect((await daysOf(lines))!.close.at(-1)).toBe(String(day('2026-12-24T00:00:00Z')));
  });
});

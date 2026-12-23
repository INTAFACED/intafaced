import { describe, expect, it } from 'vitest';
import { dayRange, queue, slippageBps } from './figures';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-23T00:30:00.000Z');
const candle = (hoursAgo: number, highPrice: string, lowPrice: string) => ({
  openAt: new Date(Date.parse('2026-12-23T00:00:00.000Z') - hoursAgo * HOUR).toISOString(),
  openPrice: lowPrice,
  highPrice,
  lowPrice,
  closePrice: highPrice,
  baseVolume: '1',
});

describe('what a size costs in the book', () => {
  const book = {
    asks: [
      { price: '100', size: '10' },
      { price: '101', size: '1000' },
    ],
    bids: [{ price: '99', size: '20' }],
  };
  it('costs nothing at the best price, and more where the order runs deeper', () => {
    const cost = slippageBps(book);
    expect(cost['1000']?.buy).toBe('0');
    // 1,000 at 100 and 4,000 at 101: 49.60396 coins for 5,000
    expect(Number(cost['5000']?.buy)).toBeCloseTo(79.84, 2);
  });
  it('says nothing about a size the book cannot fill', () => {
    const cost = slippageBps(book);
    expect(cost['5000']?.sell).toBeNull();
    expect(cost['1000000']?.buy).toBeNull();
    expect(slippageBps({ asks: [], bids: [] })['1000']).toEqual({ buy: null, sell: null });
  });
});

describe('the range of the last 24 hours', () => {
  it('counts the candle the day began in, and nothing before it', () => {
    const rows = [candle(26, '900', '1'), candle(25, '800', '2'), candle(24, '110', '90'), candle(3, '120', '95'), candle(0, '105', '99')];
    expect(dayRange(rows, HOUR, NOW)).toEqual({ high: '120', low: '90' });
  });
  it('is not known while the candles begin later', () => {
    expect(dayRange([candle(5, '120', '95'), candle(0, '105', '99')], HOUR, NOW)).toBeNull();
    expect(dayRange([], HOUR, NOW)).toBeNull();
  });
});

it('runs only so many at once, lets the first one through, and goes on after a failure', async () => {
  const inTurn = queue(1);
  const order: string[] = [];
  const run = (name: string, first?: boolean) =>
    inTurn(async () => {
      order.push(name);
      await Promise.resolve();
      if (name === 'a') throw new Error('refused');
    }, first).catch(() => undefined);
  await Promise.all([run('a'), run('b'), run('c'), run('front', true)]);
  expect(order).toEqual(['a', 'front', 'b', 'c']);
});

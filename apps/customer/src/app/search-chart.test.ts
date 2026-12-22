import { describe, expect, it } from 'vitest';
import { cardChart, changeAcross, lastDailyClose, pointsOf, yearPart } from './search-chart';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 22, 9);
const daily = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    openAt: new Date(Math.floor(NOW / DAY) * DAY - (count - 1 - i) * DAY).toISOString(),
    openPrice: String(100 + i),
    closePrice: String(101 + i),
  }));

describe('the small chart on a coin', () => {
  // Catches: "1D" drawing two days when a venue answers with more hours than were asked for.
  it('draws the last 24 hours for a day, however many hours came back', () => {
    const hours = Array.from({ length: 60 }, (_, i) => ({
      openAt: new Date(NOW - (59 - i) * 3_600_000).toISOString(),
      openPrice: '1',
      closePrice: String(i),
    }));
    const points = pointsOf('1D', hours, undefined);
    expect(points).toHaveLength(24);
    expect(points?.at(-1)?.price).toBe('59');
  });

  // Catches: a coin listed last month labelled with a year’s change.
  it('cuts the week, month and year out of the same daily prices, and says when a coin is younger than that', () => {
    const year = daily(40);
    expect(pointsOf('1W', undefined, year)).toHaveLength(7);
    expect(yearPart('1M', year).whole).toBe(true);
    expect(yearPart('1Y', year)).toMatchObject({ whole: false });
    expect(yearPart('1Y', year).candles).toHaveLength(40);
    expect(pointsOf('1D', undefined, year)).toBeUndefined();
  });

  // Catches: today's unfinished candle being shown as the last close.
  it('takes the last close from the last finished UTC day', () => {
    expect(lastDailyClose(daily(3), NOW)).toBe('102');
    expect(lastDailyClose(daily(1), NOW)).toBeNull();
  });

  // Catches: the day’s change counted from the first close, which leaves out the first hour.
  it('reads the move from the first open to the last close', () => {
    expect(
      changeAcross([
        { openAt: '', openPrice: '100', closePrice: '90' },
        { openAt: '', openPrice: '90', closePrice: '125' },
      ]),
    ).toBe('0.25');
    expect(changeAcross([])).toBeNull();
  });

  // Catches: a close far from today’s prices flattening the line, or a price step drawn outside the plot.
  it('draws whole price steps inside the plot, and no close line that would squash the prices', () => {
    const points = [58500, 60000, 58847].map((price, i) => ({ at: i, price: String(price) }));
    const chart = cardChart(points, '59146');
    expect(chart?.prices.map((line) => line.text)).toEqual(['58,500', '59,000', '59,500', '60,000']);
    expect(chart?.prices.every(({ y }) => y >= 0 && y <= 100)).toBe(true);
    expect(chart?.level).toBeGreaterThan(0);
    expect(cardChart(points, '10')?.level).toBeNull();
    expect(cardChart(points.slice(0, 1), null)).toBeNull();
    expect(
      cardChart(
        [1, 1].map((price, at) => ({ at, price: String(price) })),
        null,
      )?.prices.length,
    ).toBeGreaterThan(0);
  });
});

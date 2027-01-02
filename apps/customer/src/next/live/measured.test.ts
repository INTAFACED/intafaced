import { expect, it } from 'vitest';
import { riskedFor, tradeResults, withRisk } from '../base/trade-results';
import type { Trade } from '../plug';
import { measureOf, withRows } from './measured';

type Told = Parameters<typeof measureOf>[0];
const told = (over: Partial<Told> = {}): Told => ({
  side: 'long',
  entryPrice: '100',
  plannedStop: '95',
  risk: '10',
  excursion: {
    interval: '1m',
    complete: true,
    mae: { price: '98.8', perUnit: '1.2', usd: '2.4', pct: '1.2' },
    mfe: { price: '103.4', perUnit: '3.4', usd: '6.8', pct: '3.4' },
  },
  fills: [
    { fillId: 'in', opening: true },
    { fillId: 'half', opening: false },
    { fillId: 'out', opening: false },
  ],
  ...over,
});

it('takes the risk of the first stop, and how far the price went, for the trade its last closing fill ended', () => {
  expect(measureOf(told())).toEqual(['out', { risk: '10', against: '0.012', favour: '0.034' }]);
  expect(measureOf(told({ plannedStop: null, risk: null }))![1].risk).toBeNull();
  // Not every minute of it is listed: nobody knows how far it went, and that is never nothing.
  expect(measureOf(told({ excursion: { interval: '1m', complete: false, mae: null, mfe: null } }))![1]).toMatchObject({
    against: null,
    favour: null,
  });
});

// Catches: a first stop set above the entry of a long, to keep a gain, counted as money at risk.
it('a first stop on the winning side risked nothing', () => {
  expect(measureOf(told({ plannedStop: '105' }))![1].risk).toBeNull();
  expect(measureOf(told({ side: 'short', plannedStop: '95' }))![1].risk).toBeNull();
  expect(measureOf(told({ side: 'short', plannedStop: '105' }))![1].risk).toBe('10');
});

// Catches: a trade without a stop pulling the average for each dollar at risk towards nothing.
it('averages only the trades that risked something, and says how many those were', () => {
  const trade = (closingFillId: string, result: string) =>
      ({ id: closingFillId, closingFillId, market: 'BTC-PERP', side: 'long', result, closedAt: 1 }) as Trade,
    measured = withRows(new Map(), [measureOf(told())!, ['b', { risk: '4', against: null, favour: null }]]),
    all = withRisk([trade('out', '15'), trade('b', '-4'), trade('none', '100')], measured);
  expect(all.map(riskedFor)).toEqual(['1.5', '-1', null]);
  expect(tradeResults(all)).toMatchObject({ averageR: '0.25', risked: 2, count: 3, average: '37' });
  expect(tradeResults([all[2]!])).toMatchObject({ averageR: null, risked: 0 });
});

it('keeps the same list while nothing in it is new', () => {
  const row = measureOf(told())!,
    was = withRows(new Map(), [row]);
  expect(withRows(was, [measureOf(told())!])).toBe(was);
  expect(withRows(was, [['b', { risk: null, against: null, favour: null }]]).size).toBe(2);
});

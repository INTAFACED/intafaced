import { describe, expect, it } from 'vitest';
import type { PriceAlert } from '../../notifications/notify-api';
import { alertHandleStarts, alertsOnMarket } from './chart-alerts';

const ME = 'user-1';
const alert = (over: Partial<PriceAlert>): PriceAlert => ({
  id: '00000000-0000-4000-8000-000000000001',
  userId: ME,
  marketId: 'btc-usdt',
  kind: 'price',
  direction: 'above',
  targetPrice: '65000',
  status: 'active',
  firedAt: null,
  createdAt: '2026-11-07T00:00:00Z',
  ...over,
});
const markets = [
  { id: 'btc-usdt', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' },
  { id: 'eth-usdt', symbol: 'ETH/USDT', label: 'ETH/USDT', quote: 'USDT', tickSize: '0.01' },
];

describe('alertsOnMarket', () => {
  it("draws the person's open price alerts on the chart's market only", () => {
    const rows = [
      alert({ id: 'a' }),
      alert({ id: 'b', status: 'stopped' }),
      alert({ id: 'c', status: 'fired' }),
      alert({ id: 'd', status: 'cancelled' }),
      alert({ id: 'e', status: 'expired' }),
      alert({ id: 'f', marketId: 'eth-usdt' }),
      alert({ id: 'g', userId: 'someone-else' }),
      alert({ id: 'h', kind: 'funding' }),
    ];
    expect(alertsOnMarket(rows, markets, 'BTC/USDT', ME).map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('draws nothing for a market the listing does not name, or when signed out', () => {
    expect(alertsOnMarket([alert({})], markets, 'SOL/USDT', ME)).toEqual([]);
    expect(alertsOnMarket([alert({})], markets, 'BTC/USDT', null)).toEqual([]);
  });
});

describe('alertHandleStarts: where an alert handle sits on its line (#13362)', () => {
  const handle = (top: number, width = 100) => ({ top, bottom: top + 20, width });
  it('starts at the line’s inline start when nothing else is at its height', () => {
    expect(alertHandleStarts([handle(100)], [{ start: 8, end: 120, top: 200, bottom: 224 }], 8, 8)).toEqual([8]);
  });
  it('sits past every label at its height, the position’s entry and its Breakeven key alike', () => {
    const entry = { start: 8, end: 120, top: 95, bottom: 119 };
    const breakeven = { start: 8, end: 90, top: 118, bottom: 140 };
    expect(alertHandleStarts([handle(100)], [entry, breakeven], 8, 8)).toEqual([128]);
    // A label passed first that the move lands on is passed too.
    expect(alertHandleStarts([handle(100)], [{ start: 130, end: 200, top: 100, bottom: 120 }, entry], 8, 8)).toEqual([208]);
  });
  it('sets two alerts at one price side by side, never one over the other', () => {
    expect(alertHandleStarts([handle(100, 150), handle(105, 150)], [], 8, 8)).toEqual([8, 166]);
  });
});

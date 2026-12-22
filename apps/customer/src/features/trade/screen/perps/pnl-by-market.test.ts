import { expect, it } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../venue-api';
import { dayResults, monthSum } from './day-results';
import { pnlByMarket } from './pnl-by-market';

let n = 0;
const fill = (symbol: string, side: 'buy' | 'sell', filledAt: string, realisedPnl: string | null, feeAsset = 'USDC-PERP') =>
  ({
    fillId: `f${++n}`,
    venueClientOrderId: null,
    symbol,
    side,
    price: '100',
    amount: '1',
    role: 'taker',
    venueFee: '0.3',
    builderFee: '0.1',
    feeAsset,
    realisedPnl,
    filledAt,
  }) as VenueFill;
const FILLS = [
  fill('BTC-PERP', 'buy', '2026-12-08T08:00:00Z', null),
  fill('BTC-PERP', 'sell', '2026-12-08T10:00:00Z', '5'),
  fill('ETH-PERP', 'buy', '2026-12-09T08:00:00Z', null),
  fill('ETH-PERP', 'sell', '2026-12-09T10:00:00Z', '0.5'),
];
const PAID = [{ symbol: 'BTC-PERP', side: 'long', periodAt: '2026-12-08T09:00:00Z', amount: '-1', asset: 'USDC' }] as VenueFundingPayment[];
const FROM = Date.parse('2026-12-01T00:00:00Z');
const NOW = Date.parse('2026-12-10T12:00:00Z');

// Catches: the by-market list and the calendar giving two different results for the same fills.
it('adds up to the same result by market and by day', () => {
  const { rows, total } = pnlByMarket(FILLS, PAID, 'USDC', FROM);
  expect(rows).toEqual([
    { symbol: 'BTC-PERP', trades: 1, won: 1, realised: '5', fees: '0.8', funding: '-1', net: '3.2' },
    { symbol: 'ETH-PERP', trades: 1, won: 0, realised: '0.5', fees: '0.8', funding: '0', net: '-0.3' },
  ]);
  expect(total).toEqual({ trades: 2, won: 1, realised: '5.5', fees: '1.6', funding: '-1', net: '2.9' });
  expect(monthSum(dayResults(FILLS, '2026-12', 'USDC', NOW, PAID))).toEqual({ result: '2.9', up: 1, down: 1, unknown: 0 });
});

// Catches: an unknown fee or funding counted as zero.
it('says a figure is unknown when a fee is in another asset or funding was not read', () => {
  expect(pnlByMarket([fill('BTC-PERP', 'sell', '2026-12-08T10:00:00Z', '5', 'HYPE')], PAID, 'USDC', FROM).total).toMatchObject({
    fees: null,
    net: null,
  });
  expect(pnlByMarket(FILLS, null, 'USDC', FROM).total).toMatchObject({ realised: '5.5', fees: '1.6', funding: null, net: null });
});

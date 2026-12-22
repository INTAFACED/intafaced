import { describe, expect, it } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../venue-api';
import { fillsCsv, historyShown, newestOf, sumOfTrades, tradesCsv, type HistoryFilter } from './history-model';

const NOW = Date.parse('2026-12-10T12:00:00Z');
let n = 0;
const fill = (symbol: string, side: 'buy' | 'sell', filledAt: string, realisedPnl: string | null, over: Partial<VenueFill> = {}) =>
  ({
    fillId: `f${++n}`,
    venueClientOrderId: `o${n}`,
    symbol,
    side,
    price: realisedPnl === null ? '100' : '110',
    amount: '2',
    role: 'taker',
    venueFee: '0.3',
    builderFee: '0.1',
    feeAsset: 'USDC-PERP',
    realisedPnl,
    filledAt,
    ...over,
  }) as VenueFill;
const paid = (periodAt: string, amount: string, over: Partial<VenueFundingPayment> = {}) =>
  ({ symbol: 'BTC-PERP', side: 'long', periodAt, amount, asset: 'USDC', ...over }) as VenueFundingPayment;

const FILLS = [
  fill('BTC-PERP', 'buy', '2026-12-10T08:00:00Z', null, { positionBefore: '0' }),
  fill('BTC-PERP', 'sell', '2026-12-10T10:00:00Z', '20'),
  fill('ETH-PERP', 'sell', '2026-12-05T08:00:00Z', null, { positionBefore: '0' }),
  fill('ETH-PERP', 'buy', '2026-12-05T10:00:00Z', '-20'),
];
const PAID = [
  paid('2026-12-10T08:00:00Z', '-9'),
  paid('2026-12-10T09:00:00Z', '-0.5'),
  paid('2026-12-10T10:00:00Z', '0.25'),
  paid('2026-12-10T11:00:00Z', '-9'),
];
const everything: HistoryFilter = { range: '7D', market: null, side: null };
const seen = (over: Partial<HistoryFilter> = {}, payments: VenueFundingPayment[] | null = PAID) =>
  historyShown(FILLS, payments, () => 'USDC', { ...everything, ...over }, NOW);

describe('the History list', () => {
  // Catches: a net that leaves out a fee, counts funding from outside the trade, or names the venue's margin account as the currency; every figure is a string, so a wrong sum still types and parses, and no other test adds funding to a closed trade.
  it('nets a closed trade of both fees and only the funding paid while it was open', () => {
    expect(seen().trades[0]).toMatchObject({
      symbol: 'BTC-PERP',
      side: 'long',
      size: '2',
      entry: '100',
      exit: '110',
      realised: '20',
      venueFee: '0.6',
      builderFee: '0.2',
      funding: '-0.25',
      net: '18.95',
      feeAsset: 'USDC',
    });
  });

  // Catches: a net shown as if funding were zero when the venue didn't answer; null and '0' both fit the row's type, and the case above always has the payments.
  it('leaves net unknown while funding is unknown', () => {
    const one = seen({}, null);
    expect(one.trades[0]).toMatchObject({ funding: null, net: null, afterFees: '19.2' });
    expect(sumOfTrades(one.trades)).toMatchObject({ funding: null, net: null, afterFees: '-1.6', fees: '1.6' });
  });

  // Catches: a short's buying fills listed under Long, or a trade kept past the chosen time; side and time are plain strings to the compiler, and no other test narrows the list.
  it('narrows trades and their fills by time, market and the side held', () => {
    const names = (over: Partial<HistoryFilter>) => [seen(over).trades.map((t) => t.symbol), seen(over).fills.map((f) => f.symbol)];
    expect(names({})).toEqual([
      ['BTC-PERP', 'ETH-PERP'],
      ['BTC-PERP', 'BTC-PERP', 'ETH-PERP', 'ETH-PERP'],
    ]);
    expect(names({ range: '1D' })).toEqual([['BTC-PERP'], ['BTC-PERP', 'BTC-PERP']]);
    expect(names({ market: 'ETH-PERP' })).toEqual([['ETH-PERP'], ['ETH-PERP', 'ETH-PERP']]);
    expect(names({ side: 'short' })).toEqual([['ETH-PERP'], ['ETH-PERP', 'ETH-PERP']]);
  });

  // Catches: the week's fills and the longer read joined with the overlap twice, doubling fees and results; both lists have the same type, and the other cases read one list.
  it('joins two reads without counting a fill twice', () => {
    expect(newestOf(FILLS.slice(0, 3), FILLS.slice(1)).map((f) => f.fillId)).toHaveLength(4);
  });

  // Catches: an export with rounded figures or no currency, and a cell a spreadsheet runs as a formula; the file is one string, so nothing but its text can show it, and the screen's tests never open it.
  it('exports exact figures and the currency, and stops a cell from running as a formula', () => {
    const [head, first] = tradesCsv(seen().trades).split('\r\n');
    expect(head).toContain('funding,net,asset');
    expect(first).toBe('BTC-PERP,long,2,2026-12-10T08:00:00Z,2026-12-10T10:00:00Z,100,110,20,0.6,0.2,-0.25,18.95,USDC');
    expect(fillsCsv([fill('=1+1', 'buy', '2026-12-10T08:00:00Z', null)])).toContain("'=1+1");
  });
});

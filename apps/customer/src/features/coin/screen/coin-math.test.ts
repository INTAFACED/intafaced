import { describe, expect, it } from 'vitest';
import { coinMarkets, pickMarket, positionOf } from './coin-math';
import type { Loadable, MarketRow } from './deps';











describe('positionOf (J-portfolio-10 #4)', () => {
  it('works out the average price, cost basis and result from the open lots, to the cent, half up', () => {
    expect(positionOf({ openQty: '0.25', openCostUsd: '15000' }, '67812.40')).toEqual({
      quantity: '0.25',
      averagePrice: '60000.00',
      costBasis: '15000.00',
      result: '1953.10',
    });
    expect(positionOf({ openQty: '0.002997', openCostUsd: '195.925' }, '65000')?.costBasis).toBe('195.93');
    expect(positionOf({ openQty: '1', openCostUsd: '100' }, '90')?.result).toBe('-10.00');
  });
  it('keeps an unknown cost unknown, never zero, and has no position without open coins', () => {
    expect(positionOf({ openQty: '1', openCostUsd: null }, '90')).toEqual({
      quantity: '1',
      averagePrice: null,
      costBasis: null,
      result: null,
    });
    expect(positionOf({ openQty: '1', openCostUsd: '100' }, null)?.result).toBeNull();
    expect(positionOf({ openQty: '0', openCostUsd: '0' }, '90')).toBeNull();
  });
});

describe('coinMarkets and pickMarket: the coin page prices a spot market, else the perpetual', () => {
  const row = (symbol: string, base: string, quote: string, orderable = true): MarketRow => ({
    symbol,
    base,
    quote,
    orderable,
    tickSize: '1',
    lotSize: '0.0001',
    minAmount: null,
    listedAt: null,
  });
  const ready: Loadable<unknown> = { status: 'ready', data: {}, asOf: 1 };
  const btcPerp = row('BTC-PERP', 'BTC', 'USDC');

  it('finds the coin’s perpetual where the venue lists no spot market for it', () => {
    const coin = coinMarkets('BTC', false, [row('PURR-USDC', 'PURR', 'USDC')], [btcPerp, row('ETH-PERP', 'ETH', 'USDC')]);
    expect(coin).toEqual({ spot: [], perpetual: btcPerp });
    expect(pickMarket(coin, { 'BTC-PERP': ready }, null).market).toBe(btcPerp);
  });
  it('prices the spot market first, USDT then USDC, and keeps the perpetual beside it', () => {
    const usdc = row('BTC-USDC', 'BTC', 'USDC');
    const usdt = row('BTC-USDT', 'BTC', 'USDT');
    const coin = coinMarkets('BTC', false, [usdc, usdt], [btcPerp]);
    expect(coin.spot).toEqual([usdt, usdc]);
    expect(pickMarket(coin, {}, null)).toMatchObject({ market: usdt, priced: ['USDT', 'USDC'], quote: 'USDT' });
    expect(pickMarket(coin, {}, 'USDC').market).toBe(usdc);
  });
  it('falls to the perpetual when no spot market can be priced, and to none when the perpetual cannot be either', () => {
    const usdt = row('BTC-USDT', 'BTC', 'USDT');
    const coin = coinMarkets('BTC', false, [usdt], [btcPerp]);
    const noBook: Loadable<unknown> = { status: 'refused', code: 'trade.no_book' };
    expect(pickMarket(coin, { 'BTC-USDT': noBook, 'BTC-PERP': ready }, null).market).toBe(btcPerp);
    expect(pickMarket(coin, { 'BTC-USDT': noBook, 'BTC-PERP': { status: 'empty' } }, null)).toMatchObject({ market: null, quote: 'USDT' });
  });
  it('lists no market for a dollar coin, a closed market or another coin’s', () => {
    expect(coinMarkets('USDC', true, [row('USDC-USDT', 'USDC', 'USDT')], [])).toEqual({ spot: [], perpetual: null });
    expect(coinMarkets('BTC', false, [row('BTC-USDT', 'BTC', 'USDT', false)], [row('BTC-PERP', 'BTC', 'USDC', false)])).toEqual({
      spot: [],
      perpetual: null,
    });
  });
});

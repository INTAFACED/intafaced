import { describe, expect, it } from 'vitest';
import { coinMarkets, pickMarket } from './coin-math';
import type { Loadable, MarketRow } from './deps';

// intafaced issue 13383: on the venue, Bitcoin trades as a perpetual (BTC-PERP) with no spot market of its own, and the
// coin page said "No market". TEST markets.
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
    // The venue's read lists no price for it: no price, so no market, never a zero.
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

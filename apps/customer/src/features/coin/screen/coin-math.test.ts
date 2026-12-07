import { describe, expect, it } from 'vitest';
import { coinMarkets, heroPrice, isUnpricedMarket, pickMarket, moveSince, positionOf, tickerMove } from './coin-math';
import type { Candle, Loadable, MarketRow, TickerRow } from './deps';

const candle = (t: number, o: string, c: string): Candle => ({ t, o, h: c, l: o, c, v: '1', filled: false });

describe('moveSince: the change since the range started, in exact arithmetic', () => {
  const candles = [candle(0, '66000.00', '66100.00'), candle(1, '66100.00', '67000.00')];
  it('does not guess when a side is unknown', () => {
    expect(moveSince([], '1')).toBeNull();
    expect(moveSince(candles, null)).toBeNull();
    expect(moveSince(candles, 'abc')).toBeNull();
  });
});

describe('heroPrice: the string HeroNumber animates', () => {
  it('is unknown when the price is', () => {
    expect(heroPrice(null, '0.01')).toEqual({ value: null, decimals: 2 });
  });
});

const ticker = (patch: Partial<TickerRow>): TickerRow => ({
  symbol: 'BTC/USDT',
  last: '64772.05',
  bid: null,
  ask: null,
  open24h: '65120.39',
  high24h: null,
  low24h: null,
  change24h: '-348.34',
  changePct24h: '-0.005349',
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
  ...patch,
});

describe('tickerMove: the past day as the ticker states it, for the 1D line while its candles are out', () => {
  it('does not guess without an open, a last price or a ticker', () => {
    expect(tickerMove(ticker({ open24h: null }))).toBeNull();
    expect(tickerMove(ticker({ last: null }))).toBeNull();
    expect(tickerMove(null)).toBeNull();
  });
});

describe('isUnpricedMarket: a listed market with no open book says "no market", it is not a fault', () => {
  const refused = (code: string): Loadable<TickerRow> => ({ status: 'refused', code });
  it('is true when the exchange answers that no book is open or the market is missing', () => {
    expect(isUnpricedMarket(refused('trade.no_book'))).toBe(true);
    expect(isUnpricedMarket(refused('trade.matching_market_missing'))).toBe(true);
    expect(isUnpricedMarket(refused('trade.market_not_found'))).toBe(true);
  });
  it('is false for any other refusal, a failed read, a loading ticker or a priced one', () => {
    expect(isUnpricedMarket(refused('ExchangeError'))).toBe(false);
    expect(isUnpricedMarket(refused('scope.denied'))).toBe(false);
    expect(isUnpricedMarket({ status: 'loading' })).toBe(false);
    expect(isUnpricedMarket({ status: 'error', retry: () => undefined })).toBe(false);
    expect(isUnpricedMarket({ status: 'ready', data: ticker({}), asOf: 0 })).toBe(false);
  });
});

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

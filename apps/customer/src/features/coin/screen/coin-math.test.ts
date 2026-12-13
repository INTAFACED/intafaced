import { describe, expect, it } from 'vitest';
import { coinMarkets, heldEverywhere, pickMarket, positionOf } from './coin-math';
import type { Holding, Loadable, MarketRow } from './deps';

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

describe('heldEverywhere (J-portfolio-10 #4): a coin bought on the venue counts as held', () => {
  const ledger: Holding = {
    asset: 'BTC',
    class: 'crypto',
    total: '0.1',
    available: '0.08',
    inOrders: '0.02',
    usdValue: '6000',
    usdChange24h: null,
    share: null,
    priceSymbol: 'BTC/USDT',
    priceUsd: '60000',
  };
  it('shows the venue holding alone, valued at the page price, when the ledger holds none', () => {
    // Catches: a coin bought on the desk at launch sits on the venue account, not the ledger, and the coin page said "No BTC position" for it (#15527).
    expect(heldEverywhere('BTC', null, { total: '0.003', free: '0.002' }, '65000')).toMatchObject({
      asset: 'BTC',
      total: '0.003',
      available: '0.002',
      inOrders: '0.001',
      usdValue: '195',
      priceUsd: '65000',
    });
  });
  it('adds the venue holding to the ledger one, at the ledger price', () => {
    // Catches: a person with coins in both places shown only one of them, so the quantity disagrees with the lot book that counts both.
    expect(heldEverywhere('BTC', ledger, { total: '0.05', free: '0.05' }, '65000')).toMatchObject({
      total: '0.15',
      available: '0.13',
      inOrders: '0.02',
      usdValue: '9000',
      priceUsd: '60000',
    });
  });
  it('leaves the ledger holding as it is when the venue holds none', () => {
    // Catches: an empty or zero venue balance turning a ledger holding into a new object with its 24h change and share dropped.
    expect(heldEverywhere('BTC', ledger, null, '65000')).toBe(ledger);
    expect(heldEverywhere('BTC', ledger, { total: '0', free: '0' }, '65000')).toBe(ledger);
    expect(heldEverywhere('BTC', null, null, '65000')).toBeNull();
  });
  it('has no value without a price', () => {
    // Catches: a venue holding valued at zero dollars when the page has no dollar price for it, a fake figure.
    expect(heldEverywhere('BTC', null, { total: '1', free: '1' }, null)?.usdValue).toBeNull();
  });
});

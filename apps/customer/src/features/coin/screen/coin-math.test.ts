import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { exposure } from '../../../shared/trace';
import { equityAtRisk, holdingLines, nearestLiquidation, spotHeld } from './coin-desk';
import { coinMarkets, heldEverywhere, lineMove, pickMarket, positionOf, spanMove } from './coin-math';
import type { Candle, Holding, Loadable, MarketRow, TickerRow } from './deps';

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
  // Catches: a coin bought on the desk at launch sits on the venue account, not the ledger, and the coin page said "No BTC position" for it.
  it('shows the venue holding alone, valued at the page price, when the ledger holds none', () => {
    expect(heldEverywhere('BTC', null, { total: '0.003', free: '0.002' }, '65000')).toMatchObject({
      asset: 'BTC',
      total: '0.003',
      available: '0.002',
      inOrders: '0.001',
      usdValue: '195',
      priceUsd: '65000',
    });
  });
  // Catches: a person with coins in both places shown only one of them, so the quantity disagrees with the lot book that counts both.
  it('adds the venue holding to the ledger one, at the ledger price', () => {
    expect(heldEverywhere('BTC', ledger, { total: '0.05', free: '0.05' }, '65000')).toMatchObject({
      total: '0.15',
      available: '0.13',
      inOrders: '0.02',
      usdValue: '9000',
      priceUsd: '60000',
    });
  });
  // Catches: an empty or zero venue balance turning a ledger holding into a new object with its 24h change and share dropped.
  it('leaves the ledger holding as it is when the venue holds none', () => {
    expect(heldEverywhere('BTC', ledger, null, '65000')).toBe(ledger);
    expect(heldEverywhere('BTC', ledger, { total: '0', free: '0' }, '65000')).toBe(ledger);
    expect(heldEverywhere('BTC', null, null, '65000')).toBeNull();
  });
  // Catches: a venue holding valued at zero dollars when the page has no dollar price for it, a fake figure.
  it('has no value without a price', () => {
    expect(heldEverywhere('BTC', null, { total: '1', free: '1' }, null)?.usdValue).toBeNull();
  });
});

const ticker = (last: string, open24h: string): TickerRow => ({
  symbol: 'SOL/USDC',
  last,
  bid: null,
  ask: null,
  open24h,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
});

const position = (side: 'long' | 'short', size: string, mark: string, liquidation: string | null): VenuePosition => ({
  symbol: 'SOL-PERP',
  side,
  size,
  entryPrice: '91.02',
  markPrice: mark,
  unrealisedPnl: '647.94',
  marginMode: 'isolated',
  margin: '3640.82',
  leverageBps: 30_000,
  liquidationPrice: liquidation === null ? { known: false } : { known: true, value: liquidation },
});

describe('the Coin room holding lines', () => {
  // Catches: a short counted as exposure in the coin's favour, or a combined line that hides an unknown part.
  it('signs each part, prices the past day and the chosen move, and adds them up', () => {
    const { lines, combined } = holdingLines({
      spot: { units: '142.6', value: '13749.49', entry: null, open: null },
      positions: [position('long', '120', '96.42', '61.29'), position('short', '10', '96.42', '130')],
      spotTicker: ticker('96.42', '91.29'),
      perpTicker: ticker('96.42', '91.29'),
      move: -5,
    });
    expect(lines.map((line) => [line.kind, line.units, line.exposure, line.day, line.move])).toEqual([
      ['spot', '142.6', '13749.49', '731.538', '-687.4745'],
      ['long', '120', '11570.4', '615.6', '-578.52'],
      ['short', '-10', '-964.2', '-51.3', '48.21'],
    ]);
    expect(combined?.units).toBe('252.6');
    expect(combined?.exposure).toBe('24355.69');
    expect(combined?.move).toBe('-1217.7845');
    expect(combined?.open).toBeNull();
  });

  // Catches: a held coin nobody prices shown as worth $0.00, with a $0.00 move and "nothing exposed".
  it('keeps a held coin without a price unknown, and only an empty holding zero', () => {
    const unpriced = { units: '5', value: null };
    const connected = { owner: '0xa', reading: false };
    const whole = { ...connected, rows: [{ asset: 'HYPE', amount: '5', usdValue: null }] };
    expect(spotHeld('HYPE', whole, null, 'known')).toEqual({ read: 'known', ...unpriced });
    expect(spotHeld('BTC', whole, null, 'known')).toEqual({ read: 'known', units: '0', value: '0' });
    expect(spotHeld('HYPE', null, { total: '5', usdValue: null }, 'known')).toEqual({ read: 'known', ...unpriced });
    expect(spotHeld('HYPE', null, null, 'known')).toEqual({ read: 'known', units: '0', value: '0' });
    expect(spotHeld('HYPE', null, null, 'unread')).toEqual({ read: 'unread', units: null, value: null });
    // A connected wallet nobody could read: neither "none held" nor only the part that could be read.
    const atVenue = { total: '2', usdValue: '192' };
    expect(spotHeld('HYPE', { ...connected, rows: null }, null, 'known')).toEqual({ read: 'unread', units: null, value: null });
    expect(spotHeld('HYPE', { ...connected, rows: null }, atVenue, 'known')).toEqual({ read: 'unread', units: null, value: null });
    expect(spotHeld('HYPE', { ...connected, reading: true, rows: null }, atVenue, 'known').read).toBe('reading');
    const { lines, combined } = holdingLines({
      spot: { ...unpriced, entry: null, open: null },
      positions: [position('long', '120', '96.42', '61.29')],
      spotTicker: null,
      perpTicker: null,
      move: -5,
    });
    expect(lines.map((line) => [line.exposure, line.move])).toEqual([
      [null, null],
      ['11570.4', '-578.52'],
    ]);
    expect(combined?.exposure).toBeNull();
    expect(exposure(unpriced.value, []).net).toBeNull();
  });

  // Catches: an empty holding drawn as a zero row instead of "nothing held".
  it('draws nothing when nothing is held', () => {
    expect(
      holdingLines({
        spot: { units: '0', value: '0', entry: null, open: null },
        positions: [],
        spotTicker: null,
        perpTicker: null,
        move: 1,
      }),
    ).toEqual({
      lines: [],
      combined: null,
    });
  });

  // Catches: the nearest liquidation picked by price instead of by its distance from the mark, so a short's, above the mark, is missed.
  it('reads the margin in use and the liquidation nearest the mark, whichever side', () => {
    const both = [position('long', '120', '96.42', '61.29'), position('short', '10', '96.42', '100')];
    expect(equityAtRisk(both)).toBe('7281.64');
    expect(nearestLiquidation(both)).toBe('100');
    expect(nearestLiquidation([position('long', '1', '96.42', null)])).toBeNull();
  });
});

describe('the change over each chart range', () => {
  const at = (i: number, o: string, c: string, filled = false): Candle => ({ t: i * 300_000, o, h: o, l: c, c, v: '1', filled });
  const ready = (data: Candle[]): Loadable<Candle[]> => ({ status: 'ready', data, asOf: 1 });
  const quiet = ready([
    at(0, '4.5795', '4.5795', true),
    at(1, '4.5795', '4.5342'),
    at(2, '4.5342', '4.5795'),
    at(3, '4.5795', '4.5795', true),
  ]);

  // Catches: a coin at two prices reading 0.00% at the top and +1.00% on the button, because each started from another trade (#16842).
  it('goes from the first price the line draws to its last, whatever the market says of its own day', () => {
    for (const range of ['1D', '1W', '1Y'])
      expect(spanMove(quiet, range, ticker('4.5342', '4.5795'))).toEqual({
        move: { base: '4.5342', price: '4.5795', change: '0.0453', changeRatio: '0.009990737064972873', direction: 'up' },
        from: 'line',
      });
    if (quiet.status === 'ready') {
      expect(lineMove(quiet.data, quiet.data[1])).toMatchObject({ change: '0', direction: 'flat' });
      expect(lineMove(quiet.data, quiet.data[3])).toBeNull();
    }
  });
  // Catches: a figure invented for a span nobody traded in, or the market's one day shown as a week.
  it('without a line takes the market’s own day for a day, and says nothing for a longer span', () => {
    const unread: Loadable<Candle[]>[] = [{ status: 'loading' }, { status: 'error', retry: () => {} }, ready([at(0, '4.5', '4.5', true)])];
    for (const candles of unread) {
      expect(spanMove(candles, '1D', ticker('99', '100'))).toMatchObject({ move: { changeRatio: '-0.01' }, from: 'ticker' });
      expect(spanMove(candles, '1D', null).move).toBeNull();
      expect(spanMove(candles, '1W', ticker('99', '100')).move).toBeNull();
    }
    expect(spanMove({ status: 'empty' }, '1D', ticker('99', '100')).move).toBeNull();
  });
});

// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Loadable } from '../../../../data';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { venueMarketRow, venueTickerRow, type VenueMarketState } from '../../../../data/venue-market-states';
import { GUEST_ACCOUNT } from '../../../../shared/market-account';
import { MarketsTable, useLiveMarkets } from '../../../public/way-in-desk/LiveMarkets';
import { TestSessionProvider } from '../../../session';
import { DeskPrices } from '../venue-trade/TradeDesk';
import { RoomSide } from './RoomSide';

const NOW = Date.parse('2026-12-23T00:00:00.000Z');
const AT = new Date(NOW).toISOString();
const listed = (symbol: string, kind: 'spot' | 'perpetual'): VenueMarketState => ({
  symbol,
  kind,
  baseAsset: symbol.split(/[/-]/)[0]!,
  quoteAsset: 'USDC',
  tickSize: '0.1',
  lotSize: '1',
  status: 'trading',
  session: { known: false },
  listing: { opensAt: AT, delistsAt: null, routing: 'show', open: true, delisted: false },
});
/** The exchange's price row names no high and no low. */
const quoted = (symbol: string) => ({
  symbol,
  last: '105',
  bid: '104',
  ask: '106',
  high: null,
  low: null,
  baseVolume: '1',
  quoteVolume: '4',
  spread: null,
});
const candles = (low: string, high: string) =>
  Array.from({ length: 25 }, (_, i) => ({
    openAt: new Date(NOW - (25 - i) * 3_600_000).toISOString(),
    openPrice: low,
    highPrice: high,
    lowPrice: low,
    closePrice: high,
    baseVolume: '1',
  }));
const ready = (value: unknown): Loadable<unknown> => ({ status: 'ready', data: { venueId: 'test', asOf: AT, value }, asOf: NOW });
const failed: Loadable<unknown> = { status: 'refused', code: 'trade.venue_unavailable' } as Loadable<unknown>;
const BTC = listed('BTC-PERP', 'perpetual');

let day: Loadable<unknown>;
const poller: Poller = {
  source: ((key: string) => {
    const one = /^venue-(day|span)/.test(key) ? day : undefined;
    const snapshot =
      one ??
      (key === 'venue-market-states'
        ? ready({ venue: { id: 'test', displayName: 'TEST venue' }, test: true, markets: [BTC] })
        : key === 'venue-tickers'
          ? ready({ 'BTC-PERP': quoted('BTC-PERP'), 'PURR/USDC': quoted('PURR/USDC') })
          : { status: 'loading' as const });
    return { subscribe: () => () => undefined, getSnapshot: () => snapshot };
  }) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(poller);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
});
const show = async (page: ReactNode) => {
  await act(async () => root.render(<TestSessionProvider value={{ userId: null, session: null }}>{page}</TestSessionProvider>));
  return host.textContent ?? '';
};

const Home = () => <MarketsTable live={useLiveMarkets()} />;
const entry = {
  market: venueMarketRow(BTC),
  ticker: venueTickerRow(quoted('BTC-PERP')),
  perp: { maxLeverage: null, funding1h: null, openInterest: null },
};
const side = (
  <RoomSide
    entry={entry}
    entries={[entry]}
    account={GUEST_ACCOUNT}
    facts={new Map()}
    complete
    signedIn={false}
    favorite={() => ({ on: false, toggle: () => undefined }) as never}
    signIn="/login"
    onClose={() => undefined}
  />
);
const prices = (
  <DeskPrices
    pairs={[{ symbol: 'PURR/USDC', base: 'PURR', quote: 'USDC' }]}
    balances={null}
    chosen={null}
    onOpen={() => undefined}
    verb="buy"
  />
);

// Catches: a dash for the 24h high, low or range beside the same day's prices, because the exchange's price row names neither (intafaced issue 16856).
describe('the 24h high, low and range, where the exchange’s price row names none', () => {
  it('come from the day’s candles on Home, beside the Markets table and in the list of prices', async () => {
    day = ready(candles('100', '110'));
    const cells = await show(<Home />).then(() => [...host.querySelectorAll('tbody td')].map((cell) => cell.textContent));
    expect(cells.slice(2, 4)).toEqual(['100.0', '110.0']);
    const pane = await show(side);
    expect(pane).toMatch(/24h high110\.0.*24h low100\.0/);
    await show(prices);
    expect(host.querySelector('.tk-range')?.getAttribute('aria-label')).toBe('24 h low 100.00, high 110.00');
  });

  it('keep a range for a coin whose price stood still all day', async () => {
    day = ready(candles('105', '105'));
    await show(prices);
    expect(host.querySelector('.tk-range i')?.getAttribute('style')).toContain('50%');
    expect(await show(side)).toMatch(/24h high105\.0.*24h low105\.0/);
    expect(host.querySelector('.mk-rangeline s')?.hasAttribute('data-known')).toBe(true);
  });

  it('say they aren’t known when the candles can’t be read', async () => {
    day = failed;
    const cells = await show(<Home />).then(() => [...host.querySelectorAll('tbody td')].map((cell) => cell.textContent));
    expect(cells.slice(2, 4)).toEqual(['Not known', 'Not known']);
    expect(await show(side)).toMatch(/24h highNot known.*24h lowNot known/);
    await show(prices);
    expect([...host.querySelectorAll('tbody td')][2]?.textContent).toBe('Not known');
  });
});

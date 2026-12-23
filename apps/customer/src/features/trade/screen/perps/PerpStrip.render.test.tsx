// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setDefaultPoller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import type { VenueMarket } from '../../venue-api';
import { SummitMode } from '../summit/summit-context';
import { PerpStrip } from './PerpStrip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-12-22T00:00:00Z');
const answered = { tickers: null as object | 'refused' | null };
const session = {
  api: {
    rest: (path: string) =>
      path === '/venue/tickers' && answered.tickers
        ? Promise.resolve(
            answered.tickers === 'refused'
              ? { ok: false as const, error: { reason: 'http', status: 503, code: 'trade.venue.venue_down', message: 'TEST' } }
              : { ok: true as const, data: answered.tickers },
          )
        : new Promise(() => undefined),
  },
};

const SILENT: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC'],
  marginModes: ['cross'],
  maxLeverageBps: 400000,
  tickSize: '1',
  lotSize: '0.00001',
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
};
const NO_FIGURE = {
  symbol: 'BTC-PERP',
  last: null,
  high: null,
  low: null,
  baseVolume: null,
  quoteVolume: null,
  bid: null,
  ask: null,
  spread: null,
};
const day = (figures: object) => ({
  venueId: 'test',
  asOf: new Date(NOW).toISOString(),
  test: true,
  value: { 'BTC-PERP': { ...NO_FIGURE, ...figures } },
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});
const draw = (market: VenueMarket, wide = true) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={session}>
        <SummitMode.Provider value={wide}>
          <PerpStrip market={market} perps={[market]} choose={() => undefined} layer={createRef()} />
        </SummitMode.Provider>
      </TestSessionProvider>,
    ),
  );
const figure = (key: string) => host.querySelector(`[data-figure="${key}"] dd`)?.textContent;

// Catches: a strip of dashes and "not published by this venue" holding a row of the desk above the chart.
it('gives its row back when the venue publishes no figure', async () => {
  answered.tickers = day({});
  await draw(SILENT);
  expect(host.innerHTML).toBe('');
});

// Catches: the row vanishing and coming back while the first figures are read, which moves the whole desk.
it('holds its row, with the market named, while the first figures are read', async () => {
  answered.tickers = null;
  await draw(SILENT);
  expect(host.querySelector('[data-testid="perps-strip-symbol"]')?.textContent).toBe('BTC-PERP');
  expect(host.querySelectorAll('dd')).toHaveLength(0);
});

// Catches: the row leaving when the venue stops answering, which moves the whole desk up and back under the pointer.
it('keeps its row when the figures it had are gone because the venue stopped answering', async () => {
  answered.tickers = 'refused';
  await draw({ ...SILENT, mark: { known: true, value: '60000' } });
  await draw(SILENT);
  expect(host.querySelector('[data-testid="perps-strip-symbol"]')?.textContent).toBe('BTC-PERP');
});

// Catches: a row of dashes or excuses where the venue publishes nothing, or a published figure left out with them.
it('shows each figure the venue publishes and leaves the others out, with no dash and no excuse', async () => {
  answered.tickers = day({ mark: '59990', high: '64010', changePct: '-0.0598', quoteVolume: '2845123456.7' });
  await draw(SILENT);
  expect([...host.querySelectorAll('[data-figure]')].map((one) => one.getAttribute('data-figure'))).toEqual([
    'mark',
    'change',
    'high',
    'volume',
  ]);
  expect(figure('mark')).toBe('59,990');
  expect(figure('change')).toContain('5.98%');
  expect(host.querySelector('[data-figure="change"] dd')?.getAttribute('data-sign')).toBe('down');
  expect(figure('volume')).toBe('2.8B USDC');
  expect(host.textContent).not.toMatch(/—|not published/);
});

// Catches: a funding rate without its period, which a trader reads as eight-hourly where it is hourly.
it('says what holding costs: the funding rate, how often it is paid, and when it is paid next', async () => {
  answered.tickers = day({});
  await draw({
    ...SILENT,
    mark: { known: true, value: '60000' },
    openInterest: { known: true, value: { size: '28412.53', capSize: null } },
    funding: {
      known: true,
      value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: new Date(NOW + 30 * 60_000).toISOString() },
    },
  });
  expect(figure('funding')).toBe('0.00125% / 1h');
  expect(figure('next-funding')).toBe('in 30m');
  expect(figure('open-interest')).toBe('28.4K BTC');
});

// Catches: "not published by this venue" said of a rate the app only failed to read (#16798); both arrive as "not known", so types pass.
it('on a phone, says a funding rate was not read, and that the venue publishes none only when it answered without one', async () => {
  answered.tickers = null;
  const funding = () => host.querySelector('[data-testid="perps-strip-funding"]')?.textContent;
  await draw({ ...SILENT, funding: { known: false, unread: true } }, false);
  expect(funding()).toBe('not read from the venue');
  await draw(SILENT, false);
  expect(funding()).toBe('not published by this venue');
});

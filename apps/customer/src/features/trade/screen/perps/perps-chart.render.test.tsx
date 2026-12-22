// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from '../futures/desk-view';
import { AccountInfo } from './DeskAccount';
import { PerpsChart } from './PerpsChart';
import { DeskSettingsProvider } from './desk-settings';
import type { VenueMarketsRead } from '../../../charts';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { Resource } from '../../../../shared/resource';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const AS_OF = '2026-12-01T08:00:00.000Z';
const DAY_START = '2026-12-01T00:00:00.000Z';
const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};
const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '60000' },
  funding: { known: false },
};
const LONG: VenuePosition = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  entryPrice: '59000',
  markPrice: '60000',
  unrealisedPnl: '500.25',
  marginMode: 'isolated',
  margin: '3000',
  leverageBps: 100000,
  liquidationPrice: { known: false },
};
const level = (price: string) => ({ price, amount: '1.5' });
const candle = (hour: number, open: string, close: string) => ({
  openAt: `2026-12-01T0${hour}:00:00.000Z`,
  openPrice: open,
  highPrice: close,
  lowPrice: open,
  closePrice: close,
  baseVolume: '3',
});

let dayTicker: Record<string, unknown> | undefined;
let reads: Record<string, unknown>;
let asked: string[];
let failing: Set<string>;
let chartMarketsRead: VenueMarketsRead;
let ownerReads: Array<{ symbol: string | null; enabled: boolean }>;
const LOADING = { status: 'loading' as const };
const VENUE_OFF = { status: 'ready' as const, data: { kind: 'off' as const }, asOf: 0 };
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
function marketsSnap() {
  if (chartMarketsRead.status === 'loading') return LOADING;
  if (chartMarketsRead.status === 'off') return VENUE_OFF;
  if (chartMarketsRead.status === 'error') return chartMarketsRead;
  const d = chartMarketsRead.data;
  const value =
    d.markets.length > 0
      ? d.markets
      : d.deskMarkets.map((m) => ({
          symbol: m.symbol,
          kind: 'perpetual' as const,
          baseAsset: m.base,
          quoteAsset: m.quote,
          tickSize: m.tickSize,
          lotSize: m.lotSize,
          status: 'trading' as const,
        }));
  return stableSnap('markets', {
    status: 'ready',
    data: {
      kind: 'venue',
      read: {
        venueId: d.venueId,
        venueName: d.venueName,
        test: d.test,
        intervals: d.intervals,
        asOf: new Date(d.asOf).toISOString(),
        value,
      },
    },
    asOf: d.asOf,
  });
}
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key === 'venue-tickers')
        return stableSnap('tickers', { status: 'ready', asOf: 0, data: { value: dayTicker ? { 'BTC-PERP': dayTicker } : {} } });
      if (key === 'venue-chart-markets') return marketsSnap();
      if (key === 'chart-owner-values') {
        ownerReads.push({ symbol: null, enabled: true });
        return LOADING;
      }
      if (key.startsWith('chart-owner-values:')) {
        ownerReads.push({ symbol: key.slice('chart-owner-values:'.length), enabled: true });
        return LOADING;
      }
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
const asPhone = () => page.setViewport({ width: 390, height: 844 });
const reload = vi.fn();
const loadingResource = <T,>() => ({ resource: LOADING as Resource<T>, reload });
const sent = vi.fn();

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  page.setViewport({ width: 1024, height: 768 });
  snapCache.clear();
  localStorage.clear();
  asked = [];
  failing = new Set();
  chartMarketsRead = { status: 'off' };
  ownerReads = [];
  sent.mockReset();
  reads = {
    'venue-candles:BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')],
    'venue-tape:BTC-PERP': [{ tradeId: 't1', symbol: 'BTC-PERP', price: '60030', amount: '0.2', takerSide: 'buy', tradedAt: AS_OF }],
    'venue-tape-200:BTC-PERP': [{ tradeId: 't1', symbol: 'BTC-PERP', price: '60030', amount: '0.2', takerSide: 'buy', tradedAt: AS_OF }],
    'venue-book:BTC-PERP': {
      asks: ['60031', '60032', '60033', '60034', '60035', '60036', '60037', '60038', '60039', '60040'].map(level),
      bids: ['60029', '60028', '60027', '60026', '60025', '60024', '60023', '60022', '60021', '60020'].map(level),
    },
    'venue-book-20:BTC-PERP': {
      asks: ['60031', '60032', '60033', '60034', '60035', '60036', '60037', '60038', '60039', '60040'].map(level),
      bids: ['60029', '60028', '60027', '60026', '60025', '60024', '60023', '60022', '60021', '60020'].map(level),
    },
    [`perps-account-history:${OWNER}:day`]: {
      range: 'day',
      asset: 'USDC-PERP',
      accountValue: { known: false },
      pnl: {
        known: true,
        value: [
          { at: DAY_START, value: '0' },
          { at: AS_OF, value: '-12.5' },
        ],
      },
    },
  };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
});

const layers = (patch: Partial<ChartLayers> = {}): ChartLayers => ({
  orders: undefined,
  lines: [],
  orderLines: [],
  owner: OWNER,
  position: LONG,
  positionUnread: false,
  openOrders: 2,
  toTicket: vi.fn(),
  limitTif: 'GTC',
  ...patch,
});
const draw = (l: ChartLayers, hideBalances = false, market: VenueMarket = BTC) =>
  act(() =>
    root.render(
      <TestVenueProvider
        resource={loadingResource}
        read={(_load: unknown, key: string) => {
          asked.push(key);
          if (failing.has(key))
            return {
              data: null,
              failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
              reload: vi.fn(),
            };
          const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
          return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
        }}
        api={
          new Proxy(
            {},
            {
              get:
                (_, name) =>
                (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
            },
          )
        }
      >
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <div data-palette="lime-a">
            <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
              <DeskViewProvider value={{ hideBalances }}>
                <PerpsChart
                  market={market}
                  test
                  venueName="TEST Venue"
                  layers={l}
                  head={{ market, perps: [market], choose: vi.fn(), restore: vi.fn(), layer: { current: null } }}
                />
              </DeskViewProvider>
            </DeskSettingsProvider>
          </div>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
const byId = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const press = (el: Element) => act(() => (el as HTMLElement).click());

describe('the perp chart panel', () => {
  it('names every line it draws for the account in a list a screen reader and the journeys read, each once; privacy mode hides them (J-charts-desk-25 #1)', () => {
    const lines = [
      { price: '61000', side: 'buy' as const, tone: 'neutral' as const, title: 'Long 0.5 +12.00' },
      { price: '58000', side: 'sell' as const, tone: 'down' as const, title: 'Stop market sell 0.2' },
    ];
    const orderLines = [{ price: '64000', side: 'sell' as const, tone: 'up' as const, title: 'Take profit sell 0.2' }];
    draw(layers({ lines, orderLines }));
    const listed = [...host.querySelectorAll('[data-testid="chart-account-line"]')].map((li) => [
      li.getAttribute('data-price'),
      li.getAttribute('data-tone'),
      li.textContent,
    ]);
    expect(listed).toEqual([
      ['61000', 'neutral', 'Long 0.5 +12.00 at 61,000'],
      ['58000', 'down', 'Stop market sell 0.2 at 58,000'],
      ['64000', 'up', 'Take profit sell 0.2 at 64,000'],
    ]);
    expect(byId('chart-account-lines').getAttribute('aria-label')).toBe('Your position and orders on this chart');
    draw(layers({ lines, orderLines }), true);
    expect(host.querySelector('[data-testid="chart-account-lines"]')).toBeNull();
  });

  // Catches: a stop or target with no line of its own on the desk's price scale, only a label at the far side of the plot, or a phone that gains one; the lines are optional data, so their loss type-checks.
  it('on the desk draws the stop and the target as lines named Stop and Target, dotted like an order; the phone draws neither', () => {
    const exits = [
      { price: '57000', side: 'buy' as const, tone: 'down' as const, dashed: false, title: 'Stop −12.00', kind: 'stop' as const },
      { price: '66000', side: 'buy' as const, tone: 'up' as const, dashed: false, title: 'Target +30.00', kind: 'target' as const },
    ];
    const listed = () => [...host.querySelectorAll('[data-testid="chart-account-line"]')].map((li) => li.textContent);
    asPhone();
    draw(layers({ exits }));
    expect(listed()).toEqual([]);
    page.setViewport({ width: 1024, height: 768 });
    draw(layers({ exits }));
    expect(listed()).toEqual(['Stop at 57,000', 'Target at 66,000']);
    expect(byId('pc-host').dataset.priceLines).toBe('Stop | Target');
    draw(layers({ exits }), true);
    expect(listed()).toEqual([]);
  });

  it('names each of its account lines at the plot’s edge while it is priced out of view, so a switch that hides a far order changes what is seen (#14551, #14548)', () => {
    const orderLines = [{ price: '20000', side: 'buy' as const, tone: 'up' as const, title: 'Limit buy 0.001' }];
    asPhone();
    draw(layers({ orderLines }));
    const tags = () => [...host.querySelectorAll<HTMLElement>('[data-testid="chart-off-range-line"]')];
    expect(tags().map((tag) => [tag.dataset.price, tag.dataset.tone])).toEqual([['20000', 'up']]);
    expect(tags()[0]!.textContent).toContain('Limit buy 0.001 · 20,000');
    expect(tags()[0]!.hidden).toBe(true);
    draw(layers({ orderLines: [] }));
    expect(tags()).toHaveLength(0);
    draw(layers({ orderLines }), true);
    expect(tags()).toHaveLength(0);
  });

  it("heads the panel with the venue's last price and the venue's own 24h change, the markets list's, named 24h", () => {
    dayTicker = { symbol: 'BTC-PERP', last: '58847', mark: '58847', change: '-3813', changePct: '-0.0608' };
    draw(layers());
    expect(byId('perps-chart-last').textContent).toBe('60,030');
    expect(byId('perps-chart-change').textContent).toBe('Mark 24h −3,813 (−6.08%)');
    expect(byId('perps-chart-change').dataset.direction).toBe('down');
    asPhone();
    draw(layers());
    expect(byId('perps-chart-change').textContent).toBe('−3,813 (−6.08%) 24h');
  });

  // Catches: a trade read that failed told as a market with no trades, and a last trade taken for the mark, which has another price; the bare number is right either way.
  it('names the price it heads the chart with, and tells a failed read of the trades from a market with none', () => {
    const head = () => host.querySelector('.chart-header .chart-price')!.textContent;
    draw(layers());
    expect(head()).toBe('Last 60,030');
    reads['venue-tape:BTC-PERP'] = [];
    draw(layers());
    expect(head()).toBe('No trades');
    failing.add('venue-tape:BTC-PERP');
    draw(layers());
    expect(head()).toBe('Last unavailable');
  });

  it('shows no change in the head while the venue publishes no 24h move', () => {
    dayTicker = undefined;
    draw(layers());
    expect(host.querySelector('[data-testid="perps-chart-change"]')).toBeNull();
  });

  it('asks the venue for exactly the range picked, at the interval that spans it', () => {
    draw(layers());
    expect(asked).toContain('venue-candles:BTC-PERP:5m');
    const week = [...byId('perps-chart-ranges').querySelectorAll('button')].find((b) => b.textContent === '1W')!;
    press(week);
    expect(week.getAttribute('aria-pressed')).toBe('true');
    expect(asked).toContain('venue-candles:BTC-PERP:1h:168');
    expect(byId('perps-chart-interval').textContent).toContain('1h');
  });

  it('keeps the interval picked for the next visit on this device: a reload opens at 1h, not 5m (#12252, J-charts-desk-01)', () => {
    draw(layers());
    expect(asked).toContain('venue-candles:BTC-PERP:5m');
    press(byId('perps-chart-interval'));
    press(document.querySelector('[data-testid="perps-chart-interval-1h"]')!);
    expect(byId('perps-chart-interval').textContent).toContain('1h');
    act(() => root.unmount());
    root = createRoot(host);
    asked = [];
    draw(layers());
    expect(byId('perps-chart-interval').textContent).toContain('1h');
    expect(asked).toContain('venue-candles:BTC-PERP:1h');
    expect(asked).not.toContain('venue-candles:BTC-PERP:5m');
  });

  it("names the market and the interval it draws in the panel's header, and the header follows a new pick (J-charts-desk-01 #1)", () => {
    draw(layers());
    const header = host.querySelector('header.chart-header')!;
    expect(header.querySelector<HTMLInputElement>('[role="combobox"]')?.value).toBe('BTC-PERP');
    expect(header.querySelector('[data-testid="perps-chart-head-interval"]')?.textContent).toBe('5m');
    press(byId('perps-chart-interval'));
    press(document.querySelector('[data-testid="perps-chart-interval-1h"]')!);
    expect(header.querySelector('[data-testid="perps-chart-head-interval"]')?.textContent).toBe('1h');
  });

  it('collapses the book and trades column and opens it again', () => {
    asPhone();
    draw(layers());
    const toggle = byId('venue-book-tape-toggle');
    expect(byId('venue-book-tape').hidden).toBe(false);
    press(toggle);
    expect(byId('venue-book-tape').hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    press(toggle);
    expect(byId('venue-book-tape').hidden).toBe(false);
  });

  it("Long and Short only set the ticket's side and the ladder's size: nothing goes to the venue", () => {
    asPhone();
    const l = layers();
    draw(l);
    press(byId('perps-book-long'));
    press(byId('perps-book-short'));
    expect(l.toTicket).toHaveBeenNthCalledWith(1, 'buy', { size: '0.01' });
    expect(l.toTicket).toHaveBeenNthCalledWith(2, 'sell', { size: '0.01' });
    expect(sent).not.toHaveBeenCalled();
  });

  it('a picked ask fills a buy and a picked bid a sell at its price and the ladder’s size (J-charts-desk-14 #4)', () => {
    asPhone();
    const l = layers();
    draw(l);
    const prices = [...host.querySelectorAll<HTMLElement>('[data-testid="perps-book-price"]')];
    const pick = (price: string) => prices.find((p) => p.textContent === price)!.querySelector('button')!;
    press(pick('60,031'));
    expect(l.toTicket).toHaveBeenLastCalledWith('buy', { price: '60031', size: '0.01' });
    press(pick('60,029'));
    expect(l.toTicket).toHaveBeenLastCalledWith('sell', { price: '60029', size: '0.01' });
    expect(sent).not.toHaveBeenCalled();
  });

  // Catches: the book's price key named for the price alone ("Use 60,031 on the ticket") while a press sets the side, puts the
  // ladder's size over the size typed on the ticket and opens the review; types and the fill tests never read the name.
  it('a book price and the last price are named for what they do: the side, the ladder’s size and the review, not the price alone (#16073)', () => {
    asPhone();
    const l = layers();
    draw(l);
    const prices = [...host.querySelectorAll<HTMLElement>('[data-testid="perps-book-price"]')];
    const name = (price: string) =>
      prices
        .find((p) => p.textContent === price)!
        .querySelector('button')!
        .getAttribute('aria-label');
    expect(name('60,031')).toBe('Long 0.01 BTC at 60,031: opens the review on the ticket');
    expect(name('60,029')).toBe('Short 0.01 BTC at 60,029: opens the review on the ticket');
    expect(byId('perps-book-last').getAttribute('aria-label')).toMatch(
      /^Long 0\.01 BTC at the last price, [\d,.]+: opens the review on the ticket$/,
    );
  });

  it("the book's Long limit key fills a buy at the best ask it shows, with the ladder's size; nothing goes to the venue (#13287)", () => {
    asPhone();
    const l = layers();
    draw(l);
    expect(byId('perps-book-long-limit-price').textContent).toBe('60,031');
    press(byId('perps-book-long-limit'));
    expect(l.toTicket).toHaveBeenLastCalledWith('buy', { price: '60031', size: '0.01' });
    expect(sent).not.toHaveBeenCalled();
  });

  it('with the book unread the Long limit key is disabled, says why, and fills nothing', () => {
    asPhone();
    delete reads['venue-book:BTC-PERP'];
    const l = layers();
    draw(l);
    const key = byId('perps-book-long-limit') as HTMLButtonElement;
    expect(key.disabled).toBe(true);
    expect(key.title).toBe('No limit price until the order book loads');
    press(key);
    expect(l.toTicket).not.toHaveBeenCalled();
  });

  it('the size stepper between Long and Short steps by the lot and never below one lot', () => {
    asPhone();
    const l = layers();
    draw(l);
    const size = () => host.querySelector<HTMLInputElement>('[data-testid="perps-book-size"] input')!;
    const step = (name: string) =>
      [...byId('perps-book-size').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name)!;
    expect(size().value).toBe('0.01');
    press(step('Less BTC'));
    expect(size().value).toBe('0.01');
    press(step('More BTC'));
    press(step('More BTC'));
    expect(size().value).toBe('0.03');
    press(step('Less BTC'));
    expect(size().value).toBe('0.02');
    const row = [...byId('perps-book-sides').children].map((c) => c.getAttribute('data-testid'));
    expect(row).toEqual(['perps-book-long', 'perps-book-size', 'perps-book-short', 'perps-book-long-limit']);
    press(host.querySelector<HTMLElement>('[data-testid="perps-book-price"] button')!);
    expect(l.toTicket).toHaveBeenLastCalledWith('buy', { price: '60035', size: '0.02' });
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size(), '0.');
      size().dispatchEvent(new Event('input', { bubbles: true }));
    });
    press(step('More BTC'));
    expect(size().value).toBe('0.01');
  });

  it('the size stepper’s minus is off at one lot and on above it, as the redesign ladder draws it (#12900)', () => {
    asPhone();
    draw(layers());
    const less = () =>
      [...byId('perps-book-size').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Less BTC') as HTMLButtonElement;
    const more = [...byId('perps-book-size').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'More BTC')!;
    expect(less().disabled).toBe(true);
    press(more);
    expect(less().disabled).toBe(false);
    press(less());
    expect(less().disabled).toBe(true);
  });

  it('where the venue’s smallest order is above one lot, the minus stays on there, so a size under it can be tried and refused on the ticket', () => {
    asPhone();
    draw(layers(), false, { ...BTC, minOrderNotional: '1500' });
    const less = () =>
      [...byId('perps-book-size').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Less BTC') as HTMLButtonElement;
    const size = () => host.querySelector<HTMLInputElement>('[data-testid="perps-book-size"] input')!.value;
    expect(Number(size())).toBeGreaterThan(0.01);
    expect(less().disabled).toBe(false);
    while (!less().disabled) press(less());
    expect(size()).toBe('0.01');
  });
  it('the ladder’s Hide P&L key masks its open and day P&L and shows them again (#12900)', () => {
    asPhone();
    draw(layers({ position: { ...LONG, unrealisedPnl: '12.5' } }));
    const key = byId('perps-book-hide-pnl');
    expect(key.getAttribute('aria-label')).toBe('Hide P&L');
    expect(key.getAttribute('aria-pressed')).toBe('false');
    expect(byId('perps-book-open-pnl').textContent).toBe('+12.50 USDC');
    press(key);
    expect(byId('perps-book-hide-pnl').getAttribute('aria-pressed')).toBe('true');
    expect(byId('perps-book-hide-pnl').getAttribute('aria-label')).toBe('Show P&L');
    expect(byId('perps-book-open-pnl').textContent).toBe(HIDDEN_MASK);
    expect(byId('perps-book-open-pnl').dataset.direction).toBeUndefined();
    expect(byId('perps-book-day-pnl').textContent).toBe(HIDDEN_MASK);
    press(byId('perps-book-hide-pnl'));
    expect(byId('perps-book-open-pnl').textContent).toBe('+12.50 USDC');
  });

  it('the ladder’s Flatten holds the flatten on its market while pressed and lets go when released; off with nothing there (#12900)', () => {
    asPhone();
    const hold = vi.fn();
    const letGo = vi.fn();
    draw(layers({ flatten: { hold, letGo } }));
    const key = byId('perps-book-flatten') as HTMLButtonElement;
    expect(key.disabled).toBe(false);
    expect(key.getAttribute('aria-label')).toBe('Hold to review closing everything on BTC-PERP');
    act(() => key.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(hold).toHaveBeenCalledTimes(1);
    expect(byId('perps-book-flatten').hasAttribute('data-holding')).toBe(true);
    act(() => key.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
    expect(letGo).toHaveBeenCalledTimes(1);
    expect(byId('perps-book-flatten').hasAttribute('data-holding')).toBe(false);
    act(() => key.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(hold).toHaveBeenCalledTimes(2);
    act(() => key.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })));
    expect(letGo).toHaveBeenCalledTimes(2);
    draw(layers({ flatten: { hold, letGo }, position: null, openOrders: 0 }));
    expect((byId('perps-book-flatten') as HTMLButtonElement).disabled).toBe(true);
    expect(byId('perps-book-flatten').title).toBe('No position or open order on BTC-PERP to flatten');
    draw(layers({ flatten: { hold, letGo }, position: null, openOrders: 1 }));
    expect((byId('perps-book-flatten') as HTMLButtonElement).disabled).toBe(false);
    draw(layers({ flatten: { hold, letGo }, position: null, positionUnread: true, openOrders: 0 }));
    expect((byId('perps-book-flatten') as HTMLButtonElement).disabled).toBe(true);
    draw(layers());
    expect(host.querySelector('[data-testid="perps-book-flatten"]')).toBeNull();
  });

  it('the book head’s Flatten square holds the same flatten; with nothing to flatten it is off in the redesign’s words (#13829)', () => {
    asPhone();
    const hold = vi.fn();
    const letGo = vi.fn();
    const head = () => byId('perps-book-head-flatten') as HTMLButtonElement;
    draw(layers({ flatten: { hold, letGo } }));
    expect(host.querySelector('[data-testid="perps-book-head-flatten"]'), 'the book head draws the Flatten square').not.toBeNull();
    expect(head().disabled).toBe(false);
    expect(head().getAttribute('aria-label')).toBe('Hold to review closing everything on BTC-PERP');
    act(() => head().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(hold).toHaveBeenCalledTimes(1);
    act(() => head().dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
    expect(letGo).toHaveBeenCalledTimes(1);
    expect(byId('perps-book-flatten').textContent).toBe('Flatten');
    draw(layers({ flatten: { hold, letGo }, position: null, openOrders: 0 }));
    expect(head().disabled).toBe(true);
    expect(head().getAttribute('aria-label')).toBe("You don't have a position in BTC-PERP or any open orders.");
    draw(layers({ flatten: { hold, letGo }, position: null, positionUnread: true, openOrders: 0 }));
    expect(head().disabled).toBe(true);
    expect(head().getAttribute('aria-label')).toBe('Your BTC-PERP position didn’t load, so Flatten is off');
    draw(layers());
    expect(host.querySelector('[data-testid="perps-book-head-flatten"]')).toBeNull();
  });

  it("the ladder's middle shows the venue's last trade, highlighted, between the best ask and the best bid", () => {
    asPhone();
    draw(layers());
    const last = byId('perps-book-last');
    expect(last.textContent).toBe('60,030');
    const price = (text: string) =>
      [...host.querySelectorAll<HTMLElement>('[data-testid="perps-book-price"]')].find((p) => p.textContent === text)!;
    const after = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(price('60,031'), last)).toBe(true);
    expect(after(last, price('60,029'))).toBe(true);
    expect(byId('venue-book-tape').querySelector('.lt-book-mid')!.textContent).toContain('Spread');
  });

  it('with no print yet the ladder shows no last trade, only the spread', () => {
    asPhone();
    reads['venue-tape:BTC-PERP'] = [];
    draw(layers());
    expect(host.querySelector('[data-testid="perps-book-last"]')).toBeNull();
    expect(byId('venue-book-tape').querySelector('.lt-book-mid')!.textContent).toContain('Spread');
  });

  it("shows the position's open P&L and the account's day P&L, each the venue's own", () => {
    asPhone();
    draw(layers());
    expect(byId('perps-book-open-pnl').textContent).toBe('+500.25 USDC');
    expect(byId('perps-book-day-pnl').textContent).toBe('−12.50 USDC');
    expect(byId('perps-book-day-pnl').dataset.direction).toBe('down');
    expect(byId('perps-book-orders').textContent).toContain('2 open orders');
  });

  it("names its open P&L as before fees, so it is never read as the risk strip's after-fee one (#12978)", () => {
    asPhone();
    draw(layers());
    const figure = byId('perps-book-open-pnl').closest('div')!;
    expect(figure.querySelector('dt')?.textContent).toBe('Open P&L before fees');
  });

  it("the book column's day P&L and the account panel's Today are one read, so a fill moves both at once (#12871)", () => {
    asPhone();
    const both = (value: string) => {
      reads[`perps-account-history:${OWNER}:day`] = {
        range: 'day',
        asset: 'USDC',
        accountValue: { known: false },
        pnl: {
          known: true,
          value: [
            { at: DAY_START, value: '0' },
            { at: AS_OF, value },
          ],
        },
      };
      act(() => root.render(null));
      draw(layers());
      const column = byId('perps-book-day-pnl').textContent;
      act(() =>
        root.render(
          <TestVenueProvider
            resource={loadingResource}
            read={(_load: unknown, key: string) => {
              asked.push(key);
              if (failing.has(key))
                return {
                  data: null,
                  failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
                  reload: vi.fn(),
                };
              const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
              return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
            }}
            api={
              new Proxy(
                {},
                {
                  get:
                    (_, name) =>
                    (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
                },
              )
            }
          >
            <TestSessionProvider value={{ api: {}, userId: null }}>
              <AccountInfo status={STATUS} owner={OWNER} />
            </TestSessionProvider>
          </TestVenueProvider>,
        ),
      );
      return [column, byId('perps-account-today').textContent];
    };
    expect(both('0')).toEqual(['+0.00 USDC', '+0 USDC Today']);
    expect(both('-0.01001')).toEqual(['−0.01001 USDC', '-0.01001 USDC Today']);
    expect(new Set(asked.filter((key) => /history:.*:day$/.test(key)))).toEqual(new Set([`perps-account-history:${OWNER}:day`]));
  });

  it('"Today" is the result since 00:00 UTC, not the venue\'s rolling day: 0 yesterday, 50 at the start of today, 60 now is +10 (#12971)', () => {
    asPhone();
    const day = (value: { at: string; value: string }[]) => {
      reads[`perps-account-history:${OWNER}:day`] = {
        range: 'day',
        asset: 'USDC',
        accountValue: { known: false },
        pnl: { known: true, value },
      };
      act(() => root.render(null));
      draw(layers());
      const column = byId('perps-book-day-pnl').textContent;
      act(() =>
        root.render(
          <TestVenueProvider
            resource={loadingResource}
            read={(_load: unknown, key: string) => {
              asked.push(key);
              if (failing.has(key))
                return {
                  data: null,
                  failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
                  reload: vi.fn(),
                };
              const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
              return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
            }}
            api={
              new Proxy(
                {},
                {
                  get:
                    (_, name) =>
                    (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
                },
              )
            }
          >
            <TestSessionProvider value={{ api: {}, userId: null }}>
              <AccountInfo status={STATUS} owner={OWNER} />
            </TestSessionProvider>
          </TestVenueProvider>,
        ),
      );
      return [column, byId('perps-account-today').textContent];
    };
    const yesterday = { at: '2026-11-30T07:00:00.000Z', value: '0' };
    expect(day([yesterday, { at: '2026-12-01T00:00:00.000Z', value: '50' }, { at: AS_OF, value: '60' }])).toEqual([
      '+10.00 USDC',
      '+10 USDC Today',
    ]);
    expect(day([yesterday, { at: '2026-12-01T03:00:00.000Z', value: '50' }, { at: AS_OF, value: '60' }])).toEqual([
      'Not known',
      'Today’s P&L isn’t available.',
    ]);
  });

  it('says a day P&L the venue did not publish is not published, never zero', () => {
    asPhone();
    reads[`perps-account-history:${OWNER}:day`] = { range: 'day', asset: 'USDC', accountValue: { known: false }, pnl: { known: false } };
    draw(layers());
    expect(byId('perps-book-day-pnl').textContent).toBe('Not known');
  });

  it("with no position on this market, its ladder shows no open P&L and no day P&L, never the account's day as this market's (#13059)", () => {
    asPhone();
    draw(layers({ position: null }));
    expect(byId('perps-book-day-pnl').textContent).toBe('—');
    expect(byId('perps-book-day-pnl').dataset.direction).toBeUndefined();
    expect(byId('perps-book-open-pnl').textContent).toBe('—');
    expect(byId('perps-book-orders').textContent).toContain('No position');
  });

  it('with the positions read unanswered, says the position was not read, never "No position" (#12914)', () => {
    asPhone();
    draw(layers({ position: null, positionUnread: true }));
    expect(byId('perps-book-orders').textContent).toContain('Position didn’t load');
    expect(byId('perps-book-orders').textContent).not.toContain('No position');
  });

  it("labels the figure as the account's day P&L wherever it shows it, so it is never read as this market's (#13059)", () => {
    asPhone();
    draw(layers());
    const figure = byId('perps-book-day-pnl').closest('div')!;
    expect(figure.querySelector('dt')?.textContent).toBe('Account day P&L');
  });

  it('says a day P&L the venue did not answer is not read, never zero', () => {
    asPhone();
    failing.add(`perps-account-history:${OWNER}:day`);
    draw(layers());
    expect(byId('perps-book-day-pnl').textContent).toBe('Didn’t load');
  });

  it('with no wallet, says so in place of the P&L', () => {
    asPhone();
    draw(layers({ owner: null, position: null }));
    expect(byId('perps-book-pnl').textContent).toBe('Connect a wallet to see your P&L here.');
  });

  it('opens the book one step in, five levels a side with Zoom out live, and zooms out to the ten the desk reads and in to three', () => {
    asPhone();
    draw(layers());
    const rows = () => host.querySelectorAll('[data-testid="perps-book-row"]').length;
    const disabled = (id: string) => (byId(id) as HTMLButtonElement).disabled;
    expect(rows()).toBe(10);
    expect([disabled('perps-book-zoom-out'), disabled('perps-book-zoom-in')]).toEqual([false, false]);
    press(byId('perps-book-zoom-out'));
    expect(rows()).toBe(20);
    expect(disabled('perps-book-zoom-out')).toBe(true);
    press(byId('perps-book-zoom-in'));
    press(byId('perps-book-zoom-in'));
    expect(rows()).toBe(6);
    expect(disabled('perps-book-zoom-in')).toBe(true);
    press(byId('perps-book-zoom-out'));
    expect(rows()).toBe(10);
  });

  it("opens the workbench's indicators, comparisons and drawing tools from the head's keys, one menu at a time", () => {
    draw(layers());
    const menus = [
      ['perps-chart-studies', 'perps-fly-studies', 'Indicators'],
      ['perps-chart-compare', 'perps-fly-compare', 'Comparisons'],
      ['perps-chart-drawings', 'perps-fly-drawings', 'Drawing tools'],
    ] as const;
    for (const [, fly] of menus) {
      expect(byId(fly).hidden).toBe(true);
      expect(byId(fly).getAttribute('role')).toBeNull();
    }
    for (const [key, fly, title] of menus) {
      press(byId(key));
      expect(byId(key).getAttribute('aria-expanded')).toBe('true');
      expect(byId(fly).hidden).toBe(false);
      expect(byId(fly).getAttribute('role')).toBe('dialog');
      expect(byId(fly).getAttribute('aria-label')).toBe(title);
      for (const [, other] of menus)
        if (other !== fly) {
          expect(byId(other).hidden).toBe(true);
          expect(byId(other).getAttribute('role')).toBeNull();
        }
    }
    expect(byId('perps-fly-studies').querySelector('[data-testid="study-legend"]')).not.toBeNull();
    expect(byId('perps-fly-compare').querySelector('[role="group"][aria-label="Compare and share"]')).not.toBeNull();
    expect(byId('perps-fly-drawings').querySelector('[role="toolbar"][aria-label="Drawing tools"]')).not.toBeNull();
    press(byId('perps-chart-drawings'));
    expect(byId('perps-fly-drawings').hidden).toBe(true);
    press(byId('perps-chart-compare'));
    act(() => byId('perps-fly-compare').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(byId('perps-fly-compare').hidden).toBe(true);
    expect(byId('perps-chart-compare').getAttribute('aria-expanded')).toBe('false');
    expect(sent).not.toHaveBeenCalled();
  });

  it('closes a keyboard-opened chart menu on Escape while focus is still on its key, and hands focus back to the key (#12200)', () => {
    draw(layers());
    const escape = (el: HTMLElement) =>
      act(() => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
    for (const [key, fly] of [
      ['perps-chart-studies', 'perps-fly-studies'],
      ['perps-chart-compare', 'perps-fly-compare'],
      ['perps-chart-drawings', 'perps-fly-drawings'],
    ] as const) {
      byId(key).focus();
      press(byId(key));
      expect(byId(fly).hidden).toBe(false);
      escape(document.activeElement as HTMLElement);
      expect(byId(fly).hidden).toBe(true);
      expect(byId(key).getAttribute('aria-expanded')).toBe('false');
      press(byId(key));
      act(() => byId(fly).querySelector<HTMLElement>('button')!.focus());
      escape(document.activeElement as HTMLElement);
      expect(byId(fly).hidden).toBe(true);
      expect(document.activeElement).toBe(byId(key));
    }
  });

  it('closes a menu on Escape after a press on the chart, and on a press outside; the drawing menu stays while drawing (#12730)', () => {
    draw(layers());
    const down = (el: Element) => act(() => void el.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    const escape = () =>
      act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    press(byId('perps-chart-drawings'));
    down(byId('venue-chart'));
    expect(byId('perps-fly-drawings').hidden).toBe(false);
    act(() => (document.activeElement as HTMLElement).blur());
    escape();
    expect(byId('perps-fly-drawings').hidden).toBe(true);
    press(byId('perps-chart-studies'));
    down(byId('perps-fly-studies').querySelector('button')!);
    expect(byId('perps-fly-studies').hidden).toBe(false);
    down(byId('venue-chart'));
    expect(byId('perps-fly-studies').hidden).toBe(true);
  });

  it('finds a market to compare by typing part of its name (#12730)', () => {
    const listed = (symbol: string) => ({
      symbol,
      base: symbol.split('-')[0]!,
      quote: 'USDC',
      tickSize: '0.1',
      lotSize: '0.01',
      minAmount: null,
      minCost: null,
      open: true,
      state: null,
    });
    chartMarketsRead = {
      status: 'ready',
      data: {
        kind: 'venue',
        venueId: 'v',
        venueName: 'TEST Venue',
        test: true,
        intervals: ['15m'],
        asOf: 0,
        markets: [],
        deskMarkets: [listed('BTC-PERP'), listed('ETH-PERP'), listed('SOL-PERP')],
      },
    };
    draw(layers());
    press(byId('perps-chart-compare'));
    press(byId('perps-fly-compare').querySelector('[data-action="add-symbol"]')!);
    const found = () => [...byId('perps-fly-compare').querySelectorAll('.cc-comp-result')].map((el) => el.textContent);
    expect(found()).toEqual(['ETH-PERP', 'SOL-PERP']);
    const field = byId('perps-fly-compare').querySelector<HTMLInputElement>('input[aria-label="Find a market to compare"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'so');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(found()).toEqual(['SOL-PERP']);
  });

  it("the order bar's Long and Short bring up the ticket and send nothing (#12730)", () => {
    const l = layers();
    draw(l);
    press(byId('perps-chart-long'));
    press(byId('perps-chart-short'));
    expect(l.toTicket).toHaveBeenNthCalledWith(1, 'buy');
    expect(l.toTicket).toHaveBeenNthCalledWith(2, 'sell');
    expect(sent).not.toHaveBeenCalled();
    expect(byId('perps-chart-position').getAttribute('aria-label')).toBe('Long 0.5 BTC, and 2 open orders.');
  });

  it("privacy mode masks the position's size in the order bar (#12730)", () => {
    draw(layers(), true);
    const pill = byId('perps-chart-position');
    expect(pill.getAttribute('aria-label')).toBe(`Long ${HIDDEN_MASK} BTC, and 2 open orders.`);
    expect(pill.title).not.toContain('0.5');
  });

  it('two chart panels on one desk each point their book toggle and tabs at their own column, with no id repeated', () => {
    const panel = () => (
      <PerpsChart
        market={BTC}
        test
        venueName="TEST Venue"
        layers={layers()}
        head={{ market: BTC, perps: [BTC], choose: vi.fn(), restore: vi.fn(), layer: { current: null } }}
      />
    );
    act(() =>
      root.render(
        <TestVenueProvider
          resource={loadingResource}
          read={(_load: unknown, key: string) => {
            asked.push(key);
            if (failing.has(key))
              return {
                data: null,
                failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
                reload: vi.fn(),
              };
            const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
            return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
          }}
          api={
            new Proxy(
              {},
              {
                get:
                  (_, name) =>
                  (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
              },
            )
          }
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <div data-palette="lime-a">
              <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
                {panel()}
                {panel()}
              </DeskSettingsProvider>
            </div>
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
    const ids = [...host.querySelectorAll('[id]')].map((el) => el.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    const markets = [...host.querySelectorAll<HTMLElement>('[data-testid="venue-market"]')];
    expect(markets).toHaveLength(2);
    const toggles = [...host.querySelectorAll<HTMLElement>('[data-testid="venue-book-tape-toggle"]')];
    expect(toggles).toHaveLength(2);
    toggles.forEach((toggle, i) => {
      const column = document.getElementById(toggle.getAttribute('aria-controls')!);
      expect(column?.dataset.testid).toBe('venue-book-tape');
      expect(markets[i]!.contains(column)).toBe(true);
    });
    for (const market of markets) {
      const tabs = [...market.querySelectorAll<HTMLElement>('[role="tab"]')];
      expect(tabs).toHaveLength(2);
      const shown = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')!;
      const tabPanel = document.getElementById(shown.getAttribute('aria-controls')!);
      expect(tabPanel).not.toBeNull();
      expect(market.contains(tabPanel)).toBe(true);
    }
  });

  it('draws the book row the perp desk speed measure waits for and plants in (#12127)', () => {
    draw(layers());
    expect(host.querySelectorAll('[data-testid="perps-book-row"]').length).toBe(18);
  });

  it('keeps the chart source on the venue before chart-markets load, so a listed perp never queries engine owner values (#12599)', () => {
    const XEXB: VenueMarket = { ...BTC, symbol: 'XEXB-PERP', baseAsset: 'XEXB' };
    reads['venue-candles:XEXB-PERP'] = reads['venue-candles:BTC-PERP'];
    reads['venue-tape:XEXB-PERP'] = [{ tradeId: 't1', symbol: 'XEXB-PERP', price: '100', amount: '1', takerSide: 'buy', tradedAt: AS_OF }];
    reads['venue-book:XEXB-PERP'] = reads['venue-book:BTC-PERP'];
    for (const next of [{ status: 'loading' }, { status: 'off' }, { status: 'error', retry: vi.fn() }] as const) {
      ownerReads = [];
      chartMarketsRead = next;
      act(() =>
        root.render(
          <TestVenueProvider
            resource={loadingResource}
            read={(_load: unknown, key: string) => {
              asked.push(key);
              if (failing.has(key))
                return {
                  data: null,
                  failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
                  reload: vi.fn(),
                };
              const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
              return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
            }}
            api={
              new Proxy(
                {},
                {
                  get:
                    (_, name) =>
                    (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
                },
              )
            }
          >
            <TestSessionProvider value={{ api: {}, userId: null }}>
              <div data-palette="lime-a">
                <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
                  <PerpsChart
                    market={XEXB}
                    test
                    venueId="test-venue"
                    venueName="TEST Venue"
                    layers={layers()}
                    head={{ market: XEXB, perps: [XEXB], choose: vi.fn(), restore: vi.fn(), layer: { current: null } }}
                  />
                </DeskSettingsProvider>
              </div>
            </TestSessionProvider>
          </TestVenueProvider>,
        ),
      );
      const enabled = ownerReads.filter((read) => read.enabled);
      expect(enabled.length).toBeGreaterThan(0);
      expect(enabled.filter((read) => read.symbol !== null)).toEqual([]);
    }
  });
});

describe('the chart’s own book on the desk', () => {
  const book = () => byId('venue-book-tape');
  const priceKey = (price: string) =>
    [...book().querySelectorAll('[data-testid="perps-book-price"]')].find((el) => el.textContent === price)!;

  // Catches: the chart going back to a book of its own, with a second set of keys and words, while the book widget keeps the new one; both draw a full book.
  it('is the desk’s one book, behind the names Order book and Last trades', () => {
    draw(layers());
    expect([...book().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim())).toEqual(['Order book', 'Last trades']);
    expect(book().querySelector('table.dp-table[data-view="book"]')).not.toBeNull();
    expect(book().querySelectorAll('[data-testid="perps-book-group"]')).toHaveLength(1);
    expect(
      host.querySelector('[data-testid="venue-book-row"], [data-testid="perps-book-zoom-in"], [data-testid="perps-book-hide-pnl"]'),
    ).toBeNull();
    press([...book().querySelectorAll('[role="tab"]')][1]!);
    expect(book().querySelector<HTMLElement>('[data-testid="perps-tape-row"]')?.dataset.tradeId).toBe('t1');
  });

  // Catches: a price in the chart's book opening the review or going to the venue; the flag that asks for no review is optional, so losing it type-checks.
  it('puts a price on the ticket and says that nothing was sent', () => {
    const toTicket = vi.fn(() => true);
    draw(layers({ toTicket }));
    press(priceKey('60,031.0').closest('tr')!.querySelector('button')!);
    expect(toTicket).toHaveBeenCalledExactlyOnceWith('buy', { price: '60031', size: '0.01', review: false });
    expect(byId('perps-book-said').querySelector('[role="status"]')?.textContent).toContain('Nothing sent.');
    expect(sent).not.toHaveBeenCalled();
  });

  // Catches: the Long limit key filling a price the book no longer shows, or staying on with no book read; the price is any string.
  it('keeps the Long limit key at the best ask, and off until a book is read', () => {
    const l = layers();
    draw(l);
    press(byId('perps-book-long-limit'));
    expect(l.toTicket).toHaveBeenLastCalledWith('buy', { price: '60031', size: '0.01' });
    delete reads['venue-book-20:BTC-PERP'];
    act(() => root.render(null));
    draw(l);
    expect((byId('perps-book-long-limit') as HTMLButtonElement).disabled).toBe(true);
    expect(l.toTicket).toHaveBeenCalledTimes(1);
  });
});

describe('the spot desk’s chart (#12919)', () => {
  const pickPrice = vi.fn();
  const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
  const laptop = { width: window.innerWidth, height: window.innerHeight };
  const drawSpot = (l: ChartLayers, domOpen = false) =>
    act(() =>
      root.render(
        <TestVenueProvider
          resource={loadingResource}
          read={(_load: unknown, key: string) => {
            asked.push(key);
            if (failing.has(key))
              return {
                data: null,
                failure: { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' },
                reload: vi.fn(),
              };
            const value = Object.entries(reads).find(([prefix]) => key.startsWith(prefix))?.[1];
            return { data: value === undefined ? null : { asOf: AS_OF, value }, failure: null, reload: vi.fn() };
          }}
          api={
            new Proxy(
              {},
              {
                get:
                  (_, name) =>
                  (...args: unknown[]) => (sent(name, ...args), new Promise(() => undefined)),
              },
            )
          }
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <div data-palette="lime-a">
              <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
                <DeskViewProvider value={{ hideBalances: false }}>
                  <PerpsChart
                    market={BTC}
                    test
                    venueName="TEST Venue"
                    layers={l}
                    head={{ market: BTC, perps: [BTC], choose: vi.fn(), restore: vi.fn(), layer: { current: null } }}
                    spot={{
                      tools: <span data-testid="test-spot-tools" />,
                      below: <span data-testid="test-spot-below" />,
                      domOpen,
                      onPickPrice: pickPrice,
                    }}
                  />
                </DeskViewProvider>
              </DeskSettingsProvider>
            </div>
          </TestSessionProvider>
        </TestVenueProvider>,
      ),
    );
  const count = (id: string) => host.querySelectorAll(`[data-testid="${id}"]`).length;
  const buttonNames = () =>
    [...host.querySelectorAll('button')].map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').toLowerCase());
  beforeEach(() => {
    pickPrice.mockReset();
    page.setViewport({ width: 390, height: 844 });
  });
  afterEach(() => page.setViewport(laptop));

  // Catches: the old spot head back on a computer: figures the chart's own head says, said twice, a second row of intervals and a market select.
  it('on a computer it is the chart a perpetual has, with Buy and Sell: no second head, and nothing under it until the DOM is open', () => {
    page.setViewport(laptop);
    const l = layers({ position: null });
    drawSpot(l);
    for (const id of ['perps-chart-spot', 'test-spot-tools', 'perps-chart-below']) expect([id, count(id)]).toEqual([id, 0]);
    expect(host.querySelectorAll('[role="group"][aria-label="Chart intervals"]')).toHaveLength(0);
    expect(count('perps-chart-interval')).toBe(1);
    expect(byId('perps-chart-long').textContent).toBe('Buy');
    const level = [...host.querySelectorAll<HTMLElement>('[data-testid="perps-book-price"]')].find((p) => p.textContent === '60,031.0')!;
    press(level.closest('tr')!.querySelector('button')!);
    expect(pickPrice).not.toHaveBeenCalled();
    expect(l.toTicket).toHaveBeenCalledTimes(1);
    expect(sent).not.toHaveBeenCalled();
    drawSpot(l, true);
    expect(byId('perps-chart-below').querySelector('[data-testid="test-spot-below"]')).not.toBeNull();
    expect(count('perps-chart-spot')).toBe(0);
  });

  it("draws once each figure the spot journeys read, inside the market: the venue's last print, best bid and ask and their time", () => {
    drawSpot(layers({ position: null }));
    for (const id of [
      'venue-market',
      'venue-chart',
      'venue-ticker',
      'venue-last',
      'venue-best-bid',
      'venue-best-ask',
      'venue-market-as-of',
    ])
      expect([id, count(id)]).toEqual([id, 1]);
    const market = byId('venue-market');
    for (const id of ['venue-last', 'venue-best-bid', 'venue-best-ask', 'venue-market-as-of'])
      expect(market.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
    expect(byId('venue-last').textContent).toBe('60,030 USDC');
    expect(byId('venue-last').dataset.tradeId).toBe('t1');
    expect(byId('venue-best-bid').textContent).toBe('60,029');
    expect(byId('venue-best-ask').textContent).toBe('60,031');
    expect(byId('venue-market-as-of').textContent).toMatch(/^(Today|Yesterday|\d{1,2} [A-Z][a-z]{2}( \d{4})?), \d{2}:\d{2}/);
  });

  it('marks each book row by its side and each trade row by the venue’s trade id, as the spot journeys read them', () => {
    asPhone();
    drawSpot(layers({ position: null }));
    const market = byId('venue-market');
    const rows = (side: string) => [...market.querySelectorAll(`[data-testid="venue-book-row"][data-side="${side}"]`)];
    expect(rows('ask')).toHaveLength(10);
    expect(rows('bid')).toHaveLength(10);
    expect(rows('bid')[0]!.querySelector('[data-testid="venue-book-price"]')!.textContent).toBe('60,029');
    expect(rows('bid')[0]!.querySelector('[data-testid="venue-book-amount"]')!.textContent).toBe('1.5');
    expect(count('perps-book-row')).toBe(0);
    const tab = [...market.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.trim() === 'Last trades')!;
    press(tab);
    const prints = [...market.querySelectorAll<HTMLElement>('[data-testid="venue-tape-row"]')];
    expect(prints).toHaveLength(1);
    expect(prints[0]!.dataset.tradeId).toBe('t1');
    expect(prints[0]!.dataset.side).toBe('buy');
    expect(prints[0]!.querySelector('[data-testid="venue-tape-price"]')!.textContent).toBe('60,030');
    expect(prints[0]!.querySelector('[data-testid="venue-tape-amount"]')!.textContent).toBe('0.2');
    expect(count('perps-tape-row')).toBe(0);
  });

  it('"Chart intervals" holds one pressed interval, inside the chart, and a press asks the venue for that interval', () => {
    drawSpot(layers({ position: null }));
    const groups = byId('venue-chart').querySelectorAll('[role="group"][aria-label="Chart intervals"]');
    expect(groups).toHaveLength(1);
    const pressed = () => [...groups[0]!.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent);
    expect(pressed()).toEqual(['5m']);
    press([...groups[0]!.querySelectorAll('button')].find((b) => b.textContent === '15m')!);
    expect(pressed()).toEqual(['15m']);
    expect(asked).toContain('venue-candles:BTC-PERP:15m');
  });

  it('says Buy and Sell, never Long or Short, and no button’s name reads "buy btc": the ticket’s own "Buy BTC" stays the one', () => {
    asPhone();
    drawSpot(layers({ position: null }));
    const words = [...host.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(words).toContain('Buy');
    expect(words).toContain('Sell');
    expect(words).not.toContain('Long');
    expect(words).not.toContain('Short');
    expect(words.filter((w) => /^(Long|Short)\b/.test(w ?? ''))).toEqual([]);
    expect(byId('perps-book-long-limit').textContent).toBe('Buy limit60,031');
    expect(buttonNames()).toContain('set the ticket to a buy limit on btc-perp at 60,031');
    expect(buttonNames().filter((name) => name.includes('buy btc'))).toEqual([]);
    expect(buttonNames()).toContain('set the ticket to buy on btc-perp');
    expect(count('perps-chart-position')).toBe(0);
    expect(count('perps-book-pnl')).toBe(0);
  });

  it('Buy and Sell only bring the ticket up, and a book level only puts its price on the tickets: nothing goes to the venue', () => {
    asPhone();
    const l = layers({ position: null });
    drawSpot(l);
    press(byId('perps-chart-long'));
    press(byId('perps-chart-short'));
    expect(l.toTicket).toHaveBeenNthCalledWith(1, 'buy');
    expect(l.toTicket).toHaveBeenNthCalledWith(2, 'sell');
    press(byId('perps-book-long'));
    expect(l.toTicket).toHaveBeenLastCalledWith('buy', { size: '0.01' });
    const level = [...host.querySelectorAll<HTMLElement>('[data-testid="venue-book-price"]')].find((p) => p.textContent === '60,031')!;
    press(level.querySelector('button')!);
    expect(pickPrice).toHaveBeenCalledWith('60031', 'ask');
    expect(l.toTicket).toHaveBeenCalledTimes(3);
    expect(sent).not.toHaveBeenCalled();
  });

  it('draws the chart’s market and the DOM key in the chart, and "Trade from the chart" and the DOM under it', () => {
    drawSpot(layers({ position: null }));
    expect(byId('venue-chart').querySelector('[data-testid="test-spot-tools"]')).not.toBeNull();
    expect(byId('perps-chart-below').querySelector('[data-testid="test-spot-below"]')).not.toBeNull();
  });

  it('without `spot`, the futures chart draws as it did: Long and Short, its own row marks, no spot figures or interval keys', () => {
    asPhone();
    draw(layers());
    for (const id of ['venue-ticker', 'venue-last', 'venue-best-bid', 'venue-book-row', 'perps-chart-spot', 'perps-chart-below'])
      expect([id, count(id)]).toEqual([id, 0]);
    expect(host.querySelectorAll('[role="group"][aria-label="Chart intervals"]')).toHaveLength(0);
    expect(count('perps-book-row')).toBe(10);
    expect(count('perps-chart-position')).toBe(1);
    expect(count('perps-book-pnl')).toBe(1);
    expect(byId('perps-chart-long').textContent).toBe('Long');
    expect(byId('perps-book-short').textContent).toBe('Short');
  });
});

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

type Fiber = {
  tag: number;
  type: { name?: string; displayName?: string; type?: { name?: string } } | null;
  flags: number;
  alternate: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
};
const drawn = vi.hoisted(() => {
  const counts = new Map<string, number>();
  const DRAWS = new Set([0, 1, 11, 14, 15]);
  const visit = (fiber: Fiber) => {
    const before = fiber.alternate;
    if (DRAWS.has(fiber.tag) && (before === null || (fiber.flags & 1) === 1)) {
      const name = fiber.type?.displayName ?? fiber.type?.name ?? fiber.type?.type?.name ?? '';
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    if (before !== null && fiber.child === before.child) return;
    for (let child = fiber.child; child; child = child.sibling) visit(child);
  };
  (globalThis as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers: new Map(),
    supportsFiber: true,
    inject: () => 1,
    onCommitFiberUnmount: () => undefined,
    onPostCommitFiberRoot: () => undefined,
    onCommitFiberRoot: (_id: number, root: { current: Fiber }) => visit(root.current),
  };
  return { of: (name: string) => counts.get(name) ?? 0, restart: () => counts.clear() };
});

import type { VenueMarket } from '../../venue-api';
import type { LiveChannel, LiveMarket, LiveUpdate, LiveWatcher } from '../../venue/live-market';
import { setLiveMarketForTests } from '../../venue/shared-read';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { TestSessionProvider } from '../../../session';
import type { ChartLayers } from '../futures/VenueFuturesDesk';
import { DeskViewProvider } from '../futures/desk-view';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { DeskSettingsProvider } from './desk-settings';
import { PerpsChart } from './PerpsChart';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BTC = {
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
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: true, value: '60000' },
  funding: { known: false },
} as unknown as VenueMarket;
const NOW = Date.parse('2026-12-01T08:02:00.000Z');
const FIVE_MINUTES = 300_000;
const HEAD = { market: BTC, perps: [BTC], choose: vi.fn(), restore: vi.fn(), layer: { current: null } };
const LAYERS = { orders: undefined, lines: [], orderLines: [], owner: null, position: null, openOrders: 0, toTicket: vi.fn() };
const LOADING = { status: 'loading' as const };
const quietPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

const watched = new Map<LiveWatcher, LiveChannel>();
const stream: LiveMarket = {
  watch: (channel, watcher) => {
    watched.set(watcher, channel);
    return () => void watched.delete(watcher);
  },
};
const tell = (ch: LiveChannel['ch'], update: LiveUpdate) => {
  for (const [watcher, channel] of watched) if (channel.ch === ch) watcher.update(update);
};
const answer = (value: unknown) => Promise.resolve({ ok: true, data: { asOf: new Date(NOW).toISOString(), value } });
const candleRow = (back: number) => ({
  openAt: new Date(Math.floor(NOW / FIVE_MINUTES) * FIVE_MINUTES - back * FIVE_MINUTES).toISOString(),
  openPrice: '59000',
  highPrice: '61000',
  lowPrice: '58000',
  closePrice: '60000',
  baseVolume: '3',
});
const venue = {
  candles: () => answer([candleRow(2), candleRow(1), candleRow(0)]),
  trades: () => answer([]),
  book: () => answer({ symbol: 'BTC-PERP', bids: [], asks: [] }),
};

let host: HTMLDivElement;
let root: Root;
let wasMarket: LiveMarket;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  wasMarket = setLiveMarketForTests(stream);
  setDefaultPoller(quietPoller);
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestVenueProvider api={venue} resource={() => ({ resource: LOADING, reload: () => undefined }) as never}>
        <TestSessionProvider value={{ api: {}, userId: null }}>
          <DeskSettingsProvider value={{ record: { status: 'signed-out' }, change: vi.fn() }}>
            <DeskViewProvider value={{ hideBalances: false }}>
              <PerpsChart
                market={BTC}
                test
                venueName="TEST Venue"
                bookStartsOpen={false}
                layers={LAYERS as unknown as ChartLayers}
                head={HEAD as never}
              />
            </DeskViewProvider>
          </DeskSettingsProvider>
        </TestSessionProvider>
      </TestVenueProvider>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  host.remove();
  setLiveMarketForTests(wasMarket);
  setDefaultPoller(null);
});

const lastPrice = () => host.querySelector('[data-testid="perps-chart-last"]')?.textContent;
const trade = (n: number) => {
  const price = String(60_000 + n);
  const tradedAt = new Date(Date.now()).toISOString();
  tell('trades', { ch: 'trades', prints: [{ tradeId: `t${n}`, price, amount: '0.1', takerSide: 'buy', tradedAt }], at: Date.now() });
};
const beat = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

// Catches: one trade that redraws the whole chart, its toolbar and its menus again, which made eight charts too slow to use; the price shown is right either way.
it('a busy second of trades changes the price in the head and leaves the chart around it alone', async () => {
  act(() => trade(0));
  await beat(1_000);
  drawn.restart();
  for (let n = 1; n <= 40; n += 1) {
    act(() => trade(n));
    await beat(25);
  }
  await beat(100);
  expect(lastPrice(), 'the newest trade is shown').toBe('60,040');
  expect(drawn.of('PerpsChart')).toBeLessThanOrEqual(4);
  expect(drawn.of('Button')).toBe(0);
  expect(drawn.of('LastPrice')).toBeGreaterThan(5);
  expect(drawn.of('LastPrice')).toBeLessThanOrEqual(12);
});

// Catches: a chart that reads and streams a book the trader has closed, for each chart on the desk; nothing on the screen shows it.
it('a closed order book asks for nothing', () => {
  expect([...watched.values()].map((channel) => channel.ch).sort()).toEqual(['candles', 'trades']);
});

// @vitest-environment happy-dom
// The new perp desk at rest: with nothing changing at the venue, the desk draws nothing again but its "as of"
// lines. Every read answers the same content under a new `asOf`, as the venue does, through the real shared read.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import PerpsScreen from '.';
import { preloadDeskParts } from '../futures/DeskContracts';
import { preloadPanelBodies } from './frame/PanelBody';

// The panel parts that load when drawn are loaded first: these tests count what a drawn panel shows, not its loading.
await Promise.all([preloadDeskParts(), preloadPanelBodies()]);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** How many times each part was drawn. */
const drawn = { frame: 0, ticket: 0 };

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

function perp(symbol: string): VenueMarket {
  return {
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.split('-')[0]!,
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
}

const POSITION: VenuePosition = {
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.5',
  entryPrice: '59000',
  markPrice: '60000',
  unrealisedPnl: '500',
  marginMode: 'isolated',
  margin: '3000',
  leverageBps: 100000,
  liquidationPrice: { known: true, value: '54000' },
  maintenanceMargin: { known: true, value: '300' },
};
const ORDER = {
  symbol: 'BTC-PERP',
  venueOrderId: '7',
  venueClientOrderId: '0xabc',
  side: 'buy',
  type: 'limit',
  timeInForce: 'GTC',
  price: '55000',
  amount: '0.1',
  filled: '0',
  remaining: '0.1',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC',
  reduceOnly: false,
} as VenueOrder;

/** What the venue holds, unchanged for the whole test; each read parses it anew, as a reply off the wire does. */
const HELD: Record<string, unknown> = {
  markets: [perp('BTC-PERP'), perp('ETH-PERP')],
  gatedList: [
    { symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] },
    { symbol: 'ETH-PERP', open: true, code: null, message: null, blockers: [] },
  ],
  balances: [{ asset: 'USDC', free: '1000', locked: '3000', total: '4000' }],
  openOrders: [ORDER],
  fills: [],
  positions: [POSITION],
  builderFeeApproval: '0',
};

// Each read answers what the venue holds with a new `asOf` and a new object; anything else the desk reads answers as not
// offered, the same refusal under a new request id each time.
const { venueApi, venue } = vi.hoisted(() => {
  const venue = { held: {} as Record<string, unknown>, asked: [] as string[], request: 0 };
  const venueApi = new Proxy(
    {},
    {
      get: (_target, method: string) => async () => {
        venue.asked.push(method);
        if (method in venue.held) {
          const held = venue.held[method];
          return { ok: true, data: { asOf: new Date().toISOString(), value: structuredClone(typeof held === 'function' ? held() : held) } };
        }
        venue.request += 1;
        return {
          ok: false,
          reason: 'not_supported',
          code: 'trade.venue.not_offered',
          message: 'TEST not offered',
          requestId: `r${venue.request}`,
        };
      },
    },
  );
  return { venueApi, venue };
});
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => '0x1111111111111111111111111111111111111111',
    useVenueActions: () => ({ run: vi.fn(() => new Promise(() => undefined)), resend: vi.fn() }),
    useVenueApi: () => venueApi,
  };
});
vi.mock('../../../features/trade/venue/venue-words', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/venue-words')>()),
  useVenueApi: () => venueApi,
}));
vi.mock('./PerpsFrame', async (original) => {
  const real = await original<typeof import('./PerpsFrame')>();
  return {
    ...real,
    PerpsFrame: (parts: Parameters<typeof real.PerpsFrame>[0]) => {
      drawn.frame += 1;
      return real.PerpsFrame(parts);
    },
  };
});
vi.mock('../futures/VenueTicket', async (original) => {
  const real = await original<typeof import('../futures/VenueTicket')>();
  return {
    ...real,
    Ticket: (props: React.ComponentProps<typeof real.Ticket>) => {
      drawn.ticket += 1;
      return <real.Ticket {...props} />;
    },
  };
});
vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../charts/venue-charts', async (original) => ({
  ...(await original<typeof import('../../charts/venue-charts')>()),
  useVenueChartMarkets: () => ({ status: 'off' }),
}));
vi.mock('../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../charts/owner-values')>()),
  useChartOwnerValues: () => ({ status: 'loading' }),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
const { mode } = vi.hoisted(() => ({ mode: { current: null as unknown } }));
vi.mock('../../../features/trade/use-venue-mode', () => ({ useVenueMode: () => mode.current }));
const { session, plainApi } = vi.hoisted(() => ({
  session: { api: { rest: () => new Promise(() => undefined) }, userId: null },
  plainApi: {},
}));
vi.mock('../../../features/session', () => ({ useApi: () => plainApi, useSession: () => session }));
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));
const { settings } = vi.hoisted(() => ({
  settings: { record: { status: 'ready', value: {} }, change: async () => ({ ok: true }) },
}));
vi.mock('./desk-settings', async (original) => ({
  ...(await original<typeof import('./desk-settings')>()),
  useDeskSettings: () => settings,
}));
vi.mock('../../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../../shared/resource')>()),
  useResource: () => ({ resource: { status: 'loading' }, reload: () => undefined }),
}));

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-04T00:00:00Z') });
  mode.current = { mode: 'on', status: STATUS, reload: () => undefined };
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  venue.asked.length = 0;
  venue.held = HELD;
  drawn.frame = 0;
  drawn.ticket = 0;
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe('the perp desk at rest', () => {
  it('draws the desk again for no read that answers the same, and its "as of" lines still move', async () => {
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    // Everything read once and drawn.
    await pass(3_000);
    expect(host.querySelector('[data-testid="venue-ticket"], [data-testid="venue-balances"]')).not.toBeNull();
    const readsBefore = venue.asked.length;
    const asOfBefore = host.querySelector('[data-testid="venue-gated-as-of"]')?.textContent;
    const framesBefore = drawn.frame;

    await pass(10_000);

    // The venue was read all along: the desk is polling, not asleep.
    expect(venue.asked.length - readsBefore).toBeGreaterThan(20);
    // Not one desk-wide redraw in ten seconds (on main, about five every two seconds).
    expect(drawn.frame - framesBefore).toBe(0);
    // The gated list's "as of" line shows the newest read.
    const asOfAfter = host.querySelector('[data-testid="venue-gated-as-of"]')?.textContent;
    expect(asOfAfter).toBeTruthy();
    expect(asOfAfter).not.toBe(asOfBefore);
  });

  it('a position whose price moves redraws the panels that show the account, not the desk', async () => {
    let mark = 60_000;
    venue.held = {
      ...HELD,
      positions: () => {
        mark += 10;
        return [{ ...POSITION, markPrice: String(mark), unrealisedPnl: String((mark - 59_000) / 2) }];
      },
    };
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    await pass(3_000);
    const markBefore = host.querySelector('[data-cell="mark"]')?.textContent;
    const framesBefore = drawn.frame;

    await pass(10_000);

    // The positions read answered a new price about five times; the list shows the newest.
    const markAfter = host.querySelector('[data-cell="mark"]')?.textContent;
    expect(markBefore).toBeTruthy();
    expect(markAfter).not.toBe(markBefore);
    expect(Number(markAfter?.replace(/,/g, ''))).toBe(mark);
    // The desk itself is not drawn again for it (on main, once per new price).
    expect(drawn.frame - framesBefore).toBe(0);
  });

  it("opening the desk's alerts redraws the frame, not the ticket", async () => {
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    await pass(3_000);
    const bell = host.querySelector<HTMLButtonElement>('[data-testid="perps-alerts-bell"]');
    expect(bell).not.toBeNull();
    const framesBefore = drawn.frame;
    const ticketsBefore = drawn.ticket;

    act(() => bell!.click());

    expect(bell!.getAttribute('aria-expanded')).toBe('true');
    // On main the whole desk is drawn again with it, the ticket included.
    expect(drawn.ticket - ticketsBefore).toBe(0);
    expect(drawn.frame - framesBefore).toBe(1);
  });
});

describe('dragging a border', () => {
  it('draws the panels at their new sizes as the pointer moves, and the desk once, when it is let go', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 2400, height: 1200 }));
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    await pass(3_000);
    const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    const point = (type: string, clientX: number) =>
      act(() => border.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerId: 1, button: 0 })));
    const framesBefore = drawn.frame;

    point('pointerdown', 2000);
    // Ten moves, 30 px each, to the start: three grid steps at 100 px a step.
    for (let i = 1; i <= 10; i += 1) point('pointermove', 2000 - 30 * i);
    const framesWhileDragging = drawn.frame - framesBefore;
    const drawnWhileDragging = frame().style.gridTemplateColumns;
    point('pointerup', 1700);

    expect(drawnWhileDragging).toMatch(/^15fr .* 9fr$/);
    // On main every move draws the whole frame.
    expect(framesWhileDragging).toBe(0);
    expect(drawn.frame - framesBefore).toBe(1);
    expect(frame().style.gridTemplateColumns).toMatch(/^15fr .* 9fr$/);
    expect(border.getAttribute('aria-valuenow')).toBe(String(Math.round((15 / 24) * 100)));
    rect.mockRestore();
  });

  it('a drag cancelled puts the layout back, even one drawn by a render when a grid could not be drawn by hand', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 2400, height: 1200 }));
    root = createRoot(host);
    const mounted = root;
    act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    await pass(3_000);
    const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    const point = (type: string, clientX: number) =>
      act(() => border.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerId: 1, button: 0 })));

    point('pointerdown', 2000);
    point('pointermove', 1700);
    expect(frame().style.gridTemplateColumns).toMatch(/^15fr .* 9fr$/);
    point('pointercancel', 1700);
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);

    // The grid can't be found, so the move is drawn by a render; a cancel still goes back to where the drag began.
    point('pointerdown', 2000);
    frame().removeAttribute('data-split');
    point('pointermove', 1700);
    expect(frame().style.gridTemplateColumns).toMatch(/^15fr .* 9fr$/);
    point('pointercancel', 1700);
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    expect(border.getAttribute('aria-valuenow')).toBe(String(Math.round((18 / 24) * 100)));
    rect.mockRestore();
  });
});

describe('the desk on a phone', () => {
  it('draws the ticket and the totals first, and each other panel when it comes near or the page is idle', async () => {
    const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
    const laptop = { width: window.innerWidth, height: window.innerHeight };
    page.setViewport({ width: 390, height: 844 });
    // Put back what this test changes even when an assertion fails, so later tests in the file keep the laptop's width.
    try {
      const watched: Element[] = [];
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          observe(place: Element) {
            watched.push(place);
          }
          disconnect() {}
        },
      );
      const idle: Array<() => void> = [];
      vi.stubGlobal('requestIdleCallback', (go: () => void) => idle.push(go));
      root = createRoot(host);
      const mounted = root;
      act(() => mounted.render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
      await pass(3_000);

      const panels = host.querySelectorAll('.pd-panel').length;
      const waiting = () => host.querySelectorAll('.pd-later').length;
      const readsFirst = new Set(venue.asked).size;
      // The ticket is drawn at once (the Long and Short keys fill it); every panel but it and the totals waits.
      expect(host.querySelector('[data-testid="venue-ticket"]')).not.toBeNull();
      expect(panels).toBeGreaterThan(4);
      expect(waiting()).toBeGreaterThanOrEqual(panels - 2);
      expect([...host.querySelectorAll('.pd-later')].every((place) => watched.includes(place))).toBe(true);
      console.info('phone first screen', { panels, waiting: waiting(), reads: readsFirst });

      // The page's idle moments draw them one by one, with no scroll.
      const before = waiting();
      act(() => idle.shift()!());
      expect(waiting()).toBe(before - 1);
      while (idle.length > 0) act(() => idle.shift()!());
      await pass(3_000);
      expect(waiting()).toBe(0);
      expect(new Set(venue.asked).size).toBeGreaterThan(readsFirst);
      console.info('phone after idle', { panels: host.querySelectorAll('.pd-panel').length, reads: new Set(venue.asked).size });
    } finally {
      vi.unstubAllGlobals();
      page.setViewport(laptop);
    }
  });
});

// @vitest-environment happy-dom
// The spot desk drawn in the new desk's frame (PerpsFrame, intafaced#12915). Nothing passes it a frame yet: this proves
// the parts are whole before Spot moves there. On each spot preset every test id the spot journeys read
// (J-cex-spot-*, J-charts-desk-*) is drawn exactly once; the desk's keys only fill a ticket and open its review, never
// sending an order, even with instant placement on; a key does nothing while an order has no answer yet; and the panel
// gallery offers only the panels a spot desk draws.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { PerpsFrame } from '../perps/PerpsFrame';
import { PerpLayoutsProvider, usePerpLayouts } from '../perps/layouts-book';
import { deviceChartSettings } from '../perps/PerpsChart';
import { perpsCopy, presetNames } from '../perps/copy';
import { DeskSettingsProvider, useDeskSettings } from '../perps/desk-settings';
import { DESK_SPOT_PRESET_IDS, PERP_PANEL_TYPES, SPOT_PANEL_TYPES } from '../perps/layouts';
import { pendingOrders } from './venue-desk';
import { VenueSpotDesk } from './VenueSpotDesk';
import { VenueSpotGate } from './VenueSpotGate';
import { LAYOUTS_KEY, SPOT_LAYOUTS_KEY } from '../perps/layouts-book';
import { whosTradingDesk } from '../perps/whos-trading-place';
import { DESK_PERP_ROWS, deskWorkspaceV2Schema } from '@intafaced/contracts/desk-layouts-preferences';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-04T00:00:00.000Z';
const { held, run, preview, instant, settings, session, wallet, readBack } = vi.hoisted(() => ({
  // The filled orders the desk reads back from the venue by client id.
  readBack: { filled: [] as unknown[] },
  wallet: { status: 'connected', address: '0x1111111111111111111111111111111111111111', guard: null, sign: () => undefined },
  session: { api: { rest: () => new Promise(() => undefined) }, userId: null },
  // One settings record for every render, as the app's store gives: none set.
  settings: { record: { status: 'ready' as const, value: {} }, change: async () => ({ ok: true }) },
  held: {
    account: null as RecordedVenueAccount | null,
    listing: null as unknown[] | null,
    // Given, the open-orders read as it answers instead of the recorded account's orders.
    openOrders: null as unknown,
  },
  // A signed action: counted, never answered. No key may reach it.
  run: vi.fn(() => new Promise(() => undefined)),
  // The venue's preview of an order: the review opens on it.
  // TEST: what the review shows is not under test; its fees read as not known.
  preview: vi.fn(async (_owner: string, intent: { symbol: string }) => ({
    ok: true,
    data: {
      asOf: '2026-12-04T00:00:00.000Z',
      value: {
        symbol: intent.symbol,
        kind: 'spot',
        lock: { amount: '10', asset: 'USDC' },
        role: 'taker',
        venueFee: { known: false },
        builderFee: { known: false },
      },
    },
  })),
  instant: { on: true, status: 'ready', state: { status: 'loading' }, set: () => Promise.resolve() },
}));
// TEST: the market's best prices and the owner's price protection, as svc-trade answers them.
const BEST = { bid: '4.99', ask: '5.01' };

const venueReads = new Map<string, unknown>();
vi.mock('../../venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../venue/shared-read')>()),
  // The same answer object for a key on every render, as the shared read keeps it.
  useVenueRead: (_fn: unknown, key: string) => {
    if (!venueReads.has(key)) venueReads.set(key, answerOf(key));
    return venueReads.get(key);
  },
}));
function answerOf(key: string) {
  if (key.startsWith('best:'))
    return {
      data: {
        asOf: ASOF,
        value: { symbol: key.slice('best:'.length), ...BEST },
        slippageCapBps: { known: true, value: '50' },
        spreadLimitBps: { known: true, value: '100' },
      },
      failure: null,
      reload: vi.fn(),
    };
  if (key.startsWith('venue-recent-orders:')) return { data: { asOf: ASOF, value: [] }, failure: null, reload: vi.fn() };
  // TEST: the DOM's book, at the best prices above.
  if (key.startsWith('venue-dom-book:'))
    return {
      data: {
        venueId: 'test-venue',
        asOf: ASOF,
        value: {
          symbol: key.slice('venue-dom-book:'.length),
          bids: [{ price: BEST.bid, amount: '100' }],
          asks: [{ price: BEST.ask, amount: '100' }],
        },
      },
      failure: null,
      reload: vi.fn(),
    };
  return { data: null, failure: null, reload: vi.fn() };
}
vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  // Each read and the venue are the same objects on every render, as the app's shared reads are.
  const reads = new Map<string, unknown>();
  const read = (name: string, value: unknown) => {
    if (!reads.has(name)) reads.set(name, { data: { asOf: ASOF, value }, failure: null, reload: () => undefined });
    return reads.get(name);
  };
  const down = async () => ({ ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' });
  const venue = new Proxy({} as Record<string, unknown>, {
    get: (_, name) => (name === 'preview' ? preview : name === 'then' ? undefined : down),
  });
  const actions = { run, resend: () => Promise.resolve(null), keptSignature: () => undefined };
  const reload = () => undefined;
  return {
    ...real,
    // The wallet's own frame: its connection is the mocked wallet below.
    VenueFrame: ({ children }: { children: React.ReactNode }) => children,
    useOwner: () => held.account?.owner ?? null,
    useVenueAccount: () => ({
      balances: read('balances', held.account?.balances ?? []),
      positions: read('positions', held.account?.positions ?? []),
      openOrders: held.openOrders ?? read('orders', held.account?.orders ?? []),
      fills: read('fills', []),
      reload,
    }),
    useVenueActions: () => actions,
    // Every other venue read answers as a venue that is down: nothing else is under test.
    useVenueApi: () => venue,
  };
});
vi.mock('../../account/AccountMode', async (original) => ({
  ...(await original<typeof import('../../account/AccountMode')>()),
  ActionLimitWarning: () => null,
}));
// One session for every render, as the app's is: a new api object per render would re-run every store's first read.
vi.mock('../../../session', () => ({ useApi: () => session.api, useSession: () => session }));
vi.mock('../../../session/session', () => ({ useSession: () => session }));
// The venue's listed markets as the Spot gate reads them (recorded); every other resource is still being read.
vi.mock('../../../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../../../shared/resource')>()),

  useResource: (_fn: unknown, key: string) =>
    key === 'venue-markets' && held.listing
      ? { resource: { status: 'ready', data: { asOf: ASOF, value: held.listing } }, reload: vi.fn() }
      : { resource: { status: 'loading' }, reload: vi.fn() },
}));
vi.mock('../../../../data/hooks', async (original) => ({
  ...(await original<typeof import('../../../../data/hooks')>()),
  useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }),
}));
vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
  useVenueMarketStates: () => ({ status: 'empty' }),
  // The asset panel's day and year reads: answered with none, not under test.
  useVenueDays: () => ({ status: 'empty' }),
  useVenueYear: () => ({ status: 'empty' }),
}));
// The trading wallet, connected: the account panel shows its address.
vi.mock('../../../protocol/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../../../protocol')>()),
  useWallet: () => wallet,
}));
vi.mock('./venue-access', async (original) => ({
  ...(await original<typeof import('./venue-access')>()),
  useTradeAccess: () => 'verified',
}));
vi.mock('./instant', async (original) => ({
  ...(await original<typeof import('./instant')>()),
  useInstantPlacement: () => instant,
}));
// The account's desk settings as the desk reads them: ready, none set.
vi.mock('../perps/desk-settings', async (original) => ({
  ...(await original<typeof import('../perps/desk-settings')>()),
  useDeskSettings: () => settings,
}));
vi.mock('./venue-order-reads', async (original) => ({
  ...(await original<typeof import('./venue-order-reads')>()),
  useFilledOrders: () => readBack.filled,
}));
// The chart's own order lines read the chart's owner values, not under test here.
vi.mock('./VenueChartOrders', () => ({ VenueChartOrders: () => null }));
// The chart workbench's own reads (the venue's chart listing, the owner's chart counts) are still being read: the
// redesign's chart mounts its menus with them unread, as on a slow network.
vi.mock('../../../charts/screen/venue-charts', async (original) => ({
  ...(await original<typeof import('../../../charts')>()),
  useVenueChartMarkets: () => ({ status: 'loading' }),
}));
vi.mock('../../../charts/screen/owner-values', async (original) => ({
  ...(await original<typeof import('../../../charts')>()),
  useChartOwnerValues: () => ({ status: 'loading' }),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));
// The data status's server clock (`/time`), still being read in the same way.
vi.mock('../../../charts/screen/market-state', async (original) => ({
  ...(await original<typeof import('../../../charts')>()),
  useServerClock: () => ({ status: 'loading' }),
}));
// Our engine's option orders on the chart's base: none here, as with no option order.
vi.mock('../perps/option-lines', () => ({ useOptionOrderLines: () => [], useOptionPositionLines: () => [] }));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid-testnet', displayName: 'TEST Venue', proofLevel: 'partner-sandbox' },
  chainId: 421614,
  builder: null,
  deposit: null,
  test: true,
  routes: false,
  cancelsPerAction: 1,
};

let markets: VenueMarket[] = [];
let market: VenueMarket;
beforeAll(async () => {
  const recorded = await recordedVenueAccount('J-cex-spot-01-hl-venue');
  held.account = recorded;
  // The recording's spot pair with both order types is the desk's market; a few more of each kind make the listing (the
  // whole recorded listing draws hundreds of rows, slow in a test DOM and not under test).
  market = recorded.markets.find((m) => m.kind === 'spot' && m.orderTypes.includes('limit') && m.orderTypes.includes('market'))!;
  const spot = recorded.markets.filter((m) => m.kind === 'spot' && m !== market).slice(0, 3);
  const perps = recorded.markets.filter((m) => m.kind === 'perpetual').slice(0, 3);
  markets = [market, ...spot, ...perps];
  held.listing = markets;
});

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  sessionStorage.clear();
  run.mockClear();
  preview.mockClear();
  instant.on = true;
});
afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  document.body.innerHTML = '';
});

/** The desk in the frame, with the layouts the perp desk's screen hands it (perps/index.tsx). */
function InFrame() {
  const { t } = perpsCopy.useCopy();
  const layouts = usePerpLayouts(presetNames(t), deviceChartSettings);
  return (
    <DeskSettingsProvider value={useDeskSettings()}>
      <PerpLayoutsProvider value={layouts}>
        <VenueSpotDesk status={STATUS} market={market} markets={markets} frame={PerpsFrame} />
      </PerpLayoutsProvider>
    </DeskSettingsProvider>
  );
}

async function renderSpot(layout: string = DESK_SPOT_PRESET_IDS[0]) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<InFrame />));
  if (layout !== DESK_SPOT_PRESET_IDS[0]) {
    const tab = document.querySelector<HTMLButtonElement>(`[data-testid="perps-layout-${layout}"] button`)!;
    await act(async () => tab.click());
  }
}

const count = (id: string) => document.querySelectorAll(`[data-testid="${id}"]`).length;
const press = (code: string, shiftKey = false) =>
  act(
    async () =>
      void window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), shiftKey, bubbles: true })),
  );
async function typeAmount(side: 'buy' | 'sell', amount: string) {
  const input = document.querySelector<HTMLInputElement>(`[data-testid="dk-form"][data-side="${side}"] input[aria-label="Amount"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const review = () => document.querySelector('[role="alertdialog"]');

/** The test ids under the tables' other tabs, each drawn once its tab is chosen, as the journeys choose it. */
const UNDER_TAB = [
  ['Trade history', 'venue-fills'],
  ['Positions', 'venue-positions-na'],
] as const;
async function chooseTab(name: string) {
  const tab = [...document.querySelectorAll<HTMLElement>('[data-testid="venue-bottom"] [role="tab"]')].find(
    (el) => el.textContent?.trim() === name,
  )!;
  await act(async () => tab.click());
}

/** The test ids the venue spot journeys read on the desk, each drawn once. */
const ONCE = [
  'if-desk',
  'venue-header',
  'dk-ticker',
  'venue-chart',
  'venue-market',
  'dk-order',
  'venue-account',
  'venue-wallet-address',
  'venue-bottom',
  'venue-open-orders',
  'venue-rules',
  'venue-history-link',
];

describe('the spot desk in the new desk’s frame (#12915)', () => {
  it('is a spot desk: titled Spot, its markets list the venue’s spot pairs, on the spot presets alone', async () => {
    await renderSpot();
    expect(document.querySelector('[data-testid="if-desk"]')?.getAttribute('data-market')).toBe(market.symbol);
    expect(document.querySelector('h1')?.textContent).toContain('Spot');
    const tabs = [...document.querySelectorAll('[data-testid="perps-layouts"] > [data-testid^="perps-layout-"]')].map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(tabs).toEqual(DESK_SPOT_PRESET_IDS.map((id) => `perps-layout-${id}`));
    expect(document.querySelector('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Spot');
    const rows = [...document.querySelectorAll('[data-testid="venue-contract-list"] [data-kind]')].map((el) =>
      el.getAttribute('data-kind'),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows)).toEqual(new Set(['spot']));
  });

  for (const layout of DESK_SPOT_PRESET_IDS)
    it(`draws each test id the spot journeys read exactly once on the ${layout} preset, the ticket's form once per side`, async () => {
      await renderSpot(layout);
      expect(document.querySelector(`[data-testid="perps-layout-${layout}"] [aria-current="true"]`)).not.toBeNull();
      for (const id of ONCE) expect([id, count(id)]).toEqual([id, 1]);
      for (const [tab, id] of UNDER_TAB) {
        await chooseTab(tab);
        expect([id, count(id)]).toEqual([id, 1]);
      }
      expect([...document.querySelectorAll('[data-testid="dk-form"]')].map((f) => f.getAttribute('data-side')).sort()).toEqual([
        'buy',
        'sell',
      ]);
      const buy = [...document.querySelectorAll('button')].filter((b) =>
        (b.textContent ?? '').toLowerCase().includes(`buy ${market.baseAsset.toLowerCase()}`),
      );
      expect(buy).toHaveLength(1);
      expect(document.querySelectorAll('[role="group"][aria-label="Chart intervals"]')).toHaveLength(1);
      const select = [...document.querySelectorAll('select')].filter((s) =>
        [...(s.labels ?? [])].some((l) => l.textContent?.startsWith('Chart market')),
      );
      expect(select).toHaveLength(1);
      expect(select[0]!.value).toBe(market.symbol);
    });

  it('B and Shift+B with instant placement on only fill the ticket and open its review: nothing is sent', async () => {
    await renderSpot();
    await typeAmount('buy', '3');
    await press('KeyB', true);
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(preview).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls[0]![1]).toMatchObject({ kind: 'place_order', side: 'buy', type: 'limit', price: BEST.ask, amount: '3' });
    expect(review()?.textContent).toContain('Review your buy');
    expect(run).not.toHaveBeenCalled();
  });

  it('S sells at market into the review, bounded by the protection; nothing is sent', async () => {
    await renderSpot();
    await press('KeyS');
    await typeAmount('sell', '2');
    await press('KeyS');
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(preview.mock.calls.at(-1)![1]).toMatchObject({ kind: 'place_order', side: 'sell', type: 'market', amount: '2' });
    expect(review()?.textContent).toContain('Review your sell');
    expect(run).not.toHaveBeenCalled();
  });

  it('the chart’s Sell and the book’s Buy, with instant placement on, only bring a ticket up with the book’s size: no review, nothing sent (#12919)', async () => {
    await renderSpot();
    const form = (side: string) => document.querySelector<HTMLFormElement>(`[data-testid="dk-form"][data-side="${side}"]`)!;
    const click = (id: string) => act(async () => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
    await click('perps-chart-short');
    expect(form('sell').closest('[hidden]')).toBeNull();
    expect(form('buy').closest('[hidden]')).not.toBeNull();
    await click('perps-book-long');
    expect(form('buy').closest('[hidden]')).toBeNull();
    expect(form('buy').querySelector<HTMLInputElement>('input[aria-label="Amount"]')!.value).toBe(market.lotSize);
    expect(review()).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('a pair the venue halted reads Halted on the chart, whose Buy and Sell are off with the halt named (#13043, J-charts-desk-02 #3)', async () => {
    const trading = market;
    const listed = markets;
    market = { ...trading, status: 'halted' };
    markets = listed.map((m) => (m === trading ? market : m));
    held.listing = markets;
    try {
      await renderSpot();
      const chip = document.querySelector('[data-testid="chart-status"]');
      expect(chip?.getAttribute('data-status')).toBe('halted');
      expect(document.querySelector('[data-testid="chart-banner"]')?.getAttribute('data-kind')).toBe('halted');
      for (const id of ['perps-chart-long', 'perps-chart-short']) {
        const key = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
        expect(key.disabled).toBe(true);
        expect(key.title).toBe('Order entry is off: this market is halted.');
      }
    } finally {
      market = trading;
      markets = listed;
      held.listing = listed;
    }
  });

  it('Shift+Q puts focus on the shown ticket’s size', async () => {
    await renderSpot();
    await press('KeyQ', true);
    expect(document.activeElement).toBe(document.querySelector('[data-testid="dk-form"][data-side="buy"] input[aria-label="Amount"]'));
  });

  it('while an order has no answer, a key opens no review, sends nothing, and the hold is named on the layout', async () => {
    const owner = held.account!.owner;
    pendingOrders(owner).add({
      clientOrderId: '0x0000000000000000000000000000000a',
      key: `test:${owner}:pending`,
      intent: {
        kind: 'place_order',
        symbol: market.symbol,
        side: 'buy',
        type: 'limit',
        price: BEST.bid,
        amount: '1',
        timeInForce: 'GTC',
        clientOrderKey: `test:${owner}:pending`,
      },
    } as never);
    await renderSpot();
    expect(count('venue-pending')).toBe(1);
    await typeAmount('buy', '3');
    await press('KeyB', true);
    await act(async () => undefined);
    expect(review()).toBeNull();
    expect(preview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('the panel gallery offers only the spot desk’s panels, and refuses a second chart', async () => {
    await renderSpot();
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="perps-panel-add"]')!.click());
    const cards = [...document.querySelectorAll('[data-testid^="perps-gallery-"]')].map((el) =>
      el.getAttribute('data-testid')!.slice('perps-gallery-'.length),
    );
    expect(cards).toEqual([...SPOT_PANEL_TYPES]);
    for (const type of PERP_PANEL_TYPES.filter((t) => !SPOT_PANEL_TYPES.some((s) => s === t))) expect(cards).not.toContain(type);
    expect(document.querySelector<HTMLButtonElement>('[data-testid="perps-gallery-chart"]')?.disabled).toBe(true);
  });

  it('with filled orders and none open, Open orders is empty; Trade history lists the spot one, never the perpetual (#13538)', async () => {
    expect(held.account!.orders).toEqual([]);
    const perp = markets.find((m) => m.kind === 'perpetual')!;
    // The order the recording rests on the market, read back as the venue reads it once filled.
    const [rested] = (await recordedVenueAccount('J-cex-spot-01-hl-venue', { afterWrites: 2 })).orders;
    const filled = (id: string, symbol: string) => ({
      ...rested!,
      venueClientOrderId: id,
      symbol,
      status: 'filled',
      filled: rested!.amount,
    });
    readBack.filled = [filled('0xspot', market.symbol), filled('0xperp', perp.symbol)];
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<VenueSpotDesk status={STATUS} market={market} markets={markets} />));
    expect(document.querySelector('[data-testid="venue-open-orders"]')?.textContent).toContain('No open orders on the venue.');
    expect(document.querySelectorAll('[data-testid="venue-open-orders"] [data-client-order-id]')).toHaveLength(0);
    await chooseTab('Trade history');
    const rows = [...document.querySelectorAll('[data-testid="venue-finished-orders"] [data-client-order-id]')];
    expect(rows.map((r) => r.getAttribute('data-client-order-id'))).toEqual(['0xspot']);
    readBack.filled = [];
  });

  it('an open-orders read the venue door refused says so in Open orders, never "No open orders" (#11082)', async () => {
    // The beta's read on 2026-12-06 (beta-tester-202612062307): the open orders' labels refused for want of verification.
    held.openOrders = {
      data: null,
      failure: { ok: false, reason: 'forbidden', code: 'denied.kyc_required', message: 'Verify your identity to use this.' },
      reload: () => undefined,
    };
    try {
      root = createRoot(host);
      const mounted = root;
      await act(async () => mounted.render(<VenueSpotDesk status={STATUS} market={market} markets={markets} />));
      const tables = [...document.querySelectorAll('[data-testid="venue-open-orders"]')];
      expect(tables.length).toBeGreaterThan(0);
      for (const table of tables) {
        expect(table.textContent).not.toContain('No open orders on the venue.');
        expect(table.querySelector('[data-testid="venue-read-problem"]')?.textContent).toBe(
          'Couldn’t read the venue: Verify your identity to use this.',
        );
      }
    } finally {
      held.openOrders = null;
    }
  });

  it('on a phone, the part the desk opens on names its pair: the market strip sits above the parts, once (#13564)', async () => {
    const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
    const laptop = { width: window.innerWidth, height: window.innerHeight };
    page.setViewport({ width: 390, height: 844 });
    try {
      await renderSpot();
      const frame = document.querySelector('[data-testid="perps-frame"]')!;
      expect(frame.classList.contains('pd-phone')).toBe(true);
      expect(count('dk-ticker')).toBe(1);
      const ticker = document.querySelector('[data-testid="dk-ticker"]')!;
      expect(ticker.closest('[hidden]')).toBeNull();
      expect(frame.contains(ticker)).toBe(false);
      expect(document.querySelector('[data-testid="dk-pair"]')?.textContent).toBe(`${market.baseAsset}/${market.quoteAsset}`);
      // The first text naming the pair on the page is that strip, as a person reading from the top meets it.
      const named = [...document.querySelectorAll('strong, span, a, h1, h2, h3, p')].find(
        (el) => el.childElementCount === 0 && el.textContent === `${market.baseAsset}/${market.quoteAsset}`,
      );
      expect(named?.getAttribute('data-testid')).toBe('dk-pair');
    } finally {
      page.setViewport(laptop);
    }
  });

  // The beta's spot desk is this frame, and its chart is how the beta's menus reach the chart workbench `/charts/<pair>`
  // (tooling/ci/menu-reach.mjs): without the link there, every step on that room stops counting (J-charts-desk-07 #6).
  for (const layout of DESK_SPOT_PRESET_IDS)
    it(`the chart links its market's workbench, Full chart, once on the ${layout} preset`, async () => {
      await renderSpot(layout);
      const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-testid="dk-open-workbench"]')];
      expect(links.map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
        [`/charts/${market.symbol.replace('/', '-')}`, 'Full chart'],
      ]);
      expect(links[0]!.closest('[hidden]')).toBeNull();
    });

  it('wide, the market strip stays in the positions panel under the venue’s header', async () => {
    await renderSpot();
    const ticker = document.querySelector('[data-testid="dk-ticker"]')!;
    expect(count('dk-ticker')).toBe(1);
    expect(ticker.closest('[data-type="positions"]')).not.toBeNull();
    expect(document.querySelector('.pd-phone-ticker')).toBeNull();
  });

  it('the chart’s Sell and Buy keys, its spread and the DOM show prices at the venue’s step, never its 8-place tick (#13866)', async () => {
    // The venue's spot tick is a hair-thin 0.00000001; with 5 significant figures, a price near 5 steps by 0.0001.
    expect(market.tickSize).toBe('0.00000001');
    expect(market.priceSignificantFigures).toBe(5);
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<VenueSpotDesk status={STATUS} market={market} markets={markets} />));
    expect(document.querySelector('[data-testid="of-chart-sell"]')?.textContent).toContain('4.9900');
    expect(document.querySelector('[data-testid="of-chart-sell"]')?.textContent).not.toContain('4.99000000');
    expect(document.querySelector('[data-testid="of-chart-buy"]')?.textContent).toContain('5.0100');
    expect(document.querySelector('[data-testid="of-chart-buy"]')?.textContent).not.toContain('5.01000000');
    expect(document.querySelector('[data-testid="of-chart-spread"]')?.textContent).toContain('0.0200');
    expect(document.querySelector('[data-testid="of-chart-spread"]')?.textContent).not.toContain('0.02000000');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="dk-open-dom"]')!.click());
    const ladder = [...document.querySelectorAll('[data-testid="of-ladder-row"] [data-testid="of-price"]')].map((el) => el.textContent);
    expect(ladder).toContain('4.9900');
    expect(ladder).toContain('5.0100');
    for (const price of ladder) expect(price).toMatch(/^\d+\.\d{4}$/);
  });

  it('with no frame, draws today’s desk: one DeskTemplate, no frame and the account side as it was', async () => {
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<VenueSpotDesk status={STATUS} market={market} markets={markets} />));
    expect(count('perps-frame')).toBe(0);
    expect(count('venue-side')).toBe(1);
    const side = document.querySelector('[data-testid="venue-side"]')!;
    expect(side.querySelector('[data-testid="venue-account"]')).not.toBeNull();
    expect(side.lastElementChild?.getAttribute('data-testid')).toBe('venue-rules');
  });
});

/** The Spot page with the venue on, as /trade/spot/:pair opens it (desk/index.tsx): the gate, with today's desk as its fallback. */
async function renderGate(pair: string) {
  root = createRoot(host);
  const mounted = root;
  const mode = { mode: 'on' as const, status: STATUS, reload: () => undefined };
  await act(async () => mounted.render(<VenueSpotGate mode={mode} pair={pair} fallback={<div data-testid="today-desk" />} />));
}

// Issue 14329: /trade/analytics/:pair forwards a spot pair to its desk's Who's trading (`?open=whos-trading`), as a
// perpetual's goes to the futures desk's. The spot desk had no panel holding that tab, so the address drew no figures.
describe('the spot desk opens on Who’s trading from its address (#14329)', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('?open=whos-trading opens a Who’s trading layout, its asset panel on that tab, with Buy and Sell keys and no contract', async () => {
    history.replaceState(null, '', `/trade/spot/${market.symbol}?open=whos-trading`);
    await renderSpot();
    await vi.waitFor(() => expect(count('perps-whos-trading')).toBe(1));
    const panel = document.querySelector('[data-testid="perps-whos-trading"]')!.closest('.pd-own')!;
    const keys = [...panel.querySelectorAll('.scan-trade-row button')].map((b) => b.textContent);
    expect(keys).toEqual(['Buy', 'Sell']);
    const tabs = [...panel.querySelectorAll('.scan-tabs button')].map((b) => b.textContent);
    expect(tabs).not.toContain('Contract');
    expect(panel.querySelector('.scan-tabs [aria-pressed="true"]')?.textContent).toBe('Who’s trading');
    // On a layout of its own, shown, the asset panel the whole height of the desk, so no figure is cut off.
    const shown = document.querySelector('[data-testid="perps-layouts"] [aria-current="true"]');
    expect(shown?.textContent).toContain('Who’s trading');
  });

  it('the Who’s trading layout is a desk the layouts accept, its asset panel the whole height at the desk’s start', () => {
    const markets = {
      desk: { symbol: market.symbol, venue: STATUS.venue.id, kind: 'spot' as const },
      other: { symbol: market.symbol, venue: STATUS.venue.id, kind: 'spot' as const },
    };
    const desk = whosTradingDesk(markets);
    expect(deskWorkspaceV2Schema.safeParse(desk).success).toBe(true);
    expect(desk.panels.find((p) => p.type === 'asset')?.grid).toEqual({ x: 0, y: 0, w: 7, h: DESK_PERP_ROWS });
    expect(desk.panels.every((p) => SPOT_PANEL_TYPES.some((t) => t === p.type))).toBe(true);
  });

  it('with no place in its address, the spot desk opens with no asset panel, as before', async () => {
    history.replaceState(null, '', `/trade/spot/${market.symbol}`);
    await renderSpot();
    expect(count('perps-whos-trading')).toBe(0);
  });
});

describe('/trade/spot opens the new desk (#12918)', () => {
  it('a pair the venue lists draws the new desk’s frame inside the spot desk, on that market', async () => {
    await renderGate(market.symbol);
    const desk = document.querySelector(`[data-testid="if-desk"][data-market="${market.symbol}"]`);
    expect(desk).not.toBeNull();
    expect(desk!.querySelectorAll('[data-testid="perps-frame"]')).toHaveLength(1);
    expect(desk!.closest('[data-palette="lime-a"]')?.getAttribute('data-screen')).toBe('spot');
    expect(count('today-desk')).toBe(0);
  });

  it('a pair the venue doesn’t list draws today’s desk, with no frame', async () => {
    await renderGate('NOTLISTED-USDT');
    expect(count('today-desk')).toBe(1);
    expect(count('perps-frame')).toBe(0);
  });

  it('opening Spot and changing its layout leaves the stored Futures layouts untouched', async () => {
    const futures = JSON.stringify({ TEST: 'a person’s saved Futures layouts' });
    localStorage.setItem(LAYOUTS_KEY, futures);
    await renderGate(market.symbol);
    const other = DESK_SPOT_PRESET_IDS[1]!;
    await act(async () => document.querySelector<HTMLButtonElement>(`[data-testid="perps-layout-${other}"] button`)!.click());
    expect(document.querySelector(`[data-testid="perps-layout-${other}"] [aria-current="true"]`)).not.toBeNull();
    await vi.waitFor(() => expect(localStorage.getItem(SPOT_LAYOUTS_KEY)).not.toBeNull());
    expect(localStorage.getItem(LAYOUTS_KEY)).toBe(futures);
  });
});

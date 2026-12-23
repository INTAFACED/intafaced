// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { recordedVenueAccount, type RecordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { PerpsFrame } from '../perps/PerpsFrame';
import { PerpLayoutsProvider, usePerpLayouts } from '../perps/layouts-book';
import { deviceChartSettings } from '../perps/PerpsChart';
import { perpsCopy, presetNames } from '../perps/copy';
import { DeskSettingsProvider } from '../perps/desk-settings';
import { DESK_SPOT_PRESET_IDS, PERP_PANEL_TYPES, SPOT_PANEL_TYPES } from '../perps/layouts';
import { pendingOrders } from './venue-desk';
import { SPOT_DESK_PANEL_TYPES } from './spot-summit';
import type { DeskParts } from '../futures/desk-parts';
import { VenueSpotDesk } from './VenueSpotDesk';
import { VenueSpotGate } from './VenueSpotGate';
import { LAYOUTS_KEY, SPOT_LAYOUTS_KEY } from '../perps/layouts-book';
import { whosTradingDesk } from '../perps/whos-trading-place';
import { DESK_PERP_ROWS, deskWorkspaceV2Schema } from '@intafaced/contracts/desk-layouts-preferences';
import { TestVenueProvider, type TestVenueAccountReads } from '../../venue/venue.testkit';
import type { ResourceOverride } from '../../../../shared/resource';
import { TestSessionProvider } from '../../../session';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { Loadable } from '../../../../data/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-04T00:00:00.000Z';
const { held, run, preview, instant, settings, session, wallet, readBack, access } = vi.hoisted(() => ({
  access: { now: 'verified' },
  readBack: { filled: [] as unknown[] },
  wallet: {
    status: 'connected' as const,
    address: '0x1111111111111111111111111111111111111111',
    guard: null,
    wallets: [],
    sign: () => undefined,
  },
  session: { api: { rest: () => new Promise(() => undefined) }, userId: null },
  settings: { record: { status: 'ready' as const, value: {} }, change: async () => ({ ok: true as const }) },
  held: {
    account: null as RecordedVenueAccount | null,
    listing: null as unknown[] | null,
    openOrders: null as unknown,
    balances: null as unknown,
    fills: null as unknown,
    refused: false,
    api: {} as Record<string, unknown>,
  },
  run: vi.fn((..._sent: unknown[]) => new Promise<unknown>(() => undefined)),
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
        builderFeeBps: null,
      },
    },
  })),
  instant: { on: true, status: 'ready', state: { status: 'loading' }, set: () => Promise.resolve() },
}));
const BEST = { bid: '4.99', ask: '5.01' };

const venueReads = new Map<string | null, unknown>();
function answerOf(key: string | null) {
  if (key === null) return { data: null, failure: null, reload: vi.fn() };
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
const accountReads = new Map<string, { data: { asOf: string; value: unknown }; failure: null; reload: () => void }>();
const accountRead = (name: string, value: unknown) => {
  if (!accountReads.has(name)) accountReads.set(name, { data: { asOf: ASOF, value }, failure: null, reload: () => undefined });
  return accountReads.get(name)!;
};
const down = async () => ({ ok: false as const, reason: 'unreachable' as const, code: 'trade.venue.venue_down', message: 'TEST down' });
const venueApi = new Proxy({} as Record<string, unknown>, {
  get: (_, name) => (name === 'preview' ? preview : name === 'then' ? undefined : (held.api[String(name)] ?? down)),
});
const venueActions = { run, resend: () => Promise.resolve(null), keptSignature: () => undefined };
function venueAccount(): TestVenueAccountReads {
  return {
    balances: (held.balances as TestVenueAccountReads['balances']) ?? accountRead('balances', held.account?.balances ?? []),
    positions: accountRead('positions', held.account?.positions ?? []),
    openOrders: (held.openOrders as TestVenueAccountReads['openOrders']) ?? accountRead('orders', held.account?.orders ?? []),
    fills: (held.fills as TestVenueAccountReads['fills']) ?? accountRead('fills', []),
  };
}
const NOT_VERIFIED = {
  ok: false as const,
  reason: 'forbidden' as const,
  code: 'denied.kyc_required',
  status: 403,
  message: 'Verify your identity to use this.',
};
const resourceOverride: ResourceOverride = (<T,>(_fn: unknown, key: string) =>
  key === 'venue-markets' && held.refused
    ? { resource: { status: 'failed' as const, failure: NOT_VERIFIED }, reload: vi.fn() }
    : key === 'venue-markets' && held.listing
      ? { resource: { status: 'ready' as const, data: { asOf: ASOF, value: held.listing } as T }, reload: vi.fn() }
      : { resource: { status: 'loading' as const }, reload: vi.fn() }) as ResourceOverride;
vi.mock('./venue-access', async (original) => ({
  ...(await original<typeof import('./venue-access')>()),
  useTradeAccess: () => access.now,
}));
vi.mock('./instant', async (original) => ({
  ...(await original<typeof import('./instant')>()),
  useInstantPlacement: () => instant,
}));
vi.mock('./venue-order-reads', async (original) => ({
  ...(await original<typeof import('./venue-order-reads')>()),
  useFilledOrders: () => readBack.filled,
}));
vi.mock('./VenueChartOrders', () => ({ VenueChartOrders: () => null }));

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
  market = recorded.markets.find((m) => m.kind === 'spot' && m.orderTypes.includes('limit') && m.orderTypes.includes('market'))!;
  const spot = recorded.markets.filter((m) => m.kind === 'spot' && m !== market).slice(0, 3);
  const perps = recorded.markets.filter((m) => m.kind === 'perpetual').slice(0, 3);
  markets = [market, ...spot, ...perps];
  held.listing = markets;
});

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(null);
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
  setDefaultPoller(null);
  host.remove();
  document.body.innerHTML = '';
});

function InFrame() {
  const { t } = perpsCopy.useCopy();
  const layouts = usePerpLayouts(presetNames(t), deviceChartSettings);
  return (
    <DeskSettingsProvider value={settings}>
      <PerpLayoutsProvider value={layouts}>
        <VenueSpotDesk status={STATUS} market={market} markets={markets} frame={PerpsFrame} />
      </PerpLayoutsProvider>
    </DeskSettingsProvider>
  );
}

function withVenue(node: React.ReactNode) {
  return (
    <TestSessionProvider value={session}>
      <TestVenueProvider
        owner={held.account?.owner ?? null}
        api={venueApi}
        actions={venueActions}
        account={venueAccount()}
        resource={resourceOverride}
        read={(_fn: unknown, key: string | null) => {
          if (key === null) return { data: null, failure: null, reload: vi.fn() };
          if (!venueReads.has(key)) venueReads.set(key, answerOf(key));
          return venueReads.get(key);
        }}
        wallet={wallet}
      >
        {node}
      </TestVenueProvider>
    </TestSessionProvider>
  );
}

async function renderSpot(layout: string = DESK_SPOT_PRESET_IDS[0]) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(withVenue(<InFrame />)));
  if (layout !== DESK_SPOT_PRESET_IDS[0]) {
    const tab = document.querySelector<HTMLButtonElement>(`[data-testid="perps-layout-${layout}"] button`)!;
    await act(async () => tab.click());
  }
}

async function deskParts(listed: VenueMarket[]): Promise<DeskParts> {
  const seen: DeskParts[] = [];
  root = createRoot(host);
  const mounted = root;
  const frame = (parts: DeskParts) => {
    seen.push(parts);
    return <>{parts.ticket}</>;
  };
  await act(async () => mounted.render(withVenue(<VenueSpotDesk status={STATUS} market={market} markets={listed} frame={frame} />)));
  return seen.at(-1)!;
}

const count = (id: string) => document.querySelectorAll(`[data-testid="${id}"]`).length;
const press = (code: string, shiftKey = false) =>
  act(
    async () =>
      void window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code.slice(-1).toLowerCase(), shiftKey, bubbles: true })),
  );
const sizeBox = (side: 'buy' | 'sell') =>
  document.querySelector<HTMLInputElement>(`[data-testid="dk-form"][data-side="${side}"] input[data-testid="perps-ticket-size"]`)!;
const formSides = () => [...document.querySelectorAll('[data-testid="dk-form"]')].map((form) => form.getAttribute('data-side'));
async function typeAmount(side: 'buy' | 'sell', amount: string) {
  const input = sizeBox(side);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const review = () => document.querySelector('[role="alertdialog"]');

const chartMenu = (at = 0) =>
  act(async () => [...document.querySelectorAll<HTMLButtonElement>('[data-type="chart"] button[aria-label="Panel menu"]')][at]!.click());
async function fromChartMenu(testId: string) {
  await chartMenu();
  await act(async () => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!.click());
}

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
    // Catches: a spot layout that drops a widget's part, draws it twice or opens both order sides, which no type can say and only a spot journey on that layout would meet.
    it(`draws each test id the spot journeys read exactly once on the ${layout} preset, the ticket's form for one side at a time`, async () => {
      await renderSpot(layout);
      expect(document.querySelector(`[data-testid="perps-layout-${layout}"] [aria-current="true"]`)).not.toBeNull();
      for (const id of ONCE) expect([id, count(id)]).toEqual([id, 1]);
      for (const [tab, id] of UNDER_TAB) {
        await chooseTab(tab);
        expect([id, count(id)]).toEqual([id, 1]);
      }
      expect(formSides()).toEqual(['buy']);
      const buy = [...document.querySelectorAll('button')].filter((b) =>
        (b.textContent ?? '').toLowerCase().includes(`buy ${market.baseAsset.toLowerCase()}`),
      );
      expect(buy).toHaveLength(1);
      expect(count('perps-chart-interval'), 'the interval key a perpetual chart has').toBe(1);
      expect(document.querySelectorAll('[role="group"][aria-label="Chart intervals"]')).toHaveLength(0);
      const select = [...document.querySelectorAll('select')].filter((s) =>
        [...(s.labels ?? [])].some((l) => l.textContent?.startsWith('Chart market')),
      );
      expect(select).toHaveLength(0);
      for (const id of ['perps-chart-spot', 'perps-chart-below', 'of-chart-trade']) expect([id, count(id)]).toEqual([id, 0]);
      const sell = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="dk-form"] [data-lit-part="sides"] button')].find(
        (key) => key.textContent === 'Sell',
      )!;
      await act(async () => sell.click());
      expect(formSides()).toEqual(['sell']);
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
    const click = (id: string) => act(async () => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
    await click('perps-chart-short');
    expect(formSides()).toEqual(['sell']);
    expect(sizeBox('sell').closest('[hidden]')).toBeNull();
    await click('perps-book-long');
    expect(formSides()).toEqual(['buy']);
    expect(sizeBox('buy').closest('[hidden]')).toBeNull();
    expect(sizeBox('buy').value).toBe(market.lotSize);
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
    expect(sizeBox('buy')).not.toBeNull();
    expect(document.activeElement).toBe(sizeBox('buy'));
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
    // The ticket's own price quote carries a signal, and on a slow machine it is asked before this line; a review's check carries none.
    expect(preview.mock.calls.filter((call: unknown[]) => !(call[2] as { signal?: AbortSignal } | undefined)?.signal)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  describe('the key set to cancel a market’s orders', () => {
    beforeEach(() => {
      Object.assign(settings.record, { value: { keys: { bound: { cancelOrders: { code: 'KeyC', shift: false, alt: false } } } } });
    });
    afterEach(() => {
      Object.assign(settings.record, { value: {} });
      Object.assign(held, { openOrders: null, api: {} });
      vi.useRealTimers();
    });

    // Catches: the key listed on a spot desk and doing nothing there, sending at once, or taking another market's order along; its handler is a plain callback.
    it('opens the cancel review with this market’s orders alone, and sends them once confirmed', async () => {
      const [rested] = (await recordedVenueAccount('J-cex-spot-01-hl-venue', { afterWrites: 2 })).orders;
      const other = markets.find((m) => m.kind === 'spot' && m !== market)!;
      const orders = [
        { ...rested!, symbol: market.symbol, venueClientOrderId: '0x0a', status: 'open' },
        { ...rested!, symbol: other.symbol, venueClientOrderId: '0x0b', status: 'open' },
      ];
      const said = (value: unknown) => ({ data: { asOf: ASOF, value }, failure: null, reload: () => undefined });
      const answer = async (value: unknown) => ({ ok: true, ...said(value) });
      held.openOrders = said(orders);
      held.api = {
        openOrders: () => answer(orders),
        positions: () => answer([]),
        protections: async () => ({ ok: true, data: { protections: [] } }),
      };
      await renderSpot();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(ASOF) });
      await press('KeyC');
      await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
      expect(document.querySelectorAll('[data-testid="venue-cancel-asked"] li')).toHaveLength(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
      expect(run).not.toHaveBeenCalled();
      const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Cancel 1 order')!;
      await act(async () => confirm.click());
      await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
      expect(run).toHaveBeenCalledOnce();
      expect(run.mock.calls[0]![0]).toEqual({
        kind: 'cancel_orders',
        orders: [{ symbol: market.symbol, venueClientOrderId: '0x0a' }],
      });
    });

    // Catches: the key saying nothing when no wallet is connected, as if there were no orders to cancel.
    it('without a wallet it shows what is missing and puts focus on that step', async () => {
      const [before, kept] = [held.account, { ...wallet }];
      held.account = { ...held.account!, owner: null as never };
      Object.assign(wallet, { status: 'disconnected', address: null, wallets: [{ info: { uuid: 'test', name: 'TEST Wallet' } }] });
      try {
        await renderSpot();
        expect(count('venue-ticket-step')).toBe(0);
        await press('KeyC');
        expect(document.getElementById('dk-reason-buy')?.textContent).toMatch(/connect your wallet/i);
        expect(document.activeElement?.textContent).toBe('Connect TEST Wallet');
        expect(count('venue-cancel-ask')).toBe(0);
        expect(run).not.toHaveBeenCalled();
      } finally {
        held.account = before;
        Object.assign(wallet, kept);
      }
    });
  });

  // Catches: a panel that reads perpetual figures offered on a spot desk, or the second chart refused as it was on the fixed layout.
  it('the panel gallery offers only the spot desk’s panels, a second chart among them', async () => {
    await renderSpot();
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="perps-panel-add"]')!.click());
    const cards = [...document.querySelectorAll('[data-testid^="perps-gallery-"]')].map((el) =>
      el.getAttribute('data-testid')!.slice('perps-gallery-'.length),
    );
    expect(cards).toEqual([...SPOT_DESK_PANEL_TYPES]);
    for (const type of PERP_PANEL_TYPES.filter((t) => !SPOT_DESK_PANEL_TYPES.some((s) => s === t))) expect(cards).not.toContain(type);
    const chart = document.querySelector<HTMLButtonElement>('[data-testid="perps-gallery-chart"]')!;
    expect(chart.disabled).toBe(false);
    await act(async () => chart.click());
    expect(count('venue-chart')).toBe(2);
    const carried: number[] = [];
    for (const at of [0, 1]) {
      await chartMenu(at);
      carried.push(count('dk-open-dom'));
      await chartMenu(at);
    }
    expect(carried, 'one chart carries the depth of market').toEqual([1, 0]);
  });

  it('with filled orders and none open, Open orders is empty; Trade history lists the spot one, never the perpetual (#13538)', async () => {
    expect(held.account!.orders).toEqual([]);
    const perp = markets.find((m) => m.kind === 'perpetual')!;
    const [rested] = (await recordedVenueAccount('J-cex-spot-01-hl-venue', { afterWrites: 2 })).orders;
    const filled = (id: string, symbol: string) => ({
      ...rested!,
      venueClientOrderId: id,
      symbol,
      status: 'filled',
      filled: rested!.amount,
    });
    readBack.filled = [filled('0xspot', market.symbol), filled('0xperp', perp.symbol)];
    await renderSpot();
    expect(document.querySelector('[data-testid="venue-open-orders"]')?.textContent).toContain('No open orders on the venue.');
    expect(document.querySelectorAll('[data-testid="venue-open-orders"] [data-client-order-id]')).toHaveLength(0);
    await chooseTab('Trade history');
    const rows = [...document.querySelectorAll('[data-testid="venue-finished-orders"] [data-client-order-id]')];
    expect(rows.map((r) => r.getAttribute('data-client-order-id'))).toEqual(['0xspot']);
    readBack.filled = [];
  });

  // Catches: another market's order beside this one with no word of it, a hidden order cancelled with the selected ones, or a perpetual order said to lock 0 of a coin nobody holds.
  it('the orders beside a spot market say what they really lock, and this market’s switch keeps the others out and says how many', async () => {
    const [rested] = (await recordedVenueAccount('J-cex-spot-01-hl-venue', { afterWrites: 2 })).orders;
    const other = markets.find((m) => m.kind === 'spot' && m !== market)!;
    const perp = markets.find((m) => m.kind === 'perpetual')!;
    const order = (id: string, on: VenueMarket, locked: string, lockedAsset: string) => ({
      ...rested!,
      venueClientOrderId: id,
      symbol: on.symbol,
      locked,
      lockedAsset,
    });
    const reload = () => undefined;
    const value = [
      order('0xhere', market, '12.5', market.quoteAsset),
      order('0xother', other, '3', other.quoteAsset),
      order('0xperp', perp, '0', 'USDC-PERP'),
      order('0xmargin', perp, '40', 'USDC-PERP'),
    ];
    held.openOrders = { data: { asOf: ASOF, value }, failure: null, reload };
    try {
      await renderSpot();
      const panel = document.querySelector('.pd-panel[data-type="positions"]')!;
      const locks = () =>
        Object.fromEntries(
          [...panel.querySelectorAll('[data-testid="venue-open-orders"] tr[data-client-order-id]')].map((row) => [
            row.getAttribute('data-client-order-id'),
            row.querySelector('[data-cell="locked"]')?.textContent,
          ]),
        );
      expect(locks()).toEqual({
        '0xhere': `12.5 ${market.quoteAsset}`,
        '0xother': `3 ${other.quoteAsset}`,
        '0xperp': '—',
        '0xmargin': '40 USDC',
      });
      expect(panel.textContent).not.toContain('USDC-PERP');
      const scope = [...panel.querySelectorAll<HTMLElement>('[role="group"], [role="radiogroup"]')].find(
        (one) => one.getAttribute('aria-label') === 'Rows shown',
      )!;
      const choose = (name: string) =>
        act(async () => [...scope.querySelectorAll('button')].find((key) => key.textContent === name)!.click());
      await choose(market.baseAsset);
      expect(Object.keys(locks())).toEqual(['0xhere']);
      expect(panel.querySelector('[data-testid="panel-rows-note"]')?.getAttribute('data-hidden')).toBe('3');
      await choose('All');
      expect(Object.keys(locks())).toHaveLength(4);
      expect(panel.querySelector('[data-testid="panel-rows-note"]')).toBeNull();
    } finally {
      held.openOrders = null;
    }
  });

  it('an open-orders read the venue door refused says so in Open orders, never "No open orders" (#11082)', async () => {
    held.openOrders = {
      data: null,
      failure: { ok: false, reason: 'forbidden', code: 'denied.kyc_required', message: 'Verify your identity to use this.' },
      reload: () => undefined,
    };
    try {
      await renderSpot();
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
      const named = [...document.querySelectorAll('strong, span, a, h1, h2, h3, p')].find(
        (el) => el.childElementCount === 0 && el.textContent === `${market.baseAsset}/${market.quoteAsset}`,
      );
      expect(named?.getAttribute('data-testid')).toBe('dk-pair');
    } finally {
      page.setViewport(laptop);
    }
  });

  for (const layout of DESK_SPOT_PRESET_IDS)
    it(`the chart's menu opens its market's workbench, Full chart, once on the ${layout} preset`, async () => {
      history.replaceState(null, '', `/trade/spot/${market.symbol}`);
      try {
        await renderSpot(layout);
        expect(count('dk-open-workbench')).toBe(0);
        await chartMenu();
        const doors = [...document.querySelectorAll<HTMLElement>('[data-testid="dk-open-workbench"]')];
        expect(doors.map((door) => door.textContent)).toEqual(['Full chart']);
        await act(async () => doors[0]!.click());
        expect(location.pathname).toBe(`/charts/${market.symbol.replace('/', '-')}`);
      } finally {
        history.replaceState(null, '', '/');
      }
    });

  // Catches: the market strip (limit-only, session and not-offered lines) drawn in the panel's scrolling body, out of
  // view below the orders; the strip is in the page either way, so no type or text check sees it.
  it('wide, the market strip holds its place in the positions panel, outside the part that scrolls', async () => {
    await renderSpot();
    const ticker = document.querySelector('[data-testid="dk-ticker"]')!;
    expect(count('dk-ticker')).toBe(1);
    expect(ticker.closest('[data-type="positions"]')).not.toBeNull();
    expect(ticker.closest('.pd-panel-body')).toBeNull();
    expect(document.querySelector('.pd-phone-ticker')).toBeNull();
  });

  it('the chart’s Sell and Buy keys, its spread and the DOM show prices at the venue’s step, never its 8-place tick (#13866)', async () => {
    expect(market.tickSize).toBe('0.00000001');
    expect(market.priceSignificantFigures).toBe(5);
    await renderSpot();
    await fromChartMenu('dk-open-dom');
    expect(document.querySelector('[data-testid="of-chart-sell"]')?.textContent).toContain('4.9900');
    expect(document.querySelector('[data-testid="of-chart-sell"]')?.textContent).not.toContain('4.99000000');
    expect(document.querySelector('[data-testid="of-chart-buy"]')?.textContent).toContain('5.0100');
    expect(document.querySelector('[data-testid="of-chart-buy"]')?.textContent).not.toContain('5.01000000');
    expect(document.querySelector('[data-testid="of-chart-spread"]')?.textContent).toContain('0.0200');
    expect(document.querySelector('[data-testid="of-chart-spread"]')?.textContent).not.toContain('0.02000000');
    const ladder = [...document.querySelectorAll('[data-testid="of-ladder-row"] [data-testid="of-price"]')].map((el) => el.textContent);
    expect(ladder).toContain('4.9900');
    expect(ladder).toContain('5.0100');
    for (const price of ladder) expect(price).toMatch(/^\d+\.\d{4}$/);
  });

  it('every widget on the desk’s market reads the venue’s step, while the ticket keeps the market’s own terms (#13866)', async () => {
    const parts = await deskParts([market]);
    expect(parts.perps.find((one) => one.symbol === market.symbol)?.tickSize).toBe('0.0001');
    expect(parts.market.tickSize).toBe('0.00000001');
  });

  // Catches: the watchlist and scanner showing 8 decimals for every spot market but the open one; the step is a plain string either way.
  it('every other spot market is listed at the step its own last price rests on', async () => {
    const other = markets.find((one) => one.kind === 'spot' && one !== market)!;
    setDefaultPoller({
      source: ((key: string) => ({
        subscribe: () => () => undefined,
        getSnapshot: () => (key === 'venue-tickers' ? dayTickers : waiting),
      })) as Poller['source'],
      refresh: () => undefined,
      recordExternalRequest: () => undefined,
      stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
      dispose: () => undefined,
    });
    const dayTickers = { status: 'ready', data: { asOf: ASOF, value: { [other.symbol]: { symbol: other.symbol, last: '12.5' } } } };
    const waiting = { status: 'loading' };
    const parts = await deskParts(markets);
    expect(parts.perps.find((one) => one.symbol === other.symbol)?.tickSize).toBe('0.001');
    expect(parts.listing.find((one) => one.symbol === other.symbol)?.tickSize).toBe(other.tickSize);
  });

  // Catches: the book answering false for a price it did put in the ticket, so the desk opens a second one over it.
  it('a price pressed in the book fills the ticket and says it did, with no review opened', async () => {
    const parts = await deskParts([market]);
    let took: boolean | undefined;
    await act(async () => void (took = parts.toTicketOn(market)?.('sell', { price: '5', size: '2', review: false }) as boolean));
    expect(took).toBe(true);
    expect(formSides()).toEqual(['sell']);
    expect(document.querySelector<HTMLInputElement>('input[data-testid="spot-ticket-price"]')!.value).toBe('5');
    expect(sizeBox('sell').value).toBe('2');
    expect(preview).not.toHaveBeenCalled();
    expect(review()).toBeNull();
  });
});

describe('one-click limit orders on the spot desk, with instant placement on', () => {
  const CLOCK = Date.parse(ASOF);
  const listing = { market: null as VenueMarket | null, account: null as RecordedVenueAccount | null };
  const forget = () => {
    accountReads.clear();
    venueReads.clear();
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: CLOCK + 1_000 });
    listing.market = market;
    listing.account = held.account;
    const [cash] = held.account!.balances;
    held.account = {
      ...held.account!,
      balances: [
        { ...cash!, asset: market.quoteAsset, free: '1000' },
        { ...cash!, asset: market.baseAsset, free: '7' },
      ],
    };
    forget();
  });
  afterEach(() => {
    market = listing.market!;
    held.account = listing.account;
    run.mockReset();
    run.mockImplementation(() => new Promise(() => undefined));
    forget();
    vi.useRealTimers();
  });

  const part = <E extends HTMLElement>(selector: string) => document.querySelector<E>(selector)!;
  const click = (selector: string) => act(async () => part(selector).click());
  const setValue = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
    act(async () => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  const kindOf = (kind: 'limit' | 'market') => setValue(part<HTMLSelectElement>('[data-testid="of-chart-trade"] select'), kind);
  const again = () => act(async () => root!.render(withVenue(<InFrame />)));
  async function openLadder() {
    await renderSpot();
    if (count('of-dom') === 0) await fromChartMenu('dk-open-dom');
    await setValue(part<HTMLInputElement>('[data-testid="of-chart-trade"] input'), '3');
    await kindOf('limit');
  }
  const ladderBuy = () => click('[data-testid="of-ladder-row"][data-highlight="best-ask"] [data-testid="of-ask-cell"]');
  const chartBuy = () => click('[data-testid="of-chart-buy"]');
  const chartSell = () => click('[data-testid="of-chart-sell"]');
  const closeAll = () => click('[data-testid="of-close-all"]');
  const WAYS = [
    ['a click on the ladder', ladderBuy, { side: 'buy', amount: '3' }, BEST.ask],
    ['the chart’s Buy at a limit', chartBuy, { side: 'buy', amount: '3' }, BEST.ask],
    ['the chart’s Sell at a limit', chartSell, { side: 'sell', amount: '3' }, BEST.bid],
    ['close all', closeAll, { side: 'sell', amount: '7' }, BEST.bid],
  ] as const;

  for (const [name, go, order, price] of WAYS) {
    // Catches: the click opening a review again, or sending an order the server doesn't hold to the one-click cap.
    it(`${name} sends one limit order at that price, once, as a one-click order`, async () => {
      await openLadder();
      await go();
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
      const [sent, terms] = run.mock.calls[0]!;
      expect(sent).toMatchObject({ kind: 'place_order', symbol: market.symbol, type: 'limit', ...order });
      expect(Number((sent as { price: string }).price)).toBe(Number(price));
      expect(terms).toEqual({ instant: true });
      expect(review()).toBeNull();
    });

    // Catches: a click that skips the review for someone who never turned one-click on.
    it(`with instant placement off, ${name} opens the review and sends nothing`, async () => {
      instant.on = false;
      await openLadder();
      await go();
      await vi.waitFor(() => expect(review()).not.toBeNull());
      expect(count('spot-ticket-one-click')).toBe(0);
      expect(run).not.toHaveBeenCalled();
    });

    // Catches: an order sent at a price the person can no longer see on the venue, because the feed behind it stopped.
    it(`${name} on an old price sends nothing, opens nothing and says why`, async () => {
      await openLadder();
      vi.setSystemTime(CLOCK + 21_000);
      await go();
      expect(part('[data-testid="dk-order"]').textContent).toContain('the price you clicked may be out of date');
      expect(preview).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(review()).toBeNull();
    });
  }

  // Catches: a double click, or a click on the other side while the wallet is open, becoming a second order.
  it('a second click while the first has no answer sends nothing, from any key and either side', async () => {
    await openLadder();
    await ladderBuy();
    await ladderBuy();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    for (const [, go] of WAYS) await go();
    expect(run).toHaveBeenCalledTimes(1);
    expect(preview.mock.calls.filter(([, intent]) => (intent as { side?: string }).side === 'sell')).toHaveLength(0);
    expect(review()).toBeNull();
  });

  // Catches: an order the venue may already hold sent a second time by the next click.
  it('an order with no known answer is held: the next clicks send nothing', async () => {
    run.mockResolvedValueOnce({ kind: 'unknown', clientOrderId: '0x0000000000000000000000000000000b', nonce: '1' });
    await openLadder();
    await ladderBuy();
    await vi.waitFor(() => expect(count('venue-pending')).toBe(1));
    for (const [, go] of WAYS) await go();
    expect(run).toHaveBeenCalledTimes(1);
    expect(review()).toBeNull();
  });

  // Catches: a chart key or close-all sending at a price made up while the venue shows no bid or ask.
  it('with no best price the chart keys and close all are off', async () => {
    venueReads.set(`best:${market.symbol}`, { data: null, failure: null, reload: vi.fn() });
    await openLadder();
    for (const id of ['of-chart-buy', 'of-chart-sell', 'of-close-all'])
      expect([id, part<HTMLButtonElement>(`[data-testid="${id}"]`).disabled]).toEqual([id, true]);
    await chartBuy();
    await closeAll();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a market order, whose price can move, skipping the review.
  it('a market order from the chart still opens the review', async () => {
    await openLadder();
    await kindOf('market');
    await chartBuy();
    await vi.waitFor(() => expect(review()?.textContent).toContain('Review your buy'));
    expect(run).not.toHaveBeenCalled();
  });

  const heldCheck = async () => {
    let answer = () => undefined as void;
    const checked = await preview.getMockImplementation()!('', { symbol: market.symbol });
    preview.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(checked))));
    await openLadder();
    await ladderBuy();
    expect(preview).toHaveBeenCalledTimes(1);
    return () => act(async () => answer());
  };

  // Catches: one-click switched off in the moment before the order goes out, and the order going anyway.
  it('switched off while the venue checks the order, it opens the review instead', async () => {
    const answer = await heldCheck();
    instant.on = false;
    await again();
    await answer();
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(count('venue-review-held-back')).toBe(1);
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: an order for the last market or the last account sent after the person moved to another.
  it('another market or another account while the venue checks the order sends nothing', async () => {
    const toMarket = await heldCheck();
    market = markets.find((m) => m.kind === 'spot' && m !== listing.market)!;
    await again();
    await toMarket();
    expect(run).not.toHaveBeenCalled();
    await act(async () => root!.unmount());
    root = null;
    preview.mockClear();
    market = listing.market!;
    const toAccount = await heldCheck();
    held.account = { ...held.account!, owner: '0x2222222222222222222222222222222222222222' };
    await again();
    await toAccount();
    expect(run).not.toHaveBeenCalled();
    expect(review()).toBeNull();
  });

  // Catches: the main key read as one-click, or no sign on the ladder and the ticket that a click sends.
  it('the ladder and the ticket say that a click sends, and the ticket’s own key still opens the review', async () => {
    await openLadder();
    expect(count('of-instant')).toBe(1);
    expect(part('[data-testid="of-ladder-hint"]').textContent).toContain('Instant placement is on');
    expect(part('[data-testid="spot-ticket-one-click"]').textContent).toContain('This key still opens the review.');
    await typeAmount('buy', '3');
    const key = () => part<HTMLButtonElement>('[data-testid="dk-form"] [data-lit-order-side]');
    await vi.waitFor(() => expect([key().disabled, key().getAttribute('aria-disabled')]).toEqual([false, null]));
    await act(async () => key().click());
    await vi.waitFor(() => expect(review()).not.toBeNull());
    expect(run).not.toHaveBeenCalled();
  });
});

async function renderGate(pair: string) {
  root = createRoot(host);
  const mounted = root;
  const mode = { mode: 'on' as const, status: STATUS, reload: () => undefined };
  await act(async () => mounted.render(withVenue(<VenueSpotGate mode={mode} pair={pair} fallback={<div data-testid="today-desk" />} />)));
}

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

  // Catches: a beta deep link for an unlisted pair starting local ticker reads against an unavailable market.
  it('offers the market list on beta without mounting a different pair or the local desk', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', [['/trade/spot/:pair', true]]);
    try {
      await renderGate('NOTLISTED-USDT');
      expect(count('today-desk')).toBe(0);
      expect(count('perps-frame')).toBe(0);
      expect(host.textContent).toContain('We couldn’t find that market');
      expect(host.querySelector('a[href="/trade"]')).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens in the Summit workspace: one strip with the pair’s facts, the book and the trades beside the chart, and the spot ticket', async () => {
    await renderGate(market.symbol);
    expect(document.querySelector('.pd-room.summit-room')?.getAttribute('data-desk')).toBe('spot');
    expect(document.querySelector('[data-testid="spot-strip-symbol"]')?.textContent).toBe(market.symbol);
    for (const id of [
      'venue-ticker',
      'dk-ticker',
      'venue-last',
      'dk-open-workbench',
      'dk-open-dom',
      'dk-order',
      'venue-account',
      'venue-bottom',
    ])
      expect([id, count(id)]).toEqual([id, 1]);
    expect(count('perps-book-alone')).toBe(1);
    expect(count('perps-tape-alone')).toBe(1);
    expect(document.querySelector('[data-testid="perps-chart-long"]')?.textContent).toBe('Buy');
    expect(count('perps-chart-spot')).toBe(0);
    expect(document.querySelector('[data-testid="dk-order"]')?.textContent).not.toMatch(/leverage|liquidation/i);
  });

  // Catches: the Buy key gone until a wallet is connected, two connect keys at rest, or a press without a wallet reaching the venue.
  it('without a wallet there is one connect key and a Buy key, and pressing Buy shows the connect step and sends nothing', async () => {
    const [before, kept] = [held.account, { ...wallet }];
    held.account = { ...held.account!, owner: null as never };
    Object.assign(wallet, { status: 'disconnected', address: null, wallets: [{ info: { uuid: 'test', name: 'TEST Wallet' } }] });
    try {
      await renderGate(market.symbol);
      const named = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent === name);
      const buy = named(`Buy ${market.baseAsset}`);
      expect([named('Connect TEST Wallet').length, buy.length, named('Clear').length, count('venue-ticket-step')]).toEqual([1, 1, 1, 0]);
      expect(document.getElementById('dk-reason-buy')?.textContent).toMatch(/connect/i);
      await act(async () => buy[0]!.click());
      expect(count('venue-ticket-step')).toBe(1);
      expect(document.querySelector('[data-testid="dk-form"] [data-testid="venue-ticket-step"]')?.textContent).toContain(
        'Connect TEST Wallet',
      );
      expect(preview).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    } finally {
      held.account = before;
      Object.assign(wallet, kept);
    }
  });

  // Catches: balances the venue refused to show drawn as 0, so a person believes the money is gone, or fills it refused said to be none.
  it('balances and fills that can’t be read say so, never zero and never none', async () => {
    const failure = { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' };
    held.balances = held.fills = { data: null, failure, reload: () => undefined };
    try {
      await renderGate(market.symbol);
      const account = document.querySelector('[data-testid="venue-account"]')!;
      expect(document.querySelectorAll('[data-testid="venue-read-problem"]')).toHaveLength(1);
      expect(account.querySelectorAll('[data-testid="venue-read-missing"]')).toHaveLength(1);
      expect(account.querySelectorAll('[data-cell], [data-testid="spot-account-cash"], [data-testid="spot-account-free"]')).toHaveLength(0);
      const available = document.querySelector<HTMLElement>('[data-testid="perps-ticket-available"]')!;
      expect([available.textContent, available.dataset.value]).toEqual(['Available: the venue has not answered', undefined]);
      await chooseTab('Trade history');
      const fills = document.querySelector('[data-testid="venue-fills"]')!;
      expect(fills.querySelectorAll('[data-testid="venue-read-missing"]')).toHaveLength(1);
      expect(fills.textContent).not.toMatch(/no fills|don’t have any/i);
    } finally {
      held.balances = held.fills = null;
    }
  });

  describe('a person not verified for trading', () => {
    const answers: Record<string, unknown> = {};
    beforeEach(() => {
      held.refused = true;
      const listed = markets.map(({ symbol, kind, baseAsset, quoteAsset, tickSize, lotSize, status, session: hours, listing }) => ({
        symbol,
        kind,
        baseAsset,
        quoteAsset,
        tickSize,
        lotSize,
        status,
        session: hours,
        listing,
      }));
      answers['venue-market-states'] = {
        status: 'ready',
        data: { asOf: ASOF, value: { venue: STATUS.venue, test: true, label: null, markets: listed } },
      };
      answers['venue-tickers'] = {
        status: 'ready',
        data: { asOf: ASOF, value: { [market.symbol]: { symbol: market.symbol, last: '5', mark: '5' } } },
      };
      const waiting = { status: 'loading' };
      setDefaultPoller({
        source: ((key: string) => ({
          subscribe: () => () => undefined,
          getSnapshot: () => (answers[key] ?? waiting) as Loadable<never>,
        })) as Poller['source'],
        refresh: () => undefined,
        recordExternalRequest: () => undefined,
        stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
        dispose: () => undefined,
      });
    });
    afterEach(() => {
      held.refused = false;
      access.now = 'verified';
    });
    const desk = () => document.querySelector<HTMLElement>('[data-testid="if-desk"]')!;
    const reason = () => document.getElementById('dk-reason-buy')!;
    const setPrice = (price: string) =>
      act(async () => {
        const input = document.querySelector<HTMLInputElement>('input[data-testid="spot-ticket-price"]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, price);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    const pressBuy = () =>
      act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === `Buy ${market.baseAsset}`)!.click());

    // Catches: someone who only has to verify put back on the bare two-form page, shown a second next step, or an order of theirs reaching the venue.
    it('works on the whole desk with the venue’s prices and one next step, Verify now, and sends nothing', async () => {
      await renderGate(market.symbol);
      expect([desk().dataset.market, desk().dataset.access]).toEqual([market.symbol, 'verify']);
      expect(document.querySelector('.pd-room.summit-room')?.getAttribute('data-desk')).toBe('spot');
      for (const id of ['perps-book-alone', 'perps-tape-alone', 'dk-order', 'venue-account', 'venue-bottom'])
        expect([id, count(id)]).toEqual([id, 1]);
      expect(formSides()).toEqual(['buy']);
      expect(document.querySelector<HTMLInputElement>('input[data-testid="spot-ticket-price"]')!.value).toBe(BEST.ask);
      const account = document.querySelector<HTMLElement>('[data-testid="venue-account"]')!;
      expect(account.dataset.access).toBe('verify');
      expect(account.textContent).toContain(wallet.address);
      expect(account.textContent).toContain('Verify for trading to see the venue’s figures');
      expect(account.querySelector('[data-cell]')).toBeNull();
      const verify = [...desk().querySelectorAll<HTMLAnchorElement>('a[href="/verification"]')];
      expect(verify.map((link) => [link.textContent, reason().contains(link)])).toEqual([['Verify now', true]]);
      expect(reason().textContent).toContain('Verify your identity first');
      expect(desk().textContent).not.toMatch(/\b[a-z]+(?:\.[a-z_]+)+\b|[a-z]_[a-z]/);
      expect(desk().textContent).not.toMatch(/connect (a|your) wallet|has not answered|no open orders/i);
      await setPrice('5');
      await typeAmount('buy', '3');
      await pressBuy();
      expect(document.activeElement).toBe(verify[0]);
      expect(review()).toBeNull();
      expect(count('venue-ticket-step')).toBe(0);
      expect(preview).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    });

    // Catches: a person whose checks are being reviewed sent to do them again.
    it('under review, it says orders wait for the review and offers no way to verify again', async () => {
      access.now = 'review';
      await renderGate(market.symbol);
      expect(desk().dataset.access).toBe('review');
      expect(document.querySelector<HTMLElement>('[data-testid="venue-account"]')!.dataset.access).toBe('review');
      expect(reason().textContent).toContain('Your account is under review');
      expect(reason().textContent).toContain('Orders wait until the review is done. Nothing was sent.');
      expect(desk().querySelector('a[href="/verification"]')).toBeNull();
      expect(desk().textContent).not.toMatch(/screen(ed|ing list)|sanction|watch ?list match/i);
    });

    it('for a pair the venue’s public list doesn’t name, or on a phone, the short page with both forms stays', async () => {
      const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void };
      const laptop = { width: window.innerWidth, height: window.innerHeight };
      await renderGate('NOTLISTED-USDT');
      expect([desk().dataset.access, count('perps-frame'), formSides()]).toEqual(['verify', 0, ['buy', 'sell']]);
      act(() => root!.unmount());
      page.setViewport({ width: 390, height: 844 });
      try {
        await renderGate(market.symbol);
        expect([desk().dataset.access, count('perps-frame'), formSides()]).toEqual(['verify', 0, ['buy', 'sell']]);
      } finally {
        page.setViewport(laptop);
      }
    });
  });

  // Catches: the session key, wallet and fee explanations drawn open above a person's balances again; every word is still on the page.
  it('the account shows balances first, and what a person reads once stays folded under the control it belongs to', async () => {
    await renderGate(market.symbol);
    const account = document.querySelector('[data-testid="venue-account"]')!;
    const cash = account.querySelector('[data-testid="spot-account-cash"]')!;
    const folds = [...account.querySelectorAll('details')];
    expect(folds.length).toBeGreaterThan(1);
    expect(folds.map((fold) => fold.open)).toEqual(folds.map(() => false));
    for (const later of [...folds, account.querySelector('[data-testid="venue-wallet-address"]')!])
      expect(cash.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  // Catches: a spot layout's second window opening on the Futures address, where the pair isn't listed.
  it('a layout opened in a second window keeps the spot address, its market and the shared link', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        postMessage = () => undefined;
        close = () => undefined;
      },
    );
    history.replaceState(null, '', `/trade/spot/${market.symbol}`);
    try {
      await renderSpot();
      const menu = document.querySelector<HTMLButtonElement>(
        `[data-testid="perps-layout-${DESK_SPOT_PRESET_IDS[0]}"] button[aria-haspopup="menu"]`,
      )!;
      await act(async () => menu.click());
      await act(async () => document.querySelector<HTMLElement>(`[data-testid="perps-window-${DESK_SPOT_PRESET_IDS[0]}"]`)!.click());
      const opened = new URL(open.mock.calls[0]![0] as string, location.origin);
      expect(opened.pathname).toBe(`/trade/spot/${market.symbol}`);
      expect(opened.searchParams.get('layout')).toBe(DESK_SPOT_PRESET_IDS[0]);
      expect(opened.searchParams.get('symbol')).toBeNull();
      expect(opened.searchParams.get('deskLink')).toBe(new URLSearchParams(location.search).get('deskLink'));
    } finally {
      vi.unstubAllGlobals();
      history.replaceState(null, '', '/');
    }
  });

  // Catches: an amount typed for one market left in the ticket of the next, where it is a different sum of money.
  it('another market in the ticket starts with an empty amount', async () => {
    await renderSpot();
    await typeAmount('buy', '3');
    const amount = () => sizeBox('buy').value;
    expect(amount()).toBe('3');
    const first = market;
    market = markets.find((m) => m.kind === 'spot' && m !== first)!;
    try {
      await act(async () => root!.render(withVenue(<InFrame />)));
      expect(document.querySelector('[data-testid="if-desk"]')?.getAttribute('data-market')).toBe(market.symbol);
      expect(amount()).toBe('');
    } finally {
      market = first;
    }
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

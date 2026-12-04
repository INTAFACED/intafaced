// @vitest-environment happy-dom
// The new perp desk (/trade/perps): its default preset shows every name of the futures desk's selector contract
// (scripts/futures-selectors.json) that today's venue desk shows, with a name inside a hidden tab counted as missing; it is
// hidden from the beta and from the menus; and every dialog or popover opened from it keeps Lime A's key colour.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueFill, VenueGatedContract, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import type { VenueBalance } from '@intafaced/contracts/trade-venue-door';
import type { ChartOrderLine } from '../chart/PriceChart';
import { VenueFuturesDesk } from '../futures/VenueFuturesDesk';
import { savePreferences } from '../../../shared/preferences';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import PerpsScreen from '.';
import FuturesScreen from '../futures';
import { LAYOUTS_KEY } from './layouts-book';
import { testChain } from '../options/fixtures';
import { recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';
import { betaHides, betaRoomList } from '../../../app/beta-volt';
import { findRoom, rooms } from '../../../app/navigation';
import { tabSpecs } from '../../../app/menus';
import betaScreens from '../../../app/beta-screens.json';
import selectors from '../../../../scripts/futures-selectors.json';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockState: {
  markets: VenueMarket[];
  gated: VenueGatedContract[];
  owner: string | null;
  mode: unknown;
  /** How many parts of the page asked for the venue's status. */
  statusReaders: number;
  positions: VenuePosition[];
  orders: VenueOrder[];
  recent: Array<{ order: VenueOrder; placedAt: string }>;
  fills: VenueFill[];
  /** Every venue read the desk asked for, by key (the ticket's best prices are `best:<symbol>`). */
  reads: string[];
  /** The venue account's balances; null reads as not answered yet. */
  balances: VenueBalance[] | null;
  /** The ticket's best prices (`best:<symbol>`); null reads as not answered yet. */
  best: { bid: string | null; ask: string | null } | null;
  /** The venue's candles by market; none unless a test sets them, so the chart reads as loading. */
  candles: Record<string, unknown[]>;
  /** The lines each drawn chart was handed, newest render last. */
  chartLines: Array<readonly ChartOrderLine[]>;
  /** The leverage the account set on a market (`lev:<owner>:<symbol>`), with no position needed; null reads as none set. */
  leverage: { symbol: string; leverageBps: number; marginMode: 'isolated' | 'cross' } | null;
  /** The markets read past its age limit: no data, its failure. */
  marketsStale: boolean;
  /** The markets read not answered yet: no data, no failure. */
  marketsPending: boolean;
  /** The positions read: answered; not yet (`loading`); failed with nothing kept; or failed with the last rows kept. */
  positionsRead: 'ok' | 'loading' | 'failed' | 'failed-kept';
  /** The book (`venue-book:<symbol>`) as of this time; null reads as not answered yet. */
  bookAsOf: string | null;
  /** The options room's contracts and their figures by symbol; null reads them as the room does. */
  options: { markets: unknown[]; quotes: Map<string, unknown> } | null;
  /** svc-trade's candles for an option contract (`contract-candles:<symbol>:<interval>`); absent reads as loading. */
  contractCandles: Record<string, unknown[]>;
  /** Every read the desk made through `useResource`, by key. */
  resources: string[];
} = {
  options: null,
  contractCandles: {},
  resources: [],
  leverage: null,
  marketsStale: false,
  marketsPending: false,
  positionsRead: 'ok',
  bookAsOf: null,
  best: null,
  reads: [],
  candles: {},
  chartLines: [],
  markets: [],
  gated: [],
  positions: [],
  orders: [],
  recent: [],
  fills: [],
  balances: [],
  owner: '0x1111111111111111111111111111111111111111',
  mode: { mode: 'checking' },
  statusReaders: 0,
};

vi.mock('../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    mockState.reads.push(key);
    const candles = mockState.candles[key.split(':')[1] ?? ''];
    if (key.startsWith('venue-candles:') && candles)
      return { data: { asOf: '2026-12-01T04:00:00.000Z', value: candles }, failure: null, reload: vi.fn() };
    if (key === 'venue-markets' && mockState.marketsPending) return { data: null, failure: null, reload: vi.fn() };
    if (key === 'venue-markets' && mockState.marketsStale)
      return { data: null, failure: { ok: false, reason: 'unreachable', code: 'trade.venue.read_stale', message: '' }, reload: vi.fn() };
    if (key === 'venue-markets')
      return { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.markets }, failure: null, reload: vi.fn() };
    if (key.startsWith('venue-book:') && mockState.bookAsOf)
      return {
        data: {
          asOf: mockState.bookAsOf,
          value: { symbol: key.slice(11), asks: [{ price: '60000.1', amount: '1' }], bids: [{ price: '59999.9', amount: '1' }] },
        },
        failure: null,
        reload: vi.fn(),
      };
    if (key === 'venue-gated-list')
      return { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.gated }, failure: null, reload: vi.fn() };
    if (key.startsWith('best:') && mockState.best)
      return {
        data: {
          asOf: '2026-11-24T00:00:00Z',
          value: { symbol: key.slice(5), ...mockState.best },
          slippageCapBps: { known: true, value: '50' },
        },
        failure: null,
        reload: vi.fn(),
      };
    if (key.startsWith('lev:') && mockState.leverage && key.endsWith(`:${mockState.leverage.symbol}`))
      return { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.leverage }, failure: null, reload: vi.fn() };
    if (key.startsWith('venue-recent-orders:'))
      return { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.recent }, failure: null, reload: vi.fn() };
    if (key.startsWith('perps-account-history:') && key.endsWith(':day'))
      return {
        data: {
          asOf: '2026-11-24T00:00:00Z',
          value: {
            range: 'day',
            asset: 'USDC',
            accountValue: { known: false },
            pnl: {
              known: true,
              value: [
                { at: '2026-11-24T00:00:00Z', value: '0' },
                { at: '2026-11-24T12:00:00Z', value: '12.5' },
              ],
            },
          },
        },
        failure: null,
        reload: vi.fn(),
      };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
// The chart as it is, with the lines it is handed kept for the test to read.
vi.mock('../chart/PriceChart', async (original) => {
  const real = await original<typeof import('../chart/PriceChart')>();
  return {
    ...real,
    PriceChart: (props: import('../chart/PriceChart').PriceChartProps) => {
      mockState.chartLines.push(props.orderLines);
      return <real.PriceChart {...props} />;
    },
  };
});
vi.mock('../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => mockState.owner,
    useVenueAccount: () => ({
      balances: {
        data: mockState.balances === null ? null : { asOf: '2026-11-24T00:00:00Z', value: mockState.balances },
        failure: null,
        reload: vi.fn(),
      },
      positions: {
        data:
          mockState.positionsRead === 'ok' || mockState.positionsRead === 'failed-kept'
            ? { asOf: '2026-11-24T00:00:00Z', value: mockState.positions }
            : null,
        failure: mockState.positionsRead.startsWith('failed')
          ? { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST positions down' }
          : null,
        reload: vi.fn(),
      },
      openOrders: { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.orders }, failure: null, reload: vi.fn() },
      fills: { data: { asOf: '2026-11-24T00:00:00Z', value: mockState.fills }, failure: null, reload: vi.fn() },
      reload: vi.fn(),
    }),
    // A signed action never settles here: the sweep below only opens what each press opens.
    useVenueActions: () => ({ run: vi.fn(() => new Promise(() => undefined)), resend: vi.fn() }),
    // Every venue read and preview answers as a venue that is down: nothing is sent, and each dialog still opens.
    useVenueApi: () =>
      new Proxy(
        {},
        { get: () => async () => ({ ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' }) },
      ),
  };
});
// The chart workbench's own reads (the venue's chart listing, the owner's chart counts) answer nothing here: the panel's
// menus mount with them unread, as on a slow network.
vi.mock('../../charts/venue-charts', async (original) => ({
  ...(await original<typeof import('../../charts/venue-charts')>()),
  useVenueChartMarkets: () => ({ status: 'off' }),
}));
vi.mock('../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../charts/owner-values')>()),
  useChartOwnerValues: () => ({ status: 'loading' }),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));
// The venue's bulk ticker read answers with no market: every listed contract is still scanned, its figures unknown.
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
}));
vi.mock('../../../features/trade', () => ({ ActionLimitWarning: () => null }));
vi.mock('../../../features/trade/use-venue-mode', async () => {
  const { useState } = await import('react');
  return {
    useVenueMode: (skip = false) => {
      useState(() => void (mockState.statusReaders += skip ? 0 : 1));
      return skip ? { mode: 'off' } : mockState.mode;
    },
  };
});
// One session for every render, as the app's is: a new api object per render would re-run every store's first read.
// A read the desk's chart parts start (a study's venue funding) is asked and never answered.
const { session, plainApi } = vi.hoisted(() => ({
  session: { api: { rest: () => new Promise(() => undefined) }, userId: null },
  plainApi: {},
}));
vi.mock('../../../features/session', () => ({ useApi: () => plainApi, useSession: () => session }));
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));
// The account's desk settings as the desk reads them: ready, with what each test sets.
const deskState: { value: import('./desk-settings').DeskSettingsValue; changes: unknown[] } = { value: {}, changes: [] };
vi.mock('./desk-settings', async (original) => ({
  ...(await original<typeof import('./desk-settings')>()),
  useDeskSettings: () => ({
    record: { status: 'ready', value: deskState.value },
    change: vi.fn(async (next: unknown) => (deskState.changes.push(next), { ok: true })),
  }),
}));
vi.mock('../../../shared/resource', () => ({
  useResource: (_load: unknown, key: string) => {
    mockState.resources.push(key);
    const rows = Object.entries(mockState.contractCandles).find(([at]) => key.startsWith(`contract-candles:${at}`))?.[1];
    return { resource: rows ? { status: 'ready', data: rows } : { status: 'loading' }, reload: vi.fn() };
  },
}));
vi.mock('../options/data', async (original) => {
  const real = await original<typeof import('../options/data')>();
  return {
    ...real,
    useOptionMarkets: () =>
      mockState.options ? { status: 'ready', asOf: 1_797_000_000_000, data: mockState.options.markets } : real.useOptionMarkets(),
    useOptionQuotes: (base: string) => mockState.options?.quotes ?? real.useOptionQuotes(base),
  };
});

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

function makePerp(symbol: string): VenueMarket {
  return {
    symbol,
    kind: 'perpetual',
    baseAsset: symbol.split('-')[0]!,
    quoteAsset: 'USDC',
    // Hyperliquid's perp account, named apart from spot USDC (packages/venue-hyperliquid PERP_COLLATERAL_ASSET).
    marginBalance: 'USDC-PERP',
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

let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  mockState.reads = [];
  mockState.candles = {};
  mockState.options = null;
  mockState.contractCandles = {};
  mockState.resources = [];
  mockState.chartLines = [];
  mockState.markets = [makePerp('BTC-PERP'), makePerp('ETH-PERP'), makePerp('SOL-PERP')];
  mockState.gated = [
    { symbol: 'BTC-PERP', open: true, code: null, message: null, blockers: [] },
    { symbol: 'ETH-PERP', open: true, code: null, message: null, blockers: [] },
    { symbol: 'SOL-PERP', open: true, code: null, message: null, blockers: [] },
  ];
  mockState.owner = '0x1111111111111111111111111111111111111111';
  mockState.mode = { mode: 'on', status: STATUS, reload: vi.fn() };
  deskState.value = {};
  deskState.changes = [];
  mockState.balances = [];
  mockState.best = null;
  mockState.leverage = null;
  mockState.marketsStale = false;
  mockState.marketsPending = false;
  mockState.positionsRead = 'ok';
  mockState.bookAsOf = null;
  mockState.recent = [];
  mockState.fills = [];
  savePreferences({ hideBalances: false, accessibleColours: false });
  // A held long and a resting order, so the positions and orders tabs draw their rows and row actions.
  mockState.positions = [
    {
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
    },
  ];
  mockState.orders = [
    {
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
    } as VenueOrder,
  ];
});

afterEach(() => {
  vi.restoreAllMocks();
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
  document.body.innerHTML = '';
});

function render(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(node));
}

const today = () => <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" />;
const perps = () => <PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />;

// ---- The contract's names, found as the journeys find them (Playwright's getBy*: a name matches as a substring, any case)

type Entry = { kind: string; name?: string; role?: string };

/** Drawn: not inside a hidden tab, a `hidden` element or one set to display none. */
const drawn = (el: Element) => !el.closest('[hidden], [aria-hidden="true"], [style*="display: none"], [style*="display:none"]');
const has = (text: string | null | undefined, name: string) => (text ?? '').replace(/\s+/g, ' ').toLowerCase().includes(name.toLowerCase());
const textOf = (el: Element) => el.textContent ?? '';
function labelOf(el: Element): string {
  const own = el.getAttribute('aria-label');
  if (own) return own;
  const by = el.getAttribute('aria-labelledby');
  if (by)
    return by
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ');
  const id = el.getAttribute('id');
  const label = (id && el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest('label');
  if (label) return textOf(label);
  return el.getAttribute('title') ?? el.getAttribute('placeholder') ?? '';
}
const ROLE: Record<string, string> = {
  button: 'button, [role="button"], summary',
  link: 'a[href], [role="link"]',
  textbox:
    'input:not([type]), input[type="text"], input[type="number"], input[type="search"], input[type="email"], textarea, [role="textbox"]',
  spinbutton: 'input[type="number"], [role="spinbutton"]',
  checkbox: 'input[type="checkbox"], [role="checkbox"]',
  radio: 'input[type="radio"], [role="radio"]',
  switch: '[role="switch"]',
  combobox: 'select, [role="combobox"]',
  heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
  table: 'table, [role="table"]',
  grid: '[role="grid"]',
  row: 'tr, [role="row"]',
  cell: 'td, [role="cell"], [role="gridcell"]',
  columnheader: 'th, [role="columnheader"]',
  dialog: 'dialog, [role="dialog"], [role="alertdialog"]',
  region: 'section[aria-label], section[aria-labelledby], [role="region"]',
  status: 'output, [role="status"]',
  alert: '[role="alert"]',
  list: 'ul, ol, [role="list"]',
  listitem: 'li, [role="listitem"]',
  tab: '[role="tab"]',
  tabpanel: '[role="tabpanel"]',
  group: 'fieldset, [role="group"]',
  separator: 'hr, [role="separator"]',
  slider: 'input[type="range"], [role="slider"]',
  menu: '[role="menu"]',
  menuitem: '[role="menuitem"]',
  option: 'option, [role="option"]',
  radiogroup: '[role="radiogroup"]',
  navigation: 'nav, [role="navigation"]',
  img: 'img, svg[role="img"], [role="img"]',
  form: 'form, [role="form"]',
  article: 'article, [role="article"]',
  progressbar: 'progress, [role="progressbar"]',
  meter: 'meter, [role="meter"]',
  tablist: '[role="tablist"]',
  banner: 'header, [role="banner"]',
  main: 'main, [role="main"]',
};
const NAMED_BY_CONTENT = new Set([
  'button',
  'link',
  'heading',
  'cell',
  'columnheader',
  'row',
  'tab',
  'menuitem',
  'option',
  'listitem',
  'status',
  'alert',
]);

function found(scope: Element, e: Entry): boolean {
  const all = (css: string) => [...scope.querySelectorAll(css)].filter(drawn);
  const name = e.name ?? '';
  switch (e.kind) {
    case 'testid':
      return all(`[data-testid="${CSS.escape(name)}"]`).length > 0;
    case 'id':
      return all(`#${CSS.escape(name)}`).length > 0;
    case 'label':
      return all('input, select, textarea, [role], button').some((el) => has(labelOf(el), name));
    case 'text':
      return all('*').some((el) => el.children.length === 0 && has(textOf(el), name)) || has(drawnText(scope), name);
    case 'column':
      return all(ROLE.columnheader!).some((el) => has(textOf(el) || labelOf(el), name));
    case 'role': {
      const css = ROLE[e.role ?? ''];
      if (!css) return false;
      const els = all(css);
      if (!e.name) return els.length > 0;
      return els.some((el) => has(labelOf(el), name) || (NAMED_BY_CONTENT.has(e.role!) && has(textOf(el), name)));
    }
    default:
      return false;
  }
}
const drawnText = (scope: Element) =>
  [...scope.querySelectorAll('*')]
    .filter((el) => el.children.length === 0 && drawn(el))
    .map(textOf)
    .join(' ');

const entries = (selectors as { entries: Entry[] }).entries.filter((e) => !(e.name ?? '').includes('${'));

describe('/trade/perps, the new perp desk', () => {
  it('with no wallet, the account panel carries the key that makes one; with a wallet, it is gone (#12856)', () => {
    const keys = () => [...host.querySelectorAll('[data-testid="perps-account"] :is(a, button)')].map(textOf);
    mockState.owner = null;
    render(perps());
    expect(keys()).toContain('Make a wallet to trade');
    mockState.owner = '0x1111111111111111111111111111111111111111';
    act(() => root!.render(<PerpsScreen key="connected" path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    expect(keys()).not.toContain('Make a wallet to trade');
  });

  it('shows on its default preset every name of the selector contract that today’s venue desk shows, none in a hidden tab', () => {
    render(today());
    const shownToday = entries.filter((e) => found(host, e));
    act(() => root!.unmount());
    root = null;
    // A window wide enough for the book beside the chart.
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (media) => ({ matches: true, media, addEventListener() {}, removeEventListener() {} }) as never,
    );
    render(perps());
    // The desk's ticket opens on Limit, as the redesign does; today's opens on Market, so its worst price is one press away.
    const shownOnLimit = shownToday.filter((e) => found(host, e));
    press(host.querySelector('[data-testid="venue-order-types"] [role="combobox"]'));
    press([...host.querySelectorAll('[data-testid="venue-order-types"] [role="option"]')].find((o) => o.textContent === 'Market'));
    // The fields the desk keeps behind its one More order options key are one press away.
    press([...host.querySelectorAll('[data-testid="venue-ticket"] button')].find((b) => b.textContent === 'More order options'));
    // Today's resting types not offered are buttons; the desk lists them, refused, in its one Order type list.
    press(host.querySelector('[data-testid="venue-order-types"] [role="combobox"]'));
    const listed = [...host.querySelectorAll('[data-testid="venue-order-types"] [role="option"][aria-disabled="true"]')].map(
      (o) => o.textContent ?? '',
    );
    const missing = shownToday
      .filter((e) => !found(host, e) && !shownOnLimit.includes(e) && !listed.some((o) => e.name && o.startsWith(`${e.name}:`)))
      .map((e) => `${e.kind} ${e.role ?? ''} ${e.name ?? ''}`.trim());
    expect(missing).toEqual([]);
    // Not vacuous: the desk's own widgets carry a good share of the contract's names.
    expect(shownToday.length).toBeGreaterThan(40);
  });

  it('docks the account over the markets, the chart, the recent orders over the positions and the ticket below them, with resizable borders', () => {
    render(perps());
    for (const id of [
      'perps-account',
      'perps-markets',
      'perps-chart',
      'perps-orders',
      'perps-blotter',
      'perps-ticket',
      'perps-totals',
      'perps-bar',
    ])
      expect(host.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-markets"] [data-testid="venue-contract-list"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-blotter"] [data-testid="venue-blotter"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-ticket"] [data-testid="venue-ticket"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-account"] [data-testid="perps-totals"] .xd-risk-row')).not.toBeNull();
    const borders = [...host.querySelectorAll('[role="separator"]')];
    expect(borders.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Resize Account and Markets',
      'Resize the markets column',
      'Resize the order column',
      'Resize Recent orders and Positions and orders',
    ]);
    // An arrow key moves a border, a double click puts it back.
    const frame = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const before = frame.style.gridTemplateColumns;
    act(() => borders[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame.style.gridTemplateColumns).not.toBe(before);
    act(() => borders[2]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(frame.style.gridTemplateColumns).toBe(before);
  });

  it('heads each panel that follows a market with a search field showing it, and every panel with a ⋮ menu (#12038)', () => {
    render(perps());
    const all = () => [...host.querySelectorAll('[data-testid^="perps-"] > .pd-panel-head')];
    expect(all()).toHaveLength(6);
    for (const head of all()) expect(head.querySelector('button[aria-label="Panel menu"]')).not.toBeNull();
    // The chart, the recent orders, the positions and the ticket; the account and the markets list follow no one market.
    const heads = () => all().filter((head) => head.querySelector('.pd-panel-search'));
    expect(heads()).toHaveLength(4);
    for (const head of heads()) {
      const field = head.querySelector<HTMLInputElement>('input[type="text"]');
      expect(field?.value).toBe('BTC-PERP');
      expect(labelOf(field!)).toBe('Search markets');
      expect(head.querySelector('[data-part="before"] svg')).not.toBeNull();
      const more = head.querySelector('button[aria-haspopup="menu"]');
      expect(more?.getAttribute('aria-label')).toBe('Panel menu');
      expect(more?.querySelector('svg')).not.toBeNull();
    }
    // A market typed in one panel's field, any case, and chosen with Enter: every linked panel follows it.
    const field = heads()[0]!.querySelector<HTMLInputElement>('input')!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    act(() => field.dispatchEvent(new FocusEvent('focus')));
    type('eth');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    for (const head of heads()) expect(head.querySelector('input')!.value).toBe('ETH-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"]')!.textContent).toContain('ETH');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
    // A name no market has leaves the market as it was, and Escape puts the field back.
    type('NOPE');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    for (const head of heads()) expect(head.querySelector('input')!.value).toBe('ETH-PERP');
    // The menu's one action puts every border back where it started.
    const frame = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const start = frame.style.gridTemplateColumns;
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => border.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame.style.gridTemplateColumns).not.toBe(start);
    act(() => heads()[0]!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!.click());
    const reset = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === 'Put the borders back');
    expect(reset?.closest('[data-palette="lime-a"]')).not.toBeNull();
    act(() => reset!.click());
    expect(frame.style.gridTemplateColumns).toBe(start);
  });

  it('fits the window: its height leaves out the space the page keeps below the frame, so the page never scrolls', () => {
    // At 1440×900 the frame starts 126px down and the desk template keeps its 24px gutter under it, inside the app's main.
    const TOP = 126;
    const GUTTER = 24;
    const box = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 1440, width: 1440, height: bottom - top, x: 0, y: top }) as DOMRect;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.tagName === 'MAIN') return box(0, 900 + GUTTER);
      if (this.querySelector(':scope > [data-testid="perps-frame"]')) return box(TOP, 900);
      return box(0, 0);
    });
    render(<main>{perps()}</main>);
    const room = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!.parentElement!;
    // The room's height is the window less where it starts and less what the page keeps below it.
    expect(room.style.getPropertyValue('--pd-top')).toBe(`${TOP}px`);
    expect(room.style.getPropertyValue('--pd-below')).toBe(`${GUTTER}px`);
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/perps.css'), 'utf8');
    expect(css).toMatch(/block-size: calc\(100dvh - var\(--pd-top, 0rem\) - var\(--pd-below, 0rem\)\);/);
    rect.mockRestore();
  });

  // The sweep presses every button the desk holds, the chart's indicator, comparison and drawing menus' too: about 12 s
  // alone, 31.6 s on a busy CI runner where 30 s cut it short. 95 s is three times the worst seen; it presses every
  // button still.
  it('keeps Lime A on every dialog and popover opened from the desk', { timeout: 95_000 }, () => {
    // The comparisons menu's Print asks the browser to print, which this test page cannot.
    window.print = vi.fn();
    render(perps());
    const opened = new Map<Element, boolean>();
    const overlays = () => [
      ...document.body.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [popover], [role="menu"], [role="listbox"]'),
    ];
    const before = new Set(overlays());
    // A size in the ticket, so its review opens.
    for (const input of host.querySelectorAll<HTMLInputElement>('[data-testid="perps-ticket"] input')) {
      if (!/size/i.test(input.getAttribute('aria-label') ?? input.labels?.[0]?.textContent ?? '')) continue;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.1');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    // Every enabled button in the desk, each pressed once, the list read again after each press (a press can draw more).
    const pressed = new Set<string>();
    const keyOf = (b: HTMLButtonElement) =>
      `${b.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}|${b.getAttribute('aria-label') ?? b.textContent ?? ''}`;
    for (let round = 0; round < 400; round++) {
      const next = [...host.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].reverse().find((b) => !pressed.has(keyOf(b)));
      if (!next) break;
      pressed.add(keyOf(next));
      act(() => next.click());
      // Checked as it opens, while it is still in the page (a later press may close it).
      for (const el of overlays()) if (!before.has(el) && !opened.has(el)) opened.set(el, el.closest('[data-palette="lime-a"]') !== null);
    }
    const outside = [...opened]
      .filter(([, inScope]) => !inScope)
      .map(([el]) => el.getAttribute('aria-label') ?? el.outerHTML.slice(0, 120));
    expect(outside).toEqual([]);
    // Not vacuous: the sweep opened the desk's dialogs (reverse, exit orders, auto-cancel, edit order).
    expect(opened.size).toBeGreaterThanOrEqual(4);
    // Inside the scope the key colour is Lime A's (lit.css, written from tokens.ts).
    const css = readFileSync(join(process.cwd(), '../../packages/ui/src/lit/lit.css'), 'utf8');
    const scope = css.slice(css.indexOf("[data-palette='lime-a'] {"));
    expect(scope.slice(0, scope.indexOf('}'))).toMatch(/--lit-primary-bg: #a6d94e;/i);
  });

  it('gates on the venue door as /trade/futures: a skeleton while it is read, an honest refusal when it is off', () => {
    mockState.mode = { mode: 'checking' };
    render(perps());
    expect(host.querySelector('[data-palette="lime-a"] [role="status"][aria-busy="true"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBeNull();
    act(() => root!.unmount());
    mockState.mode = { mode: 'off' };
    root = createRoot(host);
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    act(() => root!.render(perps()));
    expect(host.querySelector('[data-state="refused"]')?.textContent).toContain('Perpetuals trade on your own venue account');
    // Back to the address they are on: the beta hides /trade/perps.
    expect(host.querySelector('a[href^="/login"]')?.getAttribute('href')).toBe('/login?redirect=%2Ftrade%2Ffutures%3Fsymbol%3DETH-PERP');
    history.replaceState(null, '', '/');
    // No house desk: neither the venue ticket nor today's own-book desk.
    expect(host.querySelector('[data-testid="venue-ticket"], [data-screen="futures"]')).toBeNull();
  });

  // The market chosen in Markets is the page's address, so a reload reopens it.
  it('keeps the market chosen in Markets in the address, and a reload reopens it', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    render(atAddress());
    expect(ticketMarket()).toBe('ETH-PERP');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!;
    act(() => tile.click());
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value).toBe('BTC-PERP');
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
    // A reload: the desk drawn afresh from the address.
    act(() => root!.unmount());
    root = null;
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
  });

  it('a market chosen in Markets shows on the chart at the interval the chart already has (#12227)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    render(<PerpsScreen path={location.pathname} search={location.search} params={{}} />);
    const interval = () => host.querySelector<HTMLElement>('[data-testid="perps-chart"] [data-testid="perps-chart-interval"]')!;
    act(() => interval().click());
    act(() => document.querySelector<HTMLElement>('[data-testid="perps-chart-interval-1h"]')!.click());
    expect(interval().textContent).toContain('1h');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!;
    mockState.reads.length = 0;
    act(() => tile.click());
    expect(host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value).toBe('BTC-PERP');
    expect(interval().textContent).toContain('1h');
    expect(mockState.reads).toContain('venue-candles:BTC-PERP:1h');
    expect(mockState.reads.filter((key) => key.startsWith('venue-candles:BTC-PERP:15m'))).toEqual([]);
  });

  // Back to the bare address is the default market, as a reload of that address draws it.
  it('Back to the bare /trade/perps address moves the chart and ticket back to the default market', () => {
    history.replaceState(null, '', '/trade/perps');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    const chartMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')?.value;
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
    const tile = host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="ETH-PERP "]')!;
    act(() => tile.click());
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=ETH-PERP');
    act(() => root!.render(atAddress()));
    expect(ticketMarket()).toBe('ETH-PERP');
    // Back: the router draws the same desk at the earlier, bare address.
    history.replaceState(null, '', '/trade/perps');
    act(() => root!.render(atAddress()));
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(chartMarket()).toBe('BTC-PERP');
    // A reload of that address draws the same market.
    act(() => root!.unmount());
    root = null;
    render(atAddress());
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(chartMarket()).toBe('BTC-PERP');
  });

  // The market on screen gone from the venue's list is said, never swapped silently for another.
  it('a market the venue stops listing is named, the desk shows another, the address is put right and what was typed for it goes (#12925)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=ETH-PERP');
    mockState.positions = [
      ...mockState.positions,
      { ...mockState.positions[0]!, symbol: 'ETH-PERP', entryPrice: '3000', markPrice: '3000' },
    ];
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const ticketMarket = () => host.querySelector<HTMLInputElement>('[data-testid="perps-ticket"] .pd-panel-search input')?.value;
    const box = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="venue-ticket"] [data-testid="${testId}"]`)!;
    const notice = () => host.querySelector('[data-testid="venue-market-unlisted"]');
    render(atAddress());
    expect(ticketMarket()).toBe('ETH-PERP');
    expect(notice()).toBeNull();
    typeInto(box('perps-ticket-size'), '0.2');
    expect(box('perps-ticket-size').value).toBe('0.2');

    mockState.markets = mockState.markets.filter((m) => m.symbol !== 'ETH-PERP');
    act(() => root!.render(atAddress()));
    expect(notice()?.textContent).toContain('ETH-PERP isn’t listed now. Showing BTC-PERP.');
    expect(ticketMarket()).toBe('BTC-PERP');
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
    expect(box('perps-ticket-size').value).toBe('');
    expect(host.querySelector('[data-testid="venue-market-unlisted-position"]')?.textContent).toBe('Your ETH-PERP position');
    // The router draws the address the desk put right: the notice stays until a market is picked.
    act(() => root!.render(atAddress()));
    expect(notice()?.textContent).toContain('ETH-PERP isn’t listed now.');
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="SOL-PERP "]')!.click());
    expect(ticketMarket()).toBe('SOL-PERP');
    expect(notice()).toBeNull();
  });

  it('an old link to a market that is not listed says so and puts the address right (#12925)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=DOGE-PERP');
    render(<PerpsScreen path={location.pathname} search={location.search} params={{}} />);
    expect(host.querySelector('[data-testid="venue-market-unlisted"]')?.textContent).toContain(
      'DOGE-PERP isn’t listed now. Showing BTC-PERP.',
    );
    expect(host.querySelector('[data-testid="venue-market-unlisted-position"]')).toBeNull();
    expect(location.pathname + location.search).toBe('/trade/perps?symbol=BTC-PERP');
  });

  // Past its age limit the markets read has no data; the desk stays, its live figures go and the failure shows.
  it('a markets read gone stale keeps the desk and what is typed, with the mark price gone and the silence named (#12925)', () => {
    mockState.markets = mockState.markets.map((m) => ({ ...m, mark: { known: true, value: '61234.5' } }));
    render(today());
    const size = () =>
      host.querySelector<HTMLInputElement>('[data-testid="venue-ticket"] input[name="size"], [data-testid="venue-ticket"] input')!;
    typeInto(size(), '0.3');
    expect(host.textContent).toContain('61,234.5');
    mockState.marketsStale = true;
    act(() => root!.render(today()));
    expect(host.querySelector('[data-testid="venue-ticket"]')).not.toBeNull();
    expect(size().value).toBe('0.3');
    expect(host.textContent).not.toContain('61,234.5');
    expect(host.querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('hasn’t answered for a while');
  });

  it('while the markets are read, the perp desk shows its own skeleton, never the old futures page (#12914)', () => {
    mockState.marketsPending = true;
    render(perps());
    expect(host.querySelector('[data-testid="venue-markets-reading"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-gated-list"]')).toBeNull();
    expect(host.textContent).not.toContain('Futures on venue');
  });

  it('a markets read that failed shows the venue’s problem and the gated list with each reason, never the old page’s header', () => {
    mockState.marketsStale = true;
    render(perps());
    expect(host.querySelector('[data-testid="venue-read-problem"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="venue-gated-list"] [data-testid="venue-gate"]')).toHaveLength(3);
    expect(host.querySelector('[data-testid="venue-markets-reading"]')).toBeNull();
    expect(host.textContent).not.toContain('Futures on venue');
  });

  it('the book’s "As of" carries its date when it is not today’s (#12925)', () => {
    mockState.bookAsOf = '2026-11-24T04:35:24Z';
    render(perps());
    expect(host.querySelector('[data-testid="perps-book-as-of"]')?.textContent).toMatch(/24 Nov 2026/);
  });

  it('is hidden from the beta build and from every menu', () => {
    expect(findRoom('/trade/perps')?.screen).toBe('trade/perps');
    expect(betaHides('/trade/perps', betaRoomList(betaScreens.rooms, rooms))).toBe(true);
    const links = (['simple', 'pro'] as const).flatMap((mode) =>
      [true, false].flatMap((signedIn) => tabSpecs(mode, signedIn).flatMap((tab) => [tab.href, ...tab.items.map((item) => item.href)])),
    );
    expect(links.filter((href) => href.startsWith('/trade/perps'))).toEqual([]);
  });
});

describe('/trade/futures with the venue on (intafaced issue 11379)', () => {
  const futures = () => <FuturesScreen path="/trade/futures" search={location.search} params={{}} />;
  afterEach(() => history.replaceState(null, '', '/'));

  it('opens this desk, on the address’s market', () => {
    history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    render(futures());
    expect(host.querySelector('[data-screen="perps"] [data-testid="perps-bar"]')).not.toBeNull();
    expect(found(host, { kind: 'text', name: 'ETH-PERP' })).toBe(true);
    expect(document.querySelector('[data-testid="perps-alerts"], [data-testid="perps-settings"]')).toBeNull();
  });

  it('reads the venue’s status once for the whole page', () => {
    mockState.statusReaders = 0;
    render(futures());
    expect(host.querySelector('[data-testid="perps-bar"]')).not.toBeNull();
    expect(mockState.statusReaders).toBe(1);
  });

  it.each([
    ['alerts', 'perps-alerts'],
    ['settings', 'perps-settings'],
  ])('the %s link from elsewhere in the app opens the desk with that part open', (part, id) => {
    history.replaceState(null, '', `/trade/futures?open=${part}`);
    render(futures());
    expect(document.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
  });
});

// ---- The layouts: presets as tabs, the person's own layouts kept on the device, and panel link groups --------

const tabs = () => [...host.querySelectorAll<HTMLElement>('[data-testid="perps-layouts"] .tab-main')].map((b) => b.textContent);
const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;
const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;
const press = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  act(() => (el as HTMLElement).click());
};
const key = (init: KeyboardEventInit) => act(() => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
/** Opens a menu by its trigger and picks the item with this test id. */
function pick(trigger: Element | null | undefined, item: string) {
  press(trigger);
  press(document.querySelector(`[data-testid="${item}"]`));
}
function typeInto(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const kept = () => JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null') as { layouts: { id: string; name: string }[]; active: string };

describe("/trade/perps's layouts", () => {
  it('shows the presets as layout tabs, each drawing its own panels; Alt with the arrows or a number switches', () => {
    render(perps());
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options']);
    expect(shownTab()).toBe('Trade');
    const panels = () =>
      [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
    expect(panels()).toEqual(['perps-account', 'perps-markets', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket']);
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    expect(panels()).toEqual(['perps-chart', 'perps-blotter', 'perps-ticket']);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Two charts');
    expect(panels()).toEqual(['perps-chart', 'perps-chart-2', 'perps-blotter', 'perps-ticket']);
    // The second chart is in its own group, on another market; the first is on the desk's.
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(panelMarket('perps-chart-2')).toBe('ETH-PERP');
    expect(host.querySelector('[data-testid="perps-chart-2"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 2, on ETH-PERP');
    // Each chart has its own alert control, for the market it shows.
    const alertOf = (testId: string) => {
      const menu = host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"] button[aria-label="Panel menu"]`)!;
      act(() => menu.click());
      const words = host.querySelector(`[data-testid="${testId}"] [data-testid="${testId}-alert"]`)?.textContent;
      act(() => menu.click());
      return words;
    };
    expect(alertOf('perps-chart')).toBe('Add a price alert on BTC-PERP');
    expect(alertOf('perps-chart-2')).toBe('Add a price alert on ETH-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 1, on BTC-PERP');
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Scanner');
    expect(panels()).toEqual(['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket']);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('P&L');
    expect(panels()).toEqual(['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket']);
    // The account's panels follow no market: nothing to search or link in them.
    for (const id of ['perps-pnl', 'perps-closed-trades'])
      expect(host.querySelectorAll(`[data-testid="${id}"] :is(.color-chip, .pd-panel-search)`), id).toHaveLength(0);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Options');
    expect(panels()).toEqual([
      'perps-account',
      'perps-markets',
      'perps-chart',
      'perps-option-chain',
      'perps-orders',
      'perps-blotter',
      'perps-ticket',
    ]);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Trade');
    key({ key: '¡', code: 'Digit3', altKey: true });
    expect(shownTab()).toBe('Two charts');
    key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    expect(shownTab()).toBe('Chart focus');
    // Not while typing in a field.
    const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, bubbles: true })));
    expect(shownTab()).toBe('Chart focus');
  });

  it('keeps the same perpetual ticket in view on the Options layout: the option ticket opens over the desk', () => {
    render(perps());
    const perpTicket = () => host.querySelector('[data-testid="venue-ticket"]');
    const kept = perpTicket();
    expect(kept).not.toBeNull();
    press(host.querySelector('[data-testid="perps-layout-options"] .tab-main'));
    expect(perpTicket()).toBe(kept);
    expect(kept!.closest('[hidden]')).toBeNull();
    press(host.querySelector('[data-testid="perps-layout-trade"] .tab-main'));
    expect(perpTicket()).toBe(kept);
  });

  it('Escape closes the new-layout popover wherever focus is: on + after a click, or nowhere after Alt+N (#12293)', () => {
    render(perps());
    const add = host.querySelector<HTMLButtonElement>('[data-testid="perps-layout-add"]')!;
    // Opened by a click, focus stays on +: Escape there closes it and + keeps focus.
    act(() => add.focus());
    press(add);
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(add);
    // Opened by Alt+N with focus on the page: Escape closes it.
    act(() => add.blur());
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    // Focus inside the popover: Escape closes it and puts focus back on +.
    press(add);
    const scratch = host.querySelector<HTMLButtonElement>('[data-testid="perps-preset-scratch"]')!;
    act(() => scratch.focus());
    act(() => scratch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it('+ opens the new-layout popover: from scratch or one of the presets; a layout is renamed and deleted; all of it kept on the device', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    const popover = host.querySelector('[data-testid="perps-presets"]')!;
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(popover.closest('[data-palette="lime-a"]')).not.toBeNull();
    expect([...popover.querySelectorAll('.lo-preset-title')].map((el) => el.textContent)).toEqual([
      'Start from scratch',
      'Trade',
      'Chart focus',
      'Two charts',
      'Scanner',
      'P&L',
      'Options',
    ]);
    // Each card draws its layout's own panels from its grid.
    expect(popover.querySelectorAll('[data-testid="perps-preset-two-charts"] .pd-preset-art > span[data-type="chart"]')).toHaveLength(2);
    press(popover.querySelector('[data-testid="perps-preset-two-charts"]'));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    expect(host.querySelector('[data-testid="perps-chart-2"]')).not.toBeNull();
    // Alt+N opens it too; from scratch: only the positions and orders.
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    press(host.querySelector('[data-testid="perps-preset-scratch"]'));
    expect(shownTab()).toBe('New layout');
    expect([...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'))).toEqual([
      'perps-blotter',
    ]);
    // Rename: another layout's name is refused and nothing changes; a free one is taken.
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-rename-layout-8');
    const dialog = host.querySelector<HTMLElement>('[data-testid="perps-rename"]')!;
    expect(dialog.closest('[data-palette="lime-a"]')).not.toBeNull();
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    typeInto(input, 'two CHARTS');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(dialog.textContent).toContain('Another layout has this name.');
    expect(tabs()).toContain('New layout');
    typeInto(input, '  Scalp ');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(host.querySelector('[data-testid="perps-rename"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2', 'Scalp']);
    // Delete, after saying so: the layout goes and the one before it is shown.
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-delete-layout-8');
    expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain('Delete Scalp?');
    press(host.querySelector('[data-testid="perps-delete-confirm"]'));
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    // Kept on the device: a reload opens the same layouts on the same one.
    expect(kept().layouts.map((one) => one.name)).toEqual([
      'Trade',
      'Chart focus',
      'Two charts',
      'Scanner',
      'P&L',
      'Options',
      'Two charts 2',
    ]);
    expect(kept().active).toBe('layout-7');
    act(() => root!.unmount());
    root = null;
    render(perps());
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
  });

  it('a border moves a grid step and is kept; a double click puts it back where the preset has it', () => {
    render(perps());
    const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    const ticketBorder = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => ticketBorder.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame().style.gridTemplateColumns).toMatch(/^17fr .* 7fr$/);
    act(() => root!.unmount());
    root = null;
    render(perps());
    expect(frame().style.gridTemplateColumns).toMatch(/^17fr .* 7fr$/);
    act(() => host.querySelector('[aria-label="Resize the order column"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
  });

  it("a symbol change reaches only its link group; one that reaches the order's group moves the ticket, which drops what it prepared and prepares again", () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    key({ key: '¡', code: 'Digit3', altKey: true });
    const ticketNode = () => host.querySelector('[data-testid="perps-ticket"] [data-testid="venue-ticket"]');
    const before = ticketNode();
    expect(before).not.toBeNull();
    // The second chart, in group 2: SOL there changes nothing else.
    const second = host.querySelector<HTMLInputElement>('[data-testid="perps-chart-2"] .pd-panel-search input')!;
    act(() => second.dispatchEvent(new FocusEvent('focus')));
    typeInto(second, 'sol');
    act(() => second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart-2')).toBe('SOL-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(panelMarket('perps-ticket')).toBe('BTC-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('BTC-PERP');
    expect(ticketNode()).toBe(before);
    // The ticket's panels join group 2: the order follows SOL; the ticket is drawn afresh and reads SOL's best prices.
    mockState.reads = [];
    pick(host.querySelector('[data-testid="perps-ticket"] button[aria-label="Panel menu"]'), 'perps-ticket-link-blue');
    expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
    expect(panelMarket('perps-blotter')).toBe('SOL-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('SOL-PERP');
    expect(ticketNode()).not.toBe(before);
    expect(ticketNode()).not.toBeNull();
    expect(mockState.reads).toContain('best:SOL-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 2, on SOL-PERP');
    // A chart in group 1, now alone, changes only itself.
    const first = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => first.dispatchEvent(new FocusEvent('focus')));
    typeInto(first, 'eth');
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart')).toBe('ETH-PERP');
    expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
  });

  it('a market picked in the scanner moves its whole link group: the chart, the ticket and the address (#12705)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-scanner"] .tab-main'));
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual(['BTC-PERP', 'BTC-PERP']);
    press([...host.querySelectorAll('[data-testid="perps-scan"] button')].find((b) => b.textContent === 'Top gainers'));
    press(host.querySelector('[data-testid="perps-scan"] button[aria-label^="ETH-PERP"]'));
    expect([panelMarket('perps-asset'), panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual([
      'ETH-PERP',
      'ETH-PERP',
      'ETH-PERP',
    ]);
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
  });

  it('a layout reopens on the market it was left on: chart, ticket and address, by tab, key and reload (#12326)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const chooseOnChart = (text: string) => {
      const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
      act(() => field.dispatchEvent(new FocusEvent('focus')));
      typeInto(field, text);
      act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    };
    const symbol = () => new URLSearchParams(location.search).get('symbol');
    render(atAddress());
    // Trade 2 from the Trade template, on ETH-PERP.
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-trade"]'));
    expect(shownTab()).toBe('Trade 2');
    chooseOnChart('eth');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    // Trade, on SOL-PERP.
    press(host.querySelector('[data-testid="perps-layout-trade"] .tab-main'));
    chooseOnChart('sol');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    // Back to Trade 2: its ETH-PERP comes back on the chart, the ticket and the address.
    press(host.querySelector('[data-testid="perps-layout-layout-7"] .tab-main'));
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    // A market chosen in Markets is kept on the layout too: Trade 2 on BTC-PERP, then away and back by key.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!.click());
    expect(symbol()).toBe('BTC-PERP');
    key({ key: '¡', code: 'Digit1', altKey: true });
    expect(shownTab()).toBe('Trade');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    key({ key: '¡', code: 'Digit7', altKey: true });
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
    // A reload on Trade 2 opens it on its own market.
    act(() => root!.unmount());
    root = null;
    render(atAddress());
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
  }, 16_000);

  it('opened with no symbol in the address, the desk is on the market its layout was left on; a symbol in the link wins', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    render(atAddress());
    const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => field.dispatchEvent(new FocusEvent('focus')));
    typeInto(field, 'sol');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    for (const [address, market] of [
      ['/trade/perps', 'SOL-PERP'],
      ['/trade/perps?symbol=ETH-PERP', 'ETH-PERP'],
    ] as const) {
      act(() => root!.unmount());
      history.replaceState(null, '', address);
      render(atAddress());
      expect([panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual([market, market]);
    }
  });
});

describe("/trade/perps's panel gallery", () => {
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
  const TRADE = ['perps-account', 'perps-markets', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket'];
  const card = (type: string) => host.querySelector<HTMLButtonElement>(`[data-testid="perps-gallery-${type}"]`)!;
  const remove = (testId: string) =>
    pick(host.querySelector(`[data-testid="${testId}"] button[aria-label="Panel menu"]`), `${testId}-remove`);
  const openGallery = () => press(host.querySelector('[data-testid="perps-panel-add"]'));

  it('a removed panel comes back from the gallery, and the ticket keeps what it holds throughout; kept on the device', () => {
    render(perps());
    const ticket = host.querySelector('[data-testid="venue-ticket"]');
    const size = ticket!.querySelector<HTMLInputElement>('input')!;
    typeInto(size, '0.25');
    remove('perps-markets');
    expect(panels()).toEqual(['perps-account', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket']);
    openGallery();
    expect(card('order-entry').disabled).toBe(true);
    expect(card('order-entry').textContent).toContain('On the desk');
    press(card('watchlist'));
    expect(panels()).toEqual(TRADE);
    // A card adds its panel and closes the gallery.
    expect(host.querySelector('[data-testid="perps-gallery"]')).toBeNull();
    for (const type of ['depth', 'tape']) {
      openGallery();
      press(card(type));
    }
    openGallery();
    expect(card('watchlist').disabled).toBe(true);
    for (const id of ['perps-depth', 'perps-tape']) expect(panels()).toContain(id);
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBe(ticket);
    expect(size.value).toBe('0.25');
    // Escape inside the gallery closes it and puts focus back on its key.
    const gallery = host.querySelector<HTMLElement>('[data-testid="perps-gallery"]')!;
    act(() => gallery.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-gallery"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="perps-panel-add"]'));
    const shown = panels();
    act(() => root!.unmount());
    root = null;
    render(perps());
    expect(panels()).toEqual(shown);
  });

  it('with the order panel removed the open order is still listed, and Long on the book opens the ticket over the desk', () => {
    render(perps());
    remove('perps-ticket');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    tabTo('Open orders');
    expect(host.querySelector('[data-testid="venue-blotter"]')?.textContent).toContain('55,000');
    press(host.querySelector('[data-testid="perps-book-long"]'));
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    expect(host.querySelector('[data-testid="perps-floating-ticket"] [data-testid="venue-ticket"]')).not.toBeNull();
    // It opens filled with the ladder's size.
    const values = [...host.querySelectorAll<HTMLInputElement>('[data-testid="venue-ticket"] input')].map((el) => el.value);
    expect(values).toContain('0.01');
  });

  it('with no positions panel the orders panel lists the resting order (#12820)', () => {
    render(perps());
    remove('perps-blotter');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-blotter'));
    const open = host.querySelector('[data-testid="perps-orders"] [data-testid="venue-blotter-orders"]');
    expect(open?.textContent).toContain('BTC-PERP');
    expect(open?.textContent).toContain('55,000');
  });

  it('a press outside closes the new-layout chooser and the gallery', () => {
    render(perps());
    for (const [opener, box] of [
      ['perps-layout-add', 'perps-presets'],
      ['perps-panel-add', 'perps-gallery'],
    ]) {
      press(host.querySelector(`[data-testid="${opener}"]`));
      const shown = () => host.querySelector(`[data-testid="${box}"]`);
      act(() => shown()!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })));
      expect(shown(), box).not.toBeNull();
      act(() =>
        host.querySelector('[data-testid="perps-chart"]')!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })),
      );
      expect(shown(), box).toBeNull();
    }
  });

  it('on a computer, with no Order panel, an order opens the ticket over the desk; it keeps what is typed when closed (#12731)', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    try {
      render(perps());
      remove('perps-ticket');
      const float = () => host.querySelector<HTMLElement>('[data-testid="perps-floating-ticket"]');
      press(host.querySelector('[data-testid="perps-book-long"]'));
      expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
      const size = [...float()!.querySelectorAll<HTMLInputElement>('[data-testid="venue-ticket"] input')].find(
        (el) => el.value === '0.01',
      )!;
      typeInto(size, '0.25');
      act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
      expect(float()).toBeNull();
      key({ key: 'b', code: 'KeyB' });
      expect(float()!.contains(size)).toBe(true);
      expect(size.value).toBe('0.25');
      // The trading keys still work beside it.
      key({ key: 's', code: 'KeyS' });
      expect(float()!.querySelector('[data-lit-part="sides"] button[aria-pressed="true"]')?.textContent).toBe('Short');
      act(() => void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      expect(float()).toBeNull();
    } finally {
      width.mockRestore();
    }
  });

  it('the floating ticket’s close key gives focus back to the key that opened it (#12914)', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    try {
      render(perps());
      remove('perps-ticket');
      const long = host.querySelector<HTMLButtonElement>('[data-testid="perps-book-long"]')!;
      long.focus();
      press(long);
      const float = host.querySelector<HTMLElement>('[data-testid="perps-floating-ticket"]')!;
      const close = float.querySelector<HTMLButtonElement>('button[aria-label="Close order ticket"]')!;
      close.focus();
      press(close);
      expect(host.querySelector('[data-testid="perps-floating-ticket"]')).toBeNull();
      expect(document.activeElement).toBe(long);
    } finally {
      width.mockRestore();
    }
  });

  it('Start from scratch opens only the positions and orders, and the gallery to add the rest', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-scratch"]'));
    expect(host.querySelector('[data-testid="perps-gallery"]')).not.toBeNull();
    expect(panels()).toEqual(['perps-blotter']);
    press(card('chart'));
    expect(panels()).toContain('perps-chart');
  });

  it('a panel moves from its menu, trading places with the one beside it', () => {
    render(perps());
    pick(host.querySelector('[data-testid="perps-blotter"] button[aria-label="Panel menu"]'), 'perps-blotter-move-top');
    expect(panels()).toEqual(['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-orders', 'perps-ticket']);
  });
});

describe('/trade/perps, its settings on the desk', () => {
  const cell = (name: string) =>
    host.querySelector(`[data-testid="venue-blotter"] [data-symbol="BTC-PERP"] [data-cell="${name}"]`)?.textContent;
  // The desk chooses from its Order type list; today's desk keeps a button per type.
  const limit = () => {
    const types = host.querySelector('[data-testid="venue-ticket"] [data-testid="venue-order-types"]')!;
    const list = types.querySelector<HTMLButtonElement>('[role="combobox"]');
    if (!list) return act(() => [...types.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Limit')!.click());
    act(() => list.click());
    act(() => [...types.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Limit')!.click());
  };

  it('privacy mode masks the positions’ profit or loss and margin on this desk, and nothing on today’s futures desk', () => {
    render(perps());
    expect(cell('unrealised')).not.toBe(HIDDEN_MASK);
    expect(cell('margin')).not.toBe(HIDDEN_MASK);
    act(() => savePreferences({ hideBalances: true }));
    expect(cell('unrealised')).toBe(HIDDEN_MASK);
    expect(cell('margin')).toBe(HIDDEN_MASK);
    // With the mark public, the size and the entry would give the profit or loss back, and liquidation the entry.
    expect(cell('size')).toBe(HIDDEN_MASK);
    expect(cell('entry')).toBe(HIDDEN_MASK);
    expect(cell('liquidation')).toBe(HIDDEN_MASK);
    expect(cell('mark')).toBe('60000');
    act(() => root!.unmount());
    render(today());
    expect(cell('unrealised')).not.toBe(HIDDEN_MASK);
  });

  // The Order column's venue balances and the ladder's account day P&L are balances and profit or loss too.
  it('privacy mode masks the venue balances and the account’s day and open P&L on this desk, and nothing on today’s desk', async () => {
    // The venue's own answer: J-derivatives-03's account holds 50 spot USDC before its first order.
    mockState.balances = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 2 })).balances;
    render(perps());
    const balance = (name: string) =>
      host.querySelector(`[data-testid="venue-balances"] [data-asset="USDC"] [data-cell="${name}"]`)?.textContent;
    const day = () => host.querySelector('[data-testid="perps-book-day-pnl"]')?.textContent;
    const open = () => host.querySelector('[data-testid="perps-book-open-pnl"]')?.textContent;
    expect(balance('free')).toBe('50');
    expect(balance('total')).toBe('50');
    expect(day()).toBe('+12.50 USDC');
    expect(open()).toBe('+500.00 USDC');
    act(() => savePreferences({ hideBalances: true }));
    expect(balance('free')).toBe(HIDDEN_MASK);
    expect(balance('used')).toBe(HIDDEN_MASK);
    expect(balance('total')).toBe(HIDDEN_MASK);
    expect(day()).toBe(HIDDEN_MASK);
    expect(open()).toBe(HIDDEN_MASK);
    // Not a balance: the asset stays named.
    expect(host.querySelector('[data-testid="venue-balances"] [data-asset="USDC"]')?.textContent).toContain('USDC');
    act(() => root!.unmount());
    render(today());
    expect(host.querySelector('[data-testid="venue-balances"] [data-asset="USDC"] [data-cell="free"]')?.textContent).toBe('50');
  });

  it('a limit order takes the account’s perpetual time in force when the market offers it, and says so; today’s desk is unchanged', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'IOC' } } };
    render(perps());
    limit();
    const tif = host.querySelector('[data-testid="venue-ticket-tif"]');
    expect(tif?.getAttribute('data-value')).toBe('IOC');
    expect(tif?.querySelector('select')?.value).toBe('IOC');
    act(() => root!.unmount());
    // Post only is not offered on this market (GTC, IOC): the market's own first stands.
    deskState.value = { orders: { perpetual: { timeInForce: 'ALO' } } };
    render(perps());
    limit();
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')?.getAttribute('data-value')).toBe('GTC');
    act(() => root!.unmount());
    render(today());
    limit();
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')).toBeNull();
  });

  // The ticket's time-in-force row is a choice for this order, of only what the venue offers; the default stays.
  it('a limit order’s time in force is chosen in the ticket, from only what the market offers, without changing the default', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'GTC' } } };
    render(perps());
    limit();
    const row = () => host.querySelector('[data-testid="venue-ticket-tif"]');
    const box = () => row()!.querySelector('select')!;
    expect(box().getAttribute('aria-label')).toBe('Time in force');
    expect([...box().options].map((o) => [o.value, o.textContent])).toEqual([
      ['GTC', 'Good til cancelled'],
      ['IOC', 'Immediate or cancel'],
    ]);
    act(() => {
      box().value = 'IOC';
      box().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(row()?.getAttribute('data-value')).toBe('IOC');
    expect(box().value).toBe('IOC');
    expect(row()?.textContent).toContain('For this order only. Your default is set in the desk’s settings, under Orders.');
    // The account default is not touched: the choice is this order's alone.
    expect(deskState.changes).toEqual([]);
  });

  it('accessible colours mark the desk root, where the loss colour is re-valued', () => {
    render(perps());
    expect(host.querySelector('.pd')?.getAttribute('data-accessible-colours')).toBeNull();
    act(() => savePreferences({ accessibleColours: true }));
    expect(host.querySelector('.pd')?.getAttribute('data-accessible-colours')).toBe('on');
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/desk-settings.css'), 'utf8');
    expect(css).toMatch(/\.pd\[data-accessible-colours='on'\] \{[^}]*--lit-down: var\(--lit-link-2\);/);
  });
});

// ---- The tabs under the chart in the redesign's tables

const blotter = () => host.querySelector<HTMLElement>('[data-testid="perps-blotter"] [data-testid="venue-blotter"]')!;
const tabTo = (name: string) =>
  act(() => [...blotter().querySelectorAll<HTMLButtonElement>('.lit-segmented > button')].find((b) => b.textContent === name)!.click());
const rowOrder = (scope: Element) => [...scope.querySelectorAll('tbody tr[data-symbol]')].map((r) => r.getAttribute('data-symbol'));
const ETH_SHORT: VenuePosition = {
  symbol: 'ETH-PERP',
  side: 'short',
  size: '2',
  entryPrice: '3000',
  markPrice: '3010',
  unrealisedPnl: '-20',
  marginMode: 'isolated',
  margin: '600',
  leverageBps: 100000,
  liquidationPrice: { known: false },
  maintenanceMargin: { known: false },
};

const candle = (hour: number, open: string, close: string) => ({
  openAt: `2026-12-01T0${hour}:00:00.000Z`,
  openPrice: open,
  highPrice: close,
  lowPrice: open,
  closePrice: close,
  baseVolume: '3',
});

describe('/trade/perps, the chart', () => {
  // J-charts-desk-15 #3 "The order shows as a line with its size": a resting limit order with no position held.
  it('draws a resting limit order as a line at its price with its size, with no position held (#12223)', () => {
    mockState.positions = [];
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    mockState.orders = [
      mockState.orders[0]!,
      // Another market's order, and a filled one, draw nothing here.
      { ...mockState.orders[0]!, symbol: 'ETH-PERP', venueOrderId: '8', venueClientOrderId: '0xdef', price: '3000' } as VenueOrder,
      {
        ...mockState.orders[0]!,
        venueOrderId: '9',
        venueClientOrderId: '0x123',
        price: '54000',
        remaining: '0',
        status: 'filled',
      } as VenueOrder,
    ];
    render(perps());
    const lines = mockState.chartLines.at(-1);
    expect(lines).toEqual([{ price: '55000', side: 'buy', title: 'Buy 0.1' }]);
  });

  it("privacy mode leaves the account's lines off the chart, keeping the market's own high and low; all return when shown (#12734)", () => {
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    deskState.value = { chart: { highLow: true } };
    const prices = () => mockState.chartLines.at(-1)!.map((line) => line.price);
    render(perps());
    const shown = prices();
    expect(shown).toEqual(expect.arrayContaining(['59000', '54000', '55000', '60030', '58000']));
    act(() => savePreferences({ hideBalances: true }));
    expect(prices()).toEqual(['60030', '58000']);
    act(() => savePreferences({ hideBalances: false }));
    expect(prices()).toEqual(shown);
  });

  it("draws the account's chart look: no limit line with limit orders off, a trigger order by its kind, and the high and low", () => {
    mockState.positions = [];
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    const stop: VenueOrder = {
      ...mockState.orders[0]!,
      venueOrderId: '10',
      venueClientOrderId: '0x456',
      type: 'market',
      price: '0',
      trigger: { price: '61000', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
    };
    mockState.orders = [mockState.orders[0]!, stop];
    deskState.value = { chart: { orderKinds: { limit: false }, highLow: true } };
    render(perps());
    const lines = mockState.chartLines.at(-1)!;
    expect(lines.map((line) => [line.price, line.title])).toEqual([
      ['61000', 'Stop market buy 0.1'],
      ['60030', 'High'],
      ['58000', 'Low'],
    ]);
    expect(lines.find((line) => line.price === '55000')).toBeUndefined();
    deskState.value = {};
  });
});

describe('/trade/perps, the positions, orders and history tabs under the chart', () => {
  it('privacy mode leaves no size, entry or order price readable in any list, in its text or its markup; all return when shown (#12734)', () => {
    mockState.positions = [
      { ...mockState.positions[0]!, size: '0.5137', entryPrice: '59123', liquidationPrice: { known: true, value: '54321' } },
    ];
    const order = { ...mockState.orders[0]!, price: '55321', amount: '0.1379', filled: '0.0246', remaining: '0.1133', locked: '761.5' };
    const stop: VenueOrder = {
      ...order,
      venueOrderId: '10',
      venueClientOrderId: '0x456',
      trigger: { price: '61234', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
    };
    mockState.orders = [order, stop];
    mockState.recent = [{ order: { ...order, averagePrice: '55298' }, placedAt: '2026-11-24T10:00:00Z' }];
    mockState.fills = [
      {
        fillId: 'f-1',
        venueClientOrderId: '0xabc',
        symbol: 'BTC-PERP',
        side: 'buy',
        price: '55298',
        amount: '0.0246',
        role: 'taker',
        venueFee: '0.4081',
        builderFee: '0.1362',
        feeAsset: 'USDC',
        realisedPnl: '17.31',
        filledAt: '2026-11-24T10:00:00Z',
      },
    ];
    const lists = {
      Positions: ['0.5137', '59123', '54321'],
      'Open orders': ['55321', '0.1379', '0.0246', '761.5', '61234'],
      History: ['55321', '55298', '0.1379', '0.0246', '0.4081', '0.1362', '17.31'],
    };
    const readable = (tab: string, figures: readonly string[]) => {
      tabTo(tab);
      const markup = blotter().innerHTML.replace(/(\d),(?=\d{3})/g, '$1');
      return figures.filter((figure) => markup.includes(figure));
    };
    render(perps());
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual(figures);
    act(() => savePreferences({ hideBalances: true }));
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual([]);
    act(() => savePreferences({ hideBalances: false }));
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual(figures);
  });

  it('sorts the positions by a header, money compared as decimals, with the arrow on the sorted header', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const head = () => [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Unrealised'))!;
    expect(head().getAttribute('aria-sort')).toBe('none');
    // A figure sorts largest first, then flips: -20 below 500, never compared as text ("-20" < "500" either way, so the
    // size column, "0.5" against "2", is checked too).
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('descending');
    expect(head().querySelector('.lt-arrow-down')).not.toBeNull();
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('ascending');
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    const size = [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Size'))!;
    act(() => size.querySelector('button')!.click());
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    // The row's actions stay on the row it belongs to.
    expect(positions.querySelector('tr[data-symbol="ETH-PERP"] [aria-label*="ETH-PERP"]')).not.toBeNull();
  });

  it('draws each side in the market’s up or down colour, with its word', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const side = (symbol: string) => blotter().querySelector(`tr[data-symbol="${symbol}"] td[data-side]`)!;
    expect(side('BTC-PERP').getAttribute('data-side')).toBe('long');
    expect(side('ETH-PERP').getAttribute('data-side')).toBe('short');
    expect(side('BTC-PERP').textContent).not.toBe('');
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(/td\[data-side='long'\],\s*\.pd-blotter td\[data-side='buy'\] \{\s*color: var\(--lit-up-text\);/);
    expect(css).toMatch(/td\[data-side='short'\],\s*\.pd-blotter td\[data-side='sell'\] \{\s*color: var\(--lit-down-text\);/);
  });

  it('sorts the orders and shows a cancelled order as an outlined chip', () => {
    mockState.orders = [
      ...mockState.orders,
      { ...mockState.orders[0]!, venueOrderId: '8', venueClientOrderId: '0xdef', price: '9000.5', status: 'canceled' } as VenueOrder,
    ];
    render(perps());
    tabTo('Open orders');
    const orders = blotter().querySelector('[data-testid="venue-open-orders"]')!;
    const ids = () => [...orders.querySelectorAll('tbody tr[data-client-order-id]')].map((r) => r.getAttribute('data-client-order-id'));
    expect(ids()).toEqual(['0xabc', '0xdef']);
    const price = [...orders.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Price'))!;
    act(() => price.querySelector('button')!.click());
    act(() => price.querySelector('button')!.click());
    // Ascending: 9000.5 before 55000 (as decimals; as text "55000" would come first).
    expect(ids()).toEqual(['0xdef', '0xabc']);
    const chip = orders.querySelector('tr[data-client-order-id="0xdef"] td[data-cell="status"][data-status="canceled"] > bdi');
    expect(chip?.textContent).not.toBe('');
    expect(orders.querySelector('tr[data-client-order-id="0xabc"] td[data-status="open"]')).not.toBeNull();
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(
      /\.pd-blotter td\[data-status='canceled'\] > bdi \{[^}]*border-radius: 0\.7143rem;[^}]*color: var\(--lit-down-text\);/,
    );
  });

  it('lists a cancelled limit order in History’s recent orders, as a Cancelled chip (#12197)', () => {
    const cancelled = {
      ...mockState.orders[0]!,
      symbol: 'ETH-PERP',
      venueOrderId: '9',
      venueClientOrderId: '0xc0ffee',
      type: 'limit',
      status: 'canceled',
    } as VenueOrder;
    mockState.orders = [];
    mockState.recent = [{ order: cancelled, placedAt: '2026-11-24T10:00:00Z' }];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    expect(recent).not.toBeNull();
    const row = recent.querySelector('tr[data-client-order-id="0xc0ffee"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('ETH-PERP');
    const chip = row.querySelector('td[data-cell="status"][data-status="canceled"] > bdi');
    expect(chip?.textContent).toBe('Cancelled');
    // History is a record: a finished order there has no Cancel key.
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Cancel again');
  });

  it('separates Avg fill price from Limit in History’s recent orders, never showing a market order’s slippage bound as its fill price (#12594)', () => {
    const base = {
      ...mockState.orders[0]!,
      symbol: 'XEXB-PERP',
      amount: '0.2',
    } as VenueOrder;
    mockState.orders = [];
    mockState.recent = [
      {
        order: {
          ...base,
          venueOrderId: '101',
          venueClientOrderId: '0x00000000000000000000000000000101',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: '100.1',
          status: 'filled',
        },
        placedAt: '2026-12-03T07:03:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '102',
          venueClientOrderId: '0x00000000000000000000000000000102',
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: '90',
          filled: '0.2',
          remaining: '0',
          averagePrice: '99.9',
          status: 'filled',
          reduceOnly: true,
        },
        placedAt: '2026-12-03T07:03:09Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '103',
          venueClientOrderId: '0x00000000000000000000000000000103',
          side: 'buy',
          type: 'limit',
          timeInForce: 'GTC',
          price: '100.5',
          filled: '0.2',
          remaining: '0',
          averagePrice: '100.1',
          status: 'filled',
        },
        placedAt: '2026-12-03T07:02:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '104',
          venueClientOrderId: '0x00000000000000000000000000000104',
          side: 'sell',
          type: 'limit',
          timeInForce: 'GTC',
          price: '86.4',
          filled: '0',
          remaining: '0',
          averagePrice: null,
          status: 'canceled',
        },
        placedAt: '2026-12-03T07:01:00Z',
      },
      {
        // A venue whose orderHistory leaves averagePrice null: exact fills for the whole filled size give the average.
        order: {
          ...base,
          venueOrderId: '105',
          venueClientOrderId: '0x00000000000000000000000000000105',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: null,
          status: 'filled',
        },
        placedAt: '2026-12-03T07:00:30Z',
      },
      {
        // When fills do not cover the whole filled size, Avg fill price stays — rather than guessing or falling back to the bound.
        order: {
          ...base,
          venueOrderId: '106',
          venueClientOrderId: '0x00000000000000000000000000000106',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: null,
          status: 'filled',
        },
        placedAt: '2026-12-03T07:00:00Z',
      },
    ];
    mockState.fills = [
      {
        fillId: 'f-105-a',
        venueClientOrderId: '0x00000000000000000000000000000105',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.1',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:30Z',
      },
      {
        fillId: 'f-105-b',
        venueClientOrderId: '0x00000000000000000000000000000105',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.3',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:31Z',
      },
      {
        fillId: 'f-106-partial',
        venueClientOrderId: '0x00000000000000000000000000000106',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.1',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:00Z',
      },
    ];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    expect(recent).not.toBeNull();
    const headers = [...recent.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers).toContain('Avg fill price');
    expect(headers).toContain('Limit');
    expect(headers).not.toContain('Price');

    const cellsOf = (id: string) => {
      const row = recent.querySelector(`tr[data-client-order-id="${id}"]`)!;
      expect(row, id).not.toBeNull();
      return {
        row,
        avg: row.querySelector('td[data-cell="avg-fill-price"]')?.textContent?.trim(),
        limit: row.querySelector('td[data-cell="limit"]')?.textContent?.trim(),
      };
    };

    const marketBuy = cellsOf('0x00000000000000000000000000000101');
    expect(marketBuy.avg).toBe('100.1');
    expect(marketBuy.limit).toBe('—');
    expect(marketBuy.row.textContent).not.toContain('100.6');

    const marketSell = cellsOf('0x00000000000000000000000000000102');
    expect(marketSell.avg).toBe('99.9');
    expect(marketSell.limit).toBe('—');
    expect(marketSell.row.textContent).not.toContain('90');

    const filledLimit = cellsOf('0x00000000000000000000000000000103');
    expect(filledLimit.avg).toBe('100.1');
    expect(filledLimit.limit).toBe('100.5');

    const cancelledLimit = cellsOf('0x00000000000000000000000000000104');
    expect(cancelledLimit.avg).toBe('—');
    expect(cancelledLimit.limit).toBe('86.4');

    const fromFills = cellsOf('0x00000000000000000000000000000105');
    expect(fromFills.avg).toBe('100.2');
    expect(fromFills.limit).toBe('—');

    const partialFills = cellsOf('0x00000000000000000000000000000106');
    expect(partialFills.avg).toBe('—');
    expect(partialFills.limit).toBe('—');
    expect(partialFills.row.textContent).not.toContain('100.6');
  });

  it('sorts History’s recent orders by Status and by decimal figures, with the arrow on the sorted header (#12598)', () => {
    const base = mockState.orders[0]!;
    mockState.orders = [];
    mockState.recent = [
      {
        order: {
          ...base,
          venueOrderId: '12',
          venueClientOrderId: '0xf222',
          type: 'market',
          price: '9000.5',
          filled: '0.1',
          averagePrice: '9000.5',
          status: 'filled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:02:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '11',
          venueClientOrderId: '0xc0ffee',
          type: 'limit',
          price: '55000',
          filled: '0',
          averagePrice: null,
          status: 'canceled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:01:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '10',
          venueClientOrderId: '0xf111',
          type: 'market',
          price: '60000',
          filled: '0.1',
          averagePrice: '60000',
          status: 'filled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:00:00Z',
      },
    ];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    const ids = () => [...recent.querySelectorAll('tbody tr[data-client-order-id]')].map((r) => r.getAttribute('data-client-order-id'));
    const head = (name: string) => [...recent.querySelectorAll('th')].find((th) => th.textContent?.startsWith(name))!;

    expect(ids()).toEqual(['0xf222', '0xc0ffee', '0xf111']);
    expect(head('Status').getAttribute('aria-sort')).toBe('none');
    const statusButton = head('Status').querySelector<HTMLButtonElement>('button.lt-sort');
    expect(statusButton).not.toBeNull();

    // Text sort starts ascending: Cancelled grouped before Filled.
    act(() => statusButton!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('ascending');
    expect(head('Status').querySelector('.lt-arrow-up')).not.toBeNull();
    expect(ids()).toEqual(['0xc0ffee', '0xf222', '0xf111']);

    // Second click flips to descending: Filled grouped before Cancelled.
    act(() => head('Status').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('descending');
    expect(head('Status').querySelector('.lt-arrow-down')).not.toBeNull();
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    // Avg fill price compares as a decimal, never text ("9000.5" below "60000"), with unknown (cancelled) last both ways.
    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('descending');
    expect(ids()).toEqual(['0xf111', '0xf222', '0xc0ffee']);
    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('ascending');
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    // Limit puts the limit order ahead of market orders (whose Limit is —).
    act(() => head('Limit').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Limit').getAttribute('aria-sort')).toBe('descending');
    expect(ids()[0]).toBe('0xc0ffee');
  });

  it('shows an empty tab as one icon, one sentence and one small key that takes the person to the ticket', () => {
    mockState.positions = [];
    mockState.orders = [];
    render(perps());
    const empties: Array<[string, string, string]> = [
      ['Positions', 'positions', 'No open position on the venue.'],
      ['Open orders', 'orders', 'No open orders on the venue.'],
      ['History', 'history', 'No fills on the venue.'],
    ];
    for (const [tab, kind, sentence] of empties) {
      tabTo(tab);
      const empty = blotter().querySelector(`[data-testid="perps-empty-${kind}"]`)!;
      expect(empty, kind).not.toBeNull();
      expect(empty.querySelectorAll('svg')).toHaveLength(1);
      expect(empty.querySelector('p')?.textContent).toBe(sentence);
      const key = empty.querySelectorAll('button');
      expect(key).toHaveLength(1);
      expect(key[0]!.textContent).toBe('Trade BTC');
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => key[0]!.click());
      expect(document.activeElement?.closest('[data-testid="perps-ticket"]'), kind).not.toBeNull();
    }
  });

  it('a failed, a slow and an empty positions read each say something different; a failed one never offers Flatten (#12914)', async () => {
    mockState.orders = [];
    const recorded = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 3 })).positions;
    expect(recorded.map((p) => p.symbol)).toEqual(['ETH-PERP']);
    const positionsPanel = () => blotter().querySelector('[data-testid="venue-positions"]')!;
    const flatten = () => host.querySelector('[data-testid="perps-totals"] [data-testid="venue-flatten"]');

    mockState.positions = recorded;
    mockState.positionsRead = 'failed';
    render(perps());
    tabTo('Positions');
    const failed = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST positions down');
    expect(failed).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"]')).toBeNull();
    expect(flatten()?.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
    expect(flatten()?.textContent).toContain('could not be read');
    expect(flatten()?.textContent).not.toContain('0 positions');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).toContain('Position not read');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).not.toContain('No position');

    mockState.positionsRead = 'loading';
    act(() => root!.render(perps()));
    const slow = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-positions-loading"]')?.textContent).toBe(
      'Reading your positions from TEST Venue…',
    );
    expect(slow).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')).toBeNull();

    mockState.positions = [];
    mockState.positionsRead = 'ok';
    act(() => root!.render(perps()));
    const empty = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"] p')?.textContent).toBe('No open position on the venue.');
    expect(new Set([failed, slow, empty]).size).toBe(3);

    // Failed with the last rows kept: the rows stay, with their time, under the failure.
    mockState.positions = recorded;
    mockState.positionsRead = 'failed-kept';
    act(() => root!.render(perps()));
    expect(positionsPanel().querySelector('tr[data-symbol="ETH-PERP"]')).not.toBeNull();
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST positions down');
    expect(positionsPanel().querySelector('[data-testid="venue-as-of"]')).not.toBeNull();
  });

  it('keeps the risk totals and the 0.65 s flatten hold on every layout', () => {
    render(perps());
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) {
      key({ key: '¡', code, altKey: true });
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-flatten"]'), code).toHaveLength(1);
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-risk-strip"]'), code).toHaveLength(1);
    }
  });

  it('leaves today’s /trade/futures desk as it is: no sort keys, no desk empty state', () => {
    mockState.positions = [];
    render(today());
    const today_ = host.querySelector('[data-testid="venue-blotter"]')!;
    expect(today_.classList.contains('pd-blotter')).toBe(false);
    expect(today_.querySelector('[data-testid^="perps-empty"]')).toBeNull();
    expect(today_.querySelector('[data-testid="venue-positions"] .lt-quiet')?.textContent).toBe('No open position on the venue.');
    act(() => root!.unmount());
    mockState.positions = [ETH_SHORT];
    root = createRoot(host);
    act(() => root!.render(today()));
    expect(host.querySelector('[data-testid="venue-positions"] .lt-sort')).toBeNull();
  });
});

// The parts of the redesign's order ticket (S13) that need markup, on this desk only.
describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
  const button = (name: string) =>
    [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => labelOf(b) === name || b.textContent === name);
  const box = (testId: string) => ticket().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
  const press = (name: string) => act(() => button(name)!.click());
  const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  const chooseType = (name: 'Limit' | 'Market') => {
    act(() => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    act(() => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
  };
  const type = (el: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const NEW_PARTS = ['perps-ticket-size', 'perps-ticket-price', 'perps-ticket-estimate', 'perps-ticket-clear'];
  const NEW_KEYS = ['Increase size', 'Decrease size', 'Increase price', 'Decrease price', 'Clear'];

  it('draws a stepper on Size and on the price, the bid and ask, the estimate and Clear; today’s futures ticket draws none', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    for (const id of NEW_PARTS) expect(ticket().querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    for (const name of NEW_KEYS) expect(button(name), name).toBeDefined();
    act(() => root!.unmount());
    render(today());
    for (const id of NEW_PARTS) expect(ticket().querySelector(`[data-testid="${id}"]`), id).toBeNull();
    for (const name of NEW_KEYS) expect(button(name), name).toBeUndefined();
    expect(ticket().textContent).not.toContain('Bid 59,999.9');
    expect(ticket().textContent).not.toContain('Estimated cost');
  });

  it('steps Size by the lot size and the price by the tick size, digit for digit', () => {
    render(perps());
    chooseType('Limit');
    press('Increase size');
    expect(box('perps-ticket-size').value).toBe('0.01');
    press('Increase size');
    press('Increase size');
    press('Decrease size');
    expect(box('perps-ticket-size').value).toBe('0.02');
    type(box('perps-ticket-price'), '60000.9');
    press('Increase price');
    expect(box('perps-ticket-price').value).toBe('60001.0');
    press('Decrease price');
    press('Decrease price');
    expect(box('perps-ticket-price').value).toBe('60000.8');
  });

  it('shows the best bid and ask under the price’s words, and says when the venue has not answered', () => {
    render(perps());
    chooseType('Limit');
    expect(box('perps-ticket-price').closest('.lt-field')!.querySelector('small')!.textContent).toBe(
      'Bid and ask: the venue has not answered',
    );
    act(() => root!.unmount());
    mockState.best = { bid: '59999.9', ask: null };
    render(perps());
    chooseType('Limit');
    expect(box('perps-ticket-price').closest('.lt-field')!.querySelector('small')!.textContent).toBe('Bid 59,999.9 · Ask none');
  });

  it('the estimate block: the cost is the margin plus the opening fee, with the margin available under it, masked in privacy mode', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.balances = [{ asset: 'USDC-PERP', free: '3000', locked: '0', total: '3000' }];
    render(perps());
    chooseType('Limit');
    const cost = () => ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    const available = () => ticket().querySelector('[data-testid="perps-ticket-available"]')!;
    expect(available().textContent).toBe('Margin available 3,000 USDC');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    // 0.1 at 60,000 is 6,000; at the position's 10x that is 600 of margin; a resting buy pays the maker 1 bp, 0.6.
    expect(cost().getAttribute('data-value')).toBe('600.6');
    expect(cost().textContent).toBe('600.60 USDC');
    const marginRow = () =>
      [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] .lt-kv-row, [data-testid="venue-ticket-summary"] div')].find(
        (row) => row.textContent?.startsWith('Margin at 10x'),
      );
    expect(marginRow()?.textContent).toBe('Margin at 10x600 USDC');
    act(() => savePreferences({ hideBalances: true }));
    expect(available().textContent).toBe(`Margin available ${HIDDEN_MASK}`);
    // Privacy mode masks the margin, and the cost made from it, are masked too; the order value is not a balance and stays.
    expect(marginRow()?.textContent).toBe(`Margin at 10x${HIDDEN_MASK}`);
    expect(cost().textContent).toBe(HIDDEN_MASK);
    expect(ticket().querySelector('[data-testid="venue-ticket-summary"]')?.textContent).toContain('6,000 USDC');
    act(() => root!.unmount());
    // No leverage known on this market yet: the cost waits for the review, never guessed.
    mockState.positions = [];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
  });

  it('chooses the order type from one Order type list: the venue’s types, and the resting ones it does not offer listed and refused (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    expect(types().querySelectorAll('button[aria-pressed]')).toHaveLength(0);
    const list = types().querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(list.getAttribute('aria-label')).toBe('Order type');
    act(() => list.click());
    const options = [...types().querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((o) => [o.textContent, o.getAttribute('aria-disabled')])).toEqual([
      ['Limit', null],
      ['Market', null],
      ['Stop: not offered by this venue', 'true'],
      ['Take profit: not offered by this venue', 'true'],
      ['Trailing stop: not offered by this venue', 'true'],
    ]);
    act(() => options[2]!.click());
    expect(types().dataset.value).toBe('limit');
    act(() => list.click());
    chooseType('Market');
    expect(types().dataset.value).toBe('market');
  });

  it('opens on Limit with the best price it meets filled: the ask to buy, the bid to sell; the size stays blank; a typed price stays (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    expect(types().dataset.value).toBe('limit');
    expect(types().querySelector('[role="combobox"]')!.textContent).toBe('Limit');
    expect(box('perps-ticket-price').value).toBe('60000.1');
    expect(box('perps-ticket-size').value).toBe('');
    press('Short');
    expect(box('perps-ticket-price').value).toBe('59999.9');
    type(box('perps-ticket-price'), '59000');
    press('Long');
    expect(box('perps-ticket-price').value).toBe('59000');
    act(() => root!.unmount());
    // No best price read yet: the price waits blank, never guessed.
    mockState.best = null;
    render(perps());
    expect(box('perps-ticket-price').value).toBe('');
  });

  it('an order that costs more margin than is free warns under its size and turns Review off; a reduce or an unread balance is never held (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    // The spot USDC beside it pays no perp margin: only the market's own balance counts.
    mockState.balances = [
      { asset: 'USDC', free: '0', locked: '0', total: '0' },
      { asset: 'USDC-PERP', free: '600.6', locked: '0', total: '600.6' },
    ];
    render(perps());
    chooseType('Limit');
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const review = () => button('Review long')!;
    type(box('perps-ticket-price'), '60000');
    // Just affordable: 0.1 at 60,000 at 10x is 600 of margin, plus the maker's 0.6, exactly the 600.6 free.
    type(box('perps-ticket-size'), '0.1');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    // Too big: 0.11 costs 660.66, 60.06 more than is free.
    type(box('perps-ticket-size'), '0.11');
    expect(short()?.getAttribute('data-short')).toBe('60.06');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 60.06 USDC more. Add money');
    expect(short()?.querySelector('a')?.getAttribute('href')).toBe('/trade/account');
    expect(review().disabled).toBe(true);
    // Reduce-only needs no new margin.
    act(() => (ticket().querySelector('[role="checkbox"], input[type="checkbox"]') as HTMLElement).click());
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    // A short against the held 0.5 long only reduces it: no new margin.
    render(perps());
    chooseType('Limit');
    press('Short');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.5');
    expect(short()).toBeNull();
    expect(button('Review short')!.disabled).toBe(false);
    act(() => root!.unmount());
    // A balance the venue has not answered is not a zero one: nothing is held.
    mockState.balances = null;
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    // Nor is a market's balance the answer leaves out: it reads as not read, never as zero.
    mockState.balances = [{ asset: 'USDC', free: '5000', locked: '0', total: '5000' }];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.getAttribute('data-value')).toBeNull();
    expect(review().disabled).toBe(false);
  });

  // The first order on a market, with no position yet, takes the leverage the person signed on the desk.
  it('with no position, the leverage set on the market gives the margin and the estimated cost before the review', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.balances = [{ asset: 'USDC-PERP', free: '3000', locked: '0', total: '3000' }];
    mockState.positions = [];
    mockState.leverage = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '59000');
    const cost = ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    // 0.01 at 59,000 is 590; at the 5x set that is 118 of margin; a resting buy pays the maker 1 bp, 0.059.
    expect(cost.getAttribute('data-value')).toBe('118.059');
    expect(cost.textContent).toBe('118.06 USDC');
    const summary = ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;
    expect(summary).toContain('Margin at 5x118 USDC');
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.textContent).toBe('Margin available 3,000 USDC');
  });

  // The venue's own answers, played through the real adapter: J-derivatives-03's funded account after its fifth action,
  // holding an ETH long and its two exits, with spot USDC beside the perp account.
  it('on the venue’s recorded answers, a funded account reads the perp account’s free margin, not spot USDC, and Review is on (#12936)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    // As the venue reported them: 50 spot USDC, and the perp account's 47.50753 free beside the long's margin.
    expect(eth.marginBalance).toBe('USDC-PERP');
    expect(venue.balances.map((b) => [b.asset, b.free])).toEqual([
      ['USDC', '50'],
      ['USDC-PERP', '47.50753'],
    ]);
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    chooseType('Limit');
    const available = ticket().querySelector('[data-testid="perps-ticket-available"]')!;
    expect(available.getAttribute('data-value')).toBe('47.50753');
    expect(available.textContent).toBe('Margin available 47.50753 USDC');
    type(box('perps-ticket-price'), '1600');
    type(box('perps-ticket-size'), '0.1');
    expect(ticket().querySelector('[data-testid="venue-margin-short"]')).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
  });

  it('a size or price off the lot or tick step typed in a stepper box is still refused at Review, naming the step; nothing is asked of the venue', async () => {
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.015');
    type(box('perps-ticket-price'), '60000');
    await act(async () => button('Review long')!.click());
    const refusal = () => ticket().querySelector('[role="alert"]')?.textContent;
    expect(refusal()).toBe('Amount must be a multiple of 0.01.');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '60000.05');
    await act(async () => button('Review long')!.click());
    expect(refusal()).toBe('Price must be a multiple of 0.1.');
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });

  it('keeps size from my risk, the slippage cap, the label, the margin asset and the checklist behind one More order options key (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    const more = () => ticket().querySelector('[data-testid="venue-ticket-more"]');
    const labels = () => [...ticket().querySelectorAll('input, select, button')].map(labelOf);
    expect(more()).toBeNull();
    expect(labels()).not.toContain('Size from my risk');
    expect(labels()).not.toContain('Label (optional)');
    expect(labels()).not.toContain('Margin asset');
    // The order's own fields stay in view.
    expect(box('perps-ticket-size')).not.toBeNull();
    expect(box('perps-ticket-price')).not.toBeNull();
    expect(labels()).toContain('Take profit (optional)');
    expect(labels()).toContain('Stop loss (optional)');
    press('More order options');
    expect(button('More order options')!.getAttribute('aria-expanded')).toBe('true');
    expect(labels()).toEqual(expect.arrayContaining(['Size from my risk', 'Label (optional)', 'Margin asset']));
    expect(more()!.contains(button('Checklist settings')!)).toBe(true);
    // The slippage cap belongs to a market order: listed there once Market is chosen.
    expect(more()!.querySelector('[data-testid="venue-slippage-cap"]')).toBeNull();
    chooseType('Market');
    expect(more()!.querySelector('[data-testid="venue-slippage-cap"]')).not.toBeNull();
    // What was set behind the key holds when it closes.
    const field = (name: string) => [...ticket().querySelectorAll<HTMLInputElement>('input')].find((el) => labelOf(el).startsWith(name))!;
    type(field('Label'), 'swing');
    press('More order options');
    expect(more()).toBeNull();
    press('More order options');
    expect(field('Label').value).toBe('swing');
  });

  it('Clear empties the size, the price, the exits and the label, and keeps the side and the order type; nothing is sent', () => {
    render(perps());
    chooseType('Limit');
    press('Short');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    const field = (name: string) => [...ticket().querySelectorAll<HTMLInputElement>('input')].find((el) => labelOf(el).startsWith(name))!;
    type(field('Stop loss'), '61000');
    press('More order options');
    type(field('Label'), 'swing');
    press('Clear');
    expect(box('perps-ticket-size').value).toBe('');
    expect(box('perps-ticket-price').value).toBe('');
    expect(field('Stop loss').value).toBe('');
    expect(field('Label').value).toBe('');
    expect(button('Review short')).toBeDefined();
    expect(types().dataset.value).toBe('limit');
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });

  it('closing Settings or Keyboard shortcuts gives focus back to the settings key, by Escape or Close (#12914)', () => {
    render(perps());
    const settingsKey = host.querySelector<HTMLButtonElement>('[data-testid="perps-settings-key"]')!;
    for (const [item, dialog] of [
      ['perps-menu-settings', 'perps-settings'],
      ['perps-menu-shortcuts', 'perps-shortcuts'],
    ] as const) {
      pick(settingsKey, item);
      const open = document.querySelector<HTMLDialogElement>(`[data-testid="${dialog}"]`)!;
      expect(open, dialog).not.toBeNull();
      open.querySelector<HTMLButtonElement>('header button')!.focus();
      act(() => void open.dispatchEvent(new Event('cancel', { cancelable: true })));
      expect(document.querySelector(`[data-testid="${dialog}"]`), dialog).toBeNull();
      expect(document.activeElement, dialog).toBe(settingsKey);
    }
  });

  it('trading hotkeys work on the full desk after closing the shortcuts: Shift+Q focuses size, Shift+S prepares a short limit at the bid, and F holds flatten (#12593)', async () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    // Open the settings key's Keyboard shortcuts → Trading, then close the dialog.
    pick(host.querySelector('[data-testid="perps-settings-key"]'), 'perps-menu-shortcuts');
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="perps-shortcuts-tab-trading"]')!.click());
    const shortcuts = document.querySelector<HTMLElement>('[data-testid="perps-shortcuts"]')!;
    expect(shortcuts.textContent).toContain('Edit the size');
    act(() => shortcuts.querySelector<HTMLButtonElement>('button[aria-label="Close keyboard shortcuts"]')!.click());
    expect(document.querySelector('[data-testid="perps-shortcuts"]')).toBeNull();
    // Click a blank part of the desk (focus on body): the hidden chart tool flyouts must not block trading keys.
    (document.activeElement as HTMLElement | null)?.blur?.();

    const pressKey = (code: string, opts: { shift?: boolean; up?: boolean } = {}) =>
      act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent(opts.up ? 'keyup' : 'keydown', {
            code,
            key: code.slice(3).toLowerCase(),
            shiftKey: opts.shift ?? false,
            bubbles: true,
            cancelable: true,
          }),
        );
      });

    await pressKey('KeyQ', { shift: true });
    expect(document.activeElement).toBe(box('perps-ticket-size'));
    box('perps-ticket-size').blur();

    await pressKey('KeyS', { shift: true });
    expect(button('Review short')).toBeDefined();
    expect(types().dataset.value).toBe('limit');
    expect(box('perps-ticket-price').value).toBe('59999.9');

    const flatten = host.querySelector<HTMLButtonElement>('[data-testid="venue-flatten"] button')!;
    await pressKey('KeyF');
    expect(flatten.getAttribute('data-holding')).toBe('true');
    await pressKey('KeyF', { up: true });
    expect(flatten.hasAttribute('data-holding')).toBe(false);

    // An actually open chart flyout still blocks trading keys until closed.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="perps-chart-studies"]')!.click());
    expect(host.querySelector<HTMLElement>('[data-testid="perps-fly-studies"]')!.hidden).toBe(false);
    await pressKey('KeyQ', { shift: true });
    expect(document.activeElement).not.toBe(box('perps-ticket-size'));
    await pressKey('KeyF');
    expect(flatten.hasAttribute('data-holding')).toBe(false);
  });
});

describe("/trade/perps, the option contract picked in the Options layout's chain", () => {
  const CONTRACT = 'TEST-BTC-25DEC26-60000-C';
  const open = (quotes: Map<string, unknown> = new Map()) => {
    mockState.options = { markets: testChain, quotes };
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-options"] .tab-main'));
    press(host.querySelector(`[data-symbol="${CONTRACT}"] .chain-strike`));
    press(host.querySelector('[aria-label="Close the option ticket"]'));
  };
  const chart = () => host.querySelector<HTMLElement>('[data-testid="perps-contract-chart"]');
  const quoteLine = () => host.querySelector('[data-testid="perps-contract-quote"]')?.textContent;
  const button = (name: string) => [...(chart()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name);
  const typed = () =>
    [...host.querySelectorAll<HTMLInputElement>('[data-testid="perps-option-ticket"] .lo-input')].map((input) => input.value);

  it("turns the chart into the contract's own, drawn from its own hourly trades, with the last candle's figures", () => {
    mockState.contractCandles = {
      [CONTRACT]: [
        [1_797_000_000_000, '1800', '1900', '1790', '1850', '2'],
        [1_797_003_600_000, '1850', '1880', '1700', '1720', '1'],
      ],
    };
    open();
    expect(chart()?.querySelector('h2')?.textContent).toContain('60,000');
    expect(mockState.resources).toContain(`contract-candles:${CONTRACT}:1h`);
    expect(chart()!.querySelectorAll('[data-testid="perps-contract-candle"]')).toHaveLength(2);
    expect(chart()!.querySelectorAll('[data-rising="false"]')).toHaveLength(1);
    expect(quoteLine()).toBe('O 1,850 TEST H 1,880 TEST L 1,700 TEST C 1,720 TEST Bid — · Ask —');
  });

  it('with no trade it draws nothing and says so, naming the quote when there is one', () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open(new Map([[CONTRACT, { bid: '1830', ask: '1890', test: true }]]));
    expect(chart()?.querySelector('svg')).toBeNull();
    expect(chart()?.textContent).toContain('No trade on this contract, so there is no price history to draw.');
    expect(quoteLine()).toBe('Bid 1,830 TEST · Ask 1,890 TEST');
  });

  it('with no trade and no quote it says there is nothing to draw', () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open();
    expect(chart()?.textContent).toContain('No trade and no quote on this contract, so there is nothing to draw.');
  });

  it("Buy to open and Sell to open bring the ticket up on that side at its price; Back returns the market's chart", () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open(new Map([[CONTRACT, { bid: '1830', ask: '1890', test: true }]]));
    press(button('Sell to open'));
    expect(host.querySelector('[data-testid="perps-option-ticket"] h2')?.textContent).toBe('Sell to open');
    expect(typed()).toEqual(['1', '1830']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    press(button('Buy to open'));
    expect(typed()).toEqual(['1', '1890']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    press(button('Back to the market chart'));
    expect(chart()).toBeNull();
    expect(host.querySelector('[data-testid="perps-chart"]')).not.toBeNull();
  });
});

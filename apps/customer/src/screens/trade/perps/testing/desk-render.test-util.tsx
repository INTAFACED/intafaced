// The new perp desk (/trade/perps): its default preset shows every name of the futures desk's selector contract
// (scripts/futures-selectors.json) that its own widgets draw with no frame around them, with a name inside a hidden tab
// counted as missing; it is hidden from the beta and from the menus; and every dialog or popover opened from it keeps
// Lime A's key colour.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi, type Mock } from 'vitest';
import type {
  VenueFeeRates,
  VenueFill,
  VenueGatedContract,
  VenueMarket,
  VenueOrder,
  VenuePosition,
  VenueUp,
} from '../../../../features/trade/venue-api';
import type { VenueBalance } from '@intafaced/contracts/trade-venue-door';
import type { ChartOrderLine } from '../../chart/PriceChart';
import { VenueFuturesDesk } from '../../futures/VenueFuturesDesk';
import { flatFrame } from './panel-bodies.test-util';
import { savePreferences } from '../../../../shared/preferences';
import PerpsScreen from '..';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Every signed action the desk asks for; it never settles unless a test answers it. */
const { hoistedSigned } = vi.hoisted(() => ({ hoistedSigned: vi.fn() }));
export const signed: Mock = hoistedSigned;

export const mockState: {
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
  /** A test's own answer to a venue read, by key, before every answer here; undefined leaves it to them. */
  read?: (key: string) => unknown;
  /** The venue's public market list (`/venue/market-states`); undefined reads as empty. */
  publicStates?: import('../../../../data/types').Loadable<import('../../../../data').VenueMarketStates>;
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
  /** The account's own perpetual rates (`acct-tier:<venue>:<owner>`), from a recorded run; null reads as not answered. */
  perpetualRates: VenueFeeRates | null;
  /** Every call the desk made on the venue's door, by name, and every signed action it ran. */
  venueCalls: string[];
} = {
  perpetualRates: null,
  venueCalls: [],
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

vi.mock('../../../../features/trade/risk/daily-loss-source', async (original) => ({
  ...(await original<typeof import('../../../../features/trade/risk/daily-loss-source')>()),
  useDailyLoss: () => ({ status: 'empty' }),
}));

vi.mock('../../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    mockState.reads.push(key);
    const own = mockState.read?.(key);
    if (own) return own;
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
    if (key.startsWith('acct-tier:') && mockState.perpetualRates)
      return {
        data: { asOf: '2026-11-24T00:00:00Z', value: { account: { perpetual: mockState.perpetualRates } } },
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
vi.mock('../../chart/PriceChart', async (original) => {
  const real = await original<typeof import('../../chart/PriceChart')>();
  return {
    ...real,
    PriceChart: (props: import('../../chart/PriceChart').PriceChartProps) => {
      mockState.chartLines.push(props.orderLines);
      return <real.PriceChart {...props} />;
    },
  };
});

vi.mock('../../../../features/trade/venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../../../features/trade/venue/VenueKit')>();
  return {
    ...real,
    VenueFrame: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    WalletBar: () => <div data-testid="venue-wallet" />,
    useOwner: () => mockState.owner,
    useTradingAddress: () => mockState.owner,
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
    // A signed action is counted and never settles here unless a test answers it: the sweep only opens what each press opens.
    useVenueActions: () => ({
      run: (...args: Parameters<typeof hoistedSigned>) => {
        mockState.venueCalls.push('run');
        return hoistedSigned(...args);
      },
      resend: vi.fn(),
    }),
    // Every venue read and preview answers as a venue that is down: nothing is sent, and each dialog still opens.
    useVenueApi: () =>
      new Proxy(
        {},
        {
          get: (_venue, name) => async () => {
            mockState.venueCalls.push(String(name));
            return { ok: false, reason: 'unreachable', code: 'trade.venue.venue_down', message: 'TEST down' };
          },
        },
      ),
  };
});

// The chart workbench's own reads (the venue's chart listing, the owner's chart counts) answer nothing here: the panel's
// menus mount with them unread, as on a slow network.
vi.mock('../../../charts/venue-charts', async (original) => ({
  ...(await original<typeof import('../../../charts/venue-charts')>()),
  useVenueChartMarkets: () => ({ status: 'off' }),
}));

vi.mock('../../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../../charts/owner-values')>()),
  useChartOwnerValues: () => ({ status: 'loading' }),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));

// The venue's bulk ticker read answers with no market: every listed contract is still scanned, its figures unknown.
vi.mock('../../../../data', async (original) => ({
  ...(await original<typeof import('../../../../data')>()),
  useVenueTickers: () => ({ status: 'empty' }),
  useVenueMarketStates: () => mockState.publicStates ?? { status: 'empty' },
}));

vi.mock('../../../../features/trade', () => ({ ActionLimitWarning: () => null, useLiveBook: () => ({ status: 'loading' }) }));
vi.mock('../../../../features/trade/use-venue-mode', async () => {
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

vi.mock('../../../../features/session', () => ({ useApi: () => plainApi, useSession: () => session }));
vi.mock('../../../../features/session/session', () => ({ useSession: () => session }));

// The account's desk settings as the desk reads them: ready, with what each test sets.
export const deskState: { value: import('../desk-settings').DeskSettingsValue; changes: unknown[] } = { value: {}, changes: [] };

vi.mock('../desk-settings', async (original) => ({
  ...(await original<typeof import('../desk-settings')>()),
  useDeskSettings: () => ({
    record: { status: 'ready', value: deskState.value },
    change: vi.fn(async (next: unknown) => (deskState.changes.push(next), { ok: true })),
  }),
}));

vi.mock('../../../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../../../shared/resource')>()),
  useResource: (_load: unknown, key: string) => {
    mockState.resources.push(key);
    const rows = Object.entries(mockState.contractCandles).find(([at]) => key.startsWith(`contract-candles:${at}`))?.[1];
    return { resource: rows ? { status: 'ready', data: rows } : { status: 'loading' }, reload: vi.fn() };
  },
}));
vi.mock('../../options/data', async (original) => {
  const real = await original<typeof import('../../options/data')>();
  return {
    ...real,
    useOptionMarkets: (enabled?: boolean) =>
      mockState.options ? { status: 'ready', asOf: 1_797_000_000_000, data: mockState.options.markets } : real.useOptionMarkets(enabled),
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

export let host: HTMLDivElement;
export let root: Root | null = null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  signed.mockReset();
  signed.mockImplementation(() => new Promise(() => undefined));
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
  mockState.perpetualRates = null;
  mockState.marketsStale = false;
  mockState.marketsPending = false;
  mockState.read = mockState.publicStates = undefined;
  mockState.positionsRead = 'ok';
  mockState.bookAsOf = null;
  mockState.recent = [];
  mockState.venueCalls = [];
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
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

export function render(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(node));
}

/** The perp desk's own widgets laid out flat, with no frame around them: every name they draw is in view, none in a tab. */
export const unframed = () => (
  <VenueFuturesDesk mode={{ mode: 'on', status: STATUS, reload: vi.fn() }} symbol="BTC-PERP" frame={flatFrame} />
);
export const perps = () => <PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />;

// ---- The contract's names, found as the journeys find them (Playwright's getBy*: a name matches as a substring, any case)

export type Entry = { kind: string; name?: string; role?: string };

/** Drawn: not inside a hidden tab, a `hidden` element or one set to display none. */
const drawn = (el: Element) => !el.closest('[hidden], [aria-hidden="true"], [style*="display: none"], [style*="display:none"]');
const has = (text: string | null | undefined, name: string) => (text ?? '').replace(/\s+/g, ' ').toLowerCase().includes(name.toLowerCase());
export const textOf = (el: Element) => el.textContent ?? '';

export function labelOf(el: Element): string {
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

export function found(scope: Element, e: Entry): boolean {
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

export const press = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  act(() => (el as HTMLElement).click());
};
export const key = (init: KeyboardEventInit) => act(() => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));

/** Opens a menu by its trigger and picks the item with this test id. */
export function pick(trigger: Element | null | undefined, item: string) {
  press(trigger);
  press(document.querySelector(`[data-testid="${item}"]`));
}

export function typeInto(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// ---- The tabs under the chart in the redesign's tables

export const blotter = () => host.querySelector<HTMLElement>('[data-testid="perps-blotter"] [data-testid="venue-blotter"]')!;
export const tabTo = (name: string) =>
  act(() => [...blotter().querySelectorAll<HTMLButtonElement>('.lit-segmented > button')].find((b) => b.textContent === name)!.click());

/** The mounted root, set by a test that mounts or unmounts its own. */
export function setRoot(next: Root | null) {
  root = next;
}
export const rowOrder = (scope: Element) => [...scope.querySelectorAll('tbody tr[data-symbol]')].map((r) => r.getAttribute('data-symbol'));

export const ETH_SHORT: VenuePosition = {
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

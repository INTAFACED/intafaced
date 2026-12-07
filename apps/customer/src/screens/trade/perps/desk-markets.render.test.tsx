// @vitest-environment happy-dom
// The perp desk's markets column (the watchlist: switcher, numbered rows, sorting, the picked row, + Add; the market
// search with its chips and groups) and the account panel (equity, today's change, the value over a range), each
// driven as a person does, against the venue's own figures.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { TableViewsProvider, type TableViews } from '../../../features/trade/venue/table-view';
import { DeskMarkets } from './DeskMarkets';
import type { TableView } from '@intafaced/ui/lit/templates';
import { DeskIcon } from './desk-icons';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from '../futures/desk-view';
import { accountSheetAsked, accountSheetHref } from './account-sheet-address';
import { AccountInfo, todayChange } from './DeskAccount';
import { panelKey } from './frame/frame-keys';
import { savePreferences } from '../../../shared/preferences';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  session: { api: {}, userId: 'user-1' as string | null },
  lists: [] as unknown[],
  status: 'ready' as string,
  commits: [] as unknown[],
  commitOutcome: { ok: true } as { ok: true } | { ok: false; code: string },
  navigated: [] as string[],
  here: '/trade/futures' as string,
  layoutList: undefined as string | undefined,
  tickers: {} as Record<string, unknown>,
  polled: {} as Record<string, unknown>,
  polledFailure: {} as Record<string, unknown>,
  states: null as { asOf: string; value: { markets: { symbol: string; status: string | null }[] } } | null,
  watched: [] as { channel: { ch: string; market: string }; watcher: { update: (u: unknown) => void; down: () => void } }[],
}));

vi.mock('../../../features/session/session', () => ({ useSession: () => state.session }));
vi.mock('../../../app/location', () => ({ navigate: (to: string) => state.navigated.push(to), useLocation: () => state.here }));
vi.mock('../../../features/watchlists', async (original) => {
  const real = await original<typeof import('../../../features/watchlists')>();
  return {
    ...real,
    useWatchlists: () => ({
      status: state.status,
      value: state.lists,
      busy: false,
      reload: vi.fn(),
      commit: async (update: (latest: unknown[]) => unknown[]) => {
        const next = update(state.lists);
        state.commits.push(next);
        if (state.commitOutcome.ok) state.lists = next;
        return state.commitOutcome;
      },
    }),
  };
});
vi.mock('../../../data', async (original) => ({
  ...(await original<typeof import('../../../data')>()),
  useVenueTickers: () => ({ status: 'ready', asOf: 0, data: { asOf: '2026-12-07T09:00:00Z', value: state.tickers } }),
  useVenueMarketStates: () => (state.states ? { status: 'ready', asOf: 0, data: state.states } : { status: 'loading' }),
}));
vi.mock('../../../features/trade/venue/live-market', () => ({
  liveMarket: {
    watch: (channel: { ch: string; market: string }, watcher: { update: (u: unknown) => void; down: () => void }) => {
      const entry = { channel, watcher };
      state.watched.push(entry);
      return () => {
        state.watched = state.watched.filter((w) => w !== entry);
      };
    },
  },
}));
/** A venue ticker as svc-trade's `GET /venue/tickers` answers it: every figure the desk contract's quotes read, null unless given. */
const ticker = (symbol: string, fig: Record<string, string | null> = {}) => ({
  symbol,
  last: null,
  mark: null,
  bid: null,
  ask: null,
  open: null,
  high: null,
  low: null,
  change: null,
  changePct: null,
  baseVolume: null,
  quoteVolume: null,
  ...fig,
});
vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_load: unknown, key: string) => ({
    data: state.polled[key] ?? null,
    failure: state.polledFailure[key] ?? null,
    reload: vi.fn(),
  }),
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};

function market(symbol: string, kind: 'perpetual' | 'spot', fig: { mark?: string; rate?: string; oi?: string } = {}): VenueMarket {
  return {
    symbol,
    kind,
    baseAsset: symbol.split('-')[0]!,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    mark: fig.mark === undefined ? { known: false } : { known: true, value: fig.mark },
    funding:
      fig.rate === undefined
        ? { known: false }
        : { known: true, value: { rate: fig.rate, intervalSeconds: 3600, nextFundingAt: '2026-12-01T09:00:00Z' } },
    openInterest: fig.oi === undefined ? { known: false } : { known: true, value: { size: fig.oi, capSize: null } },
  } as VenueMarket;
}

const BTC = market('BTC-PERP', 'perpetual', { mark: '97000.5', rate: '0.0000125', oi: '10' });
const ETH = market('ETH-PERP', 'perpetual', { mark: '3100', rate: '-0.00002', oi: '1000' });
const PURR = market('PURR-USDC', 'spot', { mark: '0.2', oi: '1' });
const LISTING = [BTC, ETH, PURR];
const PERPS = [BTC, ETH];

let host: HTMLDivElement;
let root: Root | null = null;
let chosen: string[] = [];

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  chosen = [];
  state.session = { api: {}, userId: 'user-1' };
  state.lists = [];
  state.status = 'ready';
  state.commits = [];
  state.commitOutcome = { ok: true };
  state.navigated = [];
  state.layoutList = undefined;
  state.tickers = {};
  state.polled = {};
  state.polledFailure = {};
  state.states = null;
  state.watched = [];
  localStorage.clear();
});

afterEach(() => {
  if (root) {
    const mounted = root;
    root = null;
    act(() => mounted.unmount());
  }
  host.remove();
});

function render(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(node));
}
/** The column as the desk's frame holds it: the list it shows is the layout's, kept where a reload finds it. */
function Column({ selected, kind }: { selected: VenueMarket; kind?: 'perpetual' | 'spot' }) {
  const [list, setList] = useState<string | undefined>(state.layoutList);
  const showList = (id: string) => {
    state.layoutList = id;
    setList(id);
  };
  return (
    <DeskMarkets
      status={STATUS}
      listing={LISTING}
      perps={PERPS}
      market={selected}
      choose={(s) => chosen.push(s)}
      kind={kind}
      list={list}
      showList={showList}
    />
  );
}
const column = (selected = BTC) => <Column selected={selected} />;
// The page, not the column's host: the market search is the kit's popover, drawn in a portal over the workspace.
const $ = <T extends Element = HTMLElement>(css: string) => document.body.querySelector<T>(css);
const $$ = (css: string) => [...document.body.querySelectorAll<HTMLElement>(css)];
const button = (name: string) => $$('button, a').find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
const click = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  act(() => (el as HTMLElement).click());
};
const rowIds = () => $$('[role="grid"] tbody tr[data-symbol]').map((r) => r.dataset.symbol);
const cell = (symbol: string, label: string) => $(`tr[data-symbol="${symbol}"] td[data-label="${label}"]`)?.textContent;
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}
function type(input: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the watchlist', () => {
  it('lists the venue’s perpetuals as a grid named Markets, numbered, the picked one marked, each a named contract key', () => {
    render(column());
    const grid = $('[data-testid="venue-contract-list"] [role="grid"]')!;
    expect(grid.querySelector('caption')?.textContent).toBe('Markets');
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect($$('.lt-market-rank').map((r) => r.textContent)).toEqual(['1', '2']);
    const picked = $('tr[data-symbol="BTC-PERP"]')!;
    expect(picked.getAttribute('aria-selected')).toBe('true');
    expect(picked.hasAttribute('data-selected')).toBe(true);
    expect(button('BTC-PERP · TEST Venue')?.getAttribute('aria-pressed')).toBe('true');
    expect(button('ETH-PERP · TEST Venue')?.getAttribute('aria-pressed')).toBe('false');
    // The venue's own figures: mark, funding per interval as a percent, open interest; one TEST mark for the list.
    expect(picked.textContent).toContain('97,000.5');
    expect(picked.textContent).toContain('0.00125%');
    expect($('tr[data-symbol="ETH-PERP"]')!.textContent).toContain('-0.002%');
    // Open interest is its value at the mark (1000 ETH at 3,100; 10 BTC at 97,000.5), so two markets compare.
    expect(cell('ETH-PERP', 'Open interest')).toBe('3.1M');
    expect(cell('BTC-PERP', 'Open interest')).toBe('970.0K');
    expect($$('[data-testid="venue-contract-list"] [data-testid="venue-test"]')).toHaveLength(1);
    // The title says which list this is.
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Perpetuals');
  });

  it('opens a perpetual on the desk from its key or its row, and keeps it among the recent picks', () => {
    render(column());
    click(button('ETH-PERP · TEST Venue'));
    expect(chosen).toEqual(['ETH-PERP']);
    click($('tr[data-symbol="BTC-PERP"] td:last-child'));
    expect(chosen).toEqual(['ETH-PERP', 'BTC-PERP']);
    expect(JSON.parse(localStorage.getItem('intafaced.customer.perps.recent.v1')!)).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('sorts by a header, highest figure first, then lowest, renumbering the rows; another list starts in its own order', () => {
    state.lists = [
      {
        id: 'mine',
        name: 'Majors',
        flag: null,
        sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP', 'BTC-PERP'] }],
      },
    ] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][1]);
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    const funding = () => button('Sort by Funding')!;
    click(funding());
    // Highest first: BTC's positive rate over ETH's negative one.
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect($('tr[data-symbol="BTC-PERP"] .lt-market-rank')?.textContent).toBe('1');
    expect(funding().closest('th')?.getAttribute('aria-sort')).toBe('descending');
    click(funding());
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    expect(funding().closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][0]);
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect($$('th[aria-sort]').every((th) => th.getAttribute('aria-sort') === 'none')).toBe(true);
  });

  it('a press outside closes the watchlist menu', () => {
    render(column());
    const menu = () => $('[data-testid="perps-watchlist-menu"]');
    click($('[data-testid="perps-watchlist-switch"]'));
    act(() => void menu()!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })));
    expect(menu()).not.toBeNull();
    act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })));
    expect(menu()).toBeNull();
  });

  it('gives the list’s own order back on a header’s third press', () => {
    render(column());
    const press = () => click(button('Sort by Open interest'));
    press();
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    press();
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    press();
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect($$('th[aria-sort]').every((th) => th.getAttribute('aria-sort') === 'none')).toBe(true);
  });

  it('keeps the sort with the layout, and on that third press keeps it cleared, so a reload keeps the list’s own order', () => {
    const kept: Record<string, TableView> = {};
    const views: TableViews = { of: (table) => kept[table] ?? null, keep: (table, view) => void (kept[table] = view) };
    render(<TableViewsProvider value={views}>{column()}</TableViewsProvider>);
    const press = () => click(button('Sort by Open interest'));
    press();
    press();
    expect(kept).toEqual({ 'watchlist:venue-perpetuals': { sort: ['openInterest'] } });
    press();
    expect(kept).toEqual({ 'watchlist:venue-perpetuals': { sort: [] } });
    // A reload: the column drawn again from what was kept.
    act(() => root!.unmount());
    render(<TableViewsProvider value={views}>{column()}</TableViewsProvider>);
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('shows each market’s day, signed, and a missing figure as missing', () => {
    state.tickers = {
      'BTC-PERP': ticker('BTC-PERP', { mark: '97000.5', open: '100814', quoteVolume: '1250000000' }),
      'ETH-PERP': ticker('ETH-PERP', { mark: '3100', open: '3087.5' }),
    };
    render(column());
    expect($$('thead th').map((th) => th.textContent)).toEqual([
      '#',
      'Market',
      '24h chg',
      '24h %',
      'Mark',
      'Volume',
      'Avg volume',
      'Bid',
      'Ask',
      '52-week range',
      'Funding',
      'Open interest',
      'Market actions',
    ]);
    expect(['24h chg', '24h %', 'Mark', 'Volume'].map((c) => cell('BTC-PERP', c))).toEqual(['−3,813.5', '−3.78%', '97,000.5', '1.3B']);
    expect(['24h chg', '24h %', 'Mark', 'Volume'].map((c) => cell('ETH-PERP', c))).toEqual(['+12.5', '+0.40%', '3,100', '—']);
    expect(['Avg volume', 'Bid', 'Ask', '52-week range'].map((c) => cell('ETH-PERP', c))).toEqual(['—', '—', '—', '—']);
  });

  it('reads its quotes through the desk contract: the 24h move from the price 24 hours ago, bid and ask, a halted market marked (#14439)', () => {
    state.tickers = {
      'BTC-PERP': ticker('BTC-PERP', { mark: '97000.5', open: '96000.5', bid: '97000', ask: '97001' }),
      'ETH-PERP': ticker('ETH-PERP', { mark: '3100', open: '3200', bid: '3099.5', ask: null }),
    };
    state.states = {
      asOf: '2026-12-07T09:00:00Z',
      value: {
        markets: [
          { symbol: 'BTC-PERP', status: 'trading' },
          { symbol: 'ETH-PERP', status: 'halted' },
        ],
      },
    };
    render(column());
    const figures = (symbol: string) => ['24h chg', '24h %', 'Bid', 'Ask'].map((c) => cell(symbol, c));
    expect(figures('BTC-PERP')).toEqual(['+1,000', '+1.04%', '97,000', '97,001']);
    expect(figures('ETH-PERP')).toEqual(['−100', '−3.13%', '3,099.5', '—']);
    const halted = $('tr[data-symbol="ETH-PERP"]');
    expect(halted?.dataset.halted).toBe('yes');
    expect(halted?.textContent).toContain('ETH-PERP · Halted');
    expect($('tr[data-symbol="BTC-PERP"]')?.dataset.halted).toBeUndefined();
    expect($('tr[data-symbol="BTC-PERP"]')?.textContent).not.toContain('Halted');
  });

  it('moves the picked market’s bid and ask by its book on svc-ws between reads, and only that market’s', () => {
    state.tickers = {
      'BTC-PERP': ticker('BTC-PERP', { mark: '97000.5', bid: '97000', ask: '97001' }),
      'ETH-PERP': ticker('ETH-PERP', { mark: '3100', bid: '3099', ask: '3101' }),
    };
    render(column());
    expect(state.watched.map((w) => `${w.channel.ch}:${w.channel.market}`).sort()).toEqual(['book:BTC-PERP', 'trades:BTC-PERP']);
    const book = state.watched.find((w) => w.channel.ch === 'book')!;
    act(() => book.watcher.update({ ch: 'book', at: Date.parse('2026-12-07T09:00:05Z'), bids: [['97010', '1']], asks: [['97012', '2']] }));
    expect(['Bid', 'Ask'].map((c) => cell('BTC-PERP', c))).toEqual(['97,010', '97,012']);
    expect(['Bid', 'Ask'].map((c) => cell('ETH-PERP', c))).toEqual(['3,099', '3,101']);
  });

  it('reads average volume and the 52-week range for the rows on screen only', () => {
    const watched = new Map<Element, (entries: { isIntersecting: boolean }[]) => void>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly told: (entries: { isIntersecting: boolean }[]) => void) {}
        observe = (el: Element) => void watched.set(el, this.told);
        disconnect = () => undefined;
      },
    );
    for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
      state.polled[`venue-year:${symbol}`] = {
        asOf: '2026-12-03T09:00:00Z',
        value: [{ openAt: '2026-12-02T00:00:00Z', openPrice: '9', highPrice: '1200', lowPrice: '8', closePrice: '10', baseVolume: '500' }],
      };
    }
    render(column());
    act(() => {
      for (const [el, told] of watched) if (el.closest('tr[data-symbol="BTC-PERP"]')) told([{ isIntersecting: true }]);
    });
    const figures = (symbol: string) => ['Avg volume', '52-week range'].map((c) => cell(symbol, c));
    expect(figures('BTC-PERP')).toEqual(['5.0K', '8 – 1,200']);
    expect(figures('ETH-PERP')).toEqual(['—', '—']);
    vi.unstubAllGlobals();
  });

  it('keeps a removal and a reorder, and the list on screen, after a reload', async () => {
    state.lists = [
      {
        id: 'mine',
        name: 'Majors',
        flag: null,
        sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP', 'PURR-USDC', 'BTC-PERP'] }],
      },
    ] satisfies WatchlistsValue;
    render(column());
    // The venue's own list is nobody's to edit.
    expect(button('Remove ETH-PERP from Perpetuals')).toBeUndefined();
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][1]);
    expect((button('Move ETH-PERP up') as HTMLButtonElement).disabled).toBe(true);
    click(button('Remove PURR-USDC from Majors'));
    await flush();
    act(() => root!.render(column()));
    click(button('Move BTC-PERP up'));
    await flush();

    // A reload: everything on the page is gone; what the account and the layout stored is read back.
    const gone = root!;
    act(() => gone.unmount());
    state.lists = JSON.parse(JSON.stringify(state.lists));
    render(column());
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Majors');
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    // Sorted, the rows have no places to move between.
    click(button('Mark'));
    expect((button('Move ETH-PERP up') as HTMLButtonElement).disabled).toBe(true);
    expect(chosen).toEqual([]);
  });

  it('while the person’s own list is still being read, shows no other list’s rows', () => {
    state.layoutList = 'mine';
    state.status = 'loading';
    render(column());
    expect(rowIds()).toEqual([]);
    expect($('[role="grid"], table')?.getAttribute('aria-busy')).toBe('true');
  });

  it('on a phone, where the headers step aside, a Sort group of its own sorts by market, mark, funding or open interest (#12251)', () => {
    render(column());
    // The group sits outside the table, so hiding the header row on a phone leaves it standing.
    const group = $('[role="group"][aria-label="Sort the list"]')!;
    expect(group).not.toBeNull();
    expect(group.closest('table')).toBeNull();
    const keys = () => [...group.querySelectorAll<HTMLButtonElement>('button')];
    expect(keys().map((k) => k.textContent)).toEqual(['Market', '24h chg', '24h %', 'Mark', 'Volume', 'Funding', 'Open interest']);
    expect(keys().every((k) => k.getAttribute('aria-pressed') === 'false')).toBe(true);
    const key = (name: string) => keys().find((k) => k.textContent === name)!;
    // Open interest: highest value first (ETH 3.1M over BTC 970K), the key pressed and saying which way, the header agreeing.
    click(key('Open interest'));
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    expect(key('Open interest').getAttribute('aria-pressed')).toBe('true');
    expect(key('Open interest').getAttribute('aria-description')).toBe('Highest first');
    expect(button('Sort by Open interest')!.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    click(key('Open interest'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(key('Open interest').getAttribute('aria-description')).toBe('Lowest first');
    // Mark: highest first, then lowest. Market sorts by name, A to Z first; only the key in force is pressed.
    click(key('Mark'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    click(key('Mark'));
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    click(key('Market'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(key('Market').getAttribute('aria-description')).toBe('A to Z');
    expect(
      keys()
        .filter((k) => k.getAttribute('aria-pressed') === 'true')
        .map((k) => k.textContent),
    ).toEqual(['Market']);
    click(key('Funding'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    click(key('Funding'));
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
  });

  it('switches to a saved list: its own rows, a spot pair opening its desk, an unlisted symbol saying so', () => {
    state.lists = [
      {
        id: 'mine',
        name: 'Majors',
        flag: null,
        sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP', 'PURR-USDC', 'BTC/USDT'] }],
      },
    ] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    const menu = $('[role="menu"]')!;
    expect([...menu.querySelectorAll('[role="menuitemradio"]')].map((i) => [i.textContent, i.getAttribute('aria-checked')])).toEqual([
      ['Perpetuals', 'true'],
      ['Majors', 'false'],
    ]);
    click([...menu.querySelectorAll('[role="menuitemradio"]')][1]);
    expect($('[role="menu"]')).toBeNull();
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Majors');
    expect(rowIds()).toEqual(['ETH-PERP', 'PURR-USDC', 'BTC/USDT']);
    click($('tr[data-symbol="PURR-USDC"] td:last-child'));
    expect(state.navigated).toEqual(['/trade/spot/PURR-USDC']);
    expect(chosen).toEqual([]);
    click($('tr[data-symbol="BTC/USDT"] td:last-child'));
    expect($('[data-testid="perps-watchlist-notice"]')?.textContent).toBe('BTC/USDT isn’t listed on TEST Venue now.');
    expect(chosen).toEqual([]);
  });

  it('says an empty saved list is empty, never a blank table', () => {
    state.lists = [{ id: 'new', name: 'New', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: [] }] }];
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][1]);
    expect($('[role="grid"] tbody')?.textContent).toBe('This list holds no markets. Add one from the search.');
  });

  it('signed out: the venue’s perpetuals, a way to sign in from the switcher, and a search with no add keys', () => {
    state.session = { api: {}, userId: null };
    state.status = 'signed-out';
    render(column());
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    click($('[data-testid="perps-watchlist-switch"]'));
    expect($('[role="menu"]')?.textContent).toContain('Sign in to keep your own watchlists.');
    expect($('[role="menu"] a[href^="/login?redirect="]')).not.toBeNull();
    click($('[data-testid="perps-watchlist-add"]'));
    expect($('[data-testid="perps-market-search"]')).not.toBeNull();
    expect($$('[data-testid="perps-market-search"] button').filter((b) => (b.getAttribute('aria-label') ?? '').startsWith('Add '))).toEqual(
      [],
    );
  });

  it('a list that can’t be read says so and offers to try again; the venue’s perpetuals still show', () => {
    state.status = 'error';
    render(column());
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    click($('[data-testid="perps-watchlist-switch"]'));
    expect($('[role="menu"] [role="alert"]')?.textContent).toContain('Your watchlists couldn’t be read.');
    expect(button('Try again')).toBeDefined();
  });
});

describe('the tabs: All, Favourites, Gainers and Losers (#13043)', () => {
  const tab = (name: string) => $$('[data-testid="perps-markets-tabs"] button').find((b) => b.textContent === name)!;
  const pressed = () =>
    $$('[data-testid="perps-markets-tabs"] button')
      .filter((b) => b.getAttribute('aria-pressed') === 'true')
      .map((b) => b.textContent);
  const empty = () => $('[role="grid"] tbody')?.textContent;
  const MAJORS = {
    id: 'mine',
    name: 'Majors',
    flag: null,
    sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP', 'PURR-USDC'] }],
  };
  const MOVED = {
    'BTC-PERP': ticker('BTC-PERP', { mark: '97000.5', open: '100814' }),
    'ETH-PERP': ticker('ETH-PERP', { mark: '3100', open: '3087.5' }),
  };

  it('sit under the list’s name, in one named group, All pressed on the venue’s perpetuals', () => {
    render(column());
    expect($('[data-testid="perps-markets-tabs"]')?.getAttribute('aria-label')).toBe('Which markets to list');
    expect($$('[data-testid="perps-markets-tabs"] button').map((b) => b.textContent)).toEqual(['All', 'Favourites', 'Gainers', 'Losers']);
    expect(pressed()).toEqual(['All']);
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('Gainers lists the perpetuals up over 24 hours, Losers those down; the layout keeps the tab, a row still opens', () => {
    state.tickers = MOVED;
    render(column());
    click(tab('Gainers'));
    expect(state.layoutList).toBe('venue-gainers');
    expect(pressed()).toEqual(['Gainers']);
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Gainers');
    expect(rowIds()).toEqual(['ETH-PERP']);
    expect(cell('ETH-PERP', '24h %')).toBe('+0.40%');
    click(tab('Losers'));
    expect(state.layoutList).toBe('venue-losers');
    expect(rowIds()).toEqual(['BTC-PERP']);
    click($('tr[data-symbol="BTC-PERP"] td:last-child'));
    expect(chosen).toEqual(['BTC-PERP']);
    click(tab('All'));
    expect(state.layoutList).toBe('venue-perpetuals');
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('a kept Gainers tab opens on Gainers after a reload', () => {
    state.tickers = MOVED;
    state.layoutList = 'venue-gainers';
    render(column());
    expect(pressed()).toEqual(['Gainers']);
    expect(rowIds()).toEqual(['ETH-PERP']);
  });

  it('with no 24 h change from the venue, Gainers and Losers say so, never a blank table', () => {
    render(column());
    click(tab('Gainers'));
    expect(rowIds()).toEqual([]);
    expect(empty()).toBe('No perpetual on TEST Venue is up over 24 hours, or the venue publishes no change.');
    click(tab('Losers'));
    expect(empty()).toBe('No perpetual on TEST Venue is down over 24 hours, or the venue publishes no change.');
  });

  it('on the spot desk, All is the spot list and an empty Gainers or Losers names spot pairs, not perpetuals', () => {
    state.layoutList = 'venue-spot';
    render(<Column selected={BTC} kind="spot" />);
    expect(pressed()).toEqual(['All']);
    click(tab('Gainers'));
    expect(state.layoutList).toBe('venue-gainers');
    expect(empty()).toBe('No spot pair on TEST Venue is up over 24 hours, or the venue publishes no change.');
    click(tab('Losers'));
    expect(empty()).toBe('No spot pair on TEST Venue is down over 24 hours, or the venue publishes no change.');
    click(tab('All'));
    expect(state.layoutList).toBe('venue-spot');
  });

  it('Favourites opens the person’s first list, its own rows and keys', () => {
    state.lists = [MAJORS] satisfies WatchlistsValue;
    render(column());
    click(tab('Favourites'));
    expect(state.layoutList).toBe('mine');
    expect(pressed()).toEqual(['Favourites']);
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Majors');
    expect(rowIds()).toEqual(['ETH-PERP', 'PURR-USDC']);
    expect(button('Remove ETH-PERP from Majors')).toBeDefined();
  });

  it('Favourites with no list yet is empty and says how to start one; + Add then shows the new list there', async () => {
    render(column());
    click(tab('Favourites'));
    expect(state.layoutList).toBe('own-favourites');
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Favourites');
    expect(rowIds()).toEqual([]);
    expect(empty()).toBe('You have no favourite markets. Add one with the + above the list, and your list shows here.');
    click($('[data-testid="perps-watchlist-add"]'));
    click(button('Add ETH-PERP to Watchlist'));
    await flush();
    expect(pressed()).toEqual(['Favourites']);
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Watchlist');
    expect(rowIds()).toEqual(['ETH-PERP']);
  });

  it('signed out, Favourites asks to sign in and lists nothing', () => {
    state.session = { api: {}, userId: null };
    state.status = 'signed-out';
    render(column());
    click(tab('Favourites'));
    expect(rowIds()).toEqual([]);
    expect(empty()).toBe('Sign in to keep your favourite markets.');
  });

  it('a person’s own list picked from the switcher presses Favourites', () => {
    state.lists = [MAJORS] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][1]);
    expect(pressed()).toEqual(['Favourites']);
  });
});

describe('the market search', () => {
  const open = () => click(button('Search markets'));
  const search = () => $('[data-testid="perps-market-search"]')!;
  const groupSymbols = (name: string) =>
    [...search().querySelectorAll(`section[aria-label="${name}"] li`)].map((li) => li.getAttribute('data-symbol'));

  it('opens with the search field, the All, Perps and Spot chips, then Recent and Popular by open interest value', () => {
    localStorage.setItem('intafaced.customer.perps.recent.v1', JSON.stringify(['ETH-PERP']));
    render(column());
    open();
    // Drawn outside the column, so a column narrower than the search never clips it.
    expect(host.contains(search())).toBe(false);
    expect(search().getAttribute('role')).toBe('dialog');
    expect(search().getAttribute('aria-label')).toBe('Search markets');
    expect(search().querySelector('input')?.labels?.[0]?.textContent).toBe('Search markets');
    expect(
      [...search().querySelectorAll('[role="group"][aria-label="Filter markets"] button')].map((b) => [
        b.textContent,
        b.getAttribute('aria-pressed'),
      ]),
    ).toEqual([
      ['All', 'true'],
      ['Perps', 'false'],
      ['Spot', 'false'],
    ]);
    expect(groupSymbols('Recent')).toEqual(['ETH-PERP']);
    // ETH 1000 × 3100, BTC 10 × 97000.5, PURR 1 × 0.2.
    expect(groupSymbols('Popular')).toEqual(['ETH-PERP', 'BTC-PERP', 'PURR-USDC']);
    expect(search().textContent).toContain('Most open interest on TEST Venue');
  });

  it('filters by kind, matches what is typed, and says when nothing matches', () => {
    render(column());
    open();
    click([...search().querySelectorAll('[aria-label="Filter markets"] button')][2]);
    expect(groupSymbols('Popular')).toEqual(['PURR-USDC']);
    click([...search().querySelectorAll('[aria-label="Filter markets"] button')][0]);
    type(search().querySelector('input')!, 'btc');
    expect(groupSymbols('Results')).toEqual(['BTC-PERP']);
    type(search().querySelector('input')!, 'doge');
    expect(search().querySelector('[role="status"]')?.textContent).toBe('No market on TEST Venue matches “doge”.');
    click(button('Clear search'));
    expect(groupSymbols('Popular')).toHaveLength(3);
  });

  it('lists the spot pairs under Spot before anything is typed, though none has open interest', () => {
    render(
      <DeskMarkets
        status={STATUS}
        listing={[BTC, market('PURR-USDC', 'spot', { mark: '0.2' }), market('HYPE-USDC', 'spot')]}
        perps={PERPS}
        market={BTC}
        choose={() => undefined}
        showList={() => undefined}
      />,
    );
    open();
    click([...search().querySelectorAll('[aria-label="Filter markets"] button')][2]);
    expect(groupSymbols('Markets')).toEqual(['PURR-USDC', 'HYPE-USDC']);
  });

  it('opens a perpetual here and a spot pair on its own desk', () => {
    render(column());
    open();
    expect($('[data-testid="perps-market-search"] a[aria-label="Open PURR-USDC on its spot desk"]')?.getAttribute('href')).toBe(
      '/trade/spot/PURR-USDC',
    );
    click(button('Open ETH-PERP'));
    expect(chosen).toEqual(['ETH-PERP']);
    expect($('[data-testid="perps-market-search"]')).toBeNull();
  });

  it('holds one key in its field: Close with nothing typed, Clear search once something is, which empties the field', () => {
    render(column());
    open();
    const keys = () => [...search().querySelectorAll('.pdm-search-field button')].map((b) => b.getAttribute('aria-label'));
    expect(keys()).toEqual(['Close']);
    type(search().querySelector('input')!, 'eth');
    expect(keys()).toEqual(['Clear search']);
    click(button('Clear search'));
    expect(search().querySelector('input')?.value).toBe('');
    expect(keys()).toEqual(['Close']);
    click(button('Close'));
    expect($('[data-testid="perps-market-search"]')).toBeNull();
  });

  it('from + Add, pressing a market puts it on the list and closes; the desk keeps its market (#13057)', async () => {
    state.lists = [
      { id: 'mine', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['BTC-PERP'] }] },
    ] satisfies WatchlistsValue;
    state.layoutList = 'mine';
    render(column());
    click($('[data-testid="perps-watchlist-add"]'));
    const eth = search().querySelector<HTMLButtonElement>('section[aria-label="Popular"] li[data-symbol="ETH-PERP"] .pdm-hit-open')!;
    expect(eth.getAttribute('aria-label')).toBe('Add ETH-PERP to Majors');
    // A market already on the list is greyed out, never opened from here.
    const btc = search().querySelector<HTMLButtonElement>('section[aria-label="Popular"] li[data-symbol="BTC-PERP"] .pdm-hit-open')!;
    expect(btc.disabled).toBe(true);
    expect(btc.getAttribute('aria-label')).toBe('BTC-PERP is on Majors');
    click(eth);
    await flush();
    expect(chosen).toEqual([]);
    expect($('[data-testid="perps-market-search"]')).toBeNull();
    act(() => root!.render(column()));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
  });

  it('from + Add, a spot pair is added too, not opened on its desk', async () => {
    state.lists = [
      { id: 'mine', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: [] }] },
    ] satisfies WatchlistsValue;
    state.layoutList = 'mine';
    render(column());
    click($('[data-testid="perps-watchlist-add"]'));
    expect(search().querySelector('a')).toBeNull();
    click(button('Add PURR-USDC to Majors'));
    await flush();
    expect(state.navigated).toEqual([]);
    expect($('[data-testid="perps-market-search"]')).toBeNull();
    act(() => root!.render(column()));
    expect(rowIds()).toEqual(['PURR-USDC']);
  });

  it('from + Add, Escape closes the search and adds nothing', () => {
    render(column());
    click($('[data-testid="perps-watchlist-add"]'));
    act(() => search().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[data-testid="perps-market-search"]')).toBeNull();
    expect(state.commits).toEqual([]);
    expect(chosen).toEqual([]);
  });

  it('the head’s key shows a magnifier, and its search still opens a market', () => {
    render(column());
    expect($('[data-testid="perps-market-search-open"] svg')?.outerHTML).toBe(
      (() => {
        const probe = document.createElement('div');
        const r = createRoot(probe);
        act(() => r.render(<DeskIcon name="search" />));
        const html = probe.innerHTML;
        act(() => r.unmount());
        return html;
      })(),
    );
    open();
    click(button('Open ETH-PERP'));
    expect(chosen).toEqual(['ETH-PERP']);
    expect(state.commits).toEqual([]);
  });

  it('closes on Escape', () => {
    render(column());
    open();
    act(() => search().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[data-testid="perps-market-search"]')).toBeNull();
  });

  it('adds a market to a new list named Watchlist when the person has none, then shows that list', async () => {
    render(column());
    open();
    click(button('Add ETH-PERP to Watchlist'));
    await flush();
    expect(state.commits).toHaveLength(1);
    expect(state.lists).toEqual([
      {
        id: expect.any(String),
        name: 'Watchlist',
        flag: null,
        sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP'] }],
      },
    ]);
    // Re-read the store: the column now shows the new list.
    act(() => root!.render(column()));
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Watchlist');
    expect(rowIds()).toEqual(['ETH-PERP']);
  });

  it('adds to the list on screen, marks a market already on it, and names a refused save', async () => {
    state.lists = [
      { id: 'mine', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP'] }] },
    ] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][1]);
    expect($('[data-testid="perps-watchlist-add"]')?.getAttribute('aria-label')).toBe('Add a market to Majors');
    open();
    const on = button('ETH-PERP is on Majors') as HTMLButtonElement;
    expect(on.disabled).toBe(true);
    state.commitOutcome = { ok: false, code: 'preferences.conflict' };
    click(button('Add BTC-PERP to Majors'));
    await flush();
    expect($('[data-testid="perps-watchlist-notice"]')?.textContent).toBe('The list wasn’t saved (preferences.conflict). Try again.');
    state.commitOutcome = { ok: true };
    click(button('Add BTC-PERP to Majors'));
    await flush();
    act(() => root!.render(column()));
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
  });
});

describe('the account panel', () => {
  const OWNER = '0xabc';
  const summary = {
    venueId: 'test-venue',
    asOf: '2026-12-01T08:00:00Z',
    value: { asset: 'USDC-PERP', equity: '1769.417', free: '1', usedMargin: '0', maintenanceMargin: '0', marginRatio: { known: false } },
  };
  const history = (range: string, value: string[] | null, pnl: string[] | null) => ({
    venueId: 'test-venue',
    asOf: '2026-12-01T08:00:00Z',
    value: {
      range,
      asset: 'USDC-PERP',
      accountValue: value ? { known: true, value: value.map((v, i) => ({ at: `2026-12-01T0${i}:00:00Z`, value: v })) } : { known: false },
      pnl: pnl ? { known: true, value: pnl.map((v, i) => ({ at: `2026-12-01T0${i}:00:00Z`, value: v })) } : { known: false },
    },
  });

  it('shows the equity, today’s change exact, the value over a range, and what the account can still use', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['1700', '1769.417'], ['-13240.583', '-13171.166']);
    state.polled[`perps-account-history:${OWNER}:week`] = history('week', ['1500', '1600', '1769.417'], ['0', '1']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    const panel = host;
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe('1,769.417 USDC');
    // The day's change over the account's value where the day began, the same 00:00 point: 69.417 / 1700 = 4.0834%.
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('+69.417 USDC (+4.08%) Today');
    expect($('[data-testid="perps-account-today"]')?.getAttribute('data-sign')).toBe('up');
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One day');
    expect(panel.querySelector('[data-testid="venue-test"]')).not.toBeNull();
    click(button('One week'));
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One week');
    expect(panel.querySelector('figure')?.getAttribute('data-empty')).toBeNull();
    expect($$('.overview-row').map((row) => row.textContent)).toEqual(['Free to trade1.00 USDC', 'Margin in use0.00 USDC']);
    // Deposit opens the trading account's move-money sheet over the desk: the desk's own address, asking for it.
    expect(button('Deposit')?.getAttribute('href')).toBe('/trade/futures?open=account');
  });

  it('offers 3M, YTD and 1Y only where the venue’s whole history shows them truly', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:all`] = history('all', ['1', '2'], null);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($$('[data-lit-segmented="ranges"] button').map((b) => b.textContent)).toEqual(['1D', '1W', '1M', 'ALL']);
  });

  it('a range the venue publishes no history for says so in the chart, not as a read problem; no day series, no change', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', null, null);
    state.polledFailure[`perps-account-history:${OWNER}:month`] = { ok: false, code: 'trade.venue.not_offered', message: 'not offered' };
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('The venue publishes no change for today.');
    click(button('One month'));
    expect(host.querySelector('figure')?.textContent).toBe('The venue publishes no account value for this range.');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('today’s % is the change over the venue’s own account value at the point the day is taken from, else none (#12900)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['2000', '1950'], ['10', '-40']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    // −50 over the 2000 the account was worth at 00:00: −2.50%, down.
    expect($('[data-testid="perps-account-today-pct"]')?.textContent).toBe('(−2.50%)');
    expect($('[data-testid="perps-account-today"]')?.getAttribute('data-sign')).toBe('down');
    // No account value published at that point: the change stands alone, never a % from another time's value.
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', null, ['10', '-40']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toContain('Today');
    expect($('[data-testid="perps-account-today-pct"]')).toBeNull();
    // A start worth zero has no %.
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['0', '1950'], ['10', '-40']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today-pct"]')).toBeNull();
  });

  it('privacy mode masks the equity, today’s change and the value readout (#12224)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['1700', '1769.417'], ['-13240.583', '-13171.166']);
    render(
      <DeskViewProvider value={{ hideBalances: true }}>
        <AccountInfo status={STATUS} owner={OWNER} />
      </DeskViewProvider>,
    );
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe(`${HIDDEN_MASK} USDC`);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe(`${HIDDEN_MASK} USDC (${HIDDEN_MASK}) Today`);
    const plot = $('.lt-timeline-plot')!;
    act(() => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    const readout = $('.lt-timeline-readout')!;
    expect(readout.textContent).toContain(HIDDEN_MASK);
    const text = host.textContent ?? '';
    for (const figure of ['1,769.417', '1769.417', '69.417', '1,700', '1700']) expect(text).not.toContain(figure);
  });

  it('names the perpetual account it shows, its figures in USDC, never the venue account whole in USDC-PERP (#12978)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = { ...summary, value: { ...summary.value, asset: 'USDC-PERP', equity: '0' } };
    state.polled[`perps-account-history:${OWNER}:day`] = {
      ...history('day', ['0', '0'], ['0', '0']),
      value: { ...history('day', ['0', '0'], ['0', '0']).value, asset: 'USDC-PERP' },
    };
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect(host.querySelector('h2')?.textContent).toBe('Perp account TEST');
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe('0.00 USDC');
    expect(host.textContent).not.toContain('USDC-PERP');
  });

  it('today’s change still being read, or not read, never says the venue publishes none (#12978)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('Reading today’s change…');
    state.polledFailure[`perps-account-history:${OWNER}:day`] = { ok: false, code: 'trade.venue.venue_down', message: 'down' };
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('Today’s change was not read from the venue.');
  });

  it('with no wallet it says what would show', () => {
    render(<AccountInfo status={STATUS} owner={null} />);
    expect(host.textContent).toContain('Connect the wallet your venue account belongs to');
    expect($('[data-testid="perps-account-equity"]')).toBeNull();
  });

  it('Deposit keeps the desk’s market and asks for the move-money sheet; with no wallet yet the panel says the sheet waits for one', () => {
    state.here = '/trade/futures?symbol=ETH-PERP';
    render(<AccountInfo status={STATUS} owner={null} />);
    expect(button('Deposit')?.getAttribute('href')).toBe('/trade/futures?symbol=ETH-PERP&open=account');
    expect($('[data-testid="perps-account-move-waits"]')).toBeNull();
    state.here = '/trade/futures?symbol=ETH-PERP&open=account';
    render(<AccountInfo status={STATUS} owner={null} />);
    expect($('[data-testid="perps-account-move-waits"]')?.textContent).toBe(
      'Connect the wallet your venue account belongs to, and your trading account opens to move money.',
    );
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-move-waits"]')).toBeNull();
    state.here = '/trade/futures';
  });

  it('the move-money sheet is asked for by `?open=account` alone, and closing it takes only that off the address', () => {
    expect(accountSheetAsked('/trade/futures?open=account')).toBe(true);
    expect(accountSheetAsked('/trade/futures?symbol=BTC-PERP&open=account')).toBe(true);
    expect(accountSheetAsked('/trade/futures?open=alerts')).toBe(false);
    expect(accountSheetAsked('/trade/futures')).toBe(false);
    expect(accountSheetHref('/trade/futures', true)).toBe('/trade/futures?open=account');
    expect(accountSheetHref('/trade/futures?symbol=BTC-PERP&open=account', false)).toBe('/trade/futures?symbol=BTC-PERP');
    expect(accountSheetHref('/trade/futures?open=account', false)).toBe('/trade/futures');
  });

  it('today’s change is the P&L since 00:00 UTC of the series’ own last day, exact; no point near the start, no figure (#12971)', () => {
    const at = (time: string, value: string) => ({ at: `2026-12-01T${time}:00.000Z`, value });
    const yesterday = { at: '2026-11-30T09:00:00.000Z', value: '-99' };
    const of = (...value: { at: string; value: string }[]) => todayChange({ known: true, value });
    expect(of(yesterday, at('00:00', '-13240.583'), at('12:00', '-13240.6'))).toBe('-0.017');
    // The last point at or before 00:00 UTC within 90 minutes marks the start, never the rolling window's first point.
    expect(of(yesterday, { at: '2026-11-30T22:40:00.000Z', value: '0.1' }, at('01:00', '0.2'), at('12:00', '0.3'))).toBe('0.2');
    // With none before it, the first after it within 90 minutes.
    expect(of(yesterday, { at: '2026-11-30T22:00:00.000Z', value: '0.1' }, at('01:20', '0.2'), at('12:00', '0.3'))).toBe('0.1');
    expect(of(yesterday, at('01:31', '0.2'), at('12:00', '0.3'))).toBeNull();
    expect(of({ at: '2026-11-30T22:29:00.000Z', value: '0.1' }, at('12:00', '0.3'))).toBeNull();
    expect(of(at('12:00', '5'))).toBeNull();
    expect(todayChange({ known: false })).toBeNull();
    expect(todayChange(null)).toBeNull();
  });
});

describe('J-12921 Select row: ↑ and ↓ pick the row before or after the picked one (S08)', () => {
  /** The column in its panel on the desk, the desk's market following each pick as the frame's does. */
  function Desk({ from = BTC }: { from?: VenueMarket }) {
    const [picked, setPicked] = useState(from);
    const [list, setList] = useState<string | undefined>(state.layoutList);
    return (
      <div data-panel="markets">
        <section aria-label="Markets panel" tabIndex={-1} data-testid="markets-panel">
          <DeskMarkets
            status={STATUS}
            listing={LISTING}
            perps={PERPS}
            market={picked}
            choose={(s) => {
              chosen.push(s);
              setPicked(LISTING.find((m) => m.symbol === s)!);
            }}
            list={list}
            showList={setList}
          />
        </section>
      </div>
    );
  }
  /** A key pressed where the focus is, then handed to the frame's widget keys as the window's listener does. */
  const press = (init: KeyboardEventInit) => {
    const at = document.activeElement as HTMLElement;
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => {
      at.dispatchEvent(e);
      panelKey(e, host);
    });
    return e;
  };
  const panelFocused = () => act(() => $('[data-testid="markets-panel"]')!.focus());
  const pickedRow = () => $('tr[aria-selected="true"]')?.dataset.symbol;

  it('from the panel, ↓ picks the next market as a press on it does, the focus on its key; ↑ goes back; the ends stop', () => {
    render(<Desk />);
    panelFocused();
    const down = press({ key: 'ArrowDown' });
    expect(down.defaultPrevented).toBe(true);
    expect(chosen).toEqual(['ETH-PERP']);
    expect(pickedRow()).toBe('ETH-PERP');
    expect(document.activeElement).toBe(button('ETH-PERP · TEST Venue'));
    expect(JSON.parse(localStorage.getItem('intafaced.customer.perps.recent.v1')!)).toEqual(['ETH-PERP']);
    press({ key: 'ArrowDown' });
    expect(chosen).toEqual(['ETH-PERP']);
    press({ key: 'ArrowUp' });
    expect(chosen).toEqual(['ETH-PERP', 'BTC-PERP']);
    expect(pickedRow()).toBe('BTC-PERP');
    press({ key: 'ArrowUp' });
    expect(chosen).toEqual(['ETH-PERP', 'BTC-PERP']);
  });

  it('walks only the rows of the picked market’s kind: a spot pair or an unlisted symbol is stepped over, never opened', () => {
    state.lists = [
      {
        id: 'mine',
        name: 'Majors',
        flag: null,
        sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['BTC-PERP', 'PURR-USDC', 'BTC/USDT', 'ETH-PERP'] }],
      },
    ] satisfies WatchlistsValue;
    state.layoutList = 'mine';
    render(<Desk />);
    expect(rowIds()).toEqual(['BTC-PERP', 'PURR-USDC', 'BTC/USDT', 'ETH-PERP']);
    panelFocused();
    press({ key: 'ArrowDown' });
    expect(chosen).toEqual(['ETH-PERP']);
    expect(state.navigated).toEqual([]);
    expect($('[data-testid="perps-watchlist-notice"]')).toBeNull();
  });

  it('does nothing with Shift (the panel keys), Alt (the layouts), Ctrl or ⌘ held, nor in the tabs, which walk their own', () => {
    render(<Desk />);
    panelFocused();
    for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      press({ key: 'ArrowDown', ...init });
    }
    expect(chosen).toEqual([]);
    act(() =>
      $<HTMLElement>('[data-testid="perps-markets-tabs"] [aria-checked="true"], [data-testid="perps-markets-tabs"] button')!.focus(),
    );
    press({ key: 'ArrowDown' });
    expect(chosen).toEqual([]);
  });

  it('does nothing outside a panel, nor with the desk’s keys switched off', () => {
    render(<Desk />);
    const outside = document.createElement('button');
    document.body.append(outside);
    act(() => outside.focus());
    expect(press({ key: 'ArrowDown' }).defaultPrevented).toBe(false);
    outside.remove();
    panelFocused();
    savePreferences({ deskKeys: false });
    try {
      expect(press({ key: 'ArrowDown' }).defaultPrevented).toBe(false);
      expect(chosen).toEqual([]);
    } finally {
      savePreferences({ deskKeys: true });
    }
  });
});

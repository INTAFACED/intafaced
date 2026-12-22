// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { TableViewsProvider, type TableViews } from '../../venue/table-view';
import { DeskMarkets } from './DeskMarkets';
import { TickPrice } from './market-figures';
import { calmly } from './markets-hands';
import type { TableView } from '@intafaced/ui/lit/templates';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from '../futures/desk-view';
import { accountSheetAsked, accountSheetHref } from './account-sheet-address';
import { AccountInfo, todayChange } from './DeskAccount';
import { panelKey } from './frame/frame-keys';
import { savePreferences } from '../../../../shared/preferences';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { moveSince } from '../../../../data/venue-market-states';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';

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

vi.mock('../../../watchlists', async (original) => {
  const real = await original<typeof import('../../../watchlists')>();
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
vi.mock('../../venue/live-market', () => ({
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
  ...moveSince(fig.open, fig.mark),
  ...fig,
});
const LOADING = { status: 'loading' as const };
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key === 'venue-tickers')
        return stableSnap('tickers', { status: 'ready', asOf: 0, data: { asOf: '2026-12-07T09:00:00Z', value: state.tickers } });
      if (key === 'venue-market-states')
        return state.states ? stableSnap('states', { status: 'ready', asOf: 0, data: state.states }) : LOADING;
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const onPopState = () => {
  state.navigated.push(location.pathname + location.search);
};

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
  setDefaultPoller(testPoller);
  snapCache.clear();
  history.replaceState(null, '', '/trade/futures');
  window.addEventListener('popstate', onPopState);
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
  window.removeEventListener('popstate', onPopState);
  setDefaultPoller(null);
});

function withProviders(node: React.ReactElement) {
  return (
    <TestSessionProvider value={state.session}>
      <TestVenueProvider
        read={(_load: unknown, key: string) => ({
          data: state.polled[key] ?? null,
          failure: state.polledFailure[key] ?? null,
          reload: vi.fn(),
        })}
      >
        {node}
      </TestVenueProvider>
    </TestSessionProvider>
  );
}

function render(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  act(() => mounted.render(withProviders(node)));
}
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
const $ = <T extends Element = HTMLElement>(css: string) => document.body.querySelector<T>(css);
const $$ = (css: string) => [...document.body.querySelectorAll<HTMLElement>(css)];
const button = (name: string) => $$('button, a').find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
const click = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  act(() => (el as HTMLElement).click());
};
const rowItem = (symbol: string, words: string) => {
  const key = button(`More for ${symbol}`);
  if (key?.getAttribute('aria-expanded') !== 'true') click(key);
  return [...($$('[role="menu"]').at(-1)?.querySelectorAll('[role="menuitem"]') ?? [])].find((item) => item.textContent?.startsWith(words));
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
    expect(picked.textContent).toContain('97,000.5');
    expect(picked.textContent).toContain('0.00125%');
    expect($('tr[data-symbol="ETH-PERP"]')!.textContent).toContain('-0.002%');
    expect(cell('ETH-PERP', 'Open interest')).toBe('3.1M');
    expect(cell('BTC-PERP', 'Open interest')).toBe('970.0K');
    expect($$('[data-testid="venue-contract-list"] [data-testid="venue-test"]')).toHaveLength(0);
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
    click([...host.querySelectorAll('[role="menuitemradio"]')][3]);
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    const funding = () => button('Sort by Funding')!;
    click(funding());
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
    expect(button('Remove ETH-PERP from Perpetuals')).toBeUndefined();
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][3]);
    expect(rowItem('ETH-PERP', 'Move up')?.getAttribute('aria-disabled')).toBe('true');
    click(rowItem('PURR-USDC', 'Remove from Majors'));
    await flush();
    act(() => root!.render(withProviders(column())));
    click(rowItem('BTC-PERP', 'Move up'));
    await flush();

    const gone = root!;
    act(() => gone.unmount());
    state.lists = JSON.parse(JSON.stringify(state.lists));
    render(column());
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Majors');
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    click(button('Mark'));
    expect(rowItem('ETH-PERP', 'Move up')?.getAttribute('aria-disabled')).toBe('true');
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
    const group = $('[role="group"][aria-label="Sort the list"]')!;
    expect(group).not.toBeNull();
    expect(group.closest('table')).toBeNull();
    const keys = () => [...group.querySelectorAll<HTMLButtonElement>('button')];
    expect(keys().map((k) => k.textContent)).toEqual(['Market', '24h chg', '24h %', 'Mark', 'Volume', 'Funding', 'Open interest']);
    expect(keys().every((k) => k.getAttribute('aria-pressed') === 'false')).toBe(true);
    const key = (name: string) => keys().find((k) => k.textContent === name)!;
    click(key('Open interest'));
    expect(rowIds()).toEqual(['ETH-PERP', 'BTC-PERP']);
    expect(key('Open interest').getAttribute('aria-pressed')).toBe('true');
    expect(key('Open interest').getAttribute('aria-description')).toBe('Highest first');
    expect(button('Sort by Open interest')!.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    click(key('Open interest'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(key('Open interest').getAttribute('aria-description')).toBe('Lowest first');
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
      ['Gainers', 'false'],
      ['Losers', 'false'],
      ['Majors', 'false'],
    ]);
    click([...menu.querySelectorAll('[role="menuitemradio"]')][3]);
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
    expect($('[role="menu"] [role="alert"]')?.textContent).toContain('Your watchlists didn’t load.');
    expect(button('Try again')).toBeDefined();
  });
});

describe('the switcher’s lists: the venue’s, Gainers, Losers and Favourites (#13043, #12921)', () => {
  const items = () => $$('[data-testid="perps-watchlist-menu"] [role="menuitemradio"]');
  const tab = (name: string) => {
    if (!$('[data-testid="perps-watchlist-menu"]')) click($('[data-testid="perps-watchlist-switch"]'));
    return items().find((b) => b.textContent === name)!;
  };
  const pressed = () => {
    const opened = !$('[data-testid="perps-watchlist-menu"]');
    if (opened) click($('[data-testid="perps-watchlist-switch"]'));
    const on = items()
      .filter((b) => b.getAttribute('aria-checked') === 'true')
      .map((b) => b.textContent);
    if (opened) click($('[data-testid="perps-watchlist-switch"]'));
    return on;
  };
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

  it('sit in the list name’s switcher, no tabs under it, the venue’s perpetuals checked', () => {
    render(column());
    expect($('[data-testid="perps-markets-tabs"]')).toBeNull();
    expect($('[role="radiogroup"], [role="tablist"]')).toBeNull();
    click($('[data-testid="perps-watchlist-switch"]'));
    expect(items().map((b) => b.textContent)).toEqual(['Perpetuals', 'Gainers', 'Losers', 'Favourites']);
    click($('[data-testid="perps-watchlist-switch"]'));
    expect(pressed()).toEqual(['Perpetuals']);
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
    click(tab('Perpetuals'));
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
    expect(empty()).toBe('No market here shows a gain over the last 24 hours.');
    click(tab('Losers'));
    expect(empty()).toBe('No market here shows a loss over the last 24 hours.');
  });

  it('on the spot desk, All is the spot list and an empty Gainers or Losers names spot pairs, not perpetuals', () => {
    state.layoutList = 'venue-spot';
    render(<Column selected={BTC} kind="spot" />);
    expect(pressed()).toEqual(['Spot']);
    click(tab('Gainers'));
    expect(state.layoutList).toBe('venue-gainers');
    expect(empty()).toBe('No spot market here shows a gain over the last 24 hours.');
    click(tab('Losers'));
    expect(empty()).toBe('No spot market here shows a loss over the last 24 hours.');
    click(tab('Spot'));
    expect(state.layoutList).toBe('venue-spot');
  });

  it('a person with lists of their own picks each by its name, in Favourites’ place, with its own rows and keys', () => {
    state.lists = [MAJORS] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    expect(items().map((b) => b.textContent)).toEqual(['Perpetuals', 'Gainers', 'Losers', 'Majors']);
    click(items()[3]);
    expect(state.layoutList).toBe('mine');
    expect(pressed()).toEqual(['Majors']);
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Majors');
    expect(rowIds()).toEqual(['ETH-PERP', 'PURR-USDC']);
    expect(rowItem('ETH-PERP', 'Remove from Majors')).toBeDefined();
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
    expect(pressed()).toEqual(['Watchlist']);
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
});

describe('the market search', () => {
  const open = () => click($('[data-testid="perps-watchlist-add"]'));
  const search = () => $('[data-testid="perps-market-search"]')!;
  const groupSymbols = (name: string) =>
    [...search().querySelectorAll(`section[aria-label="${name}"] li`)].map((li) => li.getAttribute('data-symbol'));

  it('opens with the search field, the All, Perps and Spot chips, then Recent and Popular by open interest value', () => {
    localStorage.setItem('intafaced.customer.perps.recent.v1', JSON.stringify(['ETH-PERP']));
    render(column());
    open();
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

  it('signed out, it opens a perpetual here and a spot pair on its own desk', () => {
    state.session = { api: {}, userId: null };
    state.status = 'signed-out';
    render(column());
    open();
    expect($('[data-testid="perps-market-search"] a[aria-label="Open PURR-USDC on its spot desk"]')?.getAttribute('href')).toBe(
      '/trade/spot/PURR-USDC',
    );
    click(button('Open ETH-PERP'));
    expect(chosen).toEqual(['ETH-PERP']);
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
    const btc = search().querySelector<HTMLButtonElement>('section[aria-label="Popular"] li[data-symbol="BTC-PERP"] .pdm-hit-open')!;
    expect(btc.disabled).toBe(true);
    expect(btc.getAttribute('aria-label')).toBe('BTC-PERP is on Majors');
    click(eth);
    await flush();
    expect(chosen).toEqual([]);
    expect($('[data-testid="perps-market-search"]')).toBeNull();
    act(() => root!.render(withProviders(column())));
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
    act(() => root!.render(withProviders(column())));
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

  it('the list draws no magnifier of its own: the "+" is its one key into the search (#12921, S01)', () => {
    render(column());
    expect($('[data-testid="perps-market-search-open"]')).toBeNull();
    expect(button('Search markets')).toBeUndefined();
    open();
    expect($('[data-testid="perps-market-search"]')).not.toBeNull();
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
    act(() => root!.render(withProviders(column())));
    expect($('[data-testid="perps-watchlist-switch"]')?.textContent).toBe('Watchlist');
    expect(rowIds()).toEqual(['ETH-PERP']);
  });

  it('adds to the list on screen, marks a market already on it, and names a refused save', async () => {
    state.lists = [
      { id: 'mine', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols: ['ETH-PERP'] }] },
    ] satisfies WatchlistsValue;
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click([...host.querySelectorAll('[role="menuitemradio"]')][3]);
    expect($('[data-testid="perps-watchlist-add"]')?.getAttribute('aria-label')).toBe('Add a market to Majors');
    open();
    const on = button('ETH-PERP is on Majors') as HTMLButtonElement;
    expect(on.disabled).toBe(true);
    state.commitOutcome = { ok: false, code: 'preferences.conflict' };
    click(button('Add BTC-PERP to Majors'));
    await flush();
    expect($('[data-testid="perps-watchlist-notice"]')?.textContent).toBe('The list wasn’t saved. Try again.');
    state.commitOutcome = { ok: true };
    open();
    click(button('Add BTC-PERP to Majors'));
    await flush();
    act(() => root!.render(withProviders(column())));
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
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('+69.417 (+4.08%)');
    expect($('[data-testid="perps-account-today"]')?.getAttribute('data-sign')).toBe('up');
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One day');
    expect(panel.querySelector('[data-testid="venue-test"]')).toBeNull();
    click(button('One week'));
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One week');
    expect(panel.querySelector('figure')?.getAttribute('data-empty')).toBeNull();
    expect($$('[data-testid="perps-account-money"] > div').map((row) => row.textContent)).toEqual([
      'Free to trade1.00',
      'Margin in use0.00',
    ]);
    expect(button('Deposit')?.getAttribute('href')).toBe('/trade/futures?open=account');
  });

  it('offers 3M, YTD and 1Y only where the venue’s whole history shows them truly', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:all`] = history('all', ['1', '2'], null);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($$('[data-lit-segmented="ranges"] button').map((b) => b.textContent)).toEqual(['1D', '1W', '1M', 'All']);
  });

  it('a range the venue publishes no history for says so in the chart, not as a read problem; no day series, no change', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', null, null);
    state.polledFailure[`perps-account-history:${OWNER}:month`] = { ok: false, code: 'trade.venue.not_offered', message: 'not offered' };
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('Unavailable');
    click(button('One month'));
    expect(host.querySelector('figure')?.textContent).toBe('No history for this range');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('today’s % is the change over the venue’s own account value at the point the day is taken from, else none (#12900)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['2000', '1950'], ['10', '-40']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today-pct"]')?.textContent).toBe('(−2.50%)');
    expect($('[data-testid="perps-account-today"]')?.getAttribute('data-sign')).toBe('down');
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', null, ['10', '-40']);
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('−50.00');
    expect($('[data-testid="perps-account-today-pct"]')).toBeNull();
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
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe(`${HIDDEN_MASK} (${HIDDEN_MASK})`);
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
    expect(host.querySelector('h2')?.textContent?.trim()).toBe('Perp account');
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe('0.00 USDC');
    expect(host.textContent).not.toContain('USDC-PERP');
  });

  it('today’s change still being read, or not read, never says the venue publishes none (#12978)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('Loading…');
    state.polledFailure[`perps-account-history:${OWNER}:day`] = { ok: false, code: 'trade.venue.venue_down', message: 'down' };
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('Unavailable Try again');
  });

  it('Deposit keeps the desk’s market and asks for the move-money sheet; with no wallet yet the panel says the sheet waits for one', () => {
    window.history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP');
    render(<AccountInfo status={STATUS} owner={null} />);
    expect(button('Deposit')?.getAttribute('href')).toBe('/trade/futures?symbol=ETH-PERP&open=account');
    expect($('[data-testid="perps-account-move-waits"]')).toBeNull();
    window.history.replaceState(null, '', '/trade/futures?symbol=ETH-PERP&open=account');
    render(<AccountInfo status={STATUS} owner={null} />);
    expect($('[data-testid="perps-account-move-waits"]')?.textContent).toBe('Connect the wallet you trade with to move money.');
    render(<AccountInfo status={STATUS} owner={OWNER} />);
    expect($('[data-testid="perps-account-move-waits"]')).toBeNull();
    window.history.replaceState(null, '', '/trade/futures');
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
    expect(of(yesterday, { at: '2026-11-30T22:40:00.000Z', value: '0.1' }, at('01:00', '0.2'), at('12:00', '0.3'))).toBe('0.2');
    expect(of(yesterday, { at: '2026-11-30T22:00:00.000Z', value: '0.1' }, at('01:20', '0.2'), at('12:00', '0.3'))).toBe('0.1');
    expect(of(yesterday, at('01:31', '0.2'), at('12:00', '0.3'))).toBeNull();
    expect(of({ at: '2026-11-30T22:29:00.000Z', value: '0.1' }, at('12:00', '0.3'))).toBeNull();
    expect(of(at('12:00', '5'))).toBeNull();
    expect(todayChange({ known: false })).toBeNull();
    expect(todayChange(null)).toBeNull();
  });
});

describe('J-12921 Select row: ↑ and ↓ pick the row before or after the picked one (S08)', () => {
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

  it('does nothing with Shift (the panel keys), Alt (the layouts), Ctrl or ⌘ held', () => {
    render(<Desk />);
    panelFocused();
    for (const init of [{ shiftKey: true }, { altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      press({ key: 'ArrowDown', ...init });
    }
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

describe('a person’s own list on the wide desk', () => {
  const mine = (symbols: string[]) =>
    [
      { id: 'mine', name: 'Majors', flag: null, sections: [{ id: 'main', title: 'Main', collapsed: false, symbols }] },
    ] satisfies WatchlistsValue;
  const held = () => (state.lists as WatchlistsValue)[0]?.sections[0]?.symbols;
  const rowOf = (symbol: string) => $(`tr[data-symbol="${symbol}"]`)!;
  const press = (at: Element, init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => void at.dispatchEvent(e));
    return e;
  };
  const notice = () => $('[data-testid="perps-watchlist-notice"]')?.textContent;
  const again = () => act(() => root!.render(withProviders(column())));
  beforeEach(() => {
    state.lists = mine(['BTC-PERP', 'ETH-PERP', 'PURR-USDC']);
    state.layoutList = 'mine';
  });

  // Catches: ↓ on a market that scrolls the page and opens nothing where the watchlist stands outside the desk grid; the grid's own keys hide it everywhere else.
  it('↓ on a focused row opens the next market with no desk grid around the widget', () => {
    render(column());
    act(() => rowOf('BTC-PERP').focus());
    expect(press(rowOf('BTC-PERP'), { key: 'ArrowDown' }).defaultPrevented).toBe(true);
    expect(chosen).toEqual(['ETH-PERP']);
  });

  // Catches: Alt with ↓ opening the next market instead of moving this one, so the next order goes to a market nobody chose.
  it('Alt with ↓ moves the focused market one place down and says where it is', async () => {
    render(column());
    act(() => rowOf('BTC-PERP').focus());
    press(rowOf('BTC-PERP'), { key: 'ArrowDown', altKey: true });
    await flush();
    expect(held()).toEqual(['ETH-PERP', 'BTC-PERP', 'PURR-USDC']);
    expect(chosen).toEqual([]);
    expect(host.textContent).toContain('BTC-PERP is now 2 of 3.');
  });

  // Catches: a market taken off a list by one key with no way back, or put back at the end of a list somebody ordered by hand.
  it('Delete takes the focused market off, and Undo puts it back in its place', async () => {
    render(column());
    press(rowOf('ETH-PERP'), { key: 'Delete' });
    await flush();
    expect(held()).toEqual(['BTC-PERP', 'PURR-USDC']);
    expect(notice()).toBe('ETH-PERP is off Majors.');
    click($('[data-testid="perps-watchlist-undo"]'));
    await flush();
    expect(held()).toEqual(['BTC-PERP', 'ETH-PERP', 'PURR-USDC']);
    expect(notice()).toBeUndefined();
  });

  // Catches: a sorted view saved over the order a trader made by hand; both are valid lists of the same markets.
  it('a sorted list keeps the hand-made order: moving waits, and My order shows it again', async () => {
    render(column());
    expect($('[data-testid="perps-watchlist-own-order"]')).toBeNull();
    click(button('Sort by Open interest'));
    expect(rowIds()[0]).toBe('ETH-PERP');
    press(rowOf('ETH-PERP'), { key: 'ArrowDown', altKey: true });
    await flush();
    expect(state.commits).toEqual([]);
    expect(notice()).toBe('Majors is sorted. Press My order to move its markets.');
    click($('[data-testid="perps-watchlist-own-order"]'));
    expect(rowIds()).toEqual(['BTC-PERP', 'ETH-PERP', 'PURR-USDC']);
  });

  // Catches: a dropped drag still saving, or the end of a drag opening the market under it, so the next order goes to another market.
  it('a market dragged past another lands there; Escape on the way leaves the list alone', async () => {
    render(column());
    $$('tr[data-symbol]').forEach((row, at) => {
      row.getBoundingClientRect = () => ({ top: at * 40, height: 40, bottom: at * 40 + 40, left: 0, right: 300 }) as DOMRect;
    });
    const point = (type: string, y: number, at: EventTarget = window) =>
      act(() => void at.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: 10, clientY: y, pointerType: 'mouse' })));
    point('pointerdown', 10, rowOf('BTC-PERP').querySelector('td')!);
    point('pointermove', 70);
    expect(rowOf('PURR-USDC').dataset.drop).toBe('before');
    press(document.body, { key: 'Escape' });
    point('pointerup', 70);
    await flush();
    expect(state.commits).toEqual([]);
    point('pointerdown', 10, rowOf('BTC-PERP').querySelector('td')!);
    point('pointermove', 115);
    point('pointerup', 115);
    await flush();
    expect(held()).toEqual(['ETH-PERP', 'PURR-USDC', 'BTC-PERP']);
    expect(chosen).toEqual([]);
  });

  // Catches: a whole list lost to one press: Undo that brings back an empty list, or leaves the widget on another one.
  it('a list can be deleted from its menu, and Undo brings it back and shows it', async () => {
    render(column());
    click($('[data-testid="perps-watchlist-switch"]'));
    click($('[data-testid="perps-watchlist-delete"]'));
    await flush();
    expect(state.lists).toEqual([]);
    expect(state.layoutList).toBe('venue-perpetuals');
    click($('[data-testid="perps-watchlist-undo"]'));
    await flush();
    again();
    expect(held()).toEqual(['BTC-PERP', 'ETH-PERP', 'PURR-USDC']);
    expect(state.layoutList).toBe('mine');
  });

  // Catches: / opening the wrong market, because the guess at a misspelled name isn't said to be a guess or a held market comes after a stranger.
  it('/ finds any market from the list and Enter opens it, the nearest spelling too, with the held market first', () => {
    state.polled = { 'p:0xabc:true': { asOf: '', value: [{ symbol: 'ETH-PERP', size: '-2' }] } };
    render(<TestVenueProvider owner="0xabc">{column()}</TestVenueProvider>);
    press(rowOf('BTC-PERP'), { key: '/' });
    const popup = $('[data-testid="perps-market-search"]')!;
    const field = popup.querySelector('input')!;
    expect(popup.querySelector('section')?.getAttribute('aria-label')).toBe('Held');
    type(field, 'etherium');
    expect(popup.querySelector('section')?.getAttribute('aria-label')).toBe('Nearest spelling');
    press(field, { key: 'Enter' });
    expect(chosen).toEqual(['ETH-PERP']);
    expect($('[data-testid="perps-market-search"]')).toBeNull();
  });

  // Catches: adding a market that opens it instead, so the ticket changes market while a trader fills a list.
  it('Enter in the add search adds a market and stays for the next one', async () => {
    state.lists = mine(['BTC-PERP']);
    render(column());
    click($('[data-testid="perps-watchlist-add"]'));
    const field = $('[data-testid="perps-market-search"] input') as HTMLInputElement;
    type(field, 'eth');
    press(field, { key: 'Enter' });
    await flush();
    type(field, 'purr');
    press(field, { key: 'Enter' });
    await flush();
    expect(held()).toEqual(['BTC-PERP', 'ETH-PERP', 'PURR-USDC']);
    expect($('[data-testid="perps-market-search"]')).not.toBeNull();
    expect(chosen).toEqual([]);
  });

  // Catches: a price that fell drawn as a rise, or a repeated price flashing as if the market had traded; the figure is right either way.
  it('a new price tints only the digits that changed; a repeated one tints nothing', () => {
    const priced = (mark: string) => {
      state.tickers = { 'BTC-PERP': ticker('BTC-PERP', { mark }) };
    };
    priced('97000.5');
    render(column());
    expect($('.pdm-tick')).toBeNull();
    const line = document.body.appendChild(document.createElement('p'));
    const price = createRoot(line);
    act(() => price.render(<TickPrice value="97000.5" />));
    act(() => price.render(<TickPrice value="97012.5" />));
    expect([$('.pdm-tick')?.textContent, $('.pdm-tick')?.dataset.way]).toEqual(['12.5', 'up']);
    act(() => price.render(<TickPrice value="97012.1" />));
    expect([$('.pdm-tick')?.textContent, $('.pdm-tick')?.dataset.way]).toEqual(['1', 'down']);
    act(() => price.render(<TickPrice value={null} />));
    expect(line.textContent).toBe('—');
    act(() => price.unmount());
    line.remove();
  });
});

describe('frames from the venue', () => {
  // Catches: the newest price dropped at the end of a burst, so a quiet market keeps showing an old one; every price shown is a real one.
  it('the first shows at once, then the newest four times a second', () => {
    vi.useFakeTimers();
    const shown: number[] = [];
    const calm = calmly<number>(
      (n) => shown.push(n),
      () => 'price',
      250,
    );
    for (let n = 1; n <= 10; n += 1) calm.hear(n);
    expect(shown).toEqual([1]);
    vi.advanceTimersByTime(250);
    expect(shown).toEqual([1, 10]);
    calm.hear(11);
    calm.stop();
    vi.advanceTimersByTime(1_000);
    expect(shown).toEqual([1, 10]);
    vi.useRealTimers();
  });
});

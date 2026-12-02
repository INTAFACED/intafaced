// @vitest-environment happy-dom
// The perp desk's markets column (the watchlist: switcher, numbered rows, sorting, the picked row, + Add; the market
// search with its chips and groups) and its top bar's account chip (equity, today's change, the value over a range) and
// Hotkeys entry, each driven as a person does, against the venue's own figures.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchlistsValue } from '@intafaced/contracts/watchlists-preferences';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { DeskMarkets } from './DeskMarkets';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { DeskViewProvider } from '../futures/desk-view';
import { AccountChip, HotkeysEntry, todayChange } from './DeskAccount';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  session: { api: {}, userId: 'user-1' as string | null },
  lists: [] as unknown[],
  status: 'ready' as string,
  commits: [] as unknown[],
  commitOutcome: { ok: true } as { ok: true } | { ok: false; code: string },
  navigated: [] as string[],
  polled: {} as Record<string, unknown>,
  polledFailure: {} as Record<string, unknown>,
}));

vi.mock('../../../features/session/session', () => ({ useSession: () => state.session }));
vi.mock('../../../app/location', () => ({ navigate: (to: string) => state.navigated.push(to) }));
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
vi.mock('../../../features/trade/venue/shared-read', () => ({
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
  state.polled = {};
  state.polledFailure = {};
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
const column = (selected = BTC) => (
  <DeskMarkets status={STATUS} listing={LISTING} perps={PERPS} market={selected} choose={(s) => chosen.push(s)} />
);
// The page, not the column's host: the market search is the kit's popover, drawn in a portal over the workspace.
const $ = <T extends Element = HTMLElement>(css: string) => document.body.querySelector<T>(css);
const $$ = (css: string) => [...document.body.querySelectorAll<HTMLElement>(css)];
const button = (name: string) => $$('button, a').find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
const click = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  act(() => (el as HTMLElement).click());
};
const rowIds = () => $$('[role="grid"] tbody tr[data-symbol]').map((r) => r.dataset.symbol);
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
    // Open interest grouped as the Mark column is, never the venue's raw decimal.
    expect($('tr[data-symbol="ETH-PERP"]')!.textContent).toContain('1,000');
    expect($('tr[data-symbol="ETH-PERP"]')!.textContent).not.toContain('1000');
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

  it('on a phone, where the headers step aside, a Sort group of its own sorts by market, mark, funding or open interest (#12251)', () => {
    render(column());
    // The group sits outside the table, so hiding the header row on a phone leaves it standing.
    const group = $('[role="group"][aria-label="Sort the list"]')!;
    expect(group).not.toBeNull();
    expect(group.closest('table')).toBeNull();
    const keys = () => [...group.querySelectorAll<HTMLButtonElement>('button')];
    expect(keys().map((k) => k.textContent)).toEqual(['Market', 'Mark', 'Funding', 'Open interest']);
    expect(keys().every((k) => k.getAttribute('aria-pressed') === 'false')).toBe(true);
    const key = (name: string) => keys().find((k) => k.textContent === name)!;
    // Open interest: highest first (ETH 1000 over BTC 10), the key pressed and saying which way, the header agreeing.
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

describe('the account chip', () => {
  const OWNER = '0xabc';
  const summary = {
    venueId: 'test-venue',
    asOf: '2026-12-01T08:00:00Z',
    value: { asset: 'USDC', equity: '1769.417', free: '1', usedMargin: '0', maintenanceMargin: '0', marginRatio: { known: false } },
  };
  const history = (range: string, value: string[] | null, pnl: string[] | null) => ({
    venueId: 'test-venue',
    asOf: '2026-12-01T08:00:00Z',
    value: {
      range,
      asset: 'USDC',
      accountValue: value ? { known: true, value: value.map((v, i) => ({ at: `2026-12-01T0${i}:00:00Z`, value: v })) } : { known: false },
      pnl: pnl ? { known: true, value: pnl.map((v, i) => ({ at: `2026-12-01T0${i}:00:00Z`, value: v })) } : { known: false },
    },
  });

  it('shows the equity on the chip and opens the summary: equity, today’s change exact, the value over a range', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['1700', '1769.417'], ['-13240.583', '-13171.166']);
    state.polled[`perps-account-history:${OWNER}:week`] = history('week', ['1500', '1600', '1769.417'], ['0', '1']);
    render(<AccountChip status={STATUS} owner={OWNER} />);
    const chip = $('[data-testid="perps-account-chip"]')!;
    expect(chip.getAttribute('aria-label')).toBe('Venue account, equity 1,769.417 USDC');
    expect(chip.textContent).toBe('1,769.417 USDC');
    click(chip);
    const panel = $('[data-testid="perps-account-panel"]')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe('1,769.417 USDC');
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('+69.417 USDC today');
    expect($('[data-testid="perps-account-today"]')?.getAttribute('data-sign')).toBe('up');
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One day');
    expect(panel.querySelector('[data-testid="venue-test"]')).not.toBeNull();
    click(button('One week'));
    expect(panel.querySelector('[aria-label^="Account value over"]')?.getAttribute('aria-label')).toBe('Account value over One week');
    expect(panel.querySelector('figure')?.getAttribute('data-empty')).toBeNull();
    act(() => panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect($('[data-testid="perps-account-panel"]')).toBeNull();
  });

  it('a range the venue publishes no history for says so in the chart, not as a read problem; no day series, no change', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', null, null);
    state.polledFailure[`perps-account-history:${OWNER}:month`] = { ok: false, code: 'trade.venue.not_offered', message: 'not offered' };
    render(<AccountChip status={STATUS} owner={OWNER} />);
    click($('[data-testid="perps-account-chip"]'));
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe('The venue publishes no change for today.');
    click(button('One month'));
    expect($('[data-testid="perps-account-panel"] figure')?.textContent).toBe('The venue publishes no account value for this range.');
    expect($('[data-testid="perps-account-panel"] [role="alert"]')).toBeNull();
  });

  it('privacy mode masks the equity on the chip and in its panel, today’s change and the value readout (#12224)', () => {
    state.polled[`perps-account-summary:${OWNER}`] = summary;
    state.polled[`perps-account-history:${OWNER}:day`] = history('day', ['1700', '1769.417'], ['-13240.583', '-13171.166']);
    render(
      <DeskViewProvider value={{ hideBalances: true }}>
        <AccountChip status={STATUS} owner={OWNER} />
      </DeskViewProvider>,
    );
    const chip = $('[data-testid="perps-account-chip"]')!;
    expect(chip.textContent).toBe(`${HIDDEN_MASK} USDC`);
    expect(chip.getAttribute('aria-label')).toBe(`Venue account, equity ${HIDDEN_MASK} USDC`);
    click(chip);
    expect($('[data-testid="perps-account-equity"]')?.textContent).toBe(`${HIDDEN_MASK} USDC`);
    expect($('[data-testid="perps-account-today"]')?.textContent).toBe(`${HIDDEN_MASK} USDC today`);
    const plot = $('[data-testid="perps-account-panel"] .lt-timeline-plot')!;
    act(() => plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    const readout = $('[data-testid="perps-account-panel"] .lt-timeline-readout')!;
    expect(readout.textContent).toContain(HIDDEN_MASK);
    const text = $('[data-testid="perps-account-panel"]')!.textContent ?? '';
    for (const figure of ['1,769.417', '1769.417', '69.417', '1,700', '1700']) expect(text).not.toContain(figure);
  });

  it('with no wallet the chip says Account and its panel says what would show', () => {
    render(<AccountChip status={STATUS} owner={null} />);
    expect($('[data-testid="perps-account-chip"]')?.getAttribute('aria-label')).toBe('Account');
    click($('[data-testid="perps-account-chip"]'));
    expect($('[data-testid="perps-account-panel"]')?.textContent).toContain('Connect the wallet your venue account belongs to');
    expect($('[data-testid="perps-account-equity"]')).toBeNull();
  });

  it('today’s change is the day’s P&L, last less first, exact', () => {
    expect(todayChange({ known: true, value: [{ value: '-13240.583' }, { value: '-13240.6' }] })).toBe('-0.017');
    expect(todayChange({ known: true, value: [{ value: '0.1' }, { value: '0.3' }] })).toBe('0.2');
    expect(todayChange({ known: true, value: [{ value: '5' }] })).toBeNull();
    expect(todayChange({ known: false })).toBeNull();
    expect(todayChange(null)).toBeNull();
  });
});

describe('the Hotkeys entry', () => {
  it('opens the desk’s keyboard shortcuts, the same dialog as the settings menu’s', () => {
    render(<HotkeysEntry />);
    click($('[data-testid="perps-hotkeys"]'));
    const dialog = $('[data-testid="perps-shortcuts"]')!;
    expect(dialog.textContent).toContain('Keyboard shortcuts');
    expect([...dialog.querySelectorAll('dt')].map((d) => d.textContent)).toEqual([
      'Remove the selected drawing',
      'Undo',
      'Redo',
      'Stop placing a drawing, or let go of the selected one',
      'Move the chart ten bars back or forward',
      'Zoom in or out',
      'Show the newest bars again',
    ]);
    click(button('Close keyboard shortcuts'));
    expect($('[data-testid="perps-shortcuts"]')).toBeNull();
  });
});

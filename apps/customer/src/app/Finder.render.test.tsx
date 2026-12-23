// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permissions, Storage } from 'happy-dom';
import { TestSessionProvider } from '../features/session';
import { createApiClient } from '../shared/api';
import { createPoller, setDefaultPoller } from '../data/poll';
import { barSlot } from '../shared/bar-slots';
import { currentPreferences, savePreferences } from '../shared/preferences';
import { Shell } from './Shell';
import { CommandSource, useCommandValue } from '../shared/command-values';
import { useOneClickPressed } from '../shared/one-click-press';
import { TopSearch, useHeldSearch } from './TopSearch';
import { useLocation } from './location';
import { VenueOwnerContext } from '../features/trade/venue/VenueKit';
import { TestVenueProvider } from '../features/trade/venue/venue.testkit';
import { takeDeskAsk } from '../shared/desk-ask';
import Activity from '../features/money/screen/Activity';

const FIXED_NOW = 1_797_206_400_000;
const finderCss = readFileSync(resolve(process.cwd(), 'src/app/finder.css'), 'utf8');

let host: HTMLDivElement;
let root: Root;
const fetcher = vi.fn();

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const portal = () => document.body.querySelector<HTMLElement>('.finder-portal');
const scrim = () => document.body.querySelector<HTMLElement>('.finder-scrim');
const searchInput = () => document.body.querySelector<HTMLInputElement>('input[name="global-search"]')!;
const widgets = () => document.body.querySelector<HTMLElement>('[data-testid="finder-widgets"]');
const trigger = () => host.querySelector<HTMLButtonElement>('button.tb-search')!;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const venueMarket = (symbol: string, baseAsset: string, kind: 'spot' | 'perpetual' = 'perpetual') => ({
  symbol,
  kind,
  baseAsset,
  quoteAsset: 'USDC',
  tickSize: '0.1',
  lotSize: '0.001',
  status: 'trading',
  session: { known: false },
  listing: { opensAt: '2026-11-24T09:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false },
});

const venueTicker = (symbol: string, last: string, changePct: string, quoteVolume: string) => ({
  symbol,
  last,
  high: null,
  low: null,
  baseVolume: null,
  quoteVolume,
  bid: null,
  ask: null,
  spread: null,
  changePct,
});

const candle = (hour: number, close: string) => ({
  openAt: `2026-12-01T${String(hour).padStart(2, '0')}:00:00.000Z`,
  openPrice: close,
  highPrice: close,
  lowPrice: close,
  closePrice: close,
  baseVolume: '1',
});

function installVenueWorld(options: { withCandles?: boolean; withPortfolio?: boolean } = {}) {
  const markets = [
    venueMarket('BTC-PERP', 'BTC', 'perpetual'),
    venueMarket('ETH-PERP', 'ETH', 'perpetual'),
    venueMarket('SOL-PERP', 'SOL', 'perpetual'),
    venueMarket('HYPE-PERP', 'HYPE', 'perpetual'),
    venueMarket('xyz:GOLD-PERP', 'xyz:GOLD', 'perpetual'),
    venueMarket('xyz:NVDA-PERP', 'xyz:NVDA', 'perpetual'),
    venueMarket('ARB-PERP', 'ARB', 'perpetual'),
    venueMarket('AVAX-USDC', 'AVAX', 'spot'),
  ];
  const tickers: Record<string, ReturnType<typeof venueTicker>> = {
    'BTC-PERP': venueTicker('BTC-PERP', '94218.50', '0.0413', '980000000'),
    'ETH-PERP': venueTicker('ETH-PERP', '3412.20', '0.0380', '640000000'),
    'SOL-PERP': venueTicker('SOL-PERP', '218.42', '0.0642', '420000000'),
    'HYPE-PERP': venueTicker('HYPE-PERP', '31.85', '0.0391', '310000000'),
    'xyz:GOLD-PERP': venueTicker('xyz:GOLD-PERP', '4012.80', '-0.0084', '284500000'),
    'ARB-PERP': venueTicker('ARB-PERP', '1.12', '-0.0184', '145000000'),
    'AVAX-USDC': venueTicker('AVAX-USDC', '42.50', '0.0210', '92000000'),
  };
  fetcher.mockImplementation(async (url: string) => {
    const at = String(url);
    if (at.includes('home.config')) {
      return json({ result: { data: { workListCap: null, workListOrder: null, searchResultCap: 4, revision: 0 } } });
    }
    if (at.includes('venue/market-states')) {
      return json({
        venueId: 'venue-1',
        asOf: '2026-12-14T00:00:00.000Z',
        value: {
          venue: { id: 'venue-1', displayName: 'Primary venue' },
          markets: markets.map((m) => ({ ...m, funding1h: '0.0001', openInterest: '125000000' })),
          test: false,
        },
      });
    }
    if (at.includes('venue/tickers')) {
      return json({
        venueId: 'venue-1',
        asOf: '2026-12-14T00:00:00.000Z',
        test: false,
        value: tickers,
      });
    }
    if (at.includes('facts.dayLines')) return json({ result: { data: { kept: false, lines: {} } } });
    if (at.includes('venue/chart-candles')) {
      if (options.withCandles === false) return new Response('{}', { status: 503 });
      return json({
        venueId: 'venue-1',
        asOf: '2026-12-14T03:00:00.000Z',
        test: false,
        depth: 24,
        value: [candle(1, '90400'), candle(2, '92100'), candle(3, '94218.50')],
      });
    }
    if (options.withPortfolio && at.includes('/account/balance')) {
      return json({
        timestamp: FIXED_NOW,
        datetime: '2026-12-14T00:00:00.000Z',
        balances: {
          USD: { total: '20000.00', free: '17000.00', used: '3000.00' },
          USDC: { total: '5000.00', free: '4000.00', used: '1000.00' },
        },
      });
    }
    return new Response('{}', { status: 503 });
  });
}

const fill = (
  fillId: string,
  symbol: string,
  side: 'buy' | 'sell',
  positionBefore: string,
  realisedPnl: string | null,
  filledAt: string,
) => ({
  fillId,
  venueClientOrderId: null,
  symbol,
  side,
  price: '94000',
  amount: '0.01',
  role: 'taker',
  venueFee: '0.4',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl,
  positionBefore,
  filledAt,
});

function installClosedTrade() {
  const world = fetcher.getMockImplementation()!;
  const fills = [
    fill('close-1', 'BTC-PERP', 'sell', '0.01', '12.34', '2026-12-13T10:00:00.000Z'),
    fill('open-2', 'ETH-PERP', 'buy', '0', null, '2026-12-13T11:00:00.000Z'),
  ];
  const kept = (value: unknown) => json({ venueId: 'venue-1', asOf: '2026-12-14T00:00:00.000Z', value });
  fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
    const at = String(url);
    if (at.includes('/venue/status'))
      return json({
        enabled: true,
        available: true,
        venue: { id: 'venue-1', displayName: 'Primary venue', proofLevel: 'simulator' },
        test: false,
        chainId: 1,
        builder: null,
      });
    if (at.includes('/venue/fills')) return kept(fills);
    return world(url, init);
  });
}

function PageAndSearch() {
  const at = useLocation();
  return (
    <VenueOwnerContext.Provider value={'0x' + 'ab'.repeat(20)}>
      <SearchHarness helpCap={null} />
      {at.startsWith('/money/activity') && <Activity search={location.search} />}
    </VenueOwnerContext.Provider>
  );
}

function SearchHarness({ helpCap = 4 }: { helpCap?: number | null }) {
  return <TopSearch held={useHeldSearch()} helpCap={helpCap} />;
}

function Reading() {
  useCommandValue('portfolio', '44041.70');
  useCommandValue('pnl', '443.42');
  useCommandValue('wallet', '0x' + 'ab'.repeat(20));
  return null;
}
function Screen({ mounted }: { mounted: boolean }) {
  const held = useHeldSearch();
  return (
    <CommandSource.Provider value={held.setValues}>
      {mounted && <Reading />}
      <TopSearch held={held} helpCap={4} />
    </CommandSource.Provider>
  );
}
function liveApi(token?: string) {
  return createApiClient({ token: () => token, canWrite: () => false });
}

async function openViaKey(init: KeyboardEventInit = { key: 'k', metaKey: true }) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });
  await vi.waitFor(
    async () => {
      await act(async () => undefined);
      expect(document.body.querySelector('input[name="global-search"]')).not.toBeNull();
    },
    { timeout: 10_000 },
  );
}

async function typeInFinder(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput(), value);
    searchInput().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeAll(async () => {
  await import('./Finder');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: FIXED_NOW });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), { matches: query === '(min-width: 1024px)' }));
  history.replaceState(null, '', '/home');
  setDefaultPoller(createPoller({ now: () => FIXED_NOW, elapsed: () => 0 }));
  fetcher.mockClear();
  installVenueWorld();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setDefaultPoller(null);
});

describe('Arena V2 Raycast ⌘K Command + Glanceable Widgets OS (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: Finder nesting the dialog inside the sticky top bar or inside a faded scrim, causing page text to bleed through (Audit Finding #2); types, lint and TopSearch tests do not check portal ancestry or sibling scrim isolation.
  it('portals the ⌘K overlay onto document.body as isolated siblings with a solid fallback so page text never bleeds through (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <Shell path="/home">
            <p>Underlying page copy</p>
          </Shell>
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    const mountedPortal = portal();
    const mountedScrim = scrim();
    const mountedDialog = dialog();
    expect(mountedPortal?.parentElement).toBe(document.body);
    expect(mountedPortal?.getAttribute('data-system')).toBe('app');
    expect(host.contains(mountedDialog)).toBe(false);
    expect(mountedDialog?.closest('header')).toBeNull();
    expect(mountedScrim?.parentElement).toBe(mountedPortal);
    expect(mountedDialog?.parentElement).toBe(mountedPortal);
    expect(mountedScrim?.contains(mountedDialog)).toBe(false);
    expect(mountedDialog?.getAttribute('aria-modal')).toBe('true');

    expect(finderCss).toContain('var(--app-raised)');
    expect(finderCss).toContain('var(--app-page)');
    expect(finderCss).toContain('var(--app-ctl-edge)');
    expect(finderCss).toContain('backdrop-filter: none');
    expect(finderCss).not.toMatch(/backdrop-filter:\s*blur\(/);
  });

  // Catches: search rows leaking raw venue prefixes ("xyz:") or dropping explicit USDC/%/mn USDC units or failing full coin-name lookup; types allow raw strings and unitless numbers.
  it('shows full market names and explicit USDC/%/mn USDC units without raw venue prefixes or TEST strings (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', ctrlKey: true });
    await typeInFinder('gold');

    await vi.waitFor(() => {
      const option = document.body.querySelector<HTMLElement>('[role="option"][aria-label="GOLD-PERP"]');
      expect(option?.querySelector('.app-row__value')?.textContent).toBe('4,012.80 USDC');
    });

    const option = document.body.querySelector<HTMLElement>('[role="option"][aria-label="GOLD-PERP"]')!;
    expect(option.querySelector('.app-row__note')?.textContent).toBe('▼ 0.84%');
    expect(dialog()!.textContent).toContain('285 mn USDC');
    expect(dialog()?.querySelector('details')?.textContent).toMatch(/Funding, 1 h.*Open interest/);
    expect(dialog()!.textContent).not.toContain('xyz:');
    expect(dialog()!.textContent).not.toMatch(/\bTEST\b/);

    await typeInFinder('AVAX');
    await vi.waitFor(() => expect(dialog()?.querySelector('.finder-card .app-row__sub')?.textContent).toBe('AVAX-USDC'));
    const spot = dialog()?.querySelector('details')?.textContent;
    expect(spot).toContain('KindSpot');
    expect(spot).not.toMatch(/Funding|Open interest/);

    await typeInFinder('Bitcoin');
    await vi.waitFor(() => {
      expect(document.body.querySelector<HTMLElement>('[role="option"][aria-label="BTC-PERP"]')).not.toBeNull();
    });
  });

  // Catches: empty-query widgets failing to mount, fabricating placeholder balances when signed out, or staying on screen after the user begins typing; types and lint cannot verify the live query-to-widget transition.
  it('renders Glanceable Widgets on empty query and collapses them immediately on typing, with honest fallbacks and live data (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    installVenueWorld({ withCandles: true, withPortfolio: false });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    await vi.waitFor(() => {
      const btc = widgets()?.querySelector('a[href="/trade/futures/BTC-PERP"]');
      expect(btc?.textContent).toContain('BTC-PERP');
      expect(btc?.textContent).toContain('94,218.50 USDC');
      expect(btc?.textContent).toContain('4.13%');
      expect(btc?.querySelector('.app-spark path')).toBeTruthy();
    });
    expect(widgets()?.querySelector('a[href="/money"]')).toBeNull();
    expect(widgets()?.textContent).not.toMatch(/Margin|Equity|\$52|14%/);

    await typeInFinder('btc');
    expect(widgets()).toBeNull();
    expect(document.body.querySelector('[data-testid="tb-search-panel"]')).not.toBeNull();

    await typeInFinder('');
    expect(widgets()).not.toBeNull();
  });

  // Catches: presenting order holds as margin or a partial balance as total equity, or fabricating price history.
  it('opens the canonical Money view without requesting a second balance or inventing a series', async () => {
    installVenueWorld({ withCandles: false, withPortfolio: true });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    await vi.waitFor(() => expect(widgets()?.textContent).toContain('94,218.50 USDC'));
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/account/balance'))).toBe(false);
    expect(widgets()?.textContent).not.toMatch(/Margin|Equity|25,000|16\.00%/);
    expect(widgets()?.querySelector('.app-spark')).toBeNull();
    const money = widgets()?.querySelector<HTMLAnchorElement>('a[href="/money"]');
    expect(money?.textContent).toContain('Open Money');
    await act(async () => money!.click());
    expect(window.location.pathname).toBe('/money');
    expect(dialog()).toBeNull();
  });

  // Catches: a market found by search with no logo beside its name, or logos coming back on the trading desk, which names its markets without them.
  it('shows the logo beside a market it finds, and none while the trading desk is open (project-state decision PR #5123)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', ctrlKey: true });
    const logos = () => [...dialog()!.querySelectorAll('[data-asset] img')].map((img) => img.getAttribute('src'));
    await vi.waitFor(() => expect(logos()).toContain('/coins/btc.svg'));
    await typeInFinder('gold');
    await vi.waitFor(() => expect(dialog()!.querySelector('.finder-card__title img')?.getAttribute('src')).toBe('/coins/gold.svg'));

    const leave: (void | (() => void))[] = [];
    await act(async () => {
      for (const place of Object.values(barSlot)) leave.push(place(document.createElement('div')));
    });
    expect(dialog()!.querySelector('.finder-card')).not.toBeNull();
    expect(logos()).toEqual([]);
    await typeInFinder('');
    await vi.waitFor(() => expect(widgets()).not.toBeNull());
    expect(logos()).toEqual([]);
    await act(async () => leave.forEach((go) => go?.()));
  });

  // Catches: watchlist pagination breaking on ⋮ button click or ⌘⇧↑↓ shortcuts, leaving pages stuck or skipping markets; types do not verify modular page wrapping or keyboard chord handling.
  it('cycles Paged Watchlist via ⋮ pager click and ⌘⇧↑↓ shortcuts without losing dialog focus (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    const watchlist = () => document.body.querySelector('[data-testid="finder-widget-watchlist"]')!;
    const pager = () => document.body.querySelector<HTMLButtonElement>('[data-testid="finder-watchlist-pager"]')!;
    await vi.waitFor(() => expect(watchlist().textContent).toContain('BTC'));

    expect(watchlist().textContent).toContain('ETH');
    expect(watchlist().textContent).toContain('SOL');
    expect(Array.from(watchlist().querySelectorAll('a[href]')).find((a) => a.textContent?.includes('BTC-PERP')) ?? null).not.toBeNull();
    expect(watchlist().textContent).not.toContain('HYPE');

    await act(async () => pager().click());
    expect(watchlist().textContent).toContain('HYPE');
    expect(watchlist().textContent).toContain('GOLD');
    expect(Array.from(watchlist().querySelectorAll('a[href]')).find((a) => a.textContent?.includes('GOLD-PERP')) ?? null).not.toBeNull();
    expect(watchlist().textContent).not.toContain('BTC');

    await act(async () => {
      searchInput().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(watchlist().textContent).toContain('AVAX');
    expect(Array.from(watchlist().querySelectorAll('a[href]')).find((a) => a.textContent?.includes('AVAX-USDC')) ?? null).not.toBeNull();
    expect(watchlist().textContent).not.toContain('HYPE');

    await act(async () => {
      searchInput().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(watchlist().textContent).toContain('HYPE');
  });

  // Catches: ⌘1-4 quick jumps, / slash quick-execute actions, or Esc focus restoration silently failing after portaling to document.body; types and lint do not check keyboard routing or focus handback.
  it('executes ⌘1-4 quick jumps, / slash commands, and Esc focus restore (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });

    for (const [digit, expectedPath] of [
      ['1', '/home'],
      ['2', '/trade'],
      ['3', '/money'],
      ['4', '/wallet'],
    ] as const) {
      await openViaKey({ key: 'k', metaKey: true });
      await act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: digit, metaKey: true, bubbles: true, cancelable: true }));
      });
      expect(window.location.pathname).toBe(expectedPath);
      expect(dialog()).toBeNull();
    }

    for (const [cmd, expectedPath] of [
      ['/buy', '/trade/buy'],
      ['/convert', '/trade/convert'],
      ['/move', '/money/move'],
      ['/wallet', '/wallet'],
    ] as const) {
      await openViaKey({ key: 'k', ctrlKey: true });
      await typeInFinder(cmd);
      expect(widgets()).toBeNull();
      await act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      expect(window.location.pathname).toBe(expectedPath);
      expect(dialog()).toBeNull();
    }

    await act(async () => trigger().focus());
    await act(async () => trigger().click());
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    await act(async () => {
      searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  // Catches: Search staying open when Escape is pressed while the focus is outside its box, on the key that opened it or on the page after a press on plain text; the Esc case above only presses it in the box.
  it('closes on Escape wherever the focus is, and before what lies under it', async () => {
    const under = vi.fn();
    document.addEventListener('keydown', under);
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    for (const focused of [trigger, () => document.body]) {
      await act(async () => trigger().focus());
      await act(async () => trigger().click());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await act(async () => {
        searchInput().blur();
        focused().focus();
        focused().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(trigger());
    }
    expect(under).not.toHaveBeenCalled();
    document.removeEventListener('keydown', under);
  });

  // Catches: the command bar repeating an old account's figures after its screen has gone away.
  it('drops the mounted balance and P&L on navigation without a second balance fetch', async () => {
    const session = { session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') };
    const draw = async (mounted: boolean) =>
      act(async () => {
        root.render(
          <TestSessionProvider value={session}>
            <Screen mounted={mounted} />
          </TestSessionProvider>,
        );
      });
    await draw(true);
    await openViaKey();
    await vi.waitFor(() => expect(widgets()?.textContent).toContain('$44,041.70'));
    expect(widgets()?.textContent).toContain('$443.42');
    await draw(false);
    expect(widgets()?.textContent).toContain('Open Money');
    expect(widgets()?.textContent).not.toMatch(/44,041|443\.42/);
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/account/balance'))).toBe(false);
  });
  // Catches: the row that opens a share's activity naming it by the exchange's code ("xyz:NVDA"), or filtering on that code, which no trade is kept under.
  it('names the share in its activity row and filters on the coin its trades carry (#16708)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', ctrlKey: true });
    await typeInFinder('nvidia');
    const row = () => dialog()!.querySelector<HTMLElement>('[role="option"][aria-label="Activity, filtered to NVIDIA"]');
    await vi.waitFor(() => expect(row()).not.toBeNull());
    expect(dialog()!.textContent).not.toContain('xyz:');
    await act(async () => row()!.click());
    expect(window.location.pathname + window.location.search).toBe('/money/activity?asset=NVDA');
  });

  // Catches: search offering a coin page for a share, which has none, so the row opened the trading desk instead.
  it.each([
    ['laptop', true],
    ['phone', false],
  ])('offers a coin page only for a coin that has one, on the %s (#16762)', async (_size, wide) => {
    vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), { matches: wide && query === '(min-width: 1024px)' }));
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', ctrlKey: true });
    const option = (name: string) => dialog()!.querySelector<HTMLElement>(`[role="option"][aria-label="${name}"]`);
    const coinPage = () =>
      [...dialog()!.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (row) => row.querySelector('small')?.textContent === 'Coin page',
      );
    const doors = () => [...dialog()!.querySelectorAll('.finder-pane a')].map((door) => door.getAttribute('href'));

    await typeInFinder('nvidia');
    await vi.waitFor(() => expect(option('Activity, filtered to NVIDIA')).not.toBeNull());
    expect(option(wide ? 'NVIDIA on Pro Desk' : 'Trade NVDA-PERP on Pro Desk')).not.toBeNull();
    expect(coinPage()).toBeUndefined();
    expect(doors()).toEqual(wide ? [] : ['/trade/futures/xyz%3ANVDA-PERP']);

    await typeInFinder('bitcoin');
    await vi.waitFor(() => expect(coinPage()?.getAttribute('aria-label')).toBe('Bitcoin'));
    expect(doors()).toEqual(wide ? [] : ['/trade/futures/BTC-PERP', '/coin/BTC']);
    await act(async () => coinPage()!.click());
    expect(window.location.pathname).toBe('/coin/BTC');
  });

  // Catches: a trade made on the exchange that Money > Activity lists but the search window can't find or open, or a masked result told by the search.
  it('finds a past trade by its own words from another screen and opens that trade (#16669)', async () => {
    installClosedTrade();
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <PageAndSearch />
        </TestSessionProvider>,
      );
    });
    const rows = () => [...dialog()!.querySelectorAll<HTMLElement>('[role="option"]')];
    const trade = () => rows().find((row) => row.getAttribute('aria-label') === 'BTC-PERP long closed');
    const press = (key: string) =>
      act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    const settle = (check: () => void) =>
      vi.waitFor(async () => {
        await act(async () => undefined);
        check();
      });
    const openTrade = async () => {
      await openViaKey();
      await typeInFinder('closed');
      await settle(() => expect(trade()).toBeTruthy());
      for (let step = 0; step < 20 && trade()?.getAttribute('aria-selected') !== 'true'; step++) await press('ArrowDown');
      expect(trade()?.getAttribute('aria-selected')).toBe('true');
      await press('Enter');
      expect(dialog()).toBeNull();
      expect(window.location.pathname).toBe('/money/activity');
      await settle(() => expect(host.querySelector('[data-testid="money-entry"]')?.getAttribute('data-entry')).toBe('venue:fill:close-1'));
    };
    try {
      await openViaKey();
      for (const words of ['closed', 'BTC-PERP long closed', '12.34']) {
        await typeInFinder(words);
        await settle(() => expect(trade()?.textContent).toMatch(/Yesterday.*\+12\.34 USDC/));
      }
      await typeInFinder('BTC-PERP long closed');
      await settle(() => expect(trade()?.getAttribute('aria-selected'), 'its whole name puts the trade first').toBe('true'));
      await typeInFinder('12.34');
      await act(async () => savePreferences({ hideBalances: true }));
      await settle(() => expect(rows().some((row) => row.textContent?.includes('closed'))).toBe(false));
      await typeInFinder('closed');
      await settle(() => expect(trade()?.textContent).toContain('••••'));
      expect(dialog()!.textContent).not.toContain('12.34');
      await act(async () => savePreferences({ hideBalances: false }));
      await typeInFinder('asdfgh');
      await settle(() => expect(dialog()!.textContent).toContain('Some of your activity did not load.'));
      await settle(() =>
        expect(dialog()!.querySelector('[role="group"][aria-label="Try"]'), 'a source that failed takes no way on away').toBeTruthy(),
      );
      await press('Escape');

      await openTrade();
      const other = host.querySelector<HTMLElement>('tr[data-entry="venue:fill:open-2"]')!;
      await act(async () => other.click());
      expect(host.querySelector('[data-testid="money-entry"]')?.getAttribute('data-entry')).toBe('venue:fill:open-2');
      await openTrade();
    } finally {
      await act(async () => savePreferences({ hideBalances: false }));
    }
  });
  // Catches: copying a stale address, reporting success after a rejected write, or exposing balances on a partial command.
  it('acts in place and forgets the address when the screen leaves', async () => {
    const permissions: unknown = navigator.permissions;
    if (!(permissions instanceof Permissions)) throw new Error('Expected the in-memory browser');
    const permission = await permissions.query({ name: 'clipboard-write' });
    const original = permission.state;
    const prior = await navigator.clipboard.readText();
    const press = () =>
      act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
    const render = (mounted: boolean) =>
      act(async () => {
        root.render(
          <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
            <Screen mounted={mounted} />
          </TestSessionProvider>,
        );
      });
    try {
      await render(true);
      await openViaKey();
      await typeInFinder('/copy');
      expect(dialog()?.textContent).toContain('0xabab…abab');
      await press();
      expect(await navigator.clipboard.readText()).toBe('0x' + 'ab'.repeat(20));
      expect(dialog()?.textContent).toContain('Wallet address copied');
      await navigator.clipboard.writeText('untouched');
      permission.state = 'denied';
      await press();
      expect(dialog()?.textContent).toContain('Couldn’t copy');
      expect(await navigator.clipboard.readText()).toBe('untouched');
      permission.state = 'granted';
      await typeInFinder('/hide');
      await press();
      expect(currentPreferences().hideBalances).toBe(true);
      expect(dialog()).toBeNull();
      await openViaKey();
      await typeInFinder('/copy');
      expect(dialog()?.textContent).not.toContain('0xabab');
      await press();
      expect(await navigator.clipboard.readText()).toBe('untouched');
      await typeInFinder('/sh');
      await press();
      expect(currentPreferences().hideBalances).toBe(true);
      await press();
      expect(currentPreferences().hideBalances).toBe(false);
      await render(false);
      await openViaKey();
      await typeInFinder('/copy');
      await press();
      expect(await navigator.clipboard.readText()).toBe('untouched');
      expect(window.location.pathname).toBe('/home');
    } finally {
      permission.state = original;
      await navigator.clipboard.writeText(prior);
      await act(async () => {
        savePreferences({ hideBalances: false });
      });
    }
  });
  // Catches: an action found only behind "/", so "hide" and "withdraw 5" answer "No results"; and a money sentence read
  // with a word left out, so "send 5 btc" opens a move of 5 USDC (intafaced#16664).
  it('finds an action by its plain name, and opens Move money with the amount that was typed', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <Screen mounted />
        </TestSessionProvider>,
      );
    });
    const press = () =>
      act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
    const first = () => dialog()?.querySelector('[role="option"]')?.getAttribute('aria-label');
    const names = () => [...dialog()!.querySelectorAll('[role="option"]')].map((row) => row.getAttribute('aria-label'));
    try {
      await openViaKey();
      await typeInFinder('hide');
      expect(first()).toBe('Hide balances');
      await press();
      expect(currentPreferences().hideBalances).toBe(true);
      expect(window.location.pathname).toBe('/home');
      await openViaKey();
      await typeInFinder('sho');
      expect(first()).toBe('Show balances');
      await press();
      expect(currentPreferences().hideBalances, 'half a word never uncovers them at once').toBe(true);
      await press();
      expect(currentPreferences().hideBalances).toBe(false);
      await openViaKey();
      for (const wrong of ['send 5 btc', 'withdraw -5', 'withdraw 5 10']) {
        await typeInFinder(wrong);
        expect(names().filter((name) => name?.includes('USDC'))).toEqual([]);
      }
      await act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      for (const [typed, label, href] of [
        ['withdraw 5', 'Withdraw 5 USDC', '/money/move?do=withdraw&amount=5'],
        ['deposit $1,500.50', 'Deposit 1,500.5 USDC', '/money/move?do=deposit&amount=1500.5'],
        ['send 5 usdc', 'Send 5 USDC', '/money/move?do=send&amount=5'],
        ['withdraw 5.123', 'Withdraw USDC', '/money/move?do=withdraw'],
      ] as const) {
        await openViaKey();
        await typeInFinder(typed);
        expect(first()).toBe(label);
        await press();
        expect(window.location.pathname + window.location.search).toBe(href);
      }
    } finally {
      await act(async () => {
        savePreferences({ hideBalances: false });
      });
    }
  });
  // Catches: a pasted address that finds nothing, or one that leaves the desk or stands where a server reads it.
  // Catches: one-click trading offered where no switch stands, or its command doing something else than pressing that switch.
  it('offers one-click trading only while its switch is on the screen, and presses that switch', async () => {
    const pressed = vi.fn();
    function Desk() {
      useCommandValue('oneClick', 'off');
      useOneClickPressed(pressed);
      return null;
    }
    function DeskScreen({ desk }: { desk: boolean }) {
      const held = useHeldSearch();
      return (
        <CommandSource.Provider value={held.setValues}>
          {desk && <Desk />}
          <TopSearch held={held} helpCap={4} />
        </CommandSource.Provider>
      );
    }
    const draw = (desk: boolean) =>
      act(async () =>
        root.render(
          <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
            <DeskScreen desk={desk} />
          </TestSessionProvider>,
        ),
      );
    const names = () => [...dialog()!.querySelectorAll('[role="option"]')].map((row) => row.getAttribute('aria-label'));
    await draw(false);
    await openViaKey();
    await typeInFinder('one-click');
    expect(names()).not.toContain('Turn on one-click trading');
    await typeInFinder('');
    await draw(true);
    await typeInFinder('one-click');
    expect(names()[0]).toBe('Turn on one-click trading');
    await act(async () => {
      searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });
  it('opens "Can I walk away?" beside the desk, by its name or for a pasted address', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const address = `0x${'aB'.repeat(20)}`;
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <Screen mounted />
        </TestSessionProvider>,
      );
    });
    for (const [typed, label, opened] of [
      ['walk away', 'Can I walk away?', '/walk-away'],
      ['/walk', '/walk', '/walk-away'],
      [address, 'Can 0xaBaB…aBaB be left alone tonight?', `/walk-away#${address}`],
    ] as const) {
      await openViaKey();
      await typeInFinder(typed);
      expect(dialog()?.querySelector('[role="option"]')?.getAttribute('aria-label')).toBe(label);
      await act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      });
      expect(open).toHaveBeenLastCalledWith(opened, '_blank', 'noopener,noreferrer');
      expect(window.location.pathname).toBe('/home');
    }
    expect(open).toHaveBeenCalledTimes(3);
    open.mockRestore();
  });
  // Catches: opening a second modal over a payment sheet or trapping keyboard users in the search box.
  it('respects the open sheet and leaves Tab navigation available on screen results', async () => {
    const view = (sheet: boolean) => (
      <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
        <SearchHarness />
        {sheet && <section role="dialog" aria-modal="true" aria-label="Deposit" />}
      </TestSessionProvider>
    );
    await act(async () => root.render(view(true)));
    const slash = new KeyboardEvent('keydown', { key: '/', cancelable: true });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true }));
      window.dispatchEvent(slash);
    });
    expect(slash.defaultPrevented).toBe(false);
    expect(portal()).toBeNull();
    await act(async () => root.render(view(false)));
    await openViaKey();
    expect(searchInput().value).toBe('');
    await typeInFinder('fees');
    for (const shiftKey of [false, true]) {
      const key = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      await act(async () => {
        searchInput().focus();
        searchInput().dispatchEvent(key);
      });
      expect(key.defaultPrevented, 'going back from the first stop goes round to the last').toBe(shiftKey);
      expect(document.activeElement === searchInput()).toBe(!shiftKey);
    }
  });

  // Catches: the opening slash being selected and lost on the next key, and incidental keyword matches outranking a command prefix.
  it('opens directly in command mode and completes the leading verb with Tab', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: '/' });
    expect(searchInput().value).toBe('/');
    expect(searchInput().selectionStart).toBe(1);
    await typeInFinder('/tr');
    await act(async () => {
      searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    });
    expect(searchInput().value).toBe('/trade');
  });

  // Catches: opening ⌘K on /trade mutating or unmounting underlying desk panes instead of floating cleanly as a Tier 2 portal on document.body; no existing desk test checks DOM invariance across Finder open/close.
  it('overlays /trade as a Tier 2 portal on document.body with zero mutation to underlying /trade desk panes (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    history.replaceState(null, '', '/trade');
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <Shell door="Trade" path="/trade">
            <div className="desk-room" data-testid="trade-desk-fixture" data-font="Manrope">
              <section className="desk-pane" data-pane="chart">
                BTC-PERP Chart
              </section>
              <section className="desk-pane" data-pane="book">
                Orderbook
              </section>
              <section className="desk-pane" data-pane="ticket">
                Order ticket
              </section>
            </div>
          </Shell>
        </TestSessionProvider>,
      );
    });

    const desk = host.querySelector<HTMLElement>('[data-testid="trade-desk-fixture"]')!;
    const beforeHtml = desk.outerHTML;
    const beforePanes = desk.querySelectorAll('.desk-pane').length;

    await openViaKey({ key: 'k', metaKey: true });
    expect(portal()?.parentElement).toBe(document.body);
    expect(desk.contains(dialog())).toBe(false);
    expect(widgets()).not.toBeNull();
    expect(desk.outerHTML).toBe(beforeHtml);
    expect(desk.querySelectorAll('.desk-pane').length).toBe(beforePanes);

    await act(async () => {
      searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(dialog()).toBeNull();
    expect(desk.outerHTML).toBe(beforeHtml);
  });

  // Catches: Enter opening Help for a market's name typed right after the page loads, because "Open Help" stood alone first and stayed the chosen row once the markets came; only the late order of two answers shows it.
  it('puts the market that was typed before "Open Help" when the markets come late, and chooses it', async () => {
    const world = fetcher.getMockImplementation()!;
    let late = true;
    fetcher.mockImplementation(async (url: string) =>
      late && String(url).includes('venue/market-states') ? new Response('{}', { status: 503 }) : world(url),
    );
    const poller = createPoller({ now: () => FIXED_NOW, elapsed: () => 0 });
    setDefaultPoller(poller);
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey();
    await typeInFinder('sol');
    const rows = () => [...dialog()!.querySelectorAll('[role="option"]')];
    const chosen = () => rows().findIndex((row) => row.getAttribute('aria-selected') === 'true');
    await vi.waitFor(() => expect(rows().map((row) => row.getAttribute('aria-label'))).toEqual(['Open Help']));
    expect(chosen()).toBe(-1);
    expect(dialog()!.textContent).toContain('Markets can’t be searched right now');
    expect(dialog()!.textContent).not.toContain('No results');

    late = false;
    await act(async () => poller.refresh('venue-market-states'));
    await vi.waitFor(() => expect(rows().length).toBeGreaterThan(1));
    expect(rows()[0]!.getAttribute('aria-label')).toBe('SOL-PERP');
    expect(chosen()).toBe(0);
  });

  // Catches: a search that finds nothing without saying so in words a screen reader announces, or our example sentences listed as if they were results, so pressing a "result" goes nowhere.
  it('says plainly that nothing was found, and offers sentences to try beside the results', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness helpCap={null} />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });
    await typeInFinder('zq nothing 7');
    const works = () => dialog()?.querySelector('.finder-results [role="group"][aria-label="Try"]');
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(works()).toBeTruthy();
    });
    const said = [...dialog()!.querySelectorAll('.finder-results [role="status"]')].map((line) => line.textContent);
    expect(said).toEqual([
      expect.stringContaining('No results for "zq nothing 7"'),
      'Help articles are hidden: no limit for the number of results is set.',
    ]);
    expect([...dialog()!.querySelectorAll('.finder-results [role="option"]')].map((row) => row.getAttribute('aria-label'))).toEqual([
      'Open Help',
    ]);
    const buy = [...works()!.querySelectorAll('button')].find((key) => key.textContent?.startsWith('buy '))!;
    await act(async () => buy.click());
    expect(searchInput().value).toBe(buy.textContent);
  });

  // Catches: losing units, links or keyboard access when the market strip changes.
  it('makes each priced market reachable from search and returns focus on ArrowDown', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    const watchlist = () => document.body.querySelector<HTMLElement>('[data-testid="finder-widget-watchlist"]')!;
    await vi.waitFor(() => expect(watchlist().querySelectorAll('a[href]')).toHaveLength(3));
    const links = Array.from(watchlist().querySelectorAll('a[href]'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['BTC', 'ETH', 'SOL'].map((coin) => '/trade/futures/' + coin + '-PERP'));
    expect(watchlist().querySelectorAll('.app-coin')).toHaveLength(3);
    for (const [i, price] of ['94,218.50', '3,412.20', '218.42'].entries()) expect(links[i]?.textContent).toContain(price + ' USDC');
    const press = async (key: string) =>
      act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    await press('ArrowUp');
    expect(document.activeElement).toBe(links[0]);
    await press('ArrowRight');
    expect(document.activeElement).toBe(links[1]);
    await press('ArrowLeft');
    expect(document.activeElement).toBe(links[0]);
    await press('ArrowDown');
    expect(document.activeElement).toBe(searchInput());

    const foot = document.body.querySelector<HTMLElement>('.finder-foot')!;
    expect(foot.textContent).not.toContain('Hidden screens are never results');
    expect(foot.textContent).toContain('↵');
    expect(foot.querySelector('button')?.getAttribute('aria-label')).toBe('Commands');
    expect(dialog()?.textContent).toContain('Esc');
    expect(document.body.querySelector('[data-testid="finder-watchlist-pager"]')).not.toBeNull();

    const footItemBlock = /\.finder-foot__go\s*\{([^}]*)\}/.exec(finderCss)?.[1] ?? '';
    expect(footItemBlock).toContain('white-space: nowrap');
    expect(footItemBlock).toContain('flex-shrink: 0');

    const footBlocks = [...finderCss.matchAll(/\.finder-foot\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(footBlocks.at(-1)).toContain('flex-wrap: nowrap');
  });

  // Catches: an address or a seed phrase kept among the recent searches, because only the reader knows its shape.
  it('keeps an address and a seed phrase out of the recent searches', async () => {
    const press = (key: string) =>
      act(async () => {
        searchInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const answered = {
      ['0x' + 'ab'.repeat(20)]: 'be left alone tonight?',
      'legal winner thank year wave sausage worth useful legal winner thank yellow': 'No results for',
    };
    const secrets = Object.keys(answered);
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    await openViaKey();
    vi.useFakeTimers({ now: FIXED_NOW });
    for (const [secret, says] of Object.entries(answered)) {
      await typeInFinder(secret);
      await settle();
      expect(dialog()?.textContent).toContain(says);
    }
    for (const secret of secrets) {
      await typeInFinder(secret);
      await settle();
      await press('Enter');
      if (!dialog()) await openViaKey();
    }
    const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.getItem(localStorage.key(at)!)).join();
    for (const secret of secrets) expect(kept).not.toContain(secret);
    open.mockRestore();
  });

  // Catches: a line saved under a name that the next opening doesn’t know, or a name that does something without its row being chosen.
  it('saves a line under a name, and reads the name back as that line', async () => {
    const line = 'long btc risk $200 stop 90000 target 2r';
    const options = () => [...dialog()!.querySelectorAll<HTMLElement>('.finder-results [role="option"]')];
    const settle = (check: () => void) =>
      vi.waitFor(async () => {
        await act(async () => undefined);
        check();
      });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness helpCap={null} />
        </TestSessionProvider>,
      );
    });
    await openViaKey();
    await typeInFinder(`save ${line} as scalp`);
    await settle(() =>
      expect(options().map((row) => row.getAttribute('aria-label') ?? row.textContent)).toEqual([
        expect.stringContaining('Save as “scalp”'),
      ]),
    );
    expect(localStorage.getItem('intafaced.search.words.v1')).toBeNull();
    await act(async () => options()[0]!.click());
    expect(JSON.parse(localStorage.getItem('intafaced.search.words.v1')!)).toEqual([['scalp', line]]);
    await typeInFinder('scalp');
    await settle(() => expect(dialog()!.textContent).toContain('Connect your trading wallet'));
    await typeInFinder('scalpx');
    await settle(() => expect(dialog()!.textContent).toContain('No results for "scalpx"'));
  });

  // Catches: a line kept under a page's own name, so that the page can't be found by its name any more.
  it('keeps no line under the name of a page, and shows the page beside a word that was kept before', async () => {
    const line = 'long btc risk $200 stop 90000 target 2r';
    const settle = (check: () => void) =>
      vi.waitFor(async () => {
        await act(async () => undefined);
        check();
      });
    const rows = () => [...dialog()!.querySelectorAll<HTMLElement>('.finder-results [role="option"]')].map((row) => row.textContent ?? '');
    localStorage.setItem('intafaced.search.words.v1', JSON.stringify([['money', line]]));
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness helpCap={null} />
        </TestSessionProvider>,
      );
    });
    await openViaKey();
    for (const name of ['money', 'portfolio', 'settings', 'home', 'help']) {
      await typeInFinder(`save ${line} as ${name}`);
      await settle(() => expect([name, dialog()!.textContent]).toEqual([name, expect.stringContaining('already means something')]));
      expect(rows().join()).not.toContain('Save as');
    }
    await typeInFinder('money');
    await settle(() => expect(dialog()!.textContent).toContain('Connect your trading wallet'));
    expect(rows().some((row) => row.includes('Money'))).toBe(true);
  });

  describe('Enter on a line whose price is still being read', () => {
    const LINE = 'long eth risk $20 stop 3000';
    const read = <T,>(value: T) => ({ data: value, failure: null, reload: () => undefined });
    const dated = <T,>(value: T) => read({ asOf: '2026-12-14T00:00:00.000Z', value });
    const known = (value: string) => ({ known: true, value });
    const ETH = {
      ...venueMarket('ETH-PERP', 'ETH'),
      mark: known('3412'),
      orderTypes: ['market', 'limit'],
      marginModes: ['isolated'],
      maxLeverageBps: 250_000,
      maintenanceMarginRate: known('0.02'),
      makerFeeBps: known('1'),
      takerFeeBps: known('3'),
    };
    const HELD = {
      symbol: 'ETH-PERP',
      side: 'long',
      size: '3',
      entryPrice: '3000',
      markPrice: '3412',
      unrealisedPnl: '1236',
      marginMode: 'cross',
      margin: '1000',
      leverageBps: 100_000,
      liquidationPrice: { known: false },
    };
    const ORDER = {
      venueOrderId: '1',
      venueClientOrderId: '0x01',
      symbol: 'ETH-PERP',
      side: 'buy',
      type: 'limit',
      timeInForce: 'GTC',
      price: '3100',
      amount: '1',
      filled: '0',
      remaining: '1',
      averagePrice: null,
      status: 'open',
      locked: '0',
      lockedAsset: 'USDC',
      reduceOnly: false,
    };
    async function draw(book: { bid: string; ask: string } | null, positions: object[] = [], orders: object[] = []) {
      await act(async () =>
        root.render(
          <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
            <TestVenueProvider
              owner={'0x' + 'ab'.repeat(20)}
              account={{ balances: dated([]), positions: dated(positions), openOrders: dated(orders), fills: dated([]) }}
              read={(_load: unknown, key: string | null) => {
                if (key === 'venue-markets') return dated([ETH]);
                if (key?.startsWith('best:') && book) return read({ ...dated(book).data, slippageCapBps: known('50') });
                return read(null);
              }}
            >
              <SearchHarness helpCap={null} />
            </TestVenueProvider>
          </TestSessionProvider>,
        ),
      );
      await act(async () => undefined);
    }
    const says = () => dialog()?.querySelector('[data-testid="finder-say"]')?.textContent ?? '';
    const press = (key: string) =>
      act(async () => void searchInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    beforeEach(async () => {
      const world = fetcher.getMockImplementation()!;
      const status = {
        enabled: true,
        available: true,
        venue: { id: 'venue-1', displayName: 'Primary venue', proofLevel: 'simulator' },
        test: false,
        chainId: 1,
        builder: { address: '0x7e57000000000000000000000000000000000b1d', feeBps: '0' },
      };
      fetcher.mockImplementation(async (url: string, init?: RequestInit) =>
        String(url).includes('/venue/status') ? json(status) : world(url, init),
      );
      takeDeskAsk();
      await draw(null);
      await openViaKey();
      await typeInFinder(LINE);
      await vi.waitFor(async () => {
        await act(async () => undefined);
        expect(says()).toContain('Reading the price');
      });
    });

    // Catches: an Enter pressed right after typing that is lost without a word, on every market whose price the desk hasn't read yet.
    it('goes on by itself when the price is here, once', async () => {
      await press('Enter');
      await press('Enter');
      expect(says()).toContain('This goes on by itself');
      expect(takeDeskAsk()).toBeNull();
      await draw({ bid: '3411', ask: '3412' });
      expect(takeDeskAsk()).toMatchObject({ kind: 'order', symbol: 'ETH-PERP', side: 'buy', risk: '20', byKey: true });
      expect(dialog()).toBeNull();
    });

    // Catches: a question whose second answer takes more than one key, or that Enter answers before anybody picked one.
    it.each([
      ['ArrowDown', { value: '30' }],
      ['ArrowUp', { size: '30' }],
    ])('asks whether 30 is dollars or coins, and %s picks one', async (key, size) => {
      await draw({ bid: '3411', ask: '3412' });
      await typeInFinder('long eth 30 stop 3000');
      await press('Enter');
      expect(takeDeskAsk()).toBeNull();
      expect(says()).toContain('nothing is chosen for you');
      await press(key);
      await press('Enter');
      expect(takeDeskAsk()).toMatchObject({ kind: 'order', symbol: 'ETH-PERP', side: 'buy', ...size, byKey: true });
      expect(takeDeskAsk()).toBeNull();
    });

    // Catches: Enter that runs a suggestion under a line the box did not understand, so that a word of it is left out: these once closed at
    // the market, cancelled the orders that were to stay, or opened the other side.
    it.each([
      ['close eth at 1600', 'A close typed here goes at the market, not at 1,600'],
      ['cancel everything except eth', 'because “except” is not something this box can read'],
      ['close eth orders', 'Your orders, or your position?'],
      ['sell 0.1 eth stop to entry', 'because “stop to” is not something this box can read'],
      ['close all long except eth', 'because “long” is not something this box can read'],
      ['don’t close eth', "because “don't” is not something this box can read"],
    ])('Enter on “%s” says what it could not do, and does nothing else', async (line, why) => {
      await draw({ bid: '3411', ask: '3412' }, [HELD], [ORDER]);
      await typeInFinder(line);
      for (let times = 0; times < 4; times++) await press('Enter');
      expect(says()).toContain(why);
      expect(searchInput().value).toBe(line);
      expect(takeDeskAsk()).toBeNull();
      expect(dialog()?.querySelector('[role="option"][aria-selected="true"]')).toBeNull();
    });

    // Catches: a suggestion that can't be picked at all any more, or that does something before it was read.
    it('writes a suggestion out once an arrow picked it, and asks which of two is meant', async () => {
      await draw({ bid: '3411', ask: '3412' }, [HELD], [ORDER]);
      await typeInFinder('close half my eth at 3600');
      await press('ArrowDown');
      await press('Enter');
      expect(searchInput().value).toBe('close half my eth when it hits 3600');
      expect(takeDeskAsk()).toBeNull();
      await typeInFinder('close eth orders');
      await press('ArrowDown');
      await press('Enter');
      expect(takeDeskAsk()).toMatchObject({ kind: 'cancel', ids: ['0x01'], byKey: true });
    });

    // Catches: that same Enter opening the review of a line that was changed since, or of one with a question still to answer.
    it.each([
      ['a changed line', () => typeInFinder('long eth risk $20 stop 3300')],
      ['the same line, changed and put back', async () => (await typeInFinder(`${LINE}0`), typeInFinder(LINE))],
      ['a line left with the arrow key', () => press('ArrowDown')],
      ['a line that turned into a question', () => typeInFinder('long eth 3000')],
    ])('never acts for %s', async (_name, change) => {
      await press('Enter');
      await change();
      await draw({ bid: '3411', ask: '3412' });
      expect(takeDeskAsk()).toBeNull();
      expect(dialog()).not.toBeNull();
    });
  });
});

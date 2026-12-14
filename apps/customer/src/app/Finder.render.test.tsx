// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { TestSessionProvider } from '../features/session';
import { createApiClient } from '../shared/api';
import { createPoller, setDefaultPoller } from '../data/poll';
import { Shell } from './Shell';
import { TopSearch, useHeldSearch } from './TopSearch';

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

function SearchHarness() {
  return <TopSearch held={useHeldSearch()} helpCap={4} />;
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
  it('portals the ⌘K overlay onto document.body as opaque siblings with V2 solid tokens so page text never bleeds through (project-state decision PR #4930, project-state decision PR #4936)', async () => {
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
    expect(dialog()!.textContent).not.toContain('xyz:');
    expect(dialog()!.textContent).not.toMatch(/\bTEST\b/);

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
      expect(document.body.querySelector('[data-testid="finder-widget-watchlist"]')?.textContent).toContain('BTC');
      expect(document.body.querySelector('[data-testid="finder-widget-watchlist"] [aria-label="BTC-PERP"]')).not.toBeNull();
    });
    expect(widgets()).not.toBeNull();

    const gauges = document.body.querySelector('[data-testid="finder-widget-gauges"]')!;
    expect(gauges.textContent).toContain('Margin');
    expect(gauges.textContent).toContain('Equity');
    expect(gauges.textContent).toContain('—');
    expect(gauges.textContent).not.toContain('$52');
    expect(gauges.textContent).not.toContain('14%');
    expect(gauges.querySelectorAll('svg circle').length).toBeGreaterThanOrEqual(4);

    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-testid="finder-widget-sparkline"] svg path')).not.toBeNull();
    });
    const sparkTile = document.body.querySelector('[data-testid="finder-widget-sparkline"]')!;
    expect(sparkTile.textContent).toContain('BTC-PERP');
    expect(sparkTile.textContent).toContain('94,218.50 USDC');

    await typeInFinder('btc');
    expect(widgets()).toBeNull();
    expect(document.body.querySelector('[data-testid="tb-search-panel"]')).not.toBeNull();

    await typeInFinder('');
    expect(widgets()).not.toBeNull();
  });

  // Catches: signed-in radial gauges failing to compute scaled-bigint Margin/Equity from live balances or drawing a fake sparkline when candles are unavailable; types allow stale or fabricated fallback series.
  it('shows live Margin and Equity values on Dual Radial Gauges when signed in and clean empty sparkline when candles are unavailable (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    installVenueWorld({ withCandles: false, withPortfolio: true });
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: { userId: 'u-1' }, userId: 'u-1', restoring: false, api: liveApi('tok-1') }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    await vi.waitFor(() => {
      const gauges = document.body.querySelector('[data-testid="finder-widget-gauges"]');
      expect(gauges?.textContent).toContain('$25,000.00');
      expect(gauges?.textContent).toContain('16.00%');
    });

    const sparkTile = document.body.querySelector('[data-testid="finder-widget-sparkline"]')!;
    expect(sparkTile.querySelector('svg path')).toBeNull();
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
    expect(watchlist().querySelector('[aria-label="BTC-PERP"]')).not.toBeNull();
    expect(watchlist().textContent).not.toContain('HYPE');

    await act(async () => pager().click());
    expect(watchlist().textContent).toContain('HYPE');
    expect(watchlist().textContent).toContain('GOLD');
    expect(watchlist().querySelector('[aria-label="GOLD-PERP"]')).not.toBeNull();
    expect(watchlist().textContent).not.toContain('BTC');

    await act(async () => {
      searchInput().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', metaKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(watchlist().textContent).toContain('AVAX');
    expect(watchlist().querySelector('[aria-label="AVAX-USDC"]')).not.toBeNull();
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

  // Catches: watchlist coin icons and tickers crushing to 0px at 1440px or clipping mid-glyph at 390px, sparkline pair title truncating with ellipsis, and desktop footer hints wrapping onto 2 cramped lines (CP2 visual check); unit tests on data alone do not inspect compact ticker layout, flex-shrink guards, or footer single-line CSS.
  it('renders unclipped compact watchlist tickers, non-truncating sparkline pair header, and single-line desktop footer (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ session: null, userId: null, restoring: false, api: liveApi() }}>
          <SearchHarness />
        </TestSessionProvider>,
      );
    });
    await openViaKey({ key: 'k', metaKey: true });

    const watchlist = () => document.body.querySelector<HTMLElement>('[data-testid="finder-widget-watchlist"]')!;
    await vi.waitFor(() => {
      expect(watchlist().querySelectorAll('.finder-watch__row').length).toBe(3);
    });

    const tickers = Array.from(watchlist().querySelectorAll('.finder-watch__ticker')).map((el) => el.textContent);
    expect(tickers).toEqual(['BTC', 'ETH', 'SOL']);
    expect(watchlist().querySelectorAll('.finder-watch__coin .app-coin').length).toBe(3);
    expect(watchlist().querySelector('.finder-watch__head')?.textContent).toContain('USDC');
    const prices = Array.from(watchlist().querySelectorAll('.finder-watch__price')).map((el) => el.textContent);
    expect(prices).toEqual(['94,218.50', '3,412.20', '218.42']);

    const sparkTitle = document.body.querySelector<HTMLElement>('[data-testid="finder-widget-sparkline"] .finder-spark__title')!;
    expect(sparkTitle.textContent).toBe('BTC-PERP');

    const foot = document.body.querySelector<HTMLElement>('.finder-foot')!;
    expect(foot.textContent).not.toContain('Hidden screens are never results');
    expect(foot.textContent).toContain('Jump');
    expect(foot.textContent).toContain('Actions');
    expect(foot.textContent).toContain('Watchlist');
    expect(foot.textContent).toContain('Close');

    const watchNameBlock = /\.finder-watch__name\s*\{([^}]*)\}/.exec(finderCss)?.[1] ?? '';
    expect(watchNameBlock).toContain('flex-shrink: 0');
    expect(watchNameBlock).not.toContain('overflow: hidden');
    expect(watchNameBlock).not.toContain('text-overflow: ellipsis');

    const sparkTitleBlock = /\.finder-spark__title\s*\{([^}]*)\}/.exec(finderCss)?.[1] ?? '';
    expect(sparkTitleBlock).toContain('flex-shrink: 0');
    expect(sparkTitleBlock).not.toContain('text-overflow: ellipsis');

    const footItemBlock = /\.finder-foot__item\s*\{([^}]*)\}/.exec(finderCss)?.[1] ?? '';
    expect(footItemBlock).toContain('white-space: nowrap');
    expect(footItemBlock).toContain('flex-shrink: 0');

    const footBlocks = [...finderCss.matchAll(/\.finder-foot\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(footBlocks.at(-1)).toContain('flex-wrap: nowrap');
  });
});

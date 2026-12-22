import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketRow, TickerRow } from './deps';

import { currentPreferences, savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';
import { TestResourceProvider } from '../../../shared/resource';

const shown = vi.hoisted(() => ({ catalogue: {} as unknown, empty: false, funded: false, refused: null as string | null }));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useMarketCatalogue: () => shown.catalogue,
  useHomePortfolio: () => (shown.refused ? { status: 'refused', code: shown.refused } : { status: shown.empty ? 'empty' : 'loading' }),
  useActivity: () => ({ status: 'loading' }),
  useSparklines: () => ({ status: 'empty' }),
  useVenueSparklines: () => ({ status: 'empty' }),
  useFavorites: () => ({ favorites: [] }),
  useMovers: () => ({ status: 'empty' }),
}));

import Home from './index';

const market = (symbol: string, over: Partial<MarketRow> = {}): MarketRow => ({
  symbol,
  base: symbol.split('-')[0]!,
  quote: 'USDC',
  orderable: true,
  tickSize: '0.01',
  lotSize: '0.01',
  minAmount: null,
  listedAt: null,
  ...over,
});

const ticker = (symbol: string, quoteVolume24h: string, changePct24h: string): TickerRow => ({
  symbol,
  last: '10',
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h,
  baseVolume24h: null,
  quoteVolume24h,
  windowStart: null,
  source: 'server',
});
const ready = <T,>(data: T) => ({ status: 'ready' as const, asOf: 1, data });
const FUNDED: Record<string, unknown> = {
  'started-passkeys': [{ id: 'k1' }],
  'started-alerts': { items: [] },
  'started-trade': { found: false },
  'started-venue': {
    accounts: { state: 'read', accounts: [{ balances: [{ total: '25' }] }] },
    trades: { state: 'read', accounts: [false] },
  },
};
const fundedSteps = (_load: unknown, key: string) => {
  const data = FUNDED[key.split(':')[0]!];
  return {
    resource: data === undefined ? { status: 'loading' as const } : { status: 'ready' as const, data: data as never },
    reload: () => undefined,
  };
};
const renderHome = () =>
  renderToString(
    <TestResourceProvider value={shown.funded ? fundedSteps : undefined}>
      <TestSessionProvider value={{ userId: 'user-a', session: null, api: {} }}>
        <Home />
      </TestSessionProvider>
    </TestResourceProvider>,
  );
const tradeLinks = () => [...new Set([...renderHome().matchAll(/href="(\/(?:coin|trade\/futures)\/[^"]+)"/g)].map((match) => match[1]))];

describe("Home's What's moving, the drawn list in place of Popular, with the venue on (intafaced issues 12748 and 15317; project-state decision PR #4839; the watchlist's favourite perpetual is now checked in trade/screen/markets/select.test.ts)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    shown.catalogue = {
      source: 'venue',
      markets: ready([market('PURR-USDC')]),
      perpetuals: ready([
        market('BTC-PERP'),
        market('ETH-PERP'),
        market('PURR-PERP'),
        market('SHUT-PERP', { orderable: false, listing: 'halted' }),
      ]),
      tickers: ready({
        'PURR-USDC': ticker('PURR-USDC', '5', '0.01'),
        'BTC-PERP': ticker('BTC-PERP', '900', '0.02'),
        'ETH-PERP': ticker('ETH-PERP', '700', '-0.05'),
      }),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: an empty balance still identifiable from the onboarding layout while masked.
  it('keeps empty-account instructions and layout out of masked Home and restores them on reveal', () => {
    const { hideBalances } = currentPreferences();
    shown.empty = true;
    try {
      savePreferences({ hideBalances: true });
      const masked = renderHome();
      expect(masked).toContain('data-hidden="true"');
      expect(masked).not.toMatch(/data-new=|Nothing here yet|Shows here after your first trade/);
      expect(masked).toContain('data-testid="home-actions" data-count="4"');
      savePreferences({ hideBalances: false });
      const visible = renderHome();
      expect(visible).toContain('data-new="true"');
      expect(visible).toContain('Nothing here yet');
      expect(visible).toContain('data-testid="home-actions" data-count="2"');
    } finally {
      shown.empty = false;
      savePreferences({ hideBalances });
    }
  });

  // Catches: Home listing a faller among Gainers, or a coin twice because its spot market and perpetual share a name. Every row is a valid market, so types and lint miss it.
  it('lists the risers, perpetuals included, each once and opening where it trades, and no market that fell', () => {
    expect(tradeLinks()).toEqual(['/trade/futures/BTC-PERP', '/coin/PURR']);
  });

  it('lists the busiest open markets, perpetuals included, each once and opening where it trades, when nothing has risen', () => {
    const { tickers } = shown.catalogue as { tickers: { data: Record<string, TickerRow> } };
    for (const row of Object.values(tickers.data)) row.changePct24h = '0';
    expect(tradeLinks()).toEqual(['/trade/futures/BTC-PERP', '/trade/futures/ETH-PERP', '/coin/PURR']);
  });
});

describe("Home's first-trade step", () => {
  // Catches: the venue's own prefix read out to a new customer, or two listings that then read the same. Both are plain strings, so types miss it.
  it('names the market that moved most without the venue’s prefix, and keeps it where two listings would read the same', () => {
    const { hideBalances } = currentPreferences();
    const draw = (...symbols: string[]) => {
      shown.catalogue = {
        source: 'venue',
        markets: ready([market('PURR-USDC')]),
        perpetuals: ready(symbols.map((symbol) => market(symbol))),
        tickers: ready(Object.fromEntries(symbols.map((symbol, at) => [symbol, ticker(symbol, '5', at === 0 ? '-0.15' : '0.01')]))),
      };
      return renderHome().replace(/<[^>]*>/g, '');
    };
    shown.empty = true;
    shown.funded = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    try {
      savePreferences({ hideBalances: false });
      const alone = draw('xyz:TSLA-PERP', 'BTC-PERP');
      expect(alone).toContain('TSLA-PERP is moving most today');
      expect(alone).not.toContain('xyz:');
      expect(draw('xyz:GOLD-PERP', 'GOLD-PERP')).toContain('xyz:GOLD-PERP is moving most today');
    } finally {
      vi.useRealTimers();
      shown.empty = false;
      shown.funded = false;
      savePreferences({ hideBalances });
    }
  });
});

describe('Home before verification', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Catches: the general "Verify your identity first. You need a verified account to do this." under the balance, though
  // the customer did nothing, beside a Deposit key larger and brighter than its small Verify now. Both are plain markup, so types miss it.
  it('asks in Home’s own words, with Verify now as the main key and no Deposit key', () => {
    shown.refused = 'bank.capability_required';
    try {
      const html = renderHome();
      const text = html.replace(/<[^>]*>/g, '');
      expect(text).toContain('Verify to see your balance and add money.');
      expect(text).not.toContain('Verify your identity first');
      expect(text).not.toContain('You need a verified account to do this.');
      expect(html).toMatch(/<a class="app-key app-key--lime" href="\/verification"[^>]*>Verify now<\/a>/);
      expect(html).not.toContain('data-testid="home-actions"');
    } finally {
      shown.refused = null;
    }
  });
});

describe("Home's boot frame (intafaced issue 12858)", () => {
  it("draws the workspace during desktop loading and keeps the phone's original grid", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    try {
      shown.catalogue = {
        source: 'venue',
        markets: { status: 'loading' },
        perpetuals: { status: 'loading' },
        tickers: { status: 'loading' },
      };
      const page = readFileSync(new URL('../../../../index.html', import.meta.url), 'utf8');
      const frame = page.slice(page.indexOf('<div id="boot-frame"'), page.indexOf('<div id="root">'));
      const home = renderHome();
      const scope =
        /<div data-system="app" class="app-shell app-scope">(?:<h1 data-sr-only="">[^<]*<\/h1>)?\s*<div class="ws" data-side="true"/;
      const panels = (html: string) =>
        [
          ...html.matchAll(
            /class="(ws-main|hd-top|hd-value|hd-statement|hd-movers|hd-alloc|hd-tabs|hd-region|hd-assets|ws-side|hd-asset)"/g,
          ),
        ].map((match) => match[1]);
      expect(home).toMatch(scope);
      expect(frame).toMatch(scope);
      expect(panels(home)).toEqual([
        'ws-main',
        'hd-top',
        'hd-value',
        'hd-statement',
        'hd-movers',
        'hd-alloc',
        'hd-tabs',
        'hd-region',
        'hd-assets',
        'ws-side',
        'hd-asset',
      ]);
      expect(panels(frame)).toEqual(panels(home));
      const columns = (html: string) => [...html.matchAll(/class="(app-c\d+[^"]*)"/g)].map((match) => match[1]);
      expect(columns(frame)).toEqual(['app-c12 app-stack', 'app-c7 app-stack app-stack--col', 'app-c5 app-stack app-stack--col']);
      if (typeof window === 'undefined') vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
      else vi.stubGlobal('matchMedia', () => ({ matches: false }));
      try {
        const mobile = renderHome();
        expect(mobile).not.toContain('class="ws"');
        expect(columns(mobile)).toEqual(columns(frame));
      } finally {
        vi.unstubAllGlobals();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarketRow, TickerRow } from './deps';

vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'user-a', session: null }),
}));

const shown = vi.hoisted(() => ({ catalogue: {} as unknown }));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useMarketCatalogue: () => shown.catalogue,
  useHomePortfolio: () => ({ status: 'loading' }),
  useActivity: () => ({ status: 'loading' }),
  useSparklines: () => ({ status: 'empty' }),
  useVenueSparklines: () => ({ status: 'empty' }),
  useFavorites: () => ({ favorites: [] }),
  useMovers: () => ({ status: 'empty' }),
}));
vi.mock('./HomeStanding', () => ({
  useLaunchVenue: () => null,
  useHomeStanding: () => null,
  useHomeSpendable: () => null,
  useHomeStart: () => ({ state: 'known', connect: false }),
  ConnectCard: () => null,
  StandingScope: ({ children }: { children: React.ReactNode }) => children,
  StandingSpendable: () => null,
  StandingFigure: () => null,
}));
vi.mock('./NextStep', () => ({ NextStep: () => null, NextSteps: () => null }));
vi.mock('./BackupReminder', () => ({
  BackupReminder: () => null,
  useBackupReminder: () => ({ state: 'none', wallet: false, seen: () => undefined }),
}));
vi.mock('./HomeRail', () => ({ AgentSection: () => null, LevelsSection: () => null, OpenPositions: () => null }));
vi.mock('./ValueChart', () => ({ ValueChart: () => null, ValueRanges: () => null, useValueRange: () => ['1D', () => undefined] }));
vi.mock('./WorkList', () => ({ WorkList: () => null, WorkListView: () => null, useNeedsYou: () => [null, () => undefined] }));
vi.mock('./work-list-data', () => ({ useWorkList: () => ({ list: { state: 'loading' }, retry: () => undefined }) }));
vi.mock('./GetStarted', () => ({ GetStarted: () => null, NextStepHead: () => null }));
vi.mock('./recent-activity-limit', () => ({ useRecentActivityLimit: () => ({ state: 'unset' }) }));
vi.mock('./started-data', () => ({ useStartedTile: () => ({ show: false, steps: [], hide: () => undefined }) }));
vi.mock('./CustomiseHome', () => ({ CustomiseHome: () => null }));
vi.mock('./Notices', () => ({ HomeNotices: () => null }));
vi.mock('./HomeInbox', () => ({ HomeInbox: () => null, useLatestNotice: () => ({ reading: false, latest: null }) }));
vi.mock('./tiles-data', () => ({ useHomeLayout: () => ({ layout: null }) }));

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
const tradeLinks = () => [
  ...new Set([...renderToString(<Home />).matchAll(/href="(\/(?:coin|trade\/futures)\/[^"]+)"/g)].map((match) => match[1])),
];

describe("Home's What's moving, the drawn list in place of Popular, with the venue on (intafaced issues 12748 and 15317; project-state decision PR #4839; the watchlist's favourite perpetual is now checked in trade/screen/markets/select.test.ts)", () => {
  beforeEach(() => {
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

  // Catches: Home listing a faller among Gainers, or a coin twice because its spot market and perpetual share a name. Every row is a valid market, so types and lint miss it.
  it('lists the risers, perpetuals included, each once and opening where it trades, and no market that fell', () => {
    expect(tradeLinks()).toEqual(['/trade/futures/BTC-PERP', '/coin/PURR']);
  });

  it('lists the busiest open markets, perpetuals included, each once and opening where it trades, when nothing has risen', () => {
    const { tickers } = shown.catalogue as { tickers: { data: Record<string, TickerRow> } };
    for (const row of Object.values(tickers.data)) row.changePct24h = '0';
    expect(tradeLinks()).toEqual(['/trade/futures/BTC-PERP', '/trade/futures/ETH-PERP', '/coin/PURR', '/trade/futures/PURR-PERP']);
  });
});

describe("Home's boot frame (intafaced issue 12858)", () => {
  it("draws Home's own scope, page grid and columns, so Home's layout places the frame's boxes", () => {
    shown.catalogue = {
      source: 'venue',
      markets: { status: 'loading' },
      perpetuals: { status: 'loading' },
      tickers: { status: 'loading' },
    };
    const page = readFileSync(new URL('../../../../index.html', import.meta.url), 'utf8');
    const frame = page.slice(page.indexOf('<div id="boot-frame"'), page.indexOf('<div id="root">'));
    const home = renderToString(<Home />);
    const scope = /<div data-system="app" class="app-shell app-scope">(?:<h1 data-sr-only="">[^<]*<\/h1>)?\s*<div class="app-grid">/;
    const columns = (html: string) => [...html.matchAll(/class="(app-c\d+[^"]*)"/g)].map((match) => match[1]);
    expect(home).toMatch(scope);
    expect(frame).toMatch(scope);
    expect(columns(home)).toContain('app-c8 app-stack app-stack--col');
    expect(columns(frame)).toEqual(columns(home));
  });
});

import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), layoutMode: 'simple' }) };
});
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'user-a', session: null }),
}));

const shown = vi.hoisted(() => ({ catalogue: {} as unknown, favorites: [] as string[] }));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useMarketCatalogue: () => shown.catalogue,
  useFavorites: () => ({ favorites: shown.favorites }),
  useHomePortfolio: () => ({ status: 'loading' }),
  useActivity: () => ({ status: 'loading' }),
  useMovers: () => ({ status: 'empty' }),
  useSparklines: () => ({ status: 'empty' }),
}));
// The panels beside the markets panel, each with its own reads and its own tests.
vi.mock('./HomeStanding', () => ({
  useLaunchVenue: () => null,
  useHomeStanding: () => null,
  StandingScope: ({ children }: { children: React.ReactNode }) => children,
  StandingSpendable: () => null,
  StandingFigure: () => null,
}));
vi.mock('./BackupReminder', () => ({ BackupReminder: () => null }));
vi.mock('./HomeRail', () => ({ AgentSection: () => null, LevelsSection: () => null, OpenPositions: () => null }));
vi.mock('./ValueChart', () => ({ ValueChart: () => null, ValueRanges: () => null, useValueRange: () => ['1D', () => undefined] }));
vi.mock('./WorkList', () => ({ WorkList: () => null, useNeedsYou: () => [null, () => undefined] }));
vi.mock('./GetStarted', () => ({ GetStarted: () => null, NextStepHead: () => null }));
vi.mock('./RecentActivity', () => ({ RecentActivity: () => null }));
vi.mock('./recent-activity-limit', () => ({ useRecentActivityLimit: () => ({ state: 'unset' }) }));
vi.mock('./started-data', () => ({ useStartedTile: () => ({ show: false, steps: [], hide: () => undefined }) }));
vi.mock('./CustomiseHome', () => ({ CustomiseHome: () => null }));
vi.mock('./Notices', () => ({ HomeNotices: () => null }));
vi.mock('./HomeInbox', () => ({ HomeInbox: () => null }));
vi.mock('./tiles-data', () => ({ useHomeLayout: () => ({ layout: null }) }));

import Home from './index';

// TEST figures: a 24h move and volume per market, as the venue publishes them.

describe("Home's boot frame (intafaced issue 12858)", () => {
  it("draws Home's own page grid, so Home's layout places the frame's boxes", () => {
    shown.catalogue = {
      source: 'venue',
      markets: { status: 'loading' },
      perpetuals: { status: 'loading' },
      tickers: { status: 'loading' },
    };
    const grid = /<div class="lt-page-grid[^>]*>/;
    const frame = readFileSync(new URL('../../../../index.html', import.meta.url), 'utf8');
    const home = renderToString(<Home />).match(grid)?.[0];
    expect(home).toContain('data-layout=');
    expect(frame.match(grid)?.[0]).toBe(home);
  });
});

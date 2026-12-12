// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const venue = vi.hoisted(() => ({ on: false }));
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: 'user-a', session: null }),
}));
vi.mock('./deps', async (original) => ({
  ...(await original<typeof import('./deps')>()),
  useMarketCatalogue: () => ({
    source: 'venue',
    markets: { status: 'loading' },
    perpetuals: { status: 'loading' },
    tickers: { status: 'loading' },
  }),
  useHomePortfolio: () => ({ status: 'loading' }),
  useActivity: () => ({ status: 'loading' }),
}));
vi.mock('./HomeStanding', () => ({
  useLaunchVenue: () => (venue.on ? { test: true } : null),
  useHomeStanding: () => null,
  useHomeSpendable: () => null,
  useHomeStart: () => ({ state: 'known', connect: false }),
  ConnectCard: () => null,
  StandingScope: ({ status, children }: { status: object | null; children: React.ReactNode }) =>
    status ? <section>{children}</section> : children,
  StandingSpendable: () => null,
  StandingFigure: ({ drawn }: { drawn: import('../../money').DrawnFace }) => (
    <>
      {drawn.head(true)}
      {drawn.sheet(null)}
    </>
  ),
}));
vi.mock('./NextStep', () => ({ NextStep: () => null, NextSteps: () => null }));
vi.mock('./BackupReminder', () => ({ useBackupReminder: () => ({ state: 'none', wallet: false, seen: () => undefined }) }));
vi.mock('./HomeRail', () => ({ OpenPositions: () => null, PositionsPreview: () => null }));
vi.mock('./HomeMarkets', () => ({ HomeMarkets: () => null }));
vi.mock('./ActivityPanel', () => ({ ActivityPanel: () => null }));
vi.mock('./ValueChart', () => ({ ValueChart: () => null, ValueRanges: () => null, useValueRange: () => ['1D', () => undefined] }));
vi.mock('./WorkList', () => ({ WorkListView: () => null, useNeedsYou: () => [null, () => undefined] }));
vi.mock('./work-list-data', () => ({ useWorkList: () => ({ list: { state: 'loading' }, retry: () => undefined }) }));
vi.mock('./recent-activity-limit', () => ({ useRecentActivityLimit: () => ({ state: 'unset' }) }));
vi.mock('./started-data', () => ({ useStartedTile: () => ({ show: false, steps: [], hide: () => undefined }) }));
vi.mock('./CustomiseHome', () => ({ CustomiseHome: () => null }));
vi.mock('./Notices', () => ({ HomeNotices: () => null }));
vi.mock('./HomeInbox', () => ({ useLatestNotice: () => ({ reading: false, latest: null }) }));
vi.mock('./tiles-data', () => ({ useHomeLayout: () => ({ layout: null }) }));

import Home from './index';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: "Where you stand" closing by itself when the venue answers after it was opened, because Home's face is drawn anew inside the venue's scope; types and lint see no difference.
it('what a person opened on Home stays open when the venue answers late (#15317)', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const sheet = () => host.querySelector<HTMLDialogElement>('[data-testid="home-where"]')!;
  venue.on = false;
  await act(async () => root.render(<Home key="home" />));
  const balance = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Total balance');
  expect(sheet().open).toBe(false);
  await act(async () => balance!.click());
  expect(sheet().open).toBe(true);
  venue.on = true;
  await act(async () => root.render(<Home key="home" />));
  expect(host.querySelector('[data-testid="standing-test"]'), 'the venue answered').not.toBeNull();
  expect(sheet().open).toBe(true);
  act(() => root.unmount());
  host.remove();
});

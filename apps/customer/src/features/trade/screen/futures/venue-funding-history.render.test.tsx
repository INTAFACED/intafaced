// @vitest-environment happy-dom
// Issue 14857 (J-derivatives-08 #6): the Funding tab showed one rate, no history and no annualised figure. It now shows the
// rate a year at the venue's interval beside the rate, and each rate the venue published over the last day with its
// premium and its rate a year, newest first. The figures are TEST.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const world = vi.hoisted(() => ({ history: null as unknown, asked: [] as string[] }));

vi.mock('../../venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    world.asked.push(key);
    if (key.startsWith('funding-history:')) return { data: world.history, failure: null, reload: vi.fn() };
    if (key.startsWith('funding:')) return { data: { asOf: '2026-12-10T00:00:00Z', value: [] }, failure: null, reload: vi.fn() };
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../venue/VenueKit')>()),
  useVenueApi: () => ({}),
}));

import { VenueFunding } from './VenueFunding';

const ETH: VenueMarket = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  baseAsset: 'ETH',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['cross', 'isolated'],
  maxLeverageBps: 250000,
  tickSize: '0.1',
  lotSize: '0.0001',
  makerFeeBps: { known: true, value: '1.5' },
  takerFeeBps: { known: true, value: '4.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '1452.2' },
  funding: {
    known: true,
    value: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: new Date(Date.now() + 1_830_000).toISOString() },
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  world.asked = [];
  world.history = {
    symbol: 'ETH-PERP',
    intervalSeconds: 3600,
    test: true,
    value: [
      { fundingAt: '2026-12-10T21:00:00.000Z', rate: '0.0000100', premium: '-0.0003', annualisedRate: '0.0876' },
      { fundingAt: '2026-12-10T22:00:00.000Z', rate: '0.0000125', premium: null, annualisedRate: '0.1095' },
    ],
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const draw = () =>
  act(() => root.render(<VenueFunding market={ETH} owner="0x1111111111111111111111111111111111111111" venueName="Venue" test />));

// Catches: the history drawn oldest first, a premium the venue left out shown as 0, or the rate a year recomputed differently from the door's; the schema accepts any order and null, and no other test draws the history.
it("shows the rate a year beside the venue's rate, and the last day's rates newest first with premium and rate a year", () => {
  draw();
  const now = host.querySelector('[data-testid="venue-funding-now"]')!;
  expect(now.querySelector('[data-line="annualised"]')?.textContent).toBe('10.95% a year');
  expect(world.asked.some((key) => key.startsWith('funding-history:ETH:'))).toBe(true);
  const rows = [...host.querySelectorAll<HTMLElement>('[data-testid="venue-funding-history"] tbody tr')];
  expect(rows.map((r) => r.dataset.fundingAt)).toEqual(['2026-12-10T22:00:00.000Z', '2026-12-10T21:00:00.000Z']);
  const cells = (r: HTMLElement) => ['rate', 'premium', 'annualised'].map((c) => r.querySelector(`[data-cell="${c}"]`)?.textContent);
  expect(cells(rows[0]!)).toEqual(['0.00125%', 'not published by this venue', '10.95%']);
  expect(cells(rows[1]!)).toEqual(['0.001%', '-0.03%', '8.76%']);
});

// Catches: an empty day drawn as an empty table with no words; nothing else covers the history's empty branch.
it('says so when the venue published no rate over the day, never an empty table', () => {
  world.history = { symbol: 'ETH-PERP', intervalSeconds: 3600, test: true, value: [] };
  draw();
  expect(host.querySelector('[data-testid="venue-funding-history-none"]')?.textContent).toBe(
    'The venue published no funding rate on ETH-PERP over the last day.',
  );
  expect(host.querySelector('[data-testid="venue-funding-history"] table')).toBeNull();
});

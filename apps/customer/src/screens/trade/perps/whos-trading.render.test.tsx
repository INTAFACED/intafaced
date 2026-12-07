// @vitest-environment happy-dom
// The asset panel's Who's trading tab (intafaced issue 13327): it names the window its figures cover, reads again for the
// window pressed, and a refused read says so with no figure drawn, never a zero.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { WhosTrading } from './WhosTrading';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Each window's read as the data layer answers it, and the windows asked for, in order.
const reads = vi.hoisted(() => ({ byWindow: {} as Record<string, unknown>, asked: [] as string[] }));
vi.mock('../../../features/trade/market-analytics/market-analytics-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/market-analytics/market-analytics-read')>()),
  useMarketAnalytics: (pair: string, window: string) => {
    reads.asked.push(`${pair}:${window}`);
    return { resource: reads.byWindow[window] ?? { status: 'loading' } };
  },
}));

const BTC = { symbol: 'BTC-PERP', baseAsset: 'BTC' } as VenueMarket;
const answer = (window: string, from: string, figures: [string, string, string, number, number, number]) => ({
  status: 'ready',
  data: {
    symbol: 'BTC-PERP',
    window,
    from,
    to: '2026-11-25T04:35:30.992Z',
    buyVolume: figures[0],
    sellVolume: figures[1],
    aggressorDifferential: figures[2],
    trades: figures[3],
    buyTrades: figures[4],
    sellTrades: figures[5],
    high: '60010',
    low: '59950',
    complete: true,
    coveredFrom: null,
  },
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  reads.byWindow = {};
  reads.asked = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const figure = (key: string) => host.querySelector(`[data-figure="${key}"] dd`)?.textContent;
const press = (name: string) =>
  act(() =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
  );

describe("the asset panel's Who's trading tab", () => {
  it('names the window its figures cover, and reads again for the window pressed', () => {
    reads.byWindow['1h'] = answer('1h', '2026-11-25T03:35:30.992Z', ['12.5', '7.25', '5.25', 40, 25, 15]);
    reads.byWindow['24h'] = answer('24h', '2026-11-24T04:35:30.992Z', ['310.5', '402.75', '-92.25', 912, 401, 511]);
    act(() => root.render(<WhosTrading market={BTC} />));
    expect(reads.asked.at(-1)).toBe('BTC-PERP:1h');
    expect(host.querySelector('[data-testid="perps-whos-window"]')?.textContent).toBe(
      'Window: Last 1 hour, 2026-11-25 03:35 to 2026-11-25 04:35 UTC',
    );
    expect([figure('differential'), figure('bought'), figure('sold'), figure('trades'), figure('range')]).toEqual([
      '5.25 BTC',
      '12.5 BTC',
      '7.25 BTC',
      '40',
      '59950 – 60010',
    ]);
    expect(host.querySelector('[data-figure="split"] dt')?.textContent).toBe('25 buy-initiated, 15 sell-initiated');

    press('Last 24 hours');
    expect(reads.asked.at(-1)).toBe('BTC-PERP:24h');
    expect(host.querySelector('[data-testid="perps-whos-window"]')?.textContent).toBe(
      'Window: Last 24 hours, 2026-11-24 04:35 to 2026-11-25 04:35 UTC',
    );
    expect([figure('differential'), figure('bought'), figure('sold'), figure('trades')]).toEqual([
      '-92.25 BTC',
      '310.5 BTC',
      '402.75 BTC',
      '912',
    ]);
  });

  it('a refused read says the trades were not read, and draws no figure', () => {
    reads.byWindow['1h'] = { status: 'failed', failure: { code: 'trade.venue_unavailable' } };
    act(() => root.render(<WhosTrading market={BTC} />));
    const refused = host.querySelector('[data-testid="perps-whos-refused"]');
    expect(refused?.getAttribute('role')).toBe('alert');
    expect(refused?.textContent).toBe(
      'The venue’s trades couldn’t be read for this window. Nothing is shown rather than an old or guessed figure. Try again.',
    );
    expect(host.querySelectorAll('.vol-pair')).toHaveLength(0);
    expect(host.querySelector('[data-testid="perps-whos-window"]')).toBeNull();
  });

  it('a market the venue does not offer says there is no such market', () => {
    reads.byWindow['1h'] = { status: 'failed', failure: { code: 'trade.market_not_found' } };
    act(() => root.render(<WhosTrading market={BTC} />));
    expect(host.querySelector('[data-testid="perps-whos-refused"]')?.textContent).toBe('There’s no such market');
    expect(host.querySelectorAll('.vol-pair')).toHaveLength(0);
  });
});

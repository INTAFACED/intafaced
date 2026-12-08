// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: 'Personal', userId: 'u1' }) };
});

import { SessionProvider } from '../../features/session/session';
import AlertsPage from './AlertsPage';

// The listing as the service sends it: one market that trades, and ones that do not.
const listed = (id: string, base: string, patch: Record<string, unknown> = {}) => ({
  id,
  symbol: `${base}/USDT`,
  base,
  quote: 'USDT',
  spot: true,
  paper: false,
  orderable: true,
  precision: { price: '0.01', amount: '0.0001' },
  ...patch,
});
const MARKETS = [
  listed('m-btc', 'BTC'),
  listed('m-eth', 'ETH', { orderable: false }),
  listed('m-sol', 'SOL', { listing: 'delisted' }),
  listed('m-xrp', 'XRP', { lifecycle: { state: 'HALTED' } }),
];
const TICKER = {
  symbol: 'BTC/USDT',
  timestamp: 1_764_460_800_000,
  datetime: '2025-11-30T00:00:00.000Z',
  high: null,
  low: null,
  bid: '65000.25',
  bidVolume: null,
  ask: '65020.75',
  askVolume: null,
  vwap: null,
  open: null,
  close: null,
  last: '65010.5',
  previousClose: null,
  change: null,
  percentage: null,
  average: null,
  baseVolume: null,
  quoteVolume: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes('/api/v1/markets')) return json(MARKETS);
      if (url.includes('/api/v1/ticker/BTC%2FUSDT')) return json(TICKER);
      return json({ error: 'not in this test' }, 503);
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const settle = async () => {
  for (let i = 0; i < 50; i += 1) await act(async () => Promise.resolve());
};
const marketSelect = () => host.querySelector<HTMLSelectElement>('[data-testid="alerts-form"] select')!;

describe('the price alert form’s market', () => {
  it('offers only markets that take an order now, and shows the chosen one’s last price and best bid and ask', async () => {
    act(() =>
      root.render(
        <SessionProvider>
          <AlertsPage />
        </SessionProvider>,
      ),
    );
    await settle();
    const options = Array.from(marketSelect().options)
      .map((option) => option.textContent)
      .filter((label) => label?.includes('/'));
    expect(options).toEqual(['BTC/USDT']);

    const select = marketSelect();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'm-btc');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    const quote = host.querySelector('[data-testid="alerts-quote"]');
    expect(quote?.textContent).toContain('Last price');
    expect(quote?.textContent).toContain('65,010.50 USDT');
    expect(quote?.textContent).toContain('Best bid');
    expect(quote?.textContent).toContain('65,000.25 USDT');
    expect(quote?.textContent).toContain('Best ask');
    expect(quote?.textContent).toContain('65,020.75 USDT');
  });
});

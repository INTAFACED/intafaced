// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../../shared/api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { markets } = vi.hoisted(() => ({ markets: vi.fn<() => Promise<ApiResult<unknown>>>() }));
vi.mock('../perps/DeskShell', () => ({ DeskShell: ({ children }: { children: () => React.ReactNode }) => children() }));
vi.mock('./VenueSpotDesk', () => ({
  VenueSpotDesk: ({ market, markets }: { market: VenueMarket; markets: readonly VenueMarket[] }) => (
    <p data-testid="spot-desk" data-status={market.status}>
      {markets.map((m) => (m.mark.known ? `${m.symbol} ${m.mark.value}` : m.symbol)).join(', ')}
    </p>
  ),
}));

import { venueStatusSchema, type VenueMarket } from '../../venue-api';
import { VenueSpotGate } from './VenueSpotGate';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { TestSessionProvider } from '../../../session';

const status = venueStatusSchema.parse({
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'partner-sandbox' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  cancelsPerAction: 1,
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-12T15:42:59.000Z') });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

// Catches: the spot desk asking for the venue's market list once, so one refused read (HTTP 429) leaves it on an error until
// the page is reloaded; asking once is valid code to types and lint, and no other test refuses this read first.
it('opens by itself once the venue answers again, keeping the reason on screen until then (#15427)', async () => {
  const refused = {
    ok: false as const,
    reason: 'unreachable' as const,
    code: 'trade.venue.venue_down',
    status: 503,
    message: 'TEST venue: /markets: HTTP 429',
  };
  const listing = {
    asOf: '2026-12-12T15:43:00.000Z',
    value: [{ symbol: 'PURR-USDC', kind: 'spot', baseAsset: 'PURR', quoteAsset: 'USDC', mark: { known: false } }],
  };
  markets.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused).mockResolvedValue({ ok: true, data: listing });
  if (!status.enabled) throw new Error('the TEST status is an enabled venue');
  const mode = { mode: 'on' as const, status, reload: () => undefined };

  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: null, api: { rest: () => new Promise(() => undefined) } }}>
        <TestVenueProvider owner={null} api={{ markets }} wallet={{ status: 'disconnected', address: null, guard: null, wallets: [] }}>
          <VenueSpotGate mode={mode} pair="PURR-USDC" fallback={null} />
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  expect(host.textContent).toContain('TEST venue isn’t answering');
  expect(host.textContent, 'the adapter’s raw words stay in the log (#16141)').not.toContain('HTTP 429');

  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(markets).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('TEST venue isn’t answering');
  expect(host.textContent, 'the adapter’s raw words stay in the log (#16141)').not.toContain('HTTP 429');

  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(host.querySelector('[data-testid="spot-desk"]')).not.toBeNull();
});

// Catches: the spot desk drawing the venue's list as it was when the page opened, so an hour later its watchlist still shows the
// first prices and a halted market still reads as trading; the one read is valid to types, and the futures desk's tests poll their own.
it('keeps the open desk on the venue’s newest list, and on its last one while the venue is silent', async () => {
  const spot = { symbol: 'PURR-USDC', kind: 'spot', baseAsset: 'PURR', quoteAsset: 'USDC', mark: { known: false } };
  const perp = { symbol: 'BTC-PERP', kind: 'perpetual', baseAsset: 'BTC', quoteAsset: 'USDC' };
  const listed = (mark: string, status: string) => ({
    ok: true as const,
    data: {
      asOf: vi.getMockedSystemTime()?.toISOString() ?? '',
      value: [
        { ...spot, status },
        { ...perp, mark: { known: true, value: mark } },
      ],
    },
  });
  markets.mockReset().mockImplementation(async () => listed('62000', 'trading'));
  if (!status.enabled) throw new Error('the TEST status is an enabled venue');
  const mode = { mode: 'on' as const, status, reload: () => undefined };
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: null, api: { rest: () => new Promise(() => undefined) } }}>
        <TestVenueProvider owner={null} api={{ markets }} wallet={{ status: 'disconnected', address: null, guard: null, wallets: [] }}>
          <VenueSpotGate mode={mode} pair="PURR-USDC" fallback={null} />
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  const desk = () => host.querySelector<HTMLElement>('[data-testid="spot-desk"]')!;
  expect(desk().textContent).toBe('PURR-USDC, BTC-PERP 62000');
  markets.mockImplementation(async () => listed('62500', 'halted'));
  await act(async () => vi.advanceTimersByTimeAsync(6_000));
  expect(desk().textContent).toBe('PURR-USDC, BTC-PERP 62500');
  expect(desk().dataset.status).toBe('halted');
  markets.mockImplementation(async () => ({ ok: false as const, reason: 'unreachable' as const, code: 'x', status: 503, message: 'TEST' }));
  await act(async () => vi.advanceTimersByTimeAsync(120_000));
  expect(desk().textContent, 'the markets stay, without a price from two minutes ago').toBe('PURR-USDC, BTC-PERP');
});

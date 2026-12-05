// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { venuePositionSchema } from '../venue-api';

// The trading account sheet's cross positions (J-derivatives-25 #8): a cross position the venue gives no liquidation
// price because the account's money covers it says so in the same words as the order review and the Positions row
// (#13678); one whose price the venue leaves out still sits at the account's level; a price is shown as the venue gives it.

const OWNER = '0x1111111111111111111111111111111111111111';
const VENUE = { id: undefined, name: 'TEST venue simulator' };
const position = (symbol: string, liquidationPrice: unknown) =>
  venuePositionSchema.parse({
    symbol,
    side: 'long',
    size: '0.01',
    entryPrice: '2012.6',
    markPrice: '2012.6',
    unrealisedPnl: '0',
    marginMode: 'cross',
    margin: '1.0063',
    leverageBps: 200_000,
    liquidationPrice,
  });

const api = { positions: vi.fn() };
vi.mock('../venue/VenueKit', async (actual) => ({
  ...(await actual<typeof import('../venue/VenueKit')>()),
  useVenueApi: () => api,
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { CrossPositions } = await import('./CrossAccount');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const liquidation = (symbol: string) => host.querySelector(`tr[data-symbol="${symbol}"] [data-cell="liquidation"]`)!;

it('words each liquidation price as the review does: none at this size, the account level, or the venue’s price', async () => {
  const rows = [
    position('ETH-PERP', { known: false, none: true }),
    position('BTC-PERP', { known: false }),
    position('SOL-PERP', { known: true, value: '141.5' }),
  ];
  expect(rows[0]!.liquidationPrice).toEqual({ known: false, none: true });
  api.positions.mockResolvedValue({ ok: true, data: { venueId: 'test-venue', asOf: '2026-12-05T00:00:00.000Z', value: rows } });
  await act(async () => root.render(<CrossPositions owner={OWNER} venue={VENUE} asset="USDC" revision={0} />));
  await vi.waitFor(() => expect(host.querySelector('tr[data-symbol="ETH-PERP"]')).not.toBeNull());
  expect(liquidation('ETH-PERP').textContent).toBe('none at this size: your account’s money covers it');
  expect(liquidation('ETH-PERP').getAttribute('data-value')).toBe('');
  expect(liquidation('BTC-PERP').textContent).toBe('At the account’s level');
  expect(liquidation('SOL-PERP').textContent).toBe('141.5');
  expect(liquidation('SOL-PERP').getAttribute('data-value')).toBe('141.5');
});

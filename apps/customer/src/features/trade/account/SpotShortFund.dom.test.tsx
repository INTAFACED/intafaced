// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountModeState } from './AccountMode';
import { TestVenueProvider } from '../venue/venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { SpotShortOffer } = await import('./AccountMode');

const usdc = (free: string) => [{ asset: 'USDC', free, locked: '0', total: free }];
const standard = (spot: string, perps: string): AccountModeState => ({
  state: 'known',
  asOf: '2026-11-29T00:00:00.000Z',
  read: { mode: 'standard', spot: usdc(spot), perps: usdc(perps), actions: null },
});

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

describe('a spot buy the venue account cannot pay for', () => {
  it('names the trading account move beside the refusal, opening the trading account', async () => {
    await act(async () =>
      root.render(
        <TestVenueProvider api={{ accountMode: vi.fn() }} actions={{ run: vi.fn() }}>
          <SpotShortOffer owner={OWNER} venueName="TEST venue" mode={standard('0', '0')} lock="46.023" onLanded={() => {}} />
        </TestVenueProvider>,
      ),
    );
    const refusal = host.querySelector<HTMLElement>('[data-testid="spot-short"]');
    expect(refusal?.dataset.state).toBe('perps-short');
    expect(refusal?.textContent).toContain('Spot holds 0 USDC, too little for this buy’s 46.023 USDC, and perps holds 0 USDC free');
    const fund = host.querySelector<HTMLAnchorElement>('[data-testid="spot-short-fund"]');
    expect(fund?.textContent).toBe('Move to your trading account');
    expect(fund?.getAttribute('href')).toBe('/trade/futures?open=account');
  });

  it('offers the perps-to-spot move, not the fund link, when perps can pay', async () => {
    await act(async () =>
      root.render(
        <TestVenueProvider api={{ accountMode: vi.fn() }} actions={{ run: vi.fn() }}>
          <SpotShortOffer owner={OWNER} venueName="TEST venue" mode={standard('0', '100')} lock="46.023" onLanded={() => {}} />
        </TestVenueProvider>,
      ),
    );
    expect(host.querySelector<HTMLElement>('[data-testid="spot-short"]')?.dataset.state).toBe('offer');
    expect(host.querySelector('[data-testid="spot-short-fund"]')).toBeNull();
  });
});

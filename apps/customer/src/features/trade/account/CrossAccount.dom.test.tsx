// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The venue account's collateral (J-derivatives-25 #7): shown only once opened, each row and the buying power exactly as
// the venue reports them; a venue that publishes no collateral list is named, never filled in.

const VENUE = { id: undefined, name: 'TEST venue simulator' };
const summary = (collateral: unknown, buyingPower?: string) => ({
  venueId: 'test-venue',
  asOf: '2026-11-29T00:00:00.000Z',
  value: {
    asset: 'USDC',
    equity: '590',
    free: '590',
    usedMargin: '0',
    maintenanceMargin: '0',
    marginRatio: { known: false as const },
    collateral: collateral as never,
    ...(buyingPower === undefined ? {} : { buyingPower }),
  },
});

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { CrossCollateral } = await import('./CrossAccount');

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

const open = () => act(() => (host.querySelector('[data-testid="cross-collateral-open"]') as HTMLButtonElement).click());

describe('CrossCollateral', () => {
  it("lists the venue's rows and buying power once opened, as the venue reports them", () => {
    const rows = [
      { asset: 'USDC', amount: '590', value: '590', haircut: '0', creditValue: '590' },
      { asset: 'BTC', amount: '0.00999', value: '199.8', haircut: '0.1', creditValue: '179.82' },
    ];
    act(() => root.render(<CrossCollateral summary={summary({ known: true, value: rows }, '769.82')} venue={VENUE} />));
    expect(host.querySelector('tr[data-asset]')).toBeNull();
    open();
    const btc = host.querySelector('tr[data-asset="BTC"]')!;
    expect(btc.querySelector('[data-cell="haircut"]')!.textContent).toBe('0.1');
    expect(btc.querySelector('[data-cell="credit"]')!.textContent).toBe('179.82');
    expect(host.querySelector('[data-testid="buying-power"]')!.textContent).toBe('Buying power: 769.82 USDC, from TEST venue simulator');
  });

  it('names a venue that publishes no collateral list, and no buying power, with no figure of ours', () => {
    act(() => root.render(<CrossCollateral summary={summary({ known: false })} venue={VENUE} />));
    open();
    expect(host.querySelector('[data-testid="cross-collateral-unpublished"]')!.textContent).toBe(
      'TEST venue simulator doesn’t publish what it counts as collateral, or its haircuts.',
    );
    expect(host.querySelector('[data-testid="buying-power"]')!.textContent).toBe(
      'TEST venue simulator doesn’t report this account’s buying power.',
    );
  });
});

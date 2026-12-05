// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { venueIsolatedMarginSchema } from '../venue-api';

// The margin-change line in All venues positions: the liquidation price the venue reads back after the change is worded
// as the review and the Positions row word it (#13678): "none at this size" where the account's money covers the
// position, "not known" where the venue gives none, never a dash or 0; a price is shown as the venue gives it.

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { MarginAfter } = await import('./AllVenuesPositions');

const after = (liquidationPrice: unknown) =>
  venueIsolatedMarginSchema.parse({
    symbol: 'ETH-PERP',
    side: 'long',
    size: '0.01',
    margin: '25',
    minimumMargin: '10',
    removable: '5',
    free: '75',
    asset: 'USDC',
    liquidationPrice,
    rule: 'TEST rule',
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

const shown = (liquidationPrice: unknown) => {
  act(() => root.render(<MarginAfter after={after(liquidationPrice)} venueName="TEST venue simulator" />));
  return host.querySelector('[data-testid="position-margin-after"]')!.textContent;
};

it('says "none at this size" where the venue gives no liquidation price because the account covers the position', () => {
  expect(after({ known: false, none: true }).liquidationPrice).toEqual({ known: false, none: true });
  expect(shown({ known: false, none: true })).toBe(
    'After the change, from TEST venue simulator: margin 25, liquidation price none at this size: your account’s money covers it.',
  );
});

it('says "not known" where the venue leaves the price out, and the price as the venue gives it', () => {
  expect(shown({ known: false })).toBe('After the change, from TEST venue simulator: margin 25, liquidation price not known.');
  expect(shown({ known: true, value: '1414.87' })).toBe(
    'After the change, from TEST venue simulator: margin 25, liquidation price 1414.87.',
  );
});

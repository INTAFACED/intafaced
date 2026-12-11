// @vitest-environment happy-dom
// A venue that publishes no insurance fund, auto-deleveraging rules, deleveragings, public alerts, liquidations or
// sub-accounts answers `trade.venue.not_offered`. The positions room reads each as "not published by this venue", never as
// a read that failed, and never shows the venue's own code name (insuranceFund, adlRules, liquidationAlerts).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiquidationAftermath } from './LiquidationPanels';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refused = (what: string) => ({
  ok: false,
  reason: 'error',
  code: 'trade.venue.not_offered',
  status: 422,
  message: `TEST venue (testnet) does not offer ${what}`,
});

vi.mock('../venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../venue/VenueKit')>()),
  useVenueApi: () =>
    new Proxy(
      {},
      {
        get: (_t, name) => async () => refused(String(name)),
      },
    ),
  useEventTime: () => (at: string) => at,
}));

const OWNER = '0x1111111111111111111111111111111111111111';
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

async function settle() {
  for (let i = 0; i < 20; i += 1) await act(async () => Promise.resolve());
}

describe('the positions room with a venue that publishes none of its liquidation aftermath (#13863)', () => {
  it('reads each as not published by this venue, with no read failure and no code name', async () => {
    act(() => root.render(<LiquidationAftermath owner={OWNER} venues={[{ id: 'hyperliquid-testnet', name: 'TEST venue (testnet)' }]} />));
    await settle();
    const text = host.textContent ?? '';
    for (const code of ['insuranceFund', 'adlRules', 'deleverages', 'liquidationAlerts', 'liquidations']) expect(text).not.toContain(code);
    expect(text).not.toContain('couldn’t be read');
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="insurance-fund"] [data-line="fund-unpublished"]')?.textContent).toBe(
      'Not published by this venue.',
    );
    expect(host.querySelector('[data-testid="adl"] [data-line="adl-none"]')).not.toBeNull();
    for (const id of ['liquidations', 'adl', 'liquidation-alerts'])
      expect(host.querySelector(`[data-testid="${id}"] [data-line="not-published"]`)?.textContent, id).toBe('Not published by this venue.');
  });
});

// @vitest-environment happy-dom
// Privacy mode hides the venue balances in Your venue accounts → Account, as it hides every other balance on the
// perp desk; with it off, the venue's figures show as it reports them.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { VenueUp } from '../../../features/trade/venue-api';
import { DeskViewProvider } from './desk-view';
import { VenueAccount } from './VenueAccount';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ratioShown: { known: false } | { known: true; value: string } = { known: false };

vi.mock('../../../features/trade/venue/shared-read', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/shared-read')>()),
  useVenueRead: (_fn: unknown, key: string) => {
    const read = (value: unknown) => ({ data: { asOf: '2026-12-02T00:00:00Z', value }, failure: null, reload: vi.fn() });
    if (key.startsWith('acct-bal:')) return read([{ asset: 'USDC', free: '3000', locked: '0', total: '3000' }]);
    if (key.startsWith('acct-sum:'))
      return read({
        asset: 'USDC',
        equity: '3000',
        free: '3000',
        usedMargin: '0',
        maintenanceMargin: '0',
        marginRatio: ratioShown,
      });
    return { data: null, failure: null, reload: vi.fn() };
  },
}));
vi.mock('../../../features/trade/venue/VenueKit', async (original) => ({
  ...(await original<typeof import('../../../features/trade/venue/VenueKit')>()),
  useVenueApi: () => new Proxy({}, { get: () => async () => ({ ok: false, reason: 'unreachable' }) }),
}));

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: null,
  test: true,
  routes: false,
};
const OWNER = '0x1111111111111111111111111111111111111111';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  ratioShown = { known: false };
  act(() => root.unmount());
  host.remove();
});

function openAccount(hideBalances: boolean) {
  act(() =>
    root.render(
      <DeskViewProvider value={{ hideBalances }}>
        <VenueAccount status={STATUS} owner={OWNER} />
      </DeskViewProvider>,
    ),
  );
  const tab = [...host.querySelectorAll<HTMLElement>('button, [role="radio"], [role="tab"]')].find((b) => b.textContent === 'Account');
  act(() => tab!.click());
}
const cell = (name: string) =>
  host.querySelector(`[data-testid="venue-account-summary"] [data-asset="USDC"] [data-cell="${name}"]`)?.textContent;

describe('Your venue accounts → Account under privacy mode', () => {
  it('privacy mode masks each venue balance: free, locked and total; the asset stays named', () => {
    openAccount(true);
    expect(cell('free')).toBe(HIDDEN_MASK);
    expect(cell('locked')).toBe(HIDDEN_MASK);
    expect(cell('total')).toBe(HIDDEN_MASK);
    expect(host.querySelector('[data-testid="venue-account-summary"] [data-asset="USDC"] th')?.textContent).toBe('USDC');
    // The account summary was already masked: it stays so.
    expect(host.querySelector('[data-line="equity"]')?.textContent).toBe(HIDDEN_MASK);
    // No balance figure is left anywhere in the panel's text.
    expect(host.querySelector('[data-testid="venue-account-summary"]')?.textContent).not.toContain('3000');
  });

  it('with privacy mode off, the venue balances show as the venue reports them', () => {
    openAccount(false);
    expect(cell('free')).toBe('3000');
    expect(cell('locked')).toBe('0');
    expect(cell('total')).toBe('3000');
    expect(host.querySelector('[data-line="equity"]')?.textContent).toBe('3000 USDC');
  });
});

describe('Your venue accounts → Account: margin ratio', () => {
  it("shows the venue's fraction as a percent, exact, as /trade/positions does (#12998)", () => {
    ratioShown = { known: true, value: '0.012133' };
    openAccount(false);
    expect(host.querySelector('[data-line="ratio"]')?.textContent).toBe('1.2133%');
  });

  it('reads Not reported when the venue reports no ratio', () => {
    openAccount(false);
    expect(host.querySelector('[data-line="ratio"]')?.textContent).not.toContain('%');
  });
});

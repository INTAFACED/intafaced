// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../session', () => ({ useSession: () => ({ api: {}, userId: 'TEST-user' }) }));
vi.mock('../../../shared/resource', async (original) => ({
  ...(await original<typeof import('../../../shared/resource')>()),
  useResource: () => ({ resource: { status: 'loading' } }),
}));
vi.mock('../../protocol', async (original) => ({
  ...(await original<typeof import('../../protocol')>()),
  useWallet: () => ({ chainId: 421614, read: async () => null, sign: async () => ({ status: 'rejected' }) }),
  useVenueDepositRoute: () => 'checking',
}));
vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useOwner: () => null,
  useVenueApi: () => ({}),
  useVenueMode: () => ({ mode: 'on', status: { available: true, test: true, venue: { id: 'test-venue', displayName: 'TEST venue' } } }),
}));
vi.mock('../screen/standing-data', async (original) => ({
  ...(await original<typeof import('../screen/standing-data')>()),
  usePartnerRead: () => ({ state: 'none' }),
}));
vi.mock('../add-money/AddMoneyRoom', () => ({ AddMoneyPart: () => <p data-testid="add-money-part" /> }));
let hidden = false;
vi.mock('../screen/deps', async (original) => ({
  ...(await original<typeof import('../screen/deps')>()),
  isHiddenPath: (path: string) => hidden && path === '/bank/ramps/new',
}));

import { MoveMoneySheet } from './MoveMoneySheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

const dialogName = () => host.querySelector('[role="dialog"] h2')?.textContent;
const part = () => host.querySelector('[data-testid="add-money-part"]');

describe('Move money at Add money through the partner (beta blueprint fold of /bank/ramps/new, issue 15059)', () => {
  // Catches: /bank/ramps/new opening Move money at its form, so Add money (J-bank-02, J-wallet-01 #3, J-dex-protocol-05 #4)
  // is not on the screen its address names; and the part's close leaving Move money instead of going back to it.
  it('opens at Add money, and closing it goes back to Move money', () => {
    hidden = false;
    act(() => root.render(<MoveMoneySheet start="deposit" at="partner" onClose={() => {}} />));
    expect(dialogName()).toBe('Add money');
    expect(part()).not.toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click());
    expect(dialogName()).toBe('Move money');
    expect(part()).toBeNull();
  });

  // Catches: the Add money part drawn over Move money while Add money is switched off on the build, a hidden room reached by its old address.
  it('opens at the Move money form while Add money is switched off', () => {
    hidden = true;
    act(() => root.render(<MoveMoneySheet start="deposit" at="partner" onClose={() => {}} />));
    expect(dialogName()).toBe('Move money');
    expect(part()).toBeNull();
  });
});

import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// A made INTAFACED wallet can connect on another network than the venue signs on. Money's own-wallet panel then offers
// Switch network (as the one WalletBar does); otherwise nothing switches it and the desk never offers a session.
const state = vi.hoisted(() => ({ guard: null as null | { ok: boolean; observed?: number; configured: number } }));

vi.mock('../../session', () => ({ useSession: () => ({ api: { call: async () => null }, userId: 'u-1' }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' } }) }));
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    WalletAccountLink: () => null,
    useWallet: () => ({
      status: 'connected',
      address: '0x00000000000000000000000000000000000000aa',
      chainId: state.guard?.observed ?? 421614,
      guard: state.guard,
      connected: { info: { name: 'INTAFACED wallet (TEST)', uuid: 'w' } },
      wallets: [],
      problem: null,
      connect: async () => {},
      disconnect: () => {},
      switchNetwork: async () => {},
    }),
  };
});

import { WhereSide } from './WhereSide';
import { whereCopy } from './where-it-sits-copy';

const OWNER = '0x00000000000000000000000000000000000000aa';

function Side() {
  const { t } = whereCopy.useCopy();
  return <WhereSide owner={OWNER} deposits={{ status: 'loading' }} t={t} />;
}

function walletPanel() {
  const win = new Window({ url: 'https://example.test/money' });
  win.document.body.innerHTML = renderToString(<Side />);
  const panel = win.document.querySelector('[data-testid="venue-wallet"]');
  if (!panel) throw new Error('Money shows no wallet panel');
  return panel;
}

describe("Money's own-wallet panel and the wallet's network (#11082)", () => {
  it('offers Switch network when the connected wallet is on another network than the venue signs on', () => {
    state.guard = { ok: false, observed: 84532, configured: 421614 };
    const panel = walletPanel();
    const buttons = [...panel.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).toContain('Switch network');
    expect(panel.textContent).toContain('84532');
    expect(panel.querySelector('[data-testid="venue-wallet-address"]')?.textContent).toBe(OWNER);
  });

  it('shows the connected wallet with no Switch network on the venue network', () => {
    state.guard = { ok: true, configured: 421614 };
    const panel = walletPanel();
    const buttons = [...panel.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons).not.toContain('Switch network');
    expect(panel.querySelector('[data-testid="assets-disconnect"]')).not.toBeNull();
  });
});

import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '../../protocol';
import { WhereSide } from './WhereSide';
import { whereCopy } from './where-it-sits-copy';

const state = { guard: null as null | { ok: boolean; observed?: number; configured: number } };
const resourceOverride = () => ({ resource: { status: 'loading' as const }, reload: () => undefined });
const OWNER = '0x00000000000000000000000000000000000000aa';

function Side() {
  const { t } = whereCopy.useCopy();
  const wallet = {
    status: 'connected' as const,
    address: OWNER,
    chainId: state.guard?.observed ?? 421614,
    guard: state.guard,
    connected: { info: { name: 'INTAFACED wallet (TEST)', uuid: 'w' } },
    wallets: [],
    problem: null,
    connect: async () => {},
    disconnect: () => {},
    switchNetwork: async () => {},
  };
  return (
    <TestSessionProvider value={{ api: { call: async () => null }, userId: 'u-1' }}>
      <TestResourceProvider value={resourceOverride}>
        <TestWalletProvider value={wallet as never}>
          <WhereSide owner={OWNER} deposits={{ status: 'loading' }} withdrawals={{ data: null, failure: null }} t={t} />
        </TestWalletProvider>
      </TestResourceProvider>
    </TestSessionProvider>
  );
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

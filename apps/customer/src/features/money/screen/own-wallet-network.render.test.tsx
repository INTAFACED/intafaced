// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '../../protocol';
import { WhereSide } from './WhereSide';
import { whereCopy } from './where-it-sits-copy';

const OWNER = '0x00000000000000000000000000000000000000aa';
const world = {
  guard: null as null | { ok: true } | { ok: false; code: 'chain_mismatch'; configured: number; observed: number },
};
const resourceOverride = () => ({ resource: { status: 'loading' as const }, reload: () => undefined });

function Side() {
  const { t } = whereCopy.useCopy();
  const wallet = {
    status: 'connected' as const,
    address: OWNER,
    chainId: world.guard?.ok === false ? world.guard.observed : 421614,
    guard: world.guard,
    connected: { info: { name: 'INTAFACED wallet (TEST)' } },
    wallets: [],
    connect: vi.fn(),
    disconnect: vi.fn(),
    switchNetwork: vi.fn(),
    problem: null,
  };
  return (
    <TestSessionProvider value={{ api: {} }}>
      <TestResourceProvider value={resourceOverride}>
        <TestWalletProvider value={wallet as never}>
          <WhereSide owner={OWNER} deposits={{ status: 'loading' }} withdrawals={{ data: null, failure: null }} t={t} />
        </TestWalletProvider>
      </TestResourceProvider>
    </TestSessionProvider>
  );
}

describe('Money shows a wallet on the wrong network as such', () => {
  beforeEach(() => {
    world.guard = null;
  });

  it('on another network: Switch network, both networks named, and no Connected tag', () => {
    world.guard = { ok: false, code: 'chain_mismatch', configured: 421614, observed: 84532 };
    const html = renderToString(<Side />);
    expect(html).toContain('Switch network');
    expect(html).toContain('84532');
    expect(html).toContain('421614');
    expect(html).not.toContain('data-testid="assets-disconnect"');
  });

  it('on the venue’s network: the connected wallet with its address, and no switch', () => {
    world.guard = { ok: true };
    const html = renderToString(<Side />);
    expect(html).toContain('data-testid="assets-disconnect"');
    expect(html).toContain(`data-address="${OWNER}"`);
    expect(html).not.toContain('Switch network');
  });
});

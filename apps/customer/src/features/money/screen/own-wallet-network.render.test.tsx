// @vitest-environment happy-dom
// Money's own-wallet panel, with the real WalletBar reading the same wallet: a wallet connected on another network than
// the venue's is never shown as connected there. It shows the one WalletBar, which names both networks and offers Switch
// network, so the desk later finds the trading wallet on the venue's network.
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '0x00000000000000000000000000000000000000aa';
const world = vi.hoisted(() => ({
  guard: null as null | { ok: true } | { ok: false; code: 'chain_mismatch'; configured: number; observed: number },
}));

vi.mock('../../session', () => ({ useSession: () => ({ api: {} }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'loading' } }) }));
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  const wallet = () => ({
    status: 'connected',
    address: OWNER,
    chainId: world.guard?.ok === false ? world.guard.observed : 421614,
    guard: world.guard,
    connected: { info: { name: 'INTAFACED wallet (TEST)' } },
    wallets: [],
    connect: vi.fn(),
    disconnect: vi.fn(),
    switchNetwork: vi.fn(),
    problem: null,
  });
  return { ...real, useWallet: wallet, WalletAccountLink: () => null };
});

import { WhereSide } from './WhereSide';
import { whereCopy } from './where-it-sits-copy';

function Side() {
  const { t } = whereCopy.useCopy();
  return <WhereSide owner={OWNER} deposits={{ status: 'loading' }} t={t} />;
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

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskSigningContext } from '../../venue/VenueKit';
import type { SessionSigning } from '../../venue/session-signer';
import { useExitSigner, useSignPrepared } from './VenueProtect';

// On a venue whose trades only a session key signs (Hyperliquid: its orders name chain 1337, which a wallet
// refuses), a position's exit order is prepared for the desk's live session key and signed by it, never by the wallet.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const submit = vi.fn();
const walletSign = vi.fn();
const walletState: { address?: string; guard?: { ok: boolean } } = {};
vi.mock('../../../protocol/venue-wallet/connect-wallet', async (original) => ({
  ...(await original<typeof import('../../../protocol')>()),
  useConnectWallet: () => async () => ({ ok: true }),
}));
vi.mock('../../venue/VenueKit', async (original) => {
  const real = await original<typeof import('../../venue/VenueKit')>();
  return { ...real, useVenueApi: () => ({ submit }) };
});
vi.mock('../../../protocol/wallet/WalletProvider', async (original) => {
  const real = await original<typeof import('../../../protocol')>();
  return { ...real, useWallet: () => ({ sign: walletSign, ...walletState }) };
});

const OWNER = '0x1111111111111111111111111111111111111111';

const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
  types: {
    Agent: [
      { name: 'source', type: 'string' },
      { name: 'connectionId', type: 'bytes32' },
    ],
  },
  primaryType: 'Agent',
  message: { source: 'b', connectionId: `0x${'ab'.repeat(32)}` },
};
const prepared = (signer: { role: 'owner' | 'agent'; address: string }) =>
  ({
    actionKey: 'protection:k',
    prepared: { digest: `0x${'cd'.repeat(32)}`, typedData, signer, venueClientOrderId: '0x01', nonce: 1 },
  }) as never;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  submit.mockReset().mockResolvedValue({
    ok: true,
    data: { outcome: { definite: true, accepted: true, order: { status: 'open' } } },
  });
  walletSign.mockReset();
  delete walletState.address;
  delete walletState.guard;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

type Hooks = { choose: ReturnType<typeof useExitSigner>; sign: ReturnType<typeof useSignPrepared> };
function render(signing: SessionSigning | null): Hooks {
  const out = {} as Hooks;
  function Probe() {
    out.choose = useExitSigner(OWNER);
    out.sign = useSignPrepared(OWNER);
    return null;
  }
  act(() =>
    root.render(
      <DeskSigningContext.Provider value={signing}>
        <Probe />
      </DeskSigningContext.Provider>,
    ),
  );
  return out;
}

describe("a position's exit order on a session-key venue", () => {
  it('with the wallet on another network, or another address than the owner, signs nothing and sends nothing', async () => {
    walletState.address = OWNER;
    walletState.guard = { ok: false };
    let h = render(null);
    expect(await h.sign(prepared({ role: 'owner', address: OWNER }))).toEqual({
      kind: 'wallet_failed',
      message: 'Connect the wallet that owns this account, on this venue’s network, then try again. Nothing was signed or sent.',
    });
    walletState.address = '0x2222222222222222222222222222222222222222';
    walletState.guard = { ok: true };
    h = render(null);
    expect(await h.sign(prepared({ role: 'owner', address: OWNER }))).toMatchObject({ kind: 'wallet_failed' });
    expect(walletSign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

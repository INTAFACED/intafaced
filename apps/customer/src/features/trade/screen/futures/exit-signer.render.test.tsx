// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeskSigningContext } from '../../venue/VenueKit';
import type { SessionSigning } from '../../venue/session-signer';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { useExitSigner, useSignPrepared } from './VenueProtect';

// External: On a venue whose trades only a session key signs (Hyperliquid: its orders name chain 1337, which a wallet

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const submit = vi.fn();
const walletSign = vi.fn();
const walletState: { address?: string; guard?: { ok: boolean } } = {};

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
      <TestVenueProvider api={{ submit }} wallet={{ sign: walletSign, ...walletState }}>
        <DeskSigningContext.Provider value={signing}>
          <Probe />
        </DeskSigningContext.Provider>
      </TestVenueProvider>,
    ),
  );
  return out;
}

describe("a position's exit order on a session-key venue", () => {
  it('with the wallet on another network, or another address than the owner, signs nothing and sends nothing', async () => {
    walletState.address = OWNER;
    walletState.guard = { ok: false };
    let h = render(null);
    expect(await h.sign(prepared({ role: 'owner', address: OWNER }), { intent: null })).toEqual({
      kind: 'wallet_failed',
      message: 'Connect the wallet that owns this account, on this venue’s network, then try again. Nothing was signed or sent.',
    });
    walletState.address = '0x2222222222222222222222222222222222222222';
    walletState.guard = { ok: true };
    h = render(null);
    expect(await h.sign(prepared({ role: 'owner', address: OWNER }), { intent: null })).toMatchObject({ kind: 'wallet_failed' });
    expect(walletSign).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

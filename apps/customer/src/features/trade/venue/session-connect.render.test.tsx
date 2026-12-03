// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A browser wallet not connected to the account starts a trading session from the desk: svc-trade refuses the
// start, the desk asks for the missing signature in place, as /wallet/venue does, and the session goes on. The panel is
// the one the futures desk and the new perp desk both show. Only the app's client and the wallet answer here.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const MESSAGE = 'TEST: Connect this wallet to your INTAFACED account';
const world = vi.hoisted(() => ({ refusal: '', connected: false, sanctioned: false, calls: [] as string[], started: [] as unknown[] }));
const sign = vi.fn();

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../../data/hooks', () => ({ useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }) }));
vi.mock('../../protocol/wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../../protocol/wallet/WalletProvider')>()),
  useWallet: () => ({ status: 'connected', address: OWNER, guard: null, sign }),
}));

const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const no = (code: string, message: string) => Promise.resolve({ ok: false, reason: 'error', code, message });
const typedData = {
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: 421614, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Approve: [{ name: 'agentAddress', type: 'address' }] },
  primaryType: 'Approve',
  message: { agentAddress: OWNER },
};
const api = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    if (path === '/venue/session') return ok({ venueId: 'test-hl', owner: OWNER, current: null, asOf: '2026-12-04T00:00:00.000Z' });
    if (!options.body) return no('test.not_answered', 'TEST: a read not answered here');
    world.calls.push(path);
    if (path === '/venue/session/start') {
      world.started.push(options.body);
      if (!world.connected) return no(world.refusal, 'TEST: connect it first');
      const prepared = { venueId: 'test-hl', signer: { role: 'owner', address: OWNER }, nonce: '1', venueClientOrderId: null, typedData };
      return ok({
        actionKey: 'session-key:1',
        sessionId: 's.1',
        prepared: { ...prepared, digest: `0x${'cd'.repeat(32)}` },
        reused: false,
        signed: false,
        lastOutcome: null,
      });
    }
    return ok({
      actionKey: 'session-key:1',
      outcome: { definite: true, accepted: true, venueRef: null, order: null, asOf: '' },
      readBack: null,
    });
  },
  call(record: { path: string }) {
    world.calls.push(record.path);
    if (record.path === 'venueWallet.challenge')
      return world.sanctioned
        ? no('protocol.wallet_sanctioned', 'protocol.wallet_sanctioned: listed')
        : ok({ message: MESSAGE, challenge: 'sealed', expiresAt: '2026-12-05T00:00:00.000Z' });
    if (record.path === 'venueWallet.open') {
      world.connected = true;
      return ok({ address: OWNER, status: 'live', expiresAt: '2026-12-05T00:00:00.000Z' });
    }
    return ok({ connections: [] });
  },
};
vi.mock('../../session/session', () => ({ useSession: () => ({ userId: 'u-12802', api }) }));

import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { DeskSessionLine, DeskSessionProvider } from './VenueSession';

const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: null,
  tradesSignedBy: 'session_key',
} as never;

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  forgetDeviceSessionKeys();
  Object.assign(world, { refusal: 'trade.wallet_connection_none', connected: false, sanctioned: false, calls: [], started: [] });
  sign.mockReset().mockResolvedValue({ status: 'signed', signature: '0xwallet' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <DeskSessionProvider owner={OWNER} status={STATUS}>
        <DeskSessionLine />
      </DeskSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function start() {
  await vi.waitFor(() => expect(find('venue-session-start')).not.toBeNull());
  await act(async () => find('venue-session-start')!.click());
  await vi.waitFor(() => expect(find('venue-session-start')?.hasAttribute('disabled')).toBe(false));
}

describe('a wallet not connected to the account starts a trading session from the desk', () => {
  it.each(['trade.wallet_connection_none', 'trade.wallet_connection_expired'])(
    '%s: the desk asks for the connection signature, then starts the session',
    async (refusal) => {
      world.refusal = refusal;
      await start();
      expect(sign.mock.calls.map(([request]) => request.kind)).toEqual(['message', 'typedData']);
      expect(sign.mock.calls[0]![0].message).toBe(MESSAGE);
      expect(world.calls).toEqual([
        '/venue/session/start',
        'venueWallet.challenge',
        'venueWallet.open',
        '/venue/session/start',
        '/venue/submit',
      ]);
      // The same key is asked for again: one session, not two.
      expect(world.started[1]).toEqual(world.started[0]);
      expect(find('venue-session-said')).toBeNull();
      expect(find('account-link-connect')).toBeNull();
    },
  );

  it('declined: no session, and the way to connect the wallet stays on the desk', async () => {
    sign.mockResolvedValue({ status: 'rejected' });
    await start();
    expect(find('venue-session-said')?.textContent).toContain('declined to connect your wallet');
    await vi.waitFor(() => expect(find('account-link-connect')?.getAttribute('href')).toBe('/wallet/venue'));
    expect(world.calls).not.toContain('/venue/submit');
  });

  it('a wallet that can’t be connected says why, and nothing is signed', async () => {
    world.sanctioned = true;
    await start();
    expect(find('venue-session-said')?.textContent).toContain('sanctions list');
    expect(sign).not.toHaveBeenCalled();
    expect(world.calls).not.toContain('/venue/submit');
  });
});

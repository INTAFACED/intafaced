// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const { OWNER, USER, PAY_YOURSELF, server, run, id } = vi.hoisted(() => ({
  OWNER: '0x1111111111111111111111111111111111111111',
  USER: '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f',
  PAY_YOURSELF: {
    payIn: { chainId: 84532, token: `0x${'a'.repeat(40)}`, tokenDecimals: 6, address: `0x${'b'.repeat(40)}`, asset: 'USDC' },
    partnerFee: null,
  },
  server: { passkeys: 0, asked: [] as unknown[] },
  run: vi.fn(async (_intent: unknown, _options: unknown) => ({ kind: 'rejected' })),
  id: (text: string) => btoa(text).replace(/=+$/, ''),
}));
const bytes = (text: string) => new TextEncoder().encode(text).buffer;

const known: Record<string, (input: never) => unknown> = {
  'identity.factorStatus': () => ({ authenticator: { on: false }, passkeys: { count: server.passkeys } }),
  'identity.webauthn.registerOptions': () => ({
    challenge: id('challenge'),
    rp: { name: 'TEST' },
    user: { id: id(USER), name: 'a', displayName: 'a' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
  }),
  'identity.webauthn.registerVerify': (input: { rawId: string }) => {
    server.passkeys += 1;
    return { credentialId: input.rawId };
  },
  'identity.stepUp.begin': (input) => {
    server.asked.push(input);
    return { challengeId: USER, totp: false, webauthn: { challenge: id('again') } };
  },
  'identity.stepUp.complete': () => ({ stepUpApprovalId: 'approval-1' }),
};
const sessionApi = {
  canWrite: () => true,
  call: async (record: { name: string }, input: never) =>
    known[record.name] ? { ok: true, data: known[record.name]!(input) } : { ok: false, reason: 'error', message: `unread ${record.name}` },
};
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { MoveOut } from './MoveOut';
import { TestVenueProvider } from '../venue/venue.testkit';

// Catches: the shared confirmation sending a withdrawal on with no approval for a person with no second factor, which the server refuses; the other tests of these rooms replace the confirmation with a stand-in.
it('a first move out with no second factor adds a passkey there, then goes on with the same amount and key', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-13T00:00:00.000Z'));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  class Response {
    clientDataJSON = bytes('client');
    attestationObject = bytes('attested');
    authenticatorData = bytes('data');
    signature = bytes('signed');
    userHandle = null;
    getTransports = () => ['internal'];
  }
  class Credential {
    type = 'public-key';
    rawId = bytes('credential');
    id = id('credential');
    response = new Response();
    getClientExtensionResults = () => ({});
  }
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('AuthenticatorAttestationResponse', Response);
  vi.stubGlobal('AuthenticatorAssertionResponse', Response);
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  const create = vi.fn().mockRejectedValueOnce(new DOMException('no', 'NotAllowedError')).mockResolvedValue(new Credential());
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { create, get: async () => new Credential() } });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}) },
  });
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const says = () => document.body.textContent ?? '';
  const press = async (name: RegExp) => {
    const button = [...document.querySelectorAll('button')].find((each) => name.test(each.textContent ?? ''));
    if (!button) throw new Error(`no button ${name}: ${says()}`);
    await act(async () => button.click());
    await act(async () => {
      for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    });
  };
  const summary = { asset: 'USDC', withdrawable: '50' };
  const venue = { id: 'test-venue', name: 'TEST venue', withdrawalChainId: 84532 };
  await act(async () =>
    root.render(
      <TestWalletProvider value={{ sign: vi.fn() }}>
        <TestPolledProvider value={() => ({ data: PAY_YOURSELF as never, failure: null, reload: () => undefined })}>
          <TestSessionProvider value={{ session: null, userId: USER, api: sessionApi }}>
            <TestVenueProvider actions={{ run }}>
              <MoveOut owner={OWNER} venue={venue} summary={summary as never} partner="TEST partner" onMoved={() => undefined} />
            </TestVenueProvider>
          </TestSessionProvider>
        </TestPolledProvider>
      </TestWalletProvider>,
    ),
  );
  const input = document.querySelector('input[name="move-out-amount"]') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '25');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(/^Review move out$/);
  const keys = () => [...document.querySelectorAll('[data-testid="step-up-confirm"] button')].map((each) => each.textContent);
  expect(keys()).toEqual(['Add passkey', 'Use an authenticator app']);

  await press(/^Add passkey$/);
  expect(says()).toContain('Adding the passkey was cancelled');
  expect(run).not.toHaveBeenCalled();

  await press(/^Add passkey$/);
  expect(server.passkeys).toBe(1);
  expect(keys()).toEqual(['Use a passkey']);
  expect(run).not.toHaveBeenCalled();

  await press(/^Use a passkey$/);
  const [asked] = server.asked as { fields: { withdrawalKey: string } }[];
  expect(asked).toMatchObject({ purpose: 'venue.withdraw', fields: { amount: '25', asset: 'USDC', destination: OWNER } });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(
    expect.objectContaining({ amount: '25', asset: 'USDC', destination: OWNER, withdrawalKey: asked!.fields.withdrawalKey }),
    expect.objectContaining({ stepUpApprovalId: 'approval-1' }),
  );
  act(() => root.unmount());
  vi.useRealTimers();
});

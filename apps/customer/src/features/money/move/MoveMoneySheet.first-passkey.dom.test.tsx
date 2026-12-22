// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const { OWNER, USER, AT, server, id } = vi.hoisted(() => ({
  OWNER: '0x1111111111111111111111111111111111111111',
  USER: '9c0d5f1e-2b3a-4c4d-8e5f-6a7b8c9d0e1f',
  AT: '2026-12-13T00:00:00.000Z',
  server: { asset: 'USDC', passkeys: 0, prepared: [] as unknown[], asked: [] as unknown[] },
  id: (text: string) => btoa(text).replace(/=+$/, ''),
}));
const bytes = (text: string) => new TextEncoder().encode(text).buffer;

const known: Record<string, (input: never) => unknown> = {
  'identity.factorStatus': () => ({ authenticator: { on: false }, passkeys: { count: server.passkeys } }),
  'identity.totp.enrol': () => ({
    secret: 'TESTSECRETTESTSECRET',
    uri: 'otpauth://totp/TEST?secret=TESTSECRETTESTSECRET',
    recoveryCodes: ['TEST1-CODE1'],
  }),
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
  'protocol.venueWallet.authorize': () => ({}),
};
const sessionApi = {
  canWrite: () => true,
  call: async (record: { name: string }, input: never) =>
    known[record.name] ? { ok: true, data: known[record.name]!(input) } : { ok: false, reason: 'error', message: `unread ${record.name}` },
  rest: async (path: string, _schema: unknown, opts: { body?: { stepUpApprovalId?: string } }) => {
    if (path === '/venue/status')
      return {
        ok: true,
        data: { enabled: true, available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } },
      };
    if (path === '/venue/account-summary') return { ok: true, data: { asOf: AT, value: { asset: server.asset } } };
    if (path === '/venue/balances')
      return {
        ok: true,
        data: { asOf: AT, value: [{ asset: server.asset, free: '500', locked: '0', total: '500', withdrawable: '500' }] },
      };
    if (path === '/venue/prepare') {
      server.prepared.push(opts.body);
      return { ok: false, reason: 'forbidden', message: 'TEST stops here', code: 'test.stop' };
    }
    return { ok: false, reason: 'error', message: `unread ${path}` };
  },
};

import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { MoveMoneySheet } from './MoveMoneySheet';

// Catches: the withdraw sheet sending a person with no second factor on with no approval, which the server refuses; types allow either way out and no other test opens this sheet for such a person.
it('a first withdrawal with no second factor adds a passkey in the sheet, then goes on with the same amount and address', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(AT));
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
  await act(async () =>
    root.render(
      <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: 421614, guard: null, wallets: [], sign: vi.fn() }}>
        <TestSessionProvider value={{ session: null, userId: USER, api: sessionApi }}>
          <MoveMoneySheet start="withdraw" onClose={() => undefined} />
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await press(/^250$/);
  await press(/^Withdraw .*250/);
  expect(says()).toContain('Your withdrawal of 250 USDC to 0x1111');
  expect(says()).not.toContain('signature alone');

  await press(/^Use an authenticator app$/);
  const backs = () => [...document.querySelectorAll('button')].filter((each) => each.textContent === 'Back');
  expect(backs(), 'the sheet’s own Back would leave the setup and lose its recovery codes').toHaveLength(1);
  await press(/^Back$/);
  expect(says()).toContain('Your withdrawal of 250 USDC to 0x1111');

  await press(/^Add passkey$/);
  expect(says()).toContain('Adding the passkey was cancelled');
  expect(server.prepared).toEqual([]);

  await press(/^Add passkey$/);
  expect(server.passkeys).toBe(1);
  expect(server.prepared).toEqual([]);
  await press(/^Use my passkey$/);
  const [asked] = server.asked as { fields: { withdrawalKey: string } }[];
  expect(asked).toMatchObject({ purpose: 'venue.withdraw', fields: { amount: '250', asset: 'USDC', destination: OWNER } });
  expect(server.prepared).toEqual([
    expect.objectContaining({
      stepUpApprovalId: 'approval-1',
      intent: expect.objectContaining({ amount: '250', asset: 'USDC', destination: OWNER, withdrawalKey: asked!.fields.withdrawalKey }),
    }),
  ]);
  act(() => root.unmount());
  vi.useRealTimers();
});

// Catches: the withdraw sheet writing the venue's own name for its account ("USDC-PERP") where a person reads a coin, and a laptop with no way to type an amount; both are text and a missing listener, so types and the pad's own test pass them.
it('the withdraw sheet names the coin, not the venue account, and takes an amount typed on a keyboard', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(AT));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.asset = 'USDC-PERP';
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  try {
    await act(async () =>
      root.render(
        <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: 421614, guard: null, wallets: [], sign: vi.fn() }}>
          <TestSessionProvider value={{ session: null, userId: USER, api: sessionApi }}>
            <MoveMoneySheet start="withdraw" onClose={() => undefined} />
          </TestSessionProvider>
        </TestWalletProvider>,
      ),
    );
    await act(async () => {
      for (let turn = 0; turn < 50; turn++) await Promise.resolve();
    });
    for (const key of ['1', '2', '5', '.', '5'])
      await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    const says = document.body.textContent ?? '';
    expect(says).toContain('Withdraw 125.50 USDC');
    expect(says).toContain('500.00 available in your trading account');
    expect(says).not.toContain('USDC-PERP');
  } finally {
    act(() => root.unmount());
    server.asset = 'USDC';
    vi.useRealTimers();
  }
});

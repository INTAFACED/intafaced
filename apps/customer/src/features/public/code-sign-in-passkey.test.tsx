// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../session';
import { CodeSignIn } from './CodeSignIn';

// Sign-in by a mailed code (J-identity-02 #3) whose account asks for a passkey as its second step (#6,
// I-signin-sessions-10): the passkey is offered, an account with no authenticator is never asked for its code, and the
// passkey's answer opens the session.
let host: HTMLDivElement, root: Root;
const fetcher = vi.fn();
const USER = '7c1f6b8e-2d4a-4f3b-9a5e-1b2c3d4e5f60';
const FLOW = '11111111-1111-4111-8111-111111111111';
const CHALLENGE = { challenge: 'AQID', allowCredentials: [{ type: 'public-key', id: 'AQID' }] };

class Assertion {
  clientDataJSON = new Uint8Array([1]).buffer;
  authenticatorData = new Uint8Array([2]).buffer;
  signature = new Uint8Array([3]).buffer;
  userHandle = null;
}
class Credential {
  id = 'AQID';
  rawId = new Uint8Array([1, 2, 3]).buffer;
  response = new Assertion();
  getClientExtensionResults = () => ({});
}

const buttonNamed = (name: string) => Array.from(host.querySelectorAll('button')).find((button) => button.textContent === name);
const field = (name: string) => host.querySelector<HTMLInputElement>(`input[name="${name}"]`);
const refusal = (code: string, data: object = {}) =>
  new Response(JSON.stringify({ error: { message: code, data: { intafacedCode: code, ...data } } }), { status: 401 });
const session = () =>
  new Response(
    JSON.stringify({ result: { data: { accessToken: 'token', expiresAt: new Date(Date.now() + 600_000).toISOString(), userId: USER } } }),
  );

function set(name: string, value: string) {
  const input = field(name)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

let answers: Record<string, () => Response>;
const sent = (path: string) => fetcher.mock.calls.filter(([url]) => String(url).includes(path));

async function toSecondStep(secondStep: { totp: boolean; passkey: object | null }) {
  answers['auth.loginWithCode'] = () => refusal('auth.mfa_required', { secondStep });
  await act(async () => {
    await vi.waitFor(() => expect(buttonNamed('Email me a code')!.disabled).toBe(false));
  });
  await act(async () => set('codeIdentifier', 'someone@example.invalid'));
  await act(async () => buttonNamed('Email me a code')!.click());
  await act(async () => {
    await vi.waitFor(() => expect(field('loginCode')).not.toBeNull());
  });
  await submitCode();
}

async function submitCode() {
  await act(async () => set('loginCode', '123456'));
  await act(async () => buttonNamed('Sign in with the code')!.click());
  await act(async () => {
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
  });
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('AuthenticatorAssertionResponse', Assertion);
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: async () => new Credential() } });
  answers = {
    'auth.refresh': () => refusal('auth.session_invalid'),
    'auth.loginCodeRequest': () =>
      new Response(JSON.stringify({ result: { data: { accepted: true, flowId: FLOW, resendAfterSeconds: 60 } } })),
    'auth.loginSecondStepPasskey': session,
  };
  fetcher.mockReset().mockImplementation(async (url: string) => {
    const path = Object.keys(answers).find((key) => String(url).includes(key));
    return path ? answers[path]!() : new Response(JSON.stringify({ error: { message: 'Isolated unavailable' } }), { status: 503 });
  });
  localStorage.clear();
  history.replaceState(null, '', '/login?redirect=%2Fmoney');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <SessionProvider>
        <CodeSignIn onLostAuthenticator={() => {}} />
      </SessionProvider>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('sign-in by code, second step by passkey', () => {
  it('a passkey-only account is offered its passkey, never an authenticator field, and the passkey signs in', async () => {
    await toSecondStep({ totp: false, passkey: CHALLENGE });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('The code is right. Now confirm with one of your passkeys.');
    expect(host.textContent).not.toContain('authenticator');
    expect(field('loginTotp')).toBeNull();
    await act(async () => buttonNamed('Use your passkey')!.click());
    await act(async () => {
      await vi.waitFor(() => expect(location.pathname).toBe('/money'));
    });
    const [, init] = sent('auth.loginSecondStepPasskey')[0]!;
    expect(JSON.parse(String((init as RequestInit).body))).toMatchObject({ credential: { id: 'AQID', type: 'public-key' } });
  });

  it('an account with both offers the authenticator field and the passkey', async () => {
    await toSecondStep({ totp: true, passkey: CHALLENGE });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      'enter its authenticator code, or confirm with one of your passkeys',
    );
    expect(field('loginTotp')).not.toBeNull();
    expect(buttonNamed('Use your passkey')).toBeDefined();
  });

  it('an authenticator-only account keeps its field and no passkey button', async () => {
    await toSecondStep({ totp: true, passkey: null });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('This account also needs its authenticator code');
    expect(field('loginTotp')).not.toBeNull();
    expect(buttonNamed('Use your passkey')).toBeUndefined();
  });

  it('a passkey that does not answer sends nothing and keeps the step', async () => {
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { get: () => Promise.reject(new DOMException('no', 'NotAllowedError')) },
    });
    await toSecondStep({ totp: false, passkey: CHALLENGE });
    await act(async () => buttonNamed('Use your passkey')!.click());
    expect(sent('auth.loginSecondStepPasskey')).toHaveLength(0);
    expect(host.textContent).toContain('The passkey did not answer.');
    expect(buttonNamed('Use your passkey')).toBeDefined();
    expect(location.pathname).toBe('/login');
  });

  it("another account's passkey and a timed-out step are each named", async () => {
    await toSecondStep({ totp: false, passkey: CHALLENGE });
    answers['auth.loginSecondStepPasskey'] = () => refusal('auth.webauthn_invalid');
    await act(async () => buttonNamed('Use your passkey')!.click());
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain('That passkey is not one this account signs in with.'));
    });
    // The challenge is spent: its button goes until the mailed code asks for a new one.
    expect(buttonNamed('Use your passkey')).toBeUndefined();
    await submitCode();
    answers['auth.loginSecondStepPasskey'] = () => refusal('auth.second_step_expired');
    await act(async () => buttonNamed('Use your passkey')!.click());
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain('This sign-in step timed out.'));
    });
  });
});

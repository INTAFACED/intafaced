// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IDENTITY_AUTH_OWNER_PROOF_OPTIONS } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_WEBAUTHN_AUTH_OPTIONS } from '@intafaced/contracts/identity-webauthn-procedures';

// A form that takes the account's password also takes a passkey: signed in on the person's own challenge, signed
// out on the sign-in page's challenge for the name they typed.
const call = vi.hoisted(() => vi.fn());
vi.mock('./session', () => ({ useApi: () => ({ call }) }));
import { OwnerPasskey } from './OwnerPasskey';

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

afterEach(() => vi.unstubAllGlobals());

async function press(get: () => Promise<unknown>, identifier?: () => string | null) {
  vi.stubGlobal('PublicKeyCredential', Credential);
  vi.stubGlobal('AuthenticatorAssertionResponse', Assertion);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get } });
  call.mockReset().mockResolvedValue({ ok: true, data: { challenge: 'AQID', allowCredentials: [{ type: 'public-key', id: 'AQID' }] } });
  const onAnswer = vi.fn();
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<OwnerPasskey disabled={false} identifier={identifier} onAnswer={onAnswer} />));
  await act(async () => host.querySelector('button')!.click());
  const text = host.textContent;
  await act(async () => root.unmount());
  return { onAnswer, text };
}

it('hands the form the passkey answer, on the challenge for who is asking', async () => {
  const signedIn = await press(async () => new Credential());
  expect(call.mock.calls[0]!.slice(0, 2)).toEqual([IDENTITY_AUTH_OWNER_PROOF_OPTIONS, undefined]);
  expect(signedIn.onAnswer).toHaveBeenCalledWith(expect.objectContaining({ id: 'AQID', type: 'public-key' }));

  const signedOut = await press(
    async () => new Credential(),
    () => 'someone',
  );
  expect(call.mock.calls[0]!.slice(0, 2)).toEqual([IDENTITY_WEBAUTHN_AUTH_OPTIONS, { identifier: 'someone' }]);
  expect(signedOut.onAnswer).toHaveBeenCalledOnce();
});

it('says a cancelled passkey changed nothing, and asks for none while the form is not ready', async () => {
  const cancelled = await press(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
  expect(cancelled.onAnswer).not.toHaveBeenCalled();
  expect(cancelled.text).toContain('Nothing was changed.');
  await press(
    async () => new Credential(),
    () => null,
  );
  expect(call).not.toHaveBeenCalled();
});

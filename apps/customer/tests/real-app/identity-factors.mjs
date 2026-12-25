import { nextTotpStep } from '../../../../tooling/scripts/local-test-gates.mjs';
import { stackUrl } from './stack.mjs';

// Passkeys belong to the stack's relying party, `localhost` (an IP address cannot be one), so these steps use the
// customer app at http://localhost:3210 and Chromium's virtual authenticator in place of a device.
export const PASSKEY_ORIGIN = stackUrl('customer', 'localhost');

/**
 * Chromium allows one built-in authenticator; `transport: 'usb'` adds a security key beside it. `prf`: its passkeys give the
 * WebAuthn PRF extension.
 */
export async function virtualAuthenticator(page, transport = 'internal', { prf = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
      ...(prf ? { ctap2Version: 'ctap2_1', hasPrf: true } : {}),
    },
  });
  return { cdp, authenticatorId };
}

/**
 * A code from a 30-second step after `step`: identity refuses a step it has already seen. The step is the gates tool's
 * `nextTotpStep` (the next unused one, never before the clock, at most one step ahead, which identity accepts), signed
 * at once as an authenticator a few seconds ahead would show it; the wait is only while both are spent.
 */
export async function nextCode(totp, secret, step) {
  let next;
  while ((next = nextTotpStep(step, Math.floor(Date.now() / 30_000))) === null) await new Promise((resolve) => setTimeout(resolve, 1000));
  return { code: totp(secret, { at: new Date(next * 30_000) }), step: next };
}

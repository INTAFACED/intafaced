import { expect } from './journey.mjs';
import { nextTotpStep } from '../../../../tooling/scripts/local-test-gates.mjs';
import { signOutBrowser, stackUrl } from './stack.mjs';
import { traceSession } from './session-trace.mjs';
import { traceSheet } from './sheet-trace.mjs';
import { scanQr } from './qr-read.mjs';
import { askAddPasskey, askAuthenticatorSetup, openSecurity, setUpAuthenticator } from './security-room.mjs';

/** Today's whole security page. `/uc/safe` itself is the new front's own account room for whoever has the new front. */
const SECURITY = '/uc/safe/all';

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

/** Answers Security's "Confirm it is you" refusal and step-up sheet when adding a second factor. */
async function confirmSecondFactorStepUp(page, stepUp) {
  await page.getByTestId('failure').getByRole('button', { name: 'Confirm it is you', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: /confirm it’s you/i });
  if (stepUp.passkey) {
    await sheet.getByRole('button', { name: 'Use a passkey', exact: true }).click();
  } else {
    const next = await nextCode(stepUp.totp, stepUp.secret, stepUp.step);
    stepUp.step = next.step;
    await sheet.getByLabel('Authenticator code or recovery code', { exact: true }).fill(next.code);
    await sheet.getByRole('button', { name: 'Confirm', exact: true }).click();
  }
  await expect(sheet).toBeHidden();
}

/** Adds a passkey from Security, as the signed-in person would. Pass `stepUp` when the account already has a factor. */
export async function addPasskey(page, stepUp) {
  await page.goto(SECURITY);
  await askAddPasskey(page);
  if (stepUp) await confirmSecondFactorStepUp(page, stepUp);
  // The passkey, its names and what it is for are in the Passkeys sheet, which stays open for the caller.
  await openSecurity(page, 'passkeys');
  await expect(page.getByTestId('security__passkeys')).toContainText('Added');
}

/** Sets up an authenticator app from Security; returns its key and the 30-second step its confirming code used. */
export async function addAuthenticator(page, totp, stepUp) {
  // When the sheet never opens, the failure names what the page did: the boot refresh's answer, any 401 and any token
  // change (session-trace.mjs), and the press, the dialogs and the room after it (sheet-trace.mjs).
  const trace = traceSession(page);
  let sheet;
  try {
    await page.goto(SECURITY);
    sheet = await traceSheet(setUpAuthenticator(page));
    await askAuthenticatorSetup(page);
  } catch (err) {
    const signedOut = await page
      .getByRole('heading', { name: 'Sign in to continue', exact: true })
      .isVisible()
      .catch(() => 'unknown');
    err.message += `\nsigned out on the page: ${signedOut}\nsession answers since ${SECURITY} opened:\n${await trace.read()}`;
    if (sheet) err.message += `\nthe page since the press was readied:\n${await sheet.read()}`;
    throw err;
  } finally {
    trace.stop();
    await sheet?.stop();
  }
  if (stepUp) await confirmSecondFactorStepUp(page, stepUp);
  // The person scans the drawn QR code with their app; its key is the one the setup key field shows.
  const scanned = await scanQr(page.getByTestId('security__setup-qr'));
  expect(scanned, 'the authenticator setup draws a QR code an app can scan').toMatch(/^otpauth:\/\/totp\//);
  const secret = new URL(scanned).searchParams.get('secret');
  await page.getByRole('button', { name: 'Show setup key' }).click();
  await expect(page.getByLabel('Authenticator setup key', { exact: true })).toHaveValue(secret);
  // The code and its step from one 30-second window, so a later code is never this one again.
  let step, code;
  do {
    step = Math.floor(Date.now() / 30_000);
    code = totp(secret);
  } while (Math.floor(Date.now() / 30_000) !== step);
  await page.getByLabel('Six-digit authenticator code', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Confirm authenticator', exact: true }).click();
  await expect(page.getByTestId('security__authenticator')).toContainText('accepted');
  return { secret, step };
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

/** Ends this browser's sign-in without touching the passkey on its authenticator. */
export async function forgetSession(page) {
  await signOutBrowser(page.context());
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
}

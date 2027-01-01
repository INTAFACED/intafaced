// Two people who signed up before on a computer, as most have, and then sign in on their phones.
import { createRequire } from 'node:module';
import path from 'node:path';
import { HOST, ORIGIN, Page, until } from './phones.mjs';

/** Somebody new, with a wallet that opens with their passkey. `code(email, purpose, before)` reads their mail. */
export async function newPerson(who, { lead, spki, code }) {
  const { chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test');
  const browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${lead}`, `--ignore-certificate-errors-spki-list=${spki}`],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  page.setDefaultTimeout(30_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const options = { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true };
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { ...options, automaticPresenceSimulation: true },
  });
  let wallet = null;
  page.on('response', async (r) => {
    if (!/embeddedWallet\.(?:status|create)(?:\?|$)/.test(r.url()) || !r.ok()) return;
    const said = await r.json().catch(() => null);
    wallet = (Array.isArray(said) ? said[0] : said)?.result?.data?.wallet?.address ?? wallet;
  });
  const field = (name) => page.getByLabel(name, { exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await page.goto(`${ORIGIN}/register`);
  await field('Email').fill(who.email);
  await button('Send code').click();
  await field('6-digit code').fill(await code(who.email, 'signup-code'));
  await field('Full legal name').fill('TEST Walk Person');
  await field('Birth date · DDMMYYYY').fill('01051990');
  for (const list of ['Nationality', 'Country of residence']) await field(list).selectOption('DE');
  await page.getByRole('radio', { name: 'No', exact: true }).check();
  await field('Choose a password').fill(who.password);
  await button('Create account').click();
  await page.waitForURL((u) => !/^\/(login|register)/.test(u.pathname));
  await until('a wallet', () => wallet, 60_000);
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  await browser.close();
  return { ...who, wallet, credentials };
}

/** Signs in on a phone's page as a person does: password, and the code that came by mail. */
export async function signInOn(page, who, { code, to = '/home' }) {
  const before = code.newest(who.email, 'new-device-code');
  await page.go(`${ORIGIN}/login?redirect=${encodeURIComponent(to)}`);
  await page.press('Password');
  await page.fill('Email, phone or handle', who.email);
  await page.fill('Password', who.password);
  await page.run(() => document.activeElement?.blur());
  // On a slow phone the keyboard is still going away, and the first press can miss. Then a person presses again.
  let pressed = 0;
  const at = await until(
    'an answer to the password',
    async () => {
      const is = await page.run(() =>
        /^\/login/.test(location.pathname) ? /Verify this browser/.test(document.body.innerText) && 'asks' : 'in',
      );
      if (!is && Date.now() - pressed > 6_000) {
        await page.press('Sign in').catch(() => {});
        pressed = Date.now();
      }
      return is;
    },
    60_000,
  );
  if (at === 'asks') await page.fill('6-digit code', await code(who.email, 'new-device-code', before));
  await until('to be in', () => page.run(() => !/^\/login/.test(location.pathname)));
}
export { Page };

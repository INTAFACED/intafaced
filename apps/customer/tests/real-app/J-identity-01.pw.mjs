// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import {
  api,
  DEVICE_KEY,
  EDGE,
  mailedCodes,
  mailedConfirmLinks,
  nextMailedCode,
  ORIGIN,
  restartService,
  ROOT,
  signOutBrowser,
  signUpInBrowser,
  stackFile,
  textedCodes,
  tool,
} from './stack.mjs';
import { PASSKEY_ORIGIN, addAuthenticator, addPasskey, forgetSession, nextCode, virtualAuthenticator } from './identity-factors.mjs';
import { reviewSheet, verify } from './desk.mjs';
import { ownSpotMarket } from './own-market.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { connectWhenAsked } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { aboutYou, askCode, reachAboutYou, sheet, sheetRefusal, typeCode } from './way-in.mjs';
import { ageRecord } from './test-age.mjs';
import { continueInWallet, openVenueDesk, testDeposit, venueBalance, venueForThisFile, venueRecord, walletDoorAct } from './venue.mjs';
import { openSecurity } from './security-room.mjs';

// J-identity-01, in the running app (docs/roadmap/journeys.json): an email, its code, "About you", signed in over the desk.
// One test per step this build serves, titled "J-identity-01 #<n>". Every person here is a TEST person on the local
// stack; the codes are read from the stack's LOCAL-TEST mail outbox, as the person would read their inbox. The stack's
// TEST owner values: minimum age 18, sign-up closed for AQ, five wrong codes lock, a new code after 30 s, five
// confirmation emails an hour.
const J = 'J-identity-01';

test.describe.configure({ mode: 'default' });
// #8's trade room is the launch desk, the person's own venue account: svc-trade's user-venue door is on for this file.
venueForThisFile(test);

function person() {
  const handle = `ji${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  // A fresh TEST password per run, kept only in the run file (mode 600).
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

/** The LOCAL-TEST outbox as it is now, and the whole lines it gained since `first` (other journeys mail meanwhile). */
const outbox = () => (existsSync(stackFile('email-outbox.log')) ? readFileSync(stackFile('email-outbox.log'), 'utf8') : '');
async function gainedSince(page, first) {
  // Identity writes a queued mail to the file just after the request's commit; give it time to land, then read until
  // the file ends on a whole line.
  await page.waitForTimeout(3_000);
  let after = '';
  await expect
    .poll(() => {
      after = outbox();
      return after === '' || after.endsWith('\n');
    })
    .toBe(true);
  const before = first.lastIndexOf('\n') + 1;
  // The file only grows: what was there before is still there.
  expect(after.startsWith(first.slice(0, before)), 'the outbox kept what it held before').toBe(true);
  return after.slice(before).split('\n').filter(Boolean);
}

/**
 * "About you" sent with `fields` and refused: identity's own typed answer and the card's plain words with its code, the
 * card still open, and no account made. Returns identity's message.
 */
async function refused(page, who, fields, { status, code, words }) {
  const answered = page.waitForResponse((r) => r.url().includes('auth.signUpFinish'));
  await aboutYou(page, who, fields);
  const res = await answered;
  const { error } = await res.json();
  expect(error?.data?.intafacedCode ?? error?.data?.cause?.code ?? error?.data?.code).toBe(code);
  expect(res.status()).toBe(status);
  await expect(sheetRefusal(page)).toContainText(words);
  await expect(sheetRefusal(page).locator('small')).toHaveText(`Reference · ${code}`);
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
  await noAccount(who);
  return error.message;
}

/** A good record: the account is made, the person is signed in and the next card, "Your wallet", is open. */
async function opened(page) {
  await expect(page.getByRole('dialog', { name: 'Your wallet', exact: true })).toBeVisible({ timeout: 20_000 });
  expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(true);
}

/** Identity restarted with sign-up published as closed, or back on the stack's TEST "open". */
async function registration(open) {
  await restartService('identity', { LOCAL_STACK_IDENTITY_REGISTRATION: open ? undefined : 'closed' });
}

/** Identity restarted with no mail transport, as a build without a mail provider runs, or back on the stack's outbox. */
async function mail(on) {
  await restartService('identity', { LOCAL_STACK_IDENTITY_MAIL: on ? undefined : 'off' });
}

/** Nothing was made for `who`: the password does not sign in. */
async function noAccount(who) {
  const res = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  });
  expect(res.status).toBe(401);
}

test(`${J} #1 "About you" makes the account, signs in and opens "Your wallet"; an under-age date, a blocked or unlisted country or nationality and closed registration are refused in plain words and no account is made`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = person();
  await reachAboutYou(page, who);
  await expect(
    sheet(page).getByText('We check every trader’s name and country before the first order. No document, no selfie.', { exact: true }),
  ).toBeVisible();
  await noAccount(who);

  // Under-age (the stack's TEST minimum age is 18), a blocked country (AQ, closed on the stack's TEST owner list), then a
  // blocked nationality: each identity's own typed refusal and the card's plain words.
  expect(
    await refused(
      page,
      who,
      { dateOfBirth: '2015-01-01' },
      { status: 403, code: 'identity.underage', words: 'You are under the minimum age to open an account. Nothing was created.' },
    ),
  ).toBe('You must be at least 18 to open an account.');
  const blocked = {
    status: 403,
    code: 'identity.region_blocked',
    words: 'We cannot open accounts for this country right now. Nothing was created.',
  };
  expect(await refused(page, who, { country: 'AQ' }, blocked)).toBe('We cannot open accounts for this country right now.');
  await refused(page, who, { nationality: 'AQ' }, blocked);

  // A country or nationality that is not on the list at all. The card's lists hold only real countries, so this is a card
  // whose lists are out of date: each offers one more code (XQ), the person picks it, and identity refuses it.
  const unlisted = {
    status: 400,
    code: 'identity.country_invalid',
    words: 'Choose the country you live in, and your nationality if you give one, from the list.',
  };
  for (const [label, field] of [
    ['Nationality', 'nationality'],
    ['Country you live in', 'country'],
  ]) {
    await sheet(page)
      .getByLabel(label, { exact: true })
      .evaluate((select) => {
        const stale = document.createElement('option');
        stale.value = 'XQ';
        stale.textContent = 'XQ (a country no longer listed)';
        select.append(stale);
      });
    await refused(page, who, { [field]: 'XQ' }, unlisted);
  }

  // With registration closed by the owner, the same good record is refused on the card and nothing is made.
  const closed = {
    status: 403,
    code: 'identity.registration_closed',
    words: 'Sign-up is closed right now. Nothing was created.',
  };
  await registration(false);
  try {
    await refused(page, who, {}, closed);

    // The owner's invited list (REGISTRATION_EMAIL_ALLOWLIST) opens a closed sign-up to the addresses on it only.
    const invited = person();
    await restartService('identity', { LOCAL_STACK_IDENTITY_REGISTRATION: 'closed', LOCAL_STACK_IDENTITY_INVITED: invited.email });
    await refused(page, who, {}, closed);
    await reachAboutYou(page, invited);
    await aboutYou(page, invited);
    await opened(page);
  } finally {
    await registration(true);
  }

  // Open again: a good record makes the account, signs the person in and opens the wallet card.
  await signOutBrowser(page.context());
  await reachAboutYou(page, who);
  await aboutYou(page, who);
  await opened(page);
  // A reload on the wallet card ends on the desk, signed in, never on a wait.
  const desk = page.url();
  await page.reload();
  await backOnDesk(page, desk);
  await page.goto('/home');
  await expect(page.getByRole('banner').getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();

  // An account the trading checks hold (a name, date of birth and country on the stack's TEST sanctions list) is made and
  // signed in, but ends back on the desk, never on the wallet card.
  await signOutBrowser(page.context());
  const listed = person();
  await reachAboutYou(page, listed);
  expect(await finishedAs(page, listed, LISTED)).toEqual({ state: 'held' });
  await endsOnDesk(page);

  // With the owner's sanctions list blank the checks cannot clear the account: made, signed in, back on the desk.
  await signOutBrowser(page.context());
  await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: 'off' });
  try {
    const unchecked = person();
    await reachAboutYou(page, unchecked);
    expect(await finishedAs(page, unchecked)).toEqual({ state: 'not_run', code: 'kyc.screening_list_unset' });
    await endsOnDesk(page);
  } finally {
    await restartService('identity', { LOCAL_STACK_IDENTITY_SANCTIONS_LIST: undefined });
  }
});

/** The stack's TEST sanctions list entry the trading checks hold (a TEST name only; never a real person). */
const LISTED = { legalName: 'TEST Listed Person', dateOfBirth: '1970-01-01', country: 'DE' };

/** "About you" sent with `fields` and accepted: the account is made; returns the trading checks' answer. */
async function finishedAs(page, who, fields) {
  const finished = page.waitForResponse((r) => r.url().includes('auth.signUpFinish'));
  await aboutYou(page, who, fields);
  const res = await finished;
  expect(res.status()).toBe(200);
  return (await res.json()).result.data.trading;
}

/** The sheet ends on the desk, signed in, with no wallet card. */
async function endsOnDesk(page) {
  await expect(sheet(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Your wallet', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/trade\/futures/);
  await expect(page.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();
  expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(true);
}

test.describe('a device in Germany', () => {
  test.use({ timezoneId: 'Europe/Berlin' });
  test(`${J} #1 the country is filled in from the device, and the person can change it`, async ({ page }) => {
    await reachAboutYou(page, person());
    const country = sheet(page).getByLabel('Country you live in', { exact: true });
    await expect(country).toHaveValue('DE');
    await country.selectOption('FR');
    await expect(country).toHaveValue('FR');
    await expect(sheet(page).getByLabel('Nationality', { exact: true })).toHaveValue('');
  });
});

// No business sign-up test here: the first step's words name no account type, so "About you" asks none and every new
// account is personal. A business is opened afterwards from the avatar menu's "Open a business account" (to
// /pay/onboarding), which the first step of J-home-ia-07 proves.

test(`${J} #2 a too-short or breached password is refused with the rule in words before any account exists; an unset screening list is named`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const who = person();
  await reachAboutYou(page, who);
  await expect(sheet(page).getByText('At least 12 characters', { exact: true })).toBeVisible();
  // The stack's TEST breach list is set, so the card says nothing about it being unset.
  await expect(page.getByText(/screening list is not set/i)).toHaveCount(0);
  await refused(
    page,
    who,
    { password: 'short9' },
    { status: 400, code: 'auth.password_policy', words: 'Choose a password of at least 12 characters' },
  );
  // A long enough password that is known from a breach (the stack's TEST breach list) is refused by name too.
  await refused(
    page,
    who,
    { password: 'TEST-breached-password-0001' },
    { status: 400, code: 'auth.password_breached', words: 'That password is known from a data breach. Choose a different one.' },
  );

  // With the owner's breached-password list not set (identity restarted without it), the card says so beside the rule,
  // before anything is typed.
  await restartService('identity', { LOCAL_STACK_IDENTITY_BREACH_LIST: 'off' });
  try {
    await reachAboutYou(page, who);
    await expect(sheet(page).getByRole('status').filter({ hasText: 'screening list is not set' })).toHaveText(
      'The breached-password screening list is not set in this build, so a new password is not checked against known data breaches.',
    );
    await expect(sheet(page).getByText('At least 12 characters', { exact: true })).toBeVisible();
  } finally {
    await restartService('identity', { LOCAL_STACK_IDENTITY_BREACH_LIST: undefined });
  }
});

/** The desk with the sheet open over it, as "Sign in to trade" leaves it. */
async function openSheet(page) {
  await page.goto('/trade/futures');
  await page.getByRole('link', { name: 'Sign in to trade', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Sign in or create your account', exact: true })).toBeVisible();
}

/** Signed in, with the sheet gone and the desk it was opened over still the page. */
async function backOnDesk(page, desk) {
  await expect(sheet(page)).toHaveCount(0, { timeout: 20_000 });
  expect(page.url()).toBe(desk);
  // The desk's own bar holds the account menu, not the app's header.
  await expect(page.getByRole('button', { name: 'Account menu', exact: true })).toBeVisible();
}

// A passkey belongs to the stack's relying party, `localhost`.
test.describe('a passkey or a wallet', () => {
  test.use({ baseURL: PASSKEY_ORIGIN });

  test(`${J} #3 a passkey or a wallet of an account signs in, back on the desk, after the device check and the second step; one of no account is refused in words and makes none; with no wallet a notice says so with its code; no social button`, async ({
    page,
    browser,
  }) => {
    test.setTimeout(240_000);
    const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

    // No wallet in this browser: a notice with its code. The sheet has no social button.
    const bare = await (await browser.newContext({ baseURL: PASSKEY_ORIGIN })).newPage();
    await openSheet(bare);
    await expect(sheet(bare).getByRole('button', { name: /social|google|apple/i })).toHaveCount(0);
    // The ways in on the sheet are these four and no other: no social sign-in of any name.
    await expect(sheet(bare).getByRole('form', { name: 'Sign in or create your account', exact: true }).getByRole('button')).toHaveText([
      'Continue',
      'Use a passkey',
      'Connect a wallet',
      'Use a password',
    ]);
    await sheet(bare).getByRole('button', { name: 'Connect a wallet', exact: true }).click();
    await expect(sheetRefusal(bare)).toContainText('No wallet answered in this browser. Nothing was signed in.');
    await expect(sheetRefusal(bare).locator('small')).toHaveText('Reference · wallet.none_in_browser');
    await bare.context().close();

    // A wallet and a name of no account: both refused in words, nobody signed in.
    await installTestWallet(page, { chainId: 1 });
    await virtualAuthenticator(page);
    const nobody = person();
    await openSheet(page);
    const walletAnswered = page.waitForResponse((r) => r.url().includes('auth.walletSignIn'));
    await sheet(page).getByRole('button', { name: 'Connect a wallet', exact: true }).click();
    const { error: walletError } = await (await walletAnswered).json();
    expect(walletError?.data?.intafacedCode ?? walletError?.data?.cause?.code ?? walletError?.data?.code).toBe('auth.invalid_credentials');
    await expect(sheetRefusal(page)).toContainText('That wallet does not sign in to any account.');
    await expect(sheetRefusal(page).locator('small')).toHaveText('Reference · auth.invalid_credentials');
    // Refused, nothing made: no session in this browser and no account menu.
    expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(false);
    await expect(page.getByRole('button', { name: 'Account menu', exact: true, includeHidden: true })).toHaveCount(0);
    // And no account was made for it: the same wallet, asked again, still signs in to none.
    const again = page.waitForResponse((r) => r.url().includes('auth.walletSignIn'));
    await sheet(page).getByRole('button', { name: 'Connect a wallet', exact: true }).click();
    const { error: againError } = await (await again).json();
    expect(againError?.data?.intafacedCode ?? againError?.data?.cause?.code ?? againError?.data?.code).toBe('auth.invalid_credentials');
    expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(false);
    await sheet(page).getByLabel('Email or phone number', { exact: true }).fill(nobody.email);
    // A passkey of no account: identity answers a name it does not know as it answers any other (decoy keys), so no key
    // in this browser answers, nothing is sent to be verified, and the sheet says so in words.
    const verified = [];
    page.on('request', (r) => r.url().includes('webauthn.authVerify') && verified.push(r.url()));
    await sheet(page).getByRole('button', { name: 'Use a passkey', exact: true }).click();
    await expect(sheet(page).getByTestId('failure')).toContainText('Passkey sign-in was cancelled or timed out.');
    expect(verified).toEqual([]);
    expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(false);
    await expect(page.getByRole('button', { name: 'Account menu', exact: true, includeHidden: true })).toHaveCount(0);
    await noAccount(nobody);

    // An account with a passkey, this wallet and an authenticator.
    const who = person();
    await signUpInBrowser(page, who);
    await addPasskey(page);
    await page.goto('/uc/safe');
    await openSecurity(page, 'methods');
    const wallets = page.getByTestId('security__signin-methods').getByRole('listitem', { name: 'Wallets', exact: true });
    await wallets.getByRole('button', { name: 'Link a wallet', exact: true }).click();
    await page
      .getByTestId('security__signin-methods')
      .getByRole('form', { name: 'Confirm it is you', exact: true })
      .getByRole('button', { name: 'Confirm with a passkey', exact: true })
      .click();
    await expect(page.getByTestId('security__signin-methods').getByRole('status')).toContainText('You can sign in with it.');
    let { secret, step } = await addAuthenticator(page, totp, { passkey: true });

    // Its passkey signs in, back on the desk.
    await forgetSession(page);
    await openSheet(page);
    let desk = page.url();
    await sheet(page).getByLabel('Email or phone number', { exact: true }).fill(who.email);
    await sheet(page).getByRole('button', { name: 'Use a passkey', exact: true }).click();
    await backOnDesk(page, desk);

    // Its wallet, on a browser this account never used: the second step, then the device check, then back on the desk.
    await forgetSession(page);
    await page.context().clearCookies();
    await openSheet(page);
    desk = page.url();
    await sheet(page).getByRole('button', { name: 'Connect a wallet', exact: true }).click();
    const codeField = sheet(page).getByLabel('Authenticator or recovery code', { exact: true });
    await expect(codeField).toBeVisible();
    let code;
    ({ code, step } = await nextCode(totp, secret, step));
    const seen = mailedCodes(who.email, 'new-device-code').length;
    await codeField.fill(code);
    await sheet(page).getByRole('button', { name: 'Continue', exact: true }).click();
    await sheet(page)
      .getByLabel('Device code from the email', { exact: true })
      .fill(await nextMailedCode(who.email, seen, 20_000, 'new-device-code'));
    await sheet(page).getByRole('button', { name: 'Approve this device', exact: true }).click();
    await backOnDesk(page, desk);
  });
});

test(`${J} #4 "Sign in to trade" opens a sheet over the desk; "We sent 6 digits to" reads the same for a known address, an early resend says the seconds left, and a failed channel is named, never switched`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const known = person();
  await signUpInBrowser(page, known);
  await signOutBrowser(page.context());

  await openSheet(page);
  // The desk stays on the screen behind the sheet, out of a screen reader's way while the sheet is open.
  await expect(page.getByRole('main', { includeHidden: true })).toBeVisible();
  for (const name of ['Use a passkey', 'Connect a wallet', 'Use a password'])
    await expect(sheet(page).getByRole('button', { name, exact: true })).toBeVisible();

  // A known address and a new one get the same screen and the same words.
  // Identity's own answer gives nothing away either: the same fields, the same wait, a flow either way.
  const fresh = person();
  const said = [];
  const replies = [];
  const lasting = [];
  for (const { email } of [known, fresh]) {
    const asked = page.waitForResponse((r) => r.url().includes('auth.loginCodeRequest'));
    await askCode(page, email);
    const res = await asked;
    expect(res.status()).toBe(200);
    const reply = (await res.json()).result.data;
    expect(reply.flowId).toMatch(/^[0-9a-f-]{36}$/);
    const lasts = Date.parse(reply.expiresAt) - Date.parse(res.headers()['date']);
    expect(lasts).toBeGreaterThan(0);
    lasting.push(lasts);
    replies.push({ ...reply, flowId: 'X', expiresAt: 'X' });
    await expect(page.getByRole('dialog', { name: 'Enter the code', exact: true })).toBeVisible();
    await expect(sheet(page).getByRole('status').first()).toHaveText(`We sent 6 digits to ${email}`);
    await expect(sheet(page).getByRole('button', { name: 'Send a new code', exact: true })).toBeDisabled();
    await expect(sheet(page).getByText(/^You can ask for a new code in \d+ s\.$/)).toBeVisible();
    // The card names the address twice and says when the code went out. Only the address and the clock are evened out:
    // every other word must still be the same for a known address and a new one.
    const words = (await sheet(page).innerText()).replaceAll(email, 'X').replace(/\d+ s\./, 'N s.');
    said.push(words.replace(/\b\d{2}:\d{2}\b/g, 'HH:MM'));
    await sheet(page).getByRole('button', { name: 'Use a different email or handle', exact: true }).click();
  }
  expect(said[1]).toBe(said[0]);
  expect(replies[1]).toEqual(replies[0]);
  expect(Math.abs(lasting[1] - lasting[0])).toBeLessThan(5_000);

  // A phone number needs a text-message provider, which is off: named, nothing sent by any channel, the number still typed.
  // The person then types an email themself, and only then is a code mailed. The outbox is the whole stack's, so only the
  // whole lines it gained are read, and none of them may name this person.
  const switcher = person();
  const phone = '+491701234568';
  const first = outbox();
  await askCode(page, phone);
  await expect(sheetRefusal(page)).toContainText('Codes by text message need a provider that is switched off in this build.');
  await expect(sheetRefusal(page).locator('small')).toHaveText('Reference · vendor.sms');
  await expect(sheet(page).getByLabel('Email or phone number', { exact: true })).toHaveValue(phone);
  expect((await gainedSince(page, first)).filter((line) => line.includes(phone.slice(1)))).toEqual([]);
  expect(mailedCodes(switcher.email)).toHaveLength(0);
  await askCode(page, switcher.email);
  await expect(page.getByRole('dialog', { name: 'Enter the code', exact: true })).toBeVisible();
  await expect.poll(() => mailedCodes(switcher.email).length, { timeout: 20_000 }).toBe(1);
  await noAccount(switcher);

  // With email switched off the notice names it, no code is mailed, and the other ways in stay for the person to pick.
  const offline = person();
  await mail(false);
  try {
    await openSheet(page);
    await askCode(page, offline.email);
    await expect(sheetRefusal(page)).toContainText('Email delivery is switched off in this build, so a sign-in code cannot be sent.', {
      timeout: 15_000,
    });
    await expect(sheetRefusal(page).locator('small')).toHaveText('Reference · vendor.email');
    await expect(sheet(page).getByLabel('Code', { exact: true })).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: 'Use a password', exact: true })).toBeEnabled();
    expect(mailedCodes(offline.email)).toHaveLength(0);
    await noAccount(offline);
  } finally {
    await mail(true);
  }
});

test(`${J} #5 the code of a new address goes on to "About you" with no account made; a known address is signed in, back on the desk; five wrong codes lock with a time; a used code is refused`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Five wrong codes lock this one, with the minutes left; then even the right one is refused.
  const locked = person();
  await openSheet(page);
  await askCode(page, locked.email);
  const right = await nextMailedCode(locked.email);
  const wrong = right === '000000' ? '111111' : '000000';
  // Each answer is identity's typed refusal, and the sheet shows its code: four wrong codes, then the lockout with its wait.
  const refusedAs = async (code, typed) => {
    const answered = page.waitForResponse((r) => r.url().includes('auth.loginWithCode'));
    await typeCode(page, code);
    const { error } = await (await answered).json();
    expect(error?.data?.intafacedCode ?? error?.data?.cause?.code ?? error?.data?.code).toBe(typed);
    await expect(sheetRefusal(page).locator('small')).toHaveText(`Reference · ${typed}`);
    return error;
  };
  /** The lockout's time is identity's own wait, shown in whole minutes, never a stand-in. */
  const lockedFor = async (error) => {
    const seconds = error?.data?.retryAfterSeconds;
    expect(seconds).toBeGreaterThan(0);
    await expect(sheetRefusal(page)).toContainText(`Too many tries. Try again in ${Math.max(1, Math.ceil(seconds / 60))} min.`);
  };
  for (let i = 0; i < 4; i++) {
    await refusedAs(wrong, 'auth.code_invalid');
    await expect(sheetRefusal(page)).toContainText('That code is not right');
  }
  await lockedFor(await refusedAs(wrong, 'auth.too_many_attempts'));
  // Locked: even the right code is refused the same way, with the time still named.
  await lockedFor(await refusedAs(right, 'auth.too_many_attempts'));
  await noAccount(locked);

  // A new address: its code opens "About you", and no account is made yet. The same code again is refused.
  const who = person();
  await sheet(page).getByRole('button', { name: 'Use a different email or handle', exact: true }).click();
  const asked = page.waitForResponse((r) => r.url().includes('auth.loginCodeRequest'));
  await askCode(page, who.email);
  const { flowId } = (await (await asked).json()).result.data;
  const code = await nextMailedCode(who.email);
  await typeCode(page, code);
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
  await noAccount(who);
  const again = await fetch(`${EDGE}/api/identity/trpc/auth.loginWithCode`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ flowId, code }),
  });
  const body = JSON.stringify(await again.json());
  expect(again.status).toBe(401);
  expect(body).toContain('auth.code_invalid');
  expect(body).not.toContain('ticket');

  // A reload in the middle ends on the desk, never on a wait, and a new way in opens there. A code pasted in two halves is
  // the same code.
  await page.reload();
  await expect(page.getByRole('link', { name: 'Sign in to trade', exact: true }).first()).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  const pasted = person();
  await openSheet(page);
  await askCode(page, pasted.email);
  const digits = await nextMailedCode(pasted.email);
  await typeCode(page, `${digits.slice(0, 3)} ${digits.slice(3)}`);
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();

  // An address with an account and an authenticator: after its code the person answers the second step, then, on a browser
  // this account never used, the device check (J-identity-02 #5 and #6), and is signed in on the desk they were on.
  await signUpInBrowser(page, who);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  let { secret, step } = await addAuthenticator(page, totp);
  await signOutBrowser(page.context());
  await page.context().clearCookies();
  await openSheet(page);
  const desk = page.url();
  await askCode(page, who.email);
  const signInCode = await nextMailedCode(who.email, 0, 20_000, 'login-code');
  // The right code alone is answered with the second step, not a session.
  const first = page.waitForResponse((r) => r.url().includes('auth.loginWithCode'));
  await typeCode(page, signInCode);
  const { error: secondAsked } = await (await first).json();
  expect(secondAsked?.data?.intafacedCode ?? secondAsked?.data?.cause?.code ?? secondAsked?.data?.code).toBe('auth.mfa_required');
  expect((await page.context().cookies()).some((cookie) => cookie.name === 'ifc_rt')).toBe(false);
  await expect(sheet(page).getByRole('form', { name: 'One more step', exact: true })).toContainText(
    'This account also asks for its second step.',
  );
  let second;
  ({ code: second, step } = await nextCode(totp, secret, step));
  const seenDevice = mailedCodes(who.email, 'new-device-code').length;
  await sheet(page).getByLabel('Authenticator or recovery code', { exact: true }).fill(second);
  await sheet(page).getByRole('button', { name: 'Continue', exact: true }).click();
  await sheet(page)
    .getByLabel('Device code from the email', { exact: true })
    .fill(await nextMailedCode(who.email, seenDevice, 20_000, 'new-device-code'));
  await sheet(page).getByRole('button', { name: 'Approve this device', exact: true }).click();
  await backOnDesk(page, desk);
});

/** A TEST account whose email was never proved: made through the dev stack's direct register, as older accounts were. */
async function unprovedAccount() {
  const who = person();
  const res = await fetch(`${EDGE}/api/identity/trpc/auth.register`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, handle: who.handle, email: who.email, password: who.password, region: 'DE' }),
  });
  expect(res.status).toBe(200);
  const userId = (await res.json()).result?.data?.userId;
  expect(userId).toMatch(/^[0-9a-f-]{36}$/);
  return { ...who, userId };
}

async function signIn(page, who) {
  await page.goto('/login');
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function nextLink(email, seen) {
  const until = Date.now() + 20_000;
  for (;;) {
    const links = mailedConfirmLinks(email);
    if (links.length > seen) return links.at(-1);
    if (Date.now() > until) throw new Error(`no confirmation email reached the LOCAL-TEST outbox for ${email}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The stack's TEST interval between two confirmation mails (tooling/scripts/local-stack-services/identity.mjs). */
const CONFIRM_RESEND_SECONDS = 10;

/**
 * The interval between two confirmation mails passes for this one person, through identity's TEST age door, instead of
 * being waited out: their requests are made a little more than the interval older, all their times together.
 */
async function intervalPassed(who) {
  const aged = await ageRecord('identity', 'email_confirmation', who.userId, CONFIRM_RESEND_SECONDS * 1000 + 1_000);
  expect(Date.parse(aged.newestRequestAt)).toBeLessThan(Date.now() - CONFIRM_RESEND_SECONDS * 1000);
}

test(`${J} #7 Account shows "verify your email", sends a code and the person types it: the email shows verified; an early resend says the seconds left`, async ({
  page,
}) => {
  const who = await unprovedAccount();
  await signIn(page, who);
  await page.goto('/uc/account');
  const banner = page.getByRole('region', { name: /Verify your email address/i });
  await expect(banner).toBeVisible();

  await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
  await expect(banner.getByRole('status')).toContainText('a confirmation code is on its way');
  const pin = await nextMailedCode(who.email, 0, 20_000, 'email-confirm');
  expect(pin).toMatch(/^\d{6}$/);

  // Asking again before the interval is refused with the seconds left, and nothing more is mailed.
  await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
  const early = banner.getByRole('alert');
  await expect(early).toContainText(/You can ask for a new one in \d+ s\./);
  await expect(early).toContainText('auth.email_confirm_resend_too_soon');
  const left = Number(/in (\d+) s\./.exec(await early.innerText())?.[1]);
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThanOrEqual(CONFIRM_RESEND_SECONDS);
  await page.waitForTimeout(1_500);
  expect(mailedCodes(who.email, 'email-confirm')).toHaveLength(1);

  // A wrong code is refused in words; the code from the mail proves the address.
  await banner.getByLabel('Code from the email', { exact: true }).fill(pin === '000000' ? '111111' : '000000');
  await banner.getByRole('button', { name: 'Confirm code', exact: true }).click();
  await expect(banner.getByRole('alert')).toContainText('That code is not right.');
  await banner.getByLabel('Code from the email', { exact: true }).fill(pin);
  await banner.getByRole('button', { name: 'Confirm code', exact: true }).click();
  await expect(page.getByText('Your email address is verified.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /Verify your email address/i })).toHaveCount(0);

  // Read again from the service: still verified, no banner.
  await page.reload();
  await expect(page.getByText('Your email address is verified.', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /Verify your email address/i })).toHaveCount(0);
});

test(`${J} #7 with email delivery switched off, sending the code from Account says so by name and nothing is sent`, async ({ page }) => {
  test.setTimeout(180_000);
  const who = await unprovedAccount();
  await mail(false);
  try {
    await signIn(page, who);
    await page.goto('/uc/account');
    const banner = page.getByRole('region', { name: /Verify your email address/i });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
    const off = banner.getByRole('alert');
    await expect(off).toContainText('Email delivery is switched off in this build, so a confirmation code cannot be sent.');
    await expect(off).toContainText('vendor.email');
    await expect(banner.getByLabel(/Code from the email/i)).toHaveCount(0);
    expect(mailedCodes(who.email, 'email-confirm')).toHaveLength(0);
  } finally {
    await mail(true);
  }
});

/** Identity restarted with no text transport, as a build without an SMS provider runs, or back on the stack's outbox. */
async function texts(on) {
  await restartService('identity', { LOCAL_STACK_IDENTITY_SMS: on ? undefined : 'off' });
}

/** Security's phone row: the number typed and "Text me a code" pressed, as the person does it. */
async function askPhoneCode(page, phone) {
  await page.goto('/uc/safe');
  await openSecurity(page, 'methods');
  const card = page.getByTestId('security__signin-methods');
  const row = card.getByRole('listitem', { name: 'Phone number', exact: true });
  await row.getByRole('button', { name: 'Link a phone number', exact: true }).click();
  await row.getByLabel('Phone number, starting with +', { exact: true }).fill(phone);
  await row.getByRole('button', { name: 'Text me a code', exact: true }).click();
  return { card, row };
}

test(`${J} #7 a phone: the code texted to it, typed back, shows the number added; an early new code says the seconds left`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  const who = person();
  await signUpInBrowser(page, who);
  // Adding a way to sign in is confirmed with a second factor (I-account-lifecycle-07), so the account sets up an
  // authenticator app first, as J-identity-02 #1 does.
  let { secret, step } = await addAuthenticator(page, totp);
  const phone = `+4479${String(Date.now()).slice(-8)}`;
  const { card, row } = await askPhoneCode(page, phone);
  await expect(card.getByRole('status')).toContainText(`We texted a 6-digit code to ${phone}.`);
  await expect.poll(() => textedCodes(phone).length, { timeout: 20_000 }).toBe(1);

  // Asking again before the interval is refused with the seconds left, and nothing more is texted: identity answers only
  // after it would have written the text.
  const again = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/linkSigninMethod'));
  await row.getByRole('button', { name: 'Text a new code', exact: true }).click();
  await again;
  const early = card.getByRole('alert');
  await expect(early).toContainText(/A code was texted a moment ago\. You can ask for a new one in \d+ s\./);
  const left = Number(/in (\d+) s\./.exec(await early.innerText())?.[1]);
  expect(left).toBeGreaterThan(0);
  expect(left).toBeLessThanOrEqual(30);
  expect(textedCodes(phone)).toHaveLength(1);

  // The texted code, typed back and confirmed with the authenticator, adds the number: shown on the row, and still there
  // when Security is read again from the service.
  await row.getByLabel('6-digit code from the text', { exact: true }).fill(textedCodes(phone)[0]);
  await row.getByRole('button', { name: 'Confirm phone number', exact: true }).click();
  const confirm = card.getByRole('form', { name: 'Confirm it is you', exact: true });
  let code;
  ({ code, step } = await nextCode(totp, secret, step));
  await confirm.getByLabel('6-digit code from your authenticator app', { exact: true }).fill(code);
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(card.getByRole('status')).toContainText(`Phone number ${phone} added.`);
  await expect(row).toContainText(phone);
  await page.reload();
  await openSecurity(page, 'methods');
  await expect(page.getByTestId('security__signin-methods').getByRole('listitem', { name: 'Phone number', exact: true })).toContainText(
    phone,
  );
});

test(`${J} #7 a phone with text messages switched off: asking for the code says so by name and nothing is texted`, async ({ page }) => {
  test.setTimeout(180_000);
  const who = person();
  await signUpInBrowser(page, who);
  const phone = `+4479${String(Date.now()).slice(-8)}`;
  await texts(false);
  try {
    const asked = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/linkSigninMethod'));
    const { card, row } = await askPhoneCode(page, phone);
    await asked;
    const off = card.locator('[data-not-connected="vendor.sms"]');
    await expect(off).toBeVisible({ timeout: 15_000 });
    await expect(off).toContainText('Texting a sign-in code needs an SMS delivery provider. It is switched off in this build.');
    await expect(off).toContainText('vendor.sms');
    await expect(row.getByLabel('6-digit code from the text', { exact: true })).toHaveCount(0);
    await expect(row).toContainText('No phone number linked.');
    expect(textedCodes(phone)).toHaveLength(0);
  } finally {
    await texts(true);
  }
});

test(`${J} #6 an old link from a mail shows "link expired" and a used one "link used", each with the next step and no raw code`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  const who = await unprovedAccount();
  await signIn(page, who);
  // The hosted page for a link that cannot be used: its own name, the next step, and no token or code anywhere.
  const deadPage = async (why, token) => {
    await expect(page.getByRole('heading', { name: 'This link doesn’t work', exact: true })).toBeVisible();
    await expect(page.getByRole('alert')).toContainText(why);
    await expect(page.getByRole('alert')).toContainText(
      /Confirm your email · sent (?:Today|Yesterday|\d{1,2} [A-Z][a-z]{2}(?: \d{4})?), \d{2}:\d{2}/,
    );
    await expect(page.locator('[data-room="get-back-in"]').getByRole('link', { name: 'Account', exact: true })).toHaveAttribute(
      'href',
      '/uc/account',
    );
    await expect(page.locator('[data-room="get-back-in"]')).not.toContainText(/auth\.|email_confirm|\b(400|404|409|410|500)\b/);
    await expect(page.locator('[lang="zxx"]')).toHaveCount(0);
    expect(await page.content()).not.toContain(token);
  };

  // An old link: mailed, then left until it ran out (the stack's TEST fixture moves its times back).
  await page.goto('/uc/account');
  await page
    .getByRole('region', { name: 'Verify your email address', exact: true })
    .getByRole('button', { name: 'Send confirmation email', exact: true })
    .click();
  const old = await nextLink(who.email, 0);
  const oldToken = new URL(old, 'http://x').searchParams.get('token');
  expect(old).toMatch(/^\/confirm-email\?token=/);
  expect(tool('local-test-stack.mjs', 'expire-email-confirmations', who.email)).toContain('1 open email confirmation link(s)');
  await page.goto(old);
  // Opening the page spends nothing; the person presses Confirm. The token leaves the address bar.
  await expect(page).toHaveURL(/\/confirm-email$/);
  const expired = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.confirmEmail'));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  const expiredBody = await (await expired).json();
  expect(expiredBody.error?.data?.intafacedCode ?? expiredBody.error?.data?.cause?.code).toBe('auth.email_confirm_expired');
  // The card says when it was sent and where the new one goes; its key sends that new one from here.
  await deadPage('It has expired', oldToken);
  await expect(page.getByText(`${who.email.slice(0, 1)}***@${who.email.split('@')[1]}`, { exact: true })).toBeVisible();

  // A used link: a new one (after the interval), used once to verify, then opened again from the same mail.
  await intervalPassed(who);
  await page.getByRole('button', { name: 'Send a new link', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your email', exact: true })).toBeVisible();
  const fresh = await nextLink(who.email, 1);
  const freshToken = new URL(fresh, 'http://x').searchParams.get('token');
  await page.goto(fresh);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your email address is verified', exact: true })).toBeVisible();
  await page.goto(fresh);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await deadPage('It was used already', freshToken);
  await expect(page.getByRole('alert')).toContainText('your address is verified');
  await expect(page.getByRole('alert').getByRole('link', { name: 'Go to Account', exact: true })).toHaveAttribute('href', '/uc/account');
});

test(`${J} #6 a confirmation link with no token or a wrong one is a page with the next step, not an error code`, async ({ page }) => {
  // The dead-link page: its name, the next step (send a new one from Account, with the link there), and no code at all.
  const deadLinkPage = async () => {
    await expect(page.getByRole('heading', { name: 'This link doesn’t work', exact: true })).toBeVisible();
    const notice = page.getByRole('alert');
    await expect(notice).toContainText('It is wrong, expired, or was replaced by a newer one.');
    await expect(notice.getByRole('link', { name: 'Send a new link', exact: true })).toHaveAttribute('href', '/uc/account');
    await expect(page.locator('[data-room="get-back-in"]')).not.toContainText(/auth\.|email_confirm|\b(400|404|500)\b/);
    await expect(page.locator('[lang="zxx"]')).toHaveCount(0);
  };
  await page.goto('/confirm-email');
  await deadLinkPage();
  await page.goto('/confirm-email?token=not-a-real-token');
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.confirmEmail'));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  // Identity refused the token by its typed code; the page turns that into words and the next step.
  const refused = await (await answered).json();
  expect(refused.error?.data?.intafacedCode ?? refused.error?.data?.cause?.code).toBe('auth.email_confirm_invalid');
  await deadLinkPage();
  expect(await page.content()).not.toContain('not-a-real-token');
});

test(`${J} #7b asking for more confirmation emails than the hour allows says how long to wait, and nothing more is sent`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  const who = await unprovedAccount();
  await signIn(page, who);
  await page.goto('/uc/account');
  const banner = page.getByRole('region', { name: /Verify your email address/i });
  for (let i = 0; i < 5; i++) {
    // Before each ask the interval between two mails has passed, so only the hourly budget refuses the sixth.
    if (i > 0) await intervalPassed(who);
    await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
    // "On its way" stays up from the first mail, so the outbox, not the banner, says this ask was answered before the
    // next ages the requests (an ask still in flight would be written after the ageing and refuse the next as too soon).
    await expect.poll(() => mailedConfirmLinks(who.email).length, { timeout: 15_000 }).toBe(i + 1);
    await expect(banner.getByRole('status')).toContainText('on its way');
    // The status stays up from the last ask, so this ask's own mail is awaited: aging the requests before it is
    // written would leave it inside the interval, and the next ask would be refused as too soon.
    await expect.poll(() => mailedConfirmLinks(who.email).length).toBe(i + 1);
    await expect(banner.getByRole('alert')).toHaveCount(0);
  }
  await intervalPassed(who);
  await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
  await expect(banner.getByRole('alert')).toContainText(/You can ask again in \d+ min\./);
  await expect(banner.getByRole('alert')).toContainText('auth.email_confirm_rate_limited');
  expect(mailedConfirmLinks(who.email)).toHaveLength(5);
});

test(`${J} #4 a new code asked for before the interval is refused by identity itself with the seconds left, and nothing more is sent`, async () => {
  const who = person();
  const identity = async (procedure, input) => {
    const res = await fetch(`${EDGE}/api/identity/trpc/${procedure}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return res.json();
  };
  const started = await identity('auth.loginCodeRequest', { identifier: who.email });
  await expect.poll(() => mailedCodes(who.email).length, { timeout: 20_000 }).toBe(1);
  // Straight away, identity itself refuses the resend (the page's button is held, so it goes as the page would send it).
  const data = (await identity('auth.loginCodeResend', { flowId: started.result.data.flowId })).error?.data;
  expect(data?.intafacedCode ?? data?.cause?.code ?? data?.code).toBe('identity.resend_too_soon');
  // The stack's TEST interval is 30 seconds: the wait left is in seconds, within it.
  expect(data.retryAfterSeconds).toBeGreaterThan(0);
  expect(data.retryAfterSeconds).toBeLessThanOrEqual(30);
  expect(mailedCodes(who.email)).toHaveLength(1);
});

test(`${J} #8 a verified account with TEST money on its own venue account and an email never proved is stopped at the trade room until it proves it`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const who = await unprovedAccount();
  await signIn(page, who);
  // Identity verification and TEST money on the person's own venue account (the launch desk; custody off our ledger holds
  // none of it), so the email is the only thing missing.
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  expect(await testDeposit(owner, 'USDC', '100', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  // The file's own TEST market on the venue: its book is empty and only this step trades it.
  const { symbol, base } = await ownSpotMarket(J, 'JI', 'E');
  const desk = `/trade/spot/${symbol}`;
  await doorKnows(who, owner, symbol);
  const wallet = await openVenueDesk(page, who, desk, walletKey);
  const signatures = () => wallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;

  // The room says it before the person tries, and links back to step 7.
  const notice = page.getByRole('region', { name: 'Confirm your email to place orders', exact: true });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('link', { name: 'Confirm email', exact: true })).toHaveAttribute('href', '/uc/account');

  // Trying anyway: our door refuses the order in plain words before the wallet is asked; nothing rests and nothing is held.
  const asked = signatures();
  const refused = await confirmVenueBuy(page, base);
  expect(refused.status()).toBe(403);
  expect(JSON.stringify(await refused.json())).toContain('trade.email_proof_required');
  const outcome = page.getByTestId('venue-bottom').getByTestId('venue-outcome');
  await expect(outcome).toHaveText(
    'Confirm your email first: new orders wait until you confirm the email on this account. Refused before your wallet was asked; nothing was signed or sent.',
    { timeout: 20_000 },
  );
  await expect(outcome).toHaveAttribute('data-code', 'trade.email_proof_required');
  await expect(page.getByRole('dialog', { name: 'Check before you sign', exact: true })).toHaveCount(0);
  await stepPicture();
  expect(signatures()).toBe(asked);
  expect((await venueRecord(owner, '/open-orders')).value).toHaveLength(0);
  expect((await venueBalance(owner, 'USDC')).locked).toMatch(/^0(\.0+)?$/);

  // Security shows the same send-proof control as Account.
  await page.goto('/uc/safe');
  await openSecurity(page, 'methods');
  await expect(page.getByRole('region', { name: 'Verify your email address', exact: true })).toBeVisible();

  // Step 7 from the link: send, open the mailed link, confirm.
  await page.goto(desk);
  await page
    .getByRole('region', { name: 'Confirm your email to place orders', exact: true })
    .getByRole('link', { name: 'Confirm email', exact: true })
    .click();
  await expect(page).toHaveURL(/\/uc\/account$/);
  const banner = page.getByRole('region', { name: /Verify your email address/i });
  await banner.getByRole('button', { name: 'Send confirmation email', exact: true }).click();
  await page.goto(await nextLink(who.email, 0));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your email address is verified', exact: true })).toBeVisible();

  // Proved: the notice is gone and the same order now rests on the person's own venue account.
  await page.goto(desk);
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  await expect(page.getByRole('button', { name: `Buy ${base}`, exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: /Confirm your email to place orders/i })).toHaveCount(0);
  const placed = await confirmVenueBuy(page, base, { sign: true });
  expect(placed.status()).toBe(200);
  const key = placed.request().postDataJSON().intent.clientOrderKey;
  await expect(outcome).toContainText('Open on the venue.', { timeout: 20_000 });
  await expect.poll(async () => (await venueRecord(owner, '/open-orders')).value.length, { timeout: 20_000 }).toBe(1);
  // Leave the venue as it was: the person's own wallet cancels the TEST order through our door.
  await walletDoorAct(await api(who), privateKeyToAccount(walletKey), {
    intent: { kind: 'cancel_order', symbol, clientOrderKey: key },
  });
});

/**
 * A TEST limit buy of 1 `base` at 10 USDC typed, reviewed and confirmed on the venue desk of the file's own market, whose
 * empty book only this step trades, so it rests; the door's prepare answer.
 */
async function confirmVenueBuy(page, base, { sign = false } = {}) {
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const form = page.locator('form[data-testid="dk-form"][data-side="buy"]');
  await form.getByRole('textbox', { name: 'Price', exact: true }).fill('10');
  const preview = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/preview' && r.request().method() === 'POST');
  await form.getByRole('textbox', { name: 'Amount', exact: true }).fill('1');
  expect((await preview).status()).toBe(200);
  await page.getByRole('button', { name: `Buy ${base}`, exact: true }).click();
  await expect(reviewSheet(page)).toBeVisible();
  const prepared = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/prepare' && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm buy', exact: true }).click();
  if (sign) await continueInWallet(page);
  return prepared;
}

/**
 * Waits until our door previews an order on a market listed a moment ago: it re-reads the venue's market list on a miss,
 * at most every few seconds (user-venue-door.ts MARKET_MISS_REREAD_MS). Asked as the person's own API, so the desk opens
 * on a market the door already knows. A preview sends nothing and holds nothing.
 */
async function doorKnows(who, owner, symbol) {
  const session = await api(who);
  const intent = {
    kind: 'place_order',
    symbol,
    side: 'buy',
    type: 'limit',
    amount: '1',
    price: '10',
    timeInForce: 'GTC',
    reduceOnly: false,
    builderFee: null,
    clientOrderKey: `order:${owner}:${symbol.toLowerCase()}:${J}-listed`,
  };
  // The door's answer, status first, so a refusal that never clears names itself.
  const answer = async () => {
    const res = await session.post('/api/v1/venue/preview', { owner, intent });
    return `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
  };
  await expect.poll(answer, { timeout: 30_000, intervals: [2_000] }).toMatch(/^200 /);
}

/** Identity restarted with no blocked list at all (no list, no rows, fail-closed on), or back on the stack's own list. */
async function screeningList(set) {
  await restartService('identity', { LOCAL_STACK_IDENTITY_SCREENING: set ? undefined : 'unset' });
}

test(`${J} #9 a blocked province is refused with its reason, a US person from their own answer, an unanswered question is refused, and a blank list says it is not set`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const who = person();
  await reachAboutYou(page, who);
  // Neither answer is chosen for them.
  const usPerson = (name) => sheet(page).getByRole('radio', { name, exact: true });
  await expect(usPerson('I am a US person')).not.toBeChecked();
  await expect(usPerson('I am not a US person')).not.toBeChecked();

  // Canada with no province: identity cannot tell Ontario from Quebec, so it asks; the card offers the provinces.
  await sheet(page).getByLabel('Country you live in', { exact: true }).selectOption('CA');
  const province = sheet(page).getByLabel('Province or territory you live in', { exact: true });
  await expect(province.locator('option', { hasText: 'Ontario' })).toHaveCount(1);
  await expect(province.locator('option', { hasText: 'Quebec' })).toHaveCount(1);
  await refused(
    page,
    who,
    { country: 'CA', usPerson: null },
    {
      status: 400,
      code: 'identity.subdivision_required',
      words: 'Choose the province or territory you live in from the list. Nothing was created.',
    },
  );

  // A blocked province (Ontario, on the shipped launch list): refused with its reason in plain words.
  expect(
    await refused(
      page,
      who,
      { country: 'CA', subdivision: 'CA-ON', usPerson: null },
      {
        status: 403,
        code: 'identity.region_blocked',
        words: 'We cannot open an account where you live. Ontario, Canada is not served at launch. Nothing was created.',
      },
    ),
  ).toBe('Ontario, Canada is not served at launch.');

  // The question left unanswered: refused, never taken as no.
  await refused(
    page,
    who,
    { usPerson: null },
    {
      status: 400,
      code: 'identity.us_person_unanswered',
      words: 'Answer whether you are a US person. We never take a blank answer as no. Nothing was created.',
    },
  );
  await expect(usPerson('I am a US person')).not.toBeChecked();
  await expect(usPerson('I am not a US person')).not.toBeChecked();

  // A US person living in Germany, where the owner's list blocks US persons: refused from their own answer.
  expect(
    await refused(
      page,
      who,
      { usPerson: true },
      {
        status: 403,
        code: 'identity.us_person_blocked',
        words:
          'We cannot open accounts for US persons (US citizens, green-card holders and US residents, wherever they live). This is from your own answer. Nothing was created.',
      },
    ),
  ).toContain('US citizens, green-card holders and US residents, wherever they live');

  // With the owner's blocked list blank, registration refuses and says the list is not set. Sign-in is refused too while
  // the list is blank (J-identity-22 #1), so whether an account exists is asked once the list is back.
  await screeningList(false);
  try {
    await aboutYou(page, who);
    await expect(sheetRefusal(page)).toContainText('Sign-up is paused: the blocked-countries list is not set. Nothing was created.', {
      timeout: 15_000,
    });
    await expect(sheetRefusal(page).locator('small')).toHaveText('Reference · identity.screening_unset');
  } finally {
    await screeningList(true);
  }
  await noAccount(who);

  // A province that is served (Quebec), answered "not a US person", opens the account: the blocks are the blocked regions only.
  await aboutYou(page, who, { country: 'CA', subdivision: 'CA-QC' });
  await opened(page);
});

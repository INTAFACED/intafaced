// World: none
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, journeyState, staffFreeze, toUnits, signOutBrowser } from './stack.mjs';
import { signUp, verify } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { partnerBookMoves, partnerMainBalance } from './partner.mjs';
import { keptSession } from '../../../../tooling/scripts/kept-session.mjs';

// J-bank-04, in the running app (docs/roadmap/journeys.json): I send money to a person from the bank's Transfers room.
// One test per step, titled "J-bank-04 #<n>", run in order on TEST accounts: A sends (with an authenticator app), B
// receives, and C is frozen by staff. #1 to #4 keep the adapted words (OWNER 226, CUSTODY-DELTA): A's and B's money is
// at the stack's TEST partner bank (`testPartner.set({ custody: 'off' })`), A funded there with TEST 100 USDT
// (`testPartner.fund`), so a send is the partner's one move, both balances are the partner's figures read through each
// person's own bank API, and our ledger posts nothing. B holds TEST 10 there already. The stack's gates publish TEST send terms for USDT and USDC with a
// zero fee (`local-test-gates.mjs apply`) and none for BTC; every number here is a TEST number on the local stack. #4 compares the app's figures
// with the partner's own book: the TEST partner bank's record of each person's balance and moves, read on loopback straight
// from the stand-in (svc-bank src/partner/test-partner-record.ts, venue.mjs venueRecord and venueBalance).
const J = 'J-bank-04';
const AMOUNT = '40';
const NOTE = 'Lunch, TEST';
const PARTNER_BANK = 'TEST partner bank';
/** A and B, held at the TEST partner. */
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });

const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The next authenticator code for A, keeping its step so no code is used twice. */
async function code() {
  const now = run.read();
  const { totp } = await totpLib();
  const next = await nextCode(totp, now.secret, now.step);
  run.write({ step: next.step });
  return next.code;
}

/** A session token for A through identity's own sign-in, with a fresh code. */
async function signInToken() {
  const { sender } = run.read();
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: sender.email, password: sender.password, totpCode: await code() }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${sender.email} refused`);
  // A's user id, which names A's record at the partner (#4).
  if (login.result.data.userId) run.write({ senderId: login.result.data.userId });
  return token;
}

// A's reads ride on one kept session (tooling/scripts/kept-session.mjs), so each read no longer waits for a new
// authenticator step; every code a step is about (a sign-in, a confirm) is still typed fresh.
const kept = new Map();
function senderSession() {
  const { email } = run.read().sender;
  if (!kept.has(email)) kept.set(email, keptSession(signInToken));
  return kept.get(email);
}

/** A's kept session token. */
const senderToken = () => senderSession()();

/** A request with A's kept session, sent once more on a new sign-in if the kept one is refused as signed out. */
async function asSender(url, init = {}) {
  const send = async () =>
    fetch(url, { ...init, headers: { ...init.headers, origin: ORIGIN, authorization: `Bearer ${await senderToken()}` } });
  const res = await send();
  if (res.status !== 401) return res;
  senderSession().drop();
  return send();
}

/** A GET with someone's own session token. */
const withToken = (token) => (url) => fetch(url, { headers: { origin: ORIGIN, authorization: `Bearer ${token}` } });

/** The ledger's free USDT, through the person's own API (`get` carries their session). */
async function ledgerUsdtVia(get) {
  const res = await get(`${EDGE}/api/v1/account/balance`);
  return (await res.json()).balances?.USDT?.free ?? '0';
}

/** The USDT main balance as the partner bank reports it, through the person's own bank API; the space says who holds it. */
async function partnerUsdtVia(get) {
  const res = await get(`${EDGE}/api/bank/trpc/spaces.list?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.result?.data) throw new Error(`spaces.list refused: ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
  const main = body.result.data.find((space) => space.kind === 'primary' && space.assetId === 'USDT');
  expect(main?.heldAt?.label, 'the main USDT balance is the partner bank’s figure').toBe(PARTNER_BANK);
  return main.balance;
}

/** The sender's USDT, by the partner's figure. */
async function senderUsdt() {
  return partnerUsdtVia(asSender);
}

/** The user id behind someone with no authenticator app, from their own sign-in: it names their record at the partner. */
async function userIdOf(who) {
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  }).then((r) => r.json());
  const userId = login?.result?.data?.userId;
  if (!userId) throw new Error(`sign-in for ${who.email} named no user id`);
  return userId;
}

/** A's user id, kept from A's own sign-in. */
async function senderId() {
  if (!run.read().senderId) await senderToken();
  const id = run.read().senderId;
  if (!id) throw new Error(`${J}: A's sign-in named no user id`);
  return id;
}

/** A session token for someone with no authenticator app. */
async function tokenOf(who) {
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${who.email} refused`);
  return token;
}

/** Someone else's USDT, in the same book as the sender's. */
const usdt = async (who) => {
  const get = withToken(await tokenOf(who));
  return partnerUsdtVia(get);
};
/**
 * What the ledger holds for someone with no authenticator app (the sender's is read on its kept session): for a person
 * held at the partner it never changes, because the ledger posts nothing.
 */
const ledgerUsdt = async (who) => ledgerUsdtVia(withToken(await tokenOf(who)));

/** `who`'s bank money held at the TEST partner from now on, through their own bank API. */
async function holdAtPartner(token) {
  const res = await fetch(`${EDGE}/api/bank/trpc/testPartner.set`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ custody: 'off' }),
  });
  expect(res.status, 'testPartner.set custody off').toBe(200);
}

/** TEST money paid in at the partner for the person, once per `fundId`. */
async function fundAtPartner(token, fundId, assetId, amount) {
  const res = await fetch(`${EDGE}/api/bank/trpc/testPartner.fund`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ fundId, assetId, amount }),
  });
  expect(res.status, `testPartner.fund ${amount} ${assetId}`).toBe(200);
}

/** A signs in with password and a fresh code. */
async function signInSender(page) {
  const { sender } = run.read();
  const totpCode = await code();
  await page.goto('/login');
  await page.fill('input[name=totp]', totpCode);
  await page.fill('input[name=identifier]', sender.email);
  await page.fill('input[name=password]', sender.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * The people, made on first use: the recipient is verified, the sender is verified, holds TEST 100 USDT and has an
 * authenticator app. Both are held at the TEST partner and the 100 is paid in there.
 */
async function people(page) {
  const now = run.read();
  if (now.sender && now.recipient && now.secret) return now;
  const recipient = await signUp(page, 'jb4r');
  await verify(page, recipient);
  const sender = await signUp(page, 'jb4s');
  await verify(page, sender);
  // The recipient holds TEST 10 at the partner already, so their main USDT account is on the partner's record.
  const theirs = await tokenOf(recipient);
  await holdAtPartner(theirs);
  await fundAtPartner(theirs, `${J}-b-usdt`, 'USDT', '10');
  const token = await tokenOf(sender);
  await holdAtPartner(token);
  await fundAtPartner(token, `${J}-a-usdt`, 'USDT', '100');
  await page.goto('/login');
  await page.fill('input[name=identifier]', sender.email);
  await page.fill('input[name=password]', sender.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const { totp } = await totpLib();
  const { secret, step } = await addAuthenticator(page, totp);
  run.reset({ sender, recipient, secret, step });
  // /login resets its form once a session refresh answers, which can wipe the typed email: start the next sign-in clean.
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  return run.read();
}

/** A in the Transfers room: "Another person", the handle found, a note, and the amount typed, at the review. */
async function reviewSend(page, { to, asset = 'USDT', value = AMOUNT, note = '', signedIn = false } = {}) {
  const { recipient } = await people(page);
  // Signing in on a page that is already signed in can wipe the typed email, so a second review only navigates.
  if (!signedIn) await signInSender(page);
  await page.goto('/bank/transfers');
  const source = page.getByLabel('From your space');
  await expect(source.locator('option', { hasText: asset })).not.toHaveCount(0);
  await source.selectOption({ label: (await source.locator('option', { hasText: asset }).first().innerText()).trim() });
  await page.getByLabel('Destination').selectOption({ label: 'Another person' });
  const handle = (to ?? recipient).handle;
  await page.getByPlaceholder('@handle').fill(handle);
  await page.getByRole('button', { name: 'Find' }).click();
  await expect(page.getByText(`Paying @${handle}`)).toBeVisible();
  if (note) await page.getByLabel('Note for the recipient').fill(note);
  await page.getByRole('button', { name: 'Continue' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(new RegExp(`Amount \\(${asset}\\)`)).fill(value);
  await dialog.getByRole('button', { name: 'Review' }).click();
  return dialog;
}

test(`${J} #1 opens Send and picks the rail: each rail has its own form, and with no partner the notice names rail.bank and the send is kept`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  // Step 1 starts the journey again: new people, no sends.
  run.reset({});
  await people(page);
  await signInSender(page);
  const before = await senderUsdt();
  await page.goto('/bank/transfers');
  const panel = page.getByTestId('rail-send');
  const how = panel.getByLabel('How to send');
  await expect(how.locator('option')).toHaveText(
    ['', 'ACH (US bank account)', 'Domestic wire (US)', 'Real-time payment (US)', 'SEPA (euro bank account)', 'Phone number or email'],
    {
      timeout: 30_000,
    },
  );
  // Each rail's own form, as the bank publishes it, and the notice before anything is asked.
  const forms = {
    'ACH (US bank account)': ['Account holder’s full name', 'Routing number (9 digits)', 'Account number', 'Account type'],
    'Domestic wire (US)': ['Account holder’s full name', 'Routing number (9 digits)', 'Account number', 'Bank name'],
    'Real-time payment (US)': ['Account holder’s full name', 'Routing number (9 digits)', 'Account number'],
    'SEPA (euro bank account)': ['Account holder’s full name', 'IBAN', 'BIC (optional)', 'Transfer type'],
    'Phone number or email': ['They are found by', 'Their phone number or email'],
  };
  const form = panel.getByTestId('rail-send-form');
  for (const [label, fields] of Object.entries(forms)) {
    await how.selectOption({ label });
    await expect(form.locator('label > span:first-child')).toHaveText(fields);
    await expect(panel.getByTestId('rail-send-notice')).toHaveText(
      `Send over ${label} needs bank rails. It is switched off in this build. Reference: rail.bank`,
    );
  }
  // A send over ACH to a TEST account: a fresh code, then kept refused with rail.bank, and nothing leaves the balance.
  await how.selectOption({ label: 'ACH (US bank account)' });
  await form.getByLabel('Account holder’s full name').fill('Ada TEST');
  await form.getByLabel('Routing number (9 digits)').fill('021000022');
  await form.getByLabel('Account number').fill('000123456789');
  await form.getByLabel('Account type').selectOption({ label: 'Savings' });
  const source = panel.getByLabel('Send from');
  await source.selectOption({ label: (await source.locator('option', { hasText: 'USDT' }).first().innerText()).trim() });
  await panel.getByLabel('Amount to send').fill('25');
  await expect(panel.getByTestId('rail-send-list')).toContainText('You have not sent to a bank account.');
  // A routing number whose check digit is wrong is answered on the form by the bank, before any code is asked for.
  await panel.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(panel.getByTestId('rail-send-problem')).toContainText('routing number', { timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await form.getByLabel('Routing number (9 digits)').fill('021000021');
  await panel.getByRole('button', { name: 'Send', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await dialog.getByLabel('Authenticator code or recovery code').fill(await code());
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  const kept = panel.getByTestId('rail-send-kept');
  await expect(kept).toContainText('This send was not made', { timeout: 30_000 });
  await expect(kept).toContainText(
    'Send over ACH (US bank account) needs bank rails. It is switched off in this build. Reference: rail.bank',
  );
  const rows = panel.getByTestId('rail-send-row');
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await expect(rows.first()).toContainText('Not sent');
  await expect(rows.first()).toContainText('25');
  await expect(rows.first()).toContainText('Ada TEST · …6789');
  await expect(rows.first()).toContainText('Reference: rail.bank');
  // The full account number is never shown back.
  await expect(panel.getByTestId('rail-send-list')).not.toContainText('000123456789');
  expect(toUnits(await senderUsdt())).toBe(toUnits(before));
});

test(`${J} #2 adds a recipient: forms per country, a name check and an invite, and a new payee inside the window refuses with its end time`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  await people(page);
  await signInSender(page);
  const before = await senderUsdt();
  await page.goto('/bank/transfers');
  const book = page.getByTestId('payee-book');
  // The country picks the forms: a US account is paid over ACH, a wire or a real-time payment; a German one over SEPA.
  const country = book.getByLabel('Country of the account');
  const how = book.getByLabel('How they are paid');
  await country.selectOption({ label: 'United States' }, { timeout: 30_000 });
  await expect(how.locator('option')).toHaveText([
    '',
    'ACH (US bank account)',
    'Domestic wire (US)',
    'Real-time payment (US)',
    'Phone number or email',
  ]);
  await country.selectOption({ label: 'Germany' });
  await expect(how.locator('option')).toHaveText(['', 'SEPA (euro bank account)', 'Phone number or email']);
  await how.selectOption({ label: 'SEPA (euro bank account)' });
  const form = book.getByTestId('payee-form');
  await expect(form.locator('label > span:first-child')).toHaveText([
    'Account holder’s full name',
    'IBAN',
    'BIC (optional)',
    'Transfer type',
  ]);
  await form.getByLabel('Account holder’s full name').fill('Bea TEST');
  // A French IBAN is not an account in Germany: the bank says so on the form, before any code is asked for.
  await form.getByLabel('IBAN').fill('FR14 2004 1010 0505 0001 3M02 606');
  await book.getByLabel('Nickname').fill('Bea in Berlin');
  await book.getByRole('button', { name: 'Save recipient' }).click();
  await expect(book.getByTestId('payee-problem')).toContainText('not an account in DE', { timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await form.getByLabel('IBAN').fill('DE89 3704 0044 0532 0130 00');
  await book.getByRole('button', { name: 'Save recipient' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await dialog.getByLabel('Authenticator code or recovery code').fill(await code());
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  const row = book.getByTestId('payee-row');
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await expect(row).toContainText('Bea in Berlin');
  await expect(row).toContainText('Bea TEST · …3000');
  // Name verification needs a banking partner: cannot check, named rail.bank. The TEST window is 24 hours.
  await expect(row.getByTestId('payee-name-check')).toHaveText(
    'Name check: cannot check. It needs bank rails, which are switched off in this build. Reference: rail.bank',
  );
  const waiting = (await row.getByTestId('payee-cooling').innerText()).trim();
  expect(waiting).toMatch(/^New recipient: money can go to them from .+\.$/);
  const ends = waiting.replace(/^New recipient: money can go to them from /, '').replace(/\.$/, '');
  // The invite emails a link, and email delivery is switched off here: refused by name.
  const invite = book.getByTestId('payee-invite');
  await invite.getByLabel('Their email').fill('bea.test@example.com');
  await invite.getByRole('button', { name: 'Send the invite' }).click();
  await expect(invite.getByTestId('payee-invite-answer')).toHaveText(
    'Invites are sent by email, and email delivery is switched off in this build.',
    { timeout: 30_000 },
  );
  // Sending to the new payee inside the window refuses with its end time; nothing is asked for, kept or taken.
  const panel = page.getByTestId('rail-send');
  await panel.getByLabel('Send to', { exact: true }).selectOption({ label: 'Bea in Berlin · Bea TEST · …3000' });
  await expect(panel.getByTestId('rail-send-notice')).toContainText('SEPA (euro bank account)');
  const source = panel.getByLabel('Send from');
  await source.selectOption({ label: (await source.locator('option', { hasText: 'USDT' }).first().innerText()).trim() });
  await panel.getByLabel('Amount to send').fill('10');
  await panel.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(panel.getByTestId('rail-send-problem')).toHaveText(`New recipient: money can go to them from ${ends}.`, { timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(panel.getByTestId('rail-send-row')).toHaveCount(1);
  expect(toUnits(await senderUsdt())).toBe(toUnits(before));
});

test(`${J} #3 reviews the transfer: fee lines that add up, and Confirm off with the missing fee named`, async ({ page }) => {
  test.setTimeout(240_000);
  const dialog = await reviewSend(page);
  const { recipient } = run.read();
  const received = await usdt(recipient);
  await expect(dialog).toContainText(`@${recipient.handle}`);
  const rows = dialog.getByTestId('review-terms-row');
  await expect(rows).toHaveCount(4);
  // The service's published TEST fee is zero: one fee line, a total equal to it, and the amount is all that leaves.
  await expect(rows.nth(0)).toContainText('Transfer fee');
  await expect(rows.nth(0)).toContainText('0 USDT');
  await expect(rows.nth(1)).toContainText('Fees in total');
  await expect(rows.nth(1)).toContainText('0 USDT');
  await expect(rows.nth(2)).toContainText('Taken from your account');
  await expect(rows.nth(2)).toContainText(`${AMOUNT} USDT`);
  await expect(rows.nth(3)).toContainText('Left to send today after this');
  // Nothing blocks it: the code field that confirms the send is open.
  await expect(dialog.getByTestId('step-up-confirm').getByLabel('Authenticator code')).toBeEnabled();
  await expect(dialog.getByTestId('review-terms-blocked')).toHaveCount(0);
  // Reviewing moves nothing.
  expect(await usdt(recipient)).toBe(received);

  // BTC has no published fee or limits on this stack: the review names what is missing and Confirm stays off.
  const added = await fetch(`${EDGE}/api/bank/trpc/currencies.add`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${await senderToken()}` },
    body: JSON.stringify({ assetId: 'BTC' }),
  });
  expect(added.status, 'add BTC to the account').toBe(200);
  await fundAtPartner(await senderToken(), `${J}-a-btc`, 'BTC', '0.01');
  const btc = await reviewSend(page, { asset: 'BTC', value: '0.001', signedIn: true });
  const blocked = btc.getByTestId('review-terms-blocked');
  await expect(blocked).toContainText('No fee or sending limit is published for BTC');
  await expect(blocked).toContainText('bank.personal_transfer_terms_unset');
  await expect(btc.getByTestId('step-up-confirm').getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await expect(btc.getByTestId('step-up-confirm').getByLabel('Authenticator code')).toBeDisabled();
  await expect(btc.getByTestId('review-terms-row')).toHaveCount(0);
});

test(`${J} #4 confirms with a fresh code: the money reaches the person once, and a frozen recipient is refused`, async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000);
  const dialog = await reviewSend(page, { note: NOTE });
  const { recipient } = run.read();
  const before = await usdt(recipient);
  const senderBefore = await senderUsdt();
  // What the ledger holds for each of them: a send the partner makes posts nothing to it.
  const ledgerBefore = { sender: await ledgerUsdtVia(asSender), recipient: await ledgerUsdt(recipient) };
  // The partner's own book of each of them, read on loopback from the TEST partner, never through our doors.
  const partnerHolds = (userId) => partnerMainBalance(userId, 'USDT');
  const ids = { sender: await senderId(), recipient: await userIdOf(recipient) };
  const bookBefore = { sender: await partnerHolds(ids.sender), recipient: await partnerHolds(ids.recipient) };
  const movesBefore = await partnerBookMoves(ids.sender);
  // The app's figures are the partner's own.
  expect(toUnits(before)).toBe(toUnits(bookBefore.recipient));
  expect(toUnits(senderBefore)).toBe(toUnits(bookBefore.sender));
  // A send to another person needs a fresh second factor for exactly this send, with its note.
  const stepUp = dialog.getByTestId('step-up-confirm');
  await expect(stepUp).toContainText('Confirm it’s you');
  await stepUp.getByLabel('Authenticator code').fill(await code());
  await stepUp.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog.getByTestId('step-up-confirm')).toHaveCount(0, { timeout: 30_000 });
  await expect(dialog).not.toContainText('Nothing was sent');
  // The partner reports the 40 at the recipient and 40 less at the sender, and the ledger holds what it held before.
  await expect.poll(async () => toUnits(await usdt(recipient)), { timeout: 30_000 }).toBe(toUnits(before) + toUnits(AMOUNT));
  expect(toUnits(await senderUsdt())).toBe(toUnits(senderBefore) - toUnits(AMOUNT));
  expect(await ledgerUsdtVia(asSender)).toBe(ledgerBefore.sender);
  expect(await ledgerUsdt(recipient)).toBe(ledgerBefore.recipient);
  // The partner's own book: one move of 40 from A to B's main account, keyed by the transfer, and each balance moved by
  // exactly 40, equal to what the app shows.
  const sent = (await partnerBookMoves(ids.sender)).slice(movesBefore.length);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    from: { owner: ids.sender, assetId: 'USDT' },
    to: { owner: ids.recipient, assetId: 'USDT', spaceId: null },
  });
  expect(toUnits(sent[0].amount)).toBe(toUnits(AMOUNT));
  expect(sent[0].key).toMatch(/^bank\.transfer\.p2p:.+:0$/);
  const bookAfter = { sender: await partnerHolds(ids.sender), recipient: await partnerHolds(ids.recipient) };
  expect(toUnits(bookAfter.sender)).toBe(toUnits(bookBefore.sender) - toUnits(AMOUNT));
  expect(toUnits(bookAfter.recipient)).toBe(toUnits(bookBefore.recipient) + toUnits(AMOUNT));
  expect(toUnits(await senderUsdt())).toBe(toUnits(bookAfter.sender));
  expect(toUnits(await usdt(recipient))).toBe(toUnits(bookAfter.recipient));

  // C is frozen by staff after A picked them (a frozen account is not found by handle at all): the bank refuses the
  // send before any posting, and it is never shown as sent.
  const other = await (await browser.newContext()).newPage();
  const frozen = await signUp(other, 'jb4c');
  await verify(other, frozen);
  await holdAtPartner(await tokenOf(frozen));
  const frozenId = await userIdOf(frozen);
  const refused = await reviewSend(page, { to: frozen, value: '1', signedIn: true });
  await staffFreeze(frozen);
  const confirm = refused.getByTestId('step-up-confirm');
  await confirm.getByLabel('Authenticator code').fill(await code());
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(refused).toContainText('That person cannot receive this right now. Nothing was sent.', { timeout: 30_000 });
  // Never shown as sent: the dialog keeps the refusal, the partner moved nothing more, and the ledger posted nothing.
  await expect(refused).not.toContainText('Sent');
  expect(toUnits(await senderUsdt())).toBe(toUnits(senderBefore) - toUnits(AMOUNT));
  expect(await ledgerUsdtVia(asSender)).toBe(ledgerBefore.sender);
  // The partner's own book agrees: no move after the one send, A still holds what it held after it, and C holds nothing.
  expect(await partnerBookMoves(ids.sender)).toHaveLength(movesBefore.length + 1);
  expect(await partnerHolds(ids.sender)).toBe(bookAfter.sender);
  expect(await partnerBookMoves(frozenId)).toEqual([]);
  expect(toUnits(await partnerHolds(frozenId))).toBe(0n);
});

import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { existsSync, readFileSync as readText } from 'node:fs';
import { ORIGIN, ROOT, api, mailedLines, restartWith, signOutBrowser, signUpInBrowser, stackFile } from './stack.mjs';
import { asDesk, clearOfGuestWindowEdge } from './help-centre.mjs';
import { keyHolder, makeKey, withKey } from './developer.mjs';
import { nextCode } from './identity-factors.mjs';
import { partnerMainBalance } from './partner.mjs';
import { askAuthenticatorSetup, openSecurity } from './security-room.mjs';

// J-identity-13, in the running app (docs/roadmap/journeys.json): I think my account was compromised. Tests titled
// "J-identity-13 #<n>" prove a whole step. #3 to #6 follow one TEST person in order (their case, their freeze, their
// checklist): the file runs in order on one worker, and a step whose earlier step left nothing stops at once with a
// named error. #1 and #2 stand alone, so a red there never skips #3 to #6 (the config runs files, not tests, in
// parallel; a failure starts a fresh worker, whose memory is empty, so #4 to #6 then say what #3 left).
// World: restart, stack
const J = 'J-identity-13';

/** The TEST official channel list on the stack's support service (SUPPORT_OFFICIAL_CHANNELS, labelled test: true). */
const CHANNELS = (() => {
  const raw = JSON.parse(readFileSync(new URL('../../../../tooling/profiles/test-owner-values/support.json', import.meta.url), 'utf8'));
  return JSON.parse(raw.values.SUPPORT_OFFICIAL_CHANNELS.value);
})();

const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
const query = (route, input) => `${route}?input=${encodeURIComponent(JSON.stringify(input))}`;
const codeOn = (res) =>
  res.body?.error?.data?.intafacedCode ?? res.body?.error?.data?.code ?? res.body?.code ?? res.body?.error?.code ?? null;
const STATUS = '/api/identity/trpc/accountStatus.mine';
const CASE = '/api/identity/trpc/account.compromised.mine';

function person(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

// The person #3 to #6 follow, with their authenticator, kept in this worker's memory only.
const s = {};
function need(...keys) {
  for (const key of keys) if (s[key] === undefined) throw new Error(`an earlier step left no ${key}`);
}

/** A fresh authenticator code for the person, never a step already used. */
async function code() {
  const { totp } = await totpLib();
  const next = await nextCode(totp, s.secret, s.step);
  s.step = next.step;
  return next.code;
}

/** Signs the person in on the page with their password and a fresh authenticator code. */
async function signInWithCode(page) {
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  await page.goto('/login');
  await page.fill('input[name=totp]', await code());
  await page.fill('input[name=identifier]', s.who.email);
  await page.fill('input[name=password]', s.who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  // A frozen account is signed in and first told so on the sign-in page; Continue goes on into the app.
  const frozen = page.getByRole('status', { name: 'You froze this account' });
  await expect.poll(async () => !/\/login/.test(page.url()) || (await frozen.isVisible()), { timeout: 15_000 }).toBe(true);
  if (/\/login/.test(page.url())) await frozen.getByRole('button', { name: 'Continue' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** The person's open case, as identity answers it to them. */
async function caseOf(session) {
  const read = await session.get(CASE);
  expect(read.status, JSON.stringify(read.body).slice(0, 300)).toBe(200);
  return read.body.result.data.case;
}

/**
 * Adds an authenticator app on an account that already holds a passkey: identity asks for the second step first, so the
 * person confirms it is them with the passkey, the setup then starts by itself, and the code from the app confirms it.
 */
async function addAuthenticatorAfterPasskey(page, totp) {
  await page.goto('/uc/safe');
  await askAuthenticatorSetup(page);
  const showKey = page.getByRole('button', { name: 'Show setup key' });
  const refusal = page.getByTestId('failure');
  await expect(showKey.or(refusal.getByRole('button', { name: 'Confirm it is you' }))).toBeVisible();
  if (!(await showKey.isVisible())) {
    await refusal.getByRole('button', { name: 'Confirm it is you' }).click();
    const sheet = page.getByRole('dialog', { name: /confirm it’s you/i });
    await sheet.getByRole('button', { name: 'Use a passkey' }).click();
    await expect(sheet).toBeHidden();
  }
  await showKey.click();
  const secret = await page.getByLabel('Authenticator setup key').inputValue();
  let step, first;
  do {
    step = Math.floor(Date.now() / 30_000);
    first = totp(secret);
  } while (Math.floor(Date.now() / 30_000) !== step);
  await page.getByLabel('Six-digit authenticator code').fill(first);
  await page.getByRole('button', { name: 'Confirm authenticator' }).click();
  await expect(page.getByTestId('security__authenticator')).toContainText('accepted');
  return { secret, step };
}

const checklistItem = (page, item) => page.getByTestId('compromised__checklist').locator(`li[data-item="${item}"]`);

test(`${J} #1 the official channels page says whether a domain is on the published list, and the scam guides open; with no list published the page says so and checks nothing`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  const [domain] = CHANNELS.domains;
  const [sender] = CHANNELS.senders;
  expect(domain, 'the TEST list names a domain').toBeTruthy();

  // Security opens the same part one tap away, where a signed-in person starts.
  await signUpInBrowser(page, person('jo'));
  await page.goto('/uc/safe');
  const opened = await openSecurity(page, 'channels');
  await expect(opened.getByRole('heading', { level: 2, name: 'Official channels and scam guides', exact: true })).toBeVisible();
  const room = page.getByTestId('official-channels');
  await expect(room.getByRole('heading', { level: 2, name: 'Official channels', exact: true })).toBeVisible();
  // The list is the owner's (on this stack a TEST list, labelled so).
  await expect(room.getByTestId('official-channels__list')).toContainText(domain);
  await expect(room.getByTestId('official-channels__list')).toContainText(sender);
  await expect(room.getByTestId('official-channels__test')).toBeVisible();

  const check = async (value) => {
    await room.getByLabel('Domain or sender address').fill(value);
    await room.getByRole('button', { name: 'Check' }).click();
    return room.getByTestId('official-channels__result');
  };
  // A listed domain, typed with a different case and a trailing dot: official.
  let result = await check(`${domain.toUpperCase()}.`);
  await expect(result).toHaveAttribute('data-verdict', 'official');
  await expect(result).toContainText(`${domain} is on our official list.`);
  // The listed sender address: official.
  result = await check(sender);
  await expect(result).toHaveAttribute('data-verdict', 'official');
  // A lookalike (one letter more, or the name under another domain): not on the list, never called safe or unsafe.
  const lookalike = domain.replace(/^([^.]+)/, '$1s');
  result = await check(lookalike);
  await expect(result).toHaveAttribute('data-verdict', 'not_listed');
  await expect(result).toContainText(`${lookalike} is not on our official list.`);
  result = await check(`login.${domain}.example.invalid`);
  await expect(result).toHaveAttribute('data-verdict', 'not_listed');
  await expect(result).not.toContainText(/\bsafe\b/i);

  // The scam guides: each opens its article.
  const guides = room.getByTestId('official-channels__guides');
  await expect(guides.getByRole('link')).toHaveText([
    'How scams work',
    'Spoofed text messages',
    'Unknown tokens and dust in your wallet',
    'If your email may be compromised',
  ]);
  await guides.getByRole('link', { name: 'Spoofed text messages' }).click();
  await expect(page).toHaveURL(/\/helpdetail\?id=kb-security-spoofed-sms$/);
  await expect(page.getByRole('heading', { name: 'Spoofed text messages' })).toBeVisible();
  await expect(page.getByText('We never ask for a verification code by text or phone.')).toBeVisible();

  // With no list published, the page says so, and the check box takes nothing.
  restartWith('support', 'LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS', false);
  try {
    await page.goto('/help/official-channels');
    await expect(room.getByTestId('official-channels__unpublished')).toHaveText('The owner has not published the official channel list.');
    await expect(room.getByLabel('Domain or sender address')).toBeDisabled();
    await expect(room.getByRole('button', { name: 'Check' })).toBeDisabled();
    await expect(room.getByTestId('official-channels__list')).toHaveCount(0);
    await expect(room.getByTestId('official-channels__result')).toHaveCount(0);
    // The guides do not depend on the list.
    await expect(room.getByTestId('official-channels__guides').getByRole('link')).toHaveCount(4);
  } finally {
    restartWith('support', 'LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS', true);
  }
  await page.goto('/help/official-channels');
  await expect(room.getByTestId('official-channels__list')).toContainText(domain);
});

test(`${J} #2 a phishing report signed in or out is a ticket in the phishing category; signed out it is rate limited; an oversize paste is refused with the cap`, async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const headers = `Received: from mail.example.invalid\nFrom: "Support" <help@lookalike.example.invalid>\nSubject: TEST verify your account`;

  // Signed in: Security has the report button, and it opens a request already set to a scam report.
  const page = await (await browser.newContext({ baseURL: ORIGIN })).newPage();
  const who = person('jp');
  await signUpInBrowser(page, who);
  await page.goto('/uc/safe');
  await openSecurity(page, 'channels');
  await page.getByRole('link', { name: 'Report a scam message' }).click();
  await expect(page).toHaveURL(/\/support\/new\?topic=phishing$/);
  await expect(page.getByRole('combobox', { name: 'Topic' })).toHaveValue('phishing');
  await expect(page.getByRole('note').filter({ hasText: 'Do not click links, open attachments or reply to the message.' })).toBeVisible();
  await page.getByLabel('Subject', { exact: true }).fill('TEST a mail asked for my password');
  await page.getByLabel('What happened').fill('TEST a mail that looks like yours asked me to sign in on another site.');

  // An oversize paste is refused with the cap, and nothing is sent.
  const field = page.getByLabel('Message headers (optional)');
  await field.fill('x'.repeat(10_001));
  await expect(page.getByTestId('support__headers-cap')).toHaveText(
    'Message headers can be at most 10,000 characters. This paste is 10,001. Nothing was sent.',
  );
  await expect(page.getByRole('button', { name: 'Review request' })).toBeDisabled();
  const session = await api(who);
  const tooLong = await session.post('/api/support/trpc/create', {
    category: 'phishing',
    subject: 'TEST oversize',
    body: 'TEST oversize headers',
    messageHeaders: 'x'.repeat(10_001),
  });
  expect(tooLong.status, JSON.stringify(tooLong.body).slice(0, 300)).toBe(400);
  // The refusal names its code and the cap.
  expect(JSON.stringify(tooLong.body)).toContain('support.headers_too_long');
  expect(JSON.stringify(tooLong.body)).toContain('10000');

  await field.fill(headers);
  await page.getByRole('button', { name: 'Review request' }).click();
  await page.getByRole('button', { name: 'Send request' }).click();
  // The new request opens on its own page; the ticket's history, one tap away behind its status, starts with it.
  const main = page.getByRole('main');
  await expect(page).toHaveURL(/\/support\/tickets\/[0-9a-f-]{36}$/);
  await expect(main.getByRole('heading', { name: 'TEST a mail asked for my password' })).toBeVisible();
  await main.getByTestId('support-detail-head').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: 'About this request', exact: true }).getByText('Request opened', { exact: true }),
  ).toBeVisible();
  const mine = await session.get(query('/api/support/trpc/listMine', { limit: 100 }));
  expect(mine.status).toBe(200);
  const reported = mine.body.result.data.filter((ticket) => ticket.subject === 'TEST a mail asked for my password');
  expect(reported.map((ticket) => ticket.category)).toEqual(['phishing']);
  expect(mine.body.result.data.filter((ticket) => ticket.subject === 'TEST oversize')).toEqual([]);

  // Signed out: the guest form takes the same report, and the mailed link opens one ticket in the phishing category.
  const guest = await (await browser.newContext({ baseURL: ORIGIN })).newPage();
  const email = `${person('jq').handle}@local-test.invalid`;
  const run = randomBytes(3).toString('hex');
  // The four sends below must fall in one window of the limit, or the fourth starts a fresh count (#8365).
  test.setTimeout(240_000 + 125_000);
  await clearOfGuestWindowEdge();
  async function guestSend(subject) {
    await guest.goto('/support/new?topic=phishing');
    const form = guest.getByTestId('support-guest-new');
    await form.getByLabel('Your email address').fill(email);
    await expect(form.getByRole('combobox', { name: 'Topic' })).toHaveValue('phishing');
    await form.getByLabel('Subject', { exact: true }).fill(subject);
    await form.getByLabel('What happened').fill('TEST a text message asked for my code.');
    await form.getByRole('button', { name: 'Send request' }).click();
  }
  await guestSend(`TEST ${run} guest phishing 1`);
  await expect(guest.getByTestId('support-guest-check-email')).toBeVisible();
  const guestMail = () => {
    const file = stackFile('status-mail-outbox.log');
    if (!existsSync(file)) return [];
    return readText(file, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('LOCAL-TEST '))
      .map((line) => JSON.parse(line.slice('LOCAL-TEST '.length)))
      .filter((mail) => mail.purpose === 'guest-verify' && mail.to === email);
  };
  await expect.poll(() => guestMail().length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  const link = /(http\S+\/support\/guest\/verify#token=\S+)/.exec(guestMail().at(-1).text)?.[1];
  expect(link).toBeTruthy();
  await guest.goto(link);
  await guest.getByTestId('support-guest-verify').getByRole('button', { name: 'Open my request' }).click();
  await expect(guest.getByTestId('support-guest-ticket')).toBeVisible({ timeout: 15_000 });
  // The support desk holds it as a phishing report.
  const desk = await asDesk('lead', 'query', 'listAll', { limit: 500, q: `TEST ${run} guest phishing 1` });
  expect(desk.status, desk.text.slice(0, 300)).toBe(200);
  const held = desk.json.result.data.filter((row) => row.subject === `TEST ${run} guest phishing 1`);
  expect(held.map((row) => row.category)).toEqual(['phishing']);

  // The TEST limit is 3 requests an hour per address: the next two are taken, the one after is refused by name.
  await guestSend(`TEST ${run} guest phishing 2`);
  await expect(guest.getByTestId('support-guest-check-email')).toBeVisible();
  await guestSend(`TEST ${run} guest phishing 3`);
  await expect(guest.getByTestId('support-guest-check-email')).toBeVisible();
  await guestSend(`TEST ${run} guest phishing 4`);
  await expect(guest.getByTestId('support-guest-refusal')).toHaveAttribute('data-code', 'support.guest_rate_limited');
});

test(`${J} #3 "my account is compromised" ends every session and key, freezes the account and opens one case; pressing again returns the same case`, async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { totp } = await totpLib();
  // A verified person with a live key and a second sign-in, and an authenticator (the lift and the code need one).
  const { page, who } = await keyHolder(browser, 'jc');
  s.who = who;
  s.page = page;
  const key = await makeKey(page, { name: 'compromised', preset: 'Read only' });
  const added = await addAuthenticatorAfterPasskey(page, totp);
  s.secret = added.secret;
  s.step = added.step;
  // A second sign-in, made after the authenticator (a sign-in from before it was refused on run 42350881324), and the key still live.
  const before = await api(who, { totpCode: await code() });
  expect((await withKey(key, { path: STATUS })).status).toBe(200);
  // TEST funds, so #5 can show the report moves none. Held where launch holds a person's bank money: at the TEST partner
  // bank (the launch money model; INTAFACED holds no customer money), paid in there through the person's own bank API.
  const held = await before.post('/api/bank/trpc/testPartner.set', { custody: 'off' });
  expect(held.status, JSON.stringify(held.body).slice(0, 300)).toBe(200);
  expect(held.body.result.data.custody).toBe('off');
  const funded = await before.post('/api/bank/trpc/testPartner.fund', {
    fundId: `${J}-${who.email}`.slice(0, 64),
    assetId: 'USDT',
    amount: '250',
  });
  expect(funded.status, JSON.stringify(funded.body).slice(0, 300)).toBe(200);
  s.userId = before.userId;
  expect(await partnerMainBalance(s.userId, 'USDT')).toBe('250');
  expect((await caseOf(before)) ?? null).toBeNull();

  // From Security, the person opens the guided page and confirms with their password.
  await page.goto('/uc/safe');
  await page.getByRole('link', { name: 'My account is compromised' }).click();
  await expect(page).toHaveURL(/\/uc\/safe\/compromised$/);
  const room = page.getByTestId('compromised');
  await expect(page.getByRole('heading', { level: 2, name: 'My account is compromised', exact: true })).toBeVisible();
  await expect(room.getByTestId('compromised__what')).toContainText('Every sign-in and every API key ends, this one too.');
  await expect(room.getByTestId('compromised__what')).toContainText('Your account is frozen, so no money can leave it.');
  await expect(room).not.toContainText(/recover your funds|get your money back/i);
  await room.getByLabel('Your password').fill(who.password);
  const startedAt = Date.now();
  await room.getByRole('button', { name: 'Secure my account now' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your account is secured' }).or(page.getByRole('heading', { name: 'Sign in to continue' })),
  ).toBeVisible();

  // No session and no key remain (Edge may hold a session's authority for its cache window, so it is waited out once).
  const { EDGE_AUTHORITY_CACHE_MAX_MS } = await import(path.join(ROOT, 'tooling/scripts/local-test-gates.mjs'));
  await new Promise((resolve) => setTimeout(resolve, EDGE_AUTHORITY_CACHE_MAX_MS + 100));
  expect((await before.get(STATUS)).status).toBe(401);
  const oldKey = await withKey(key, { path: STATUS });
  expect(oldKey.status).toBe(401);
  expect(codeOn(oldKey)).toBe('edge.api_key_revoked');

  // Signed in again: the account is frozen by its owner, for a compromise, and one case is open.
  const after = await api(who, { totpCode: await code() });
  s.session = after;
  const status = (await after.get(STATUS)).body.result.data;
  expect(status.state).toBe('frozen_self');
  expect(status.restrictions.map((restriction) => restriction.kind)).toEqual(['self_freeze']);
  const opened = await caseOf(after);
  expect(opened).not.toBeNull();
  expect(Date.parse(opened.openedAt)).toBeGreaterThanOrEqual(startedAt - 5_000);
  expect(opened.sessionsEnded).toBeGreaterThanOrEqual(2);
  expect(opened.keysEnded).toBe(1);
  s.caseId = opened.id;
  const keys = (await after.get(query('/api/identity/trpc/apiKeys.list', { limit: 200 }))).body.result.data;
  expect(keys.filter((record) => record.name === 'compromised').map((record) => record.revoked)).toEqual([true]);

  // Pressing again returns the same case. It ends the sign-in made since (an attacker's would end the same way), and
  // opens no second case or freeze.
  const again = await after.post('/api/identity/trpc/account.compromised.start', { password: who.password });
  expect(again.status, JSON.stringify(again.body).slice(0, 300)).toBe(200);
  expect(again.body.result.data.caseId).toBe(s.caseId);
  await new Promise((resolve) => setTimeout(resolve, EDGE_AUTHORITY_CACHE_MAX_MS + 100));
  expect((await after.get(STATUS)).status).toBe(401);
  s.session = await api(who, { totpCode: await code() });
  expect((await caseOf(s.session)).id).toBe(s.caseId);
  expect((await s.session.get(STATUS)).body.result.data.restrictions.map((restriction) => restriction.kind)).toEqual(['self_freeze']);

  // The page shows the one case, from identity.
  await signInWithCode(page);
  await page.goto('/uc/safe/compromised');
  await expect(room.getByTestId('compromised__case')).toHaveAttribute('data-case-id', s.caseId);
  await expect(room.getByRole('button', { name: 'Secure my account now' })).toHaveCount(0);
});

test(`${J} #4 the checklist ticks itself when identity sees a password change and a device review`, async () => {
  test.setTimeout(300_000);
  need('who', 'page', 'caseId', 'secret');
  const { page, who } = s;
  const room = page.getByTestId('compromised');
  await page.goto('/uc/safe/compromised');
  await expect(checklistItem(page, 'password')).toHaveAttribute('data-done', 'false');
  await expect(checklistItem(page, 'devices')).toHaveAttribute('data-done', 'false');
  // Ending every key was part of securing the account, so that item is done already.
  await expect(checklistItem(page, 'api_keys')).toHaveAttribute('data-done', 'true');
  await expect(room.getByTestId('compromised__checklist').locator('li')).toHaveCount(5);

  // Reactivating after a compromise: the ask tells the person by mail, with a link that cancels it, and the wait starts.
  const reactivateCard = async () => {
    await page.goto('/uc/safe');
    await openSecurity(page, 'freeze');
    const frozen = page
      .getByTestId('security__card')
      .filter({ has: page.getByRole('heading', { name: 'You froze this account', exact: true }) });
    await frozen.getByRole('button', { name: 'Reactivate my account', exact: true }).click();
    return frozen;
  };
  let frozen = await reactivateCard();
  await expect(frozen.getByTestId('freeze__lift-asked')).toContainText('that you asked to reactivate');
  const due = Date.now() + 21_000;
  await expect.poll(() => mailedLines(who.email, 'self-freeze-lift-asked').length, { timeout: 20_000 }).toBe(1);
  expect(mailedLines(who.email, 'self-freeze-lift-asked')[0]).toMatch(/ freeze=freeze\/confirm#token=\S+/);
  if (Date.now() < due) await page.waitForTimeout(due - Date.now());
  // After the wait the old password and the authenticator are not enough.
  frozen = await reactivateCard();
  await expect(frozen.getByTestId('freeze__lift-refusal')).toContainText('Set a new password first');

  // The person sets a new password through the mailed link; nothing is ticked by hand.
  const next = `TEST-${randomBytes(9).toString('base64url')}-4c`;
  const resets = mailedLines(who.email, 'password-reset').length;
  await page.goto('/findPwd');
  await page.getByLabel('Email address', { exact: true }).fill(who.email);
  await page.getByRole('button', { name: 'Send reset code', exact: true }).click();
  await expect.poll(() => mailedLines(who.email, 'password-reset').length, { timeout: 20_000 }).toBeGreaterThan(resets);
  const mailed = decodeURIComponent(/code=([^\s&]+)/.exec(mailedLines(who.email, 'password-reset').at(-1))[1]);
  await page.getByLabel('Code from the email', { exact: true }).fill(mailed);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('New password', { exact: true }).fill(next);
  await page.getByLabel('Repeat the new password', { exact: true }).fill(next);
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.completePasswordReset'));
  await page.getByRole('button', { name: 'Save new password', exact: true }).click();
  expect((await saved).status()).toBe(200);
  who.password = next;

  // With the new password and a fresh code the freeze lifts, and that sign-in ends with every other one.
  await signInWithCode(page);
  frozen = await reactivateCard();
  const confirm = frozen.getByTestId('step-up-confirm');
  await confirm.getByLabel('Authenticator code', { exact: true }).fill(await code());
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText(/^Your account is active again\./)).toBeVisible();
  await signInWithCode(page);
  await page.goto('/uc/safe/compromised');
  await expect(checklistItem(page, 'password')).toHaveAttribute('data-done', 'true');
  await expect(checklistItem(page, 'devices')).toHaveAttribute('data-done', 'false');

  // The device review: the person goes through their devices and says they reviewed them.
  await checklistItem(page, 'devices').getByRole('link', { name: 'Review your devices' }).click();
  await expect(page.getByTestId('devices__compromise-review')).toBeVisible();
  await page.getByRole('button', { name: 'I reviewed these devices' }).click();
  await expect(page.getByTestId('devices__compromise-review')).toContainText('Reviewed');
  await page.goto('/uc/safe/compromised');
  await expect(checklistItem(page, 'devices')).toHaveAttribute('data-done', 'true');
  await expect(checklistItem(page, 'password')).toHaveAttribute('data-done', 'true');

  // Identity holds the same: the items were done by what it saw, with when.
  s.session = await api(who, { totpCode: await code() });
  const held = await caseOf(s.session);
  expect(held.id).toBe(s.caseId);
  const done = Object.fromEntries(held.checklist.map((item) => [item.item, item.doneAt !== null]));
  expect(done).toMatchObject({ password: true, devices: true, api_keys: true });
});

test(`${J} #5 a stolen-funds report is a case note and changes no balance`, async () => {
  test.setTimeout(120_000);
  need('who', 'page', 'caseId', 'session', 'userId');
  const { page } = s;
  // The person's TEST money, as the partner bank holding it says, and their ledger balances, before the report.
  expect(await partnerMainBalance(s.userId, 'USDT')).toBe('250');
  const before = await s.session.balances();

  await page.goto('/uc/safe/compromised');
  const report = page.getByTestId('compromised__stolen-funds');
  await expect(report).toContainText('This report is a note on your case. It moves no money and does not promise any back.');
  const text = `TEST 120 USDT left my account to an address I do not know (${randomUUID()}).`;
  await report.getByLabel('What happened').fill(text);
  await report.getByRole('button', { name: 'File the report' }).click();
  await expect(report.getByRole('status')).toHaveText('Report filed on your case.');
  await expect(page.getByTestId('compromised__notes').locator('li')).toContainText([text]);

  // Identity holds it as a note on the same case; a report sent again with the same request id is not a second note.
  const held = await caseOf(s.session);
  expect(held.id).toBe(s.caseId);
  expect(held.notes.filter((note) => note.body === text).map((note) => note.kind)).toEqual(['stolen_funds']);
  const clientRequestId = `j13-${randomUUID()}`;
  const once = await s.session.post('/api/identity/trpc/account.compromised.reportStolenFunds', { body: 'TEST once', clientRequestId });
  const twice = await s.session.post('/api/identity/trpc/account.compromised.reportStolenFunds', { body: 'TEST once', clientRequestId });
  expect(once.status, JSON.stringify(once.body).slice(0, 300)).toBe(200);
  expect(twice.body.result.data.noteId).toBe(once.body.result.data.noteId);
  expect((await caseOf(s.session)).notes.filter((note) => note.body === 'TEST once')).toHaveLength(1);

  // No balance moved: not at the partner, not in the ledger.
  expect(await partnerMainBalance(s.userId, 'USDT')).toBe('250');
  expect(await s.session.balances()).toEqual(before);
});

test(`${J} #6 the anti-phishing code set afterwards rides on the next security mail`, async ({ browser }) => {
  test.setTimeout(180_000);
  need('who', 'page', 'secret');
  const { page, who } = s;
  await page.goto('/uc/safe');
  await openSecurity(page, 'phishing');
  const card = page.getByTestId('security__anti-phishing');
  const word = `Kite${randomBytes(3).toString('hex')}`;
  await card.getByRole('button', { name: 'Set a code' }).click();
  await card.getByLabel('New code (4 to 20 letters and digits)').fill(word);
  await card.getByLabel('6-digit code from your authenticator app').fill(await code());
  await card.getByRole('button', { name: 'Save with code' }).click();
  await expect(card.getByRole('status')).toHaveText('Anti-phishing code saved.');

  // The next security mail: a password reset asked for from a signed-out browser.
  const resets = mailedLines(who.email, 'password-reset').length;
  const out = await (await browser.newContext({ baseURL: ORIGIN })).newPage();
  await out.goto('/findPwd');
  await out.getByLabel('Email address', { exact: true }).fill(who.email);
  await out.getByRole('button', { name: 'Send reset code' }).click();
  await expect(out.getByLabel('Code from the email')).toBeVisible();
  await expect.poll(() => mailedLines(who.email, 'password-reset').length, { timeout: 30_000 }).toBeGreaterThan(resets);
  expect(mailedLines(who.email, 'password-reset').at(-1)).toMatch(new RegExp(` anti_phishing=${word}$`));
});

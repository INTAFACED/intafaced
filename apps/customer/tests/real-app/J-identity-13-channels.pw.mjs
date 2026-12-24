import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { ORIGIN, api, restartWith, signUpInBrowser, stackFile } from './stack.mjs';
import { asDesk, clearOfGuestWindowEdge } from './help-centre.mjs';
import { openSecurity } from './security-room.mjs';

// J-identity-13 #1 and #2 (docs/roadmap/journeys.json): is this message really from us, and reporting one that isn't. Each
// stands alone with its own TEST person, so they run beside #3 to #6, which follow one person (J-identity-13.pw.mjs).
// World: restart, stack
const J = 'J-identity-13';

/** The TEST official channel list on the stack's support service (SUPPORT_OFFICIAL_CHANNELS, labelled test: true). */
const CHANNELS = (() => {
  const raw = JSON.parse(readFileSync(new URL('../../../../tooling/profiles/test-owner-values/support.json', import.meta.url), 'utf8'));
  return JSON.parse(raw.values.SUPPORT_OFFICIAL_CHANNELS.value);
})();

const query = (route, input) => `${route}?input=${encodeURIComponent(JSON.stringify(input))}`;

function person(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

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
    return readFileSync(file, 'utf8')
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

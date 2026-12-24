// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, mailedLines, restartService, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';
const wait = { timeout: 30_000 };
const boot = (patch = {}) => restartService('identity', { LOCAL_STACK_NEXT_FRONT: 'everyone', ...patch });
test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(async () => {
  await boot();
});
test.afterAll(async () => {
  await restartService('identity');
});
async function account(browser) {
  const handle = 'nm' + randomBytes(6).toString('hex');
  const who = { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
  const page = await browser.newPage();
  try {
    await signUpInBrowser(page, who);
  } finally {
    await page.close();
  }
  return who;
}
const mails = (email) => mailedLines(email, 'password-reset');
async function request(email, headers = {}) {
  const at = performance.now();
  const result = await fetch(EDGE + '/api/identity/trpc/auth.requestPasswordReset', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ email }),
  });
  const body = await result.text();
  return { ms: performance.now() - at, status: result.status, body };
}
const median = (series) => {
  const sorted = [...series].sort((a, b) => a - b);
  return (sorted[3] + sorted[4]) / 2;
};
// Catches a different answer or a timing gap revealing which address has an account, and a code promised when mail is off.
test('J-identity-03 #1 the reset page gives the same answer for both addresses with or without mail', async ({ page, browser }) => {
  const who = await account(browser);
  const unknown = 'absent' + who.email;
  const ask = async (email, on) => {
    await page.goto('/findPwd');
    await expectFront(page, 'next');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByRole('button', { name: 'Mail me a link', exact: true }).click();
    const code = page.getByLabel('Code from the mail', { exact: true });
    if (!on) {
      const alert = page.getByRole('alert');
      await expect(alert).toContainText(/switched off/, wait);
      await expect(code).toHaveCount(0);
      return alert.innerText();
    }
    await expect(code).toBeVisible(wait);
    const message = page.getByText(/has an account, a link is on its way/);
    await expect(message).toBeVisible(wait);
    return (await message.innerText()).replace(email, 'address').replace(/good until [^.]+/, 'good until the expiry');
  };
  const other = (await ask(unknown, true)) + ' No such account.';
  expect(await ask(who.email, true)).toBe(other);
  await expect.poll(() => mails(who.email).length, wait).toBe(1);
  expect(mails(unknown)).toHaveLength(0);
  expect(mailedLines(unknown, 'reset-no-account')).toHaveLength(0);
  // Same eight pairs and 100 ms bound as J-identity-03. Complete each local delivery outside the other address's timing.
  const known = [],
    absent = [];
  for (let i = 0; i < 8; i++) {
    const a = await request(who.email);
    await expect.poll(() => mails(who.email).length, wait).toBe(i + 2);
    const b = await request('missing' + i + who.email);
    expect(a.status).toBe(200);
    expect(b.status).toBe(a.status);
    expect(b.body === a.body).toBe(true);
    known.push(a.ms);
    absent.push(b.ms);
  }
  expect(Math.abs(median(known) - median(absent))).toBeLessThan(100);
  const before = mails(who.email).length;
  await boot({ LOCAL_STACK_IDENTITY_MAIL: 'off' });
  try {
    const off = await ask(who.email, false);
    expect(await ask(unknown, false)).toBe(off);
    expect(mails(who.email)).toHaveLength(before);
    expect(mails(unknown)).toHaveLength(0);
  } finally {
    await boot();
  }
});

// Catches a reset link pointing outside the app or surviving reload, and a sign-in that follows a foreign destination.
test('J-identity-03 #7 only the mailed path opens the password form and the code leaves the address', async ({ page, browser }) => {
  const who = await account(browser);
  const preview = 'preview.example.net';
  const sent = await request(who.email, { 'x-forwarded-host': preview, forwarded: 'host=' + preview + ';proto=https' });
  expect(sent.status).toBe(200);
  await expect.poll(() => mails(who.email).length, wait).toBe(1);
  const link = 'https://preview.example.net/' + (/link=(\S+)/.exec(mails(who.email)[0])?.[1] ?? '');
  expect(link.startsWith('completePasswordReset?code=') && !link.includes('//') && !link.includes(preview)).toBe(true);
  const field = page.getByLabel('New password', { exact: true });
  await page.goto('/resetEverything?' + link.split('?')[1]);
  await expect(page.getByRole('heading', { name: 'Nothing is here', exact: true })).toBeVisible(wait);
  await expect(page.getByRole('dialog')).toContainText('There is no page at this address.');
  await expect(field).toHaveCount(0);
  await page.goto('/' + link);
  await expectFront(page, 'next');
  await expect(field).toBeVisible(wait);
  await expect(page.getByText('Choose a new password', { exact: true })).toBeVisible(wait);
  expect(page.url() === new URL('/findPwd', ORIGIN).href).toBe(true);
  const disclosed = await page.locator('body').evaluate((body, code) => body.innerText.includes(code), link.split('code=')[1]);
  expect(disclosed).toBe(false);
  await page.reload();
  await expectFront(page, 'next');
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible(wait);
  await expect(field).toHaveCount(0);
  await page.goto('/login?redirect=' + encodeURIComponent('https://' + preview + '/money'));
  await expectFront(page, 'next');
  await page.getByRole('button', { name: 'Password', exact: true }).click();
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expectSignedIn(page, who);
  expect(new URL(page.url()).origin).toBe(new URL(ORIGIN).origin);
  await expect(page).toHaveURL(/\/home(?:[?#]|$)/);
});

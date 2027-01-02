// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, nextMailedCode, signOutBrowser, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { serviceDb } from './support-request.mjs';

const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const digits = (page) => field(page, '6-digit code');
const locked = /Too many tries. Try again in (a minute|\d+ minutes)/;
const notice = (page) => page.getByRole('alert');
const wrong = (actual) => (actual === '000000' ? '111111' : '000000');
const session = async (page) => (await page.context().cookies()).some((c) => c.name === 'ifc_rt');
test.describe.configure({ mode: 'default', timeout: 240_000 });

async function create(page) {
  const handle = 'nc' + randomBytes(7).toString('hex');
  const who = { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
  await signUpInBrowser(page, who);
  return who;
}
async function elsewhere(browser) {
  const device = await browser.newContext();
  try {
    return await create(await device.newPage());
  } finally {
    await device.close();
  }
}
async function login(page, who) {
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await button(page, 'Password').click(wait);
  await field(page, 'Email, phone or handle').fill(who.handle);
  await field(page, 'Password').fill(who.password);
  await button(page, 'Sign in').click();
}
async function five(page, actual) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    await digits(page).fill(wrong(actual));
    await expect(notice(page)).toContainText(attempt === 5 ? locked : /That code didn.t match/, wait);
    if (attempt < 5) await expect(digits(page)).toBeEmpty(wait);
    expect(await session(page)).toBe(false);
  }
}

// Catches a different answer for a known handle or an old code still admitting a second browser.
test('J-identity-02 #3 a code survives leaving for mail, works once and locks after five misses', async ({ page, browser }) => {
  const who = await elsewhere(browser),
    other = await elsewhere(browser);
  const ask = async (name) => {
    await field(page, 'Email, phone or handle').fill(name);
    const reply = page.waitForResponse((r) => r.url().includes('auth.loginCodeRequest'));
    await button(page, 'Send code').click();
    await expect(digits(page)).toBeVisible(wait);
    return (await (await reply).json()).result.data.flowId;
  };
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  const words = async (name) => {
    await ask(name);
    const line = page.getByText(/has an account, we sent a code/);
    await expect(line).toContainText(name);
    return (await line.innerText()).replace(name, 'someone').replace(/\d{1,2}:\d\d/g, 'time');
  };
  const unknown = await words('absent' + who.handle);
  await button(page, 'Back to sign in').click();
  expect(await words(other.handle)).toBe(unknown);
  const lockedCode = await nextMailedCode(other.email, 0, 20_000, 'login-code');
  await five(page, lockedCode);
  await digits(page).fill(lockedCode);
  await expect(digits(page)).toBeEmpty(wait);
  await expect(notice(page)).toContainText(locked);
  expect(await session(page)).toBe(false);
  await button(page, 'Back to sign in').click();
  const flowId = await ask(who.email);
  const code = await nextMailedCode(who.email, 0, 20_000, 'login-code');
  await page.reload();
  await expectFront(page, 'next');
  await expect(page.getByText(/We sent a code to/)).toContainText(who.email, wait);
  await digits(page).fill(code);
  await expectSignedIn(page, who);
  const reused = await fetch(EDGE + '/api/identity/trpc/auth.loginWithCode', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ flowId, code }),
  });
  expect(reused.status).toBe(401);
  const text = await reused.text();
  expect(text.includes('auth.code_invalid') && !text.includes('accessToken')).toBe(true);
  expect(reused.headers.has('set-cookie')).toBe(false);
});

// Catches resetting the failed-code counter by starting over, or trusting a browser without the device cookie.
test('J-identity-02 #5 a new device has to earn trust and losing its cookie loses that trust', async ({ page, browser }) => {
  const other = await elsewhere(browser);
  const ask = async (who) => {
    await login(page, who);
    await expect(page.getByRole('heading', { name: 'Verify this browser' })).toBeVisible(wait);
    expect(await session(page)).toBe(false);
  };
  await page.context().clearCookies();
  await ask(other);
  await five(page, await nextMailedCode(other.email, 0, 20_000, 'new-device-code'));
  await expect(digits(page)).toHaveCount(0, wait);
  await login(page, other);
  await expect(notice(page)).toContainText(locked, wait);
  expect(await session(page)).toBe(false);
  const who = await elsewhere(browser);
  await ask(who);
  await digits(page).fill(await nextMailedCode(who.email, 0, 20_000, 'new-device-code'));
  await expectSignedIn(page, who);
  await page.goto('about:blank');
  await page.context().clearCookies({ name: 'ifc_rt' });
  await login(page, who);
  await expectSignedIn(page, who);
  await page.goto('about:blank');
  await page.context().clearCookies();
  await ask(who);
});

// Catches a password alone getting past a newly enrolled factor or the same six digits opening two sessions.
test('J-identity-02 #6 signing in with an authenticator spends that code', async ({ page }) => {
  const who = await create(page);
  const auth = await enrolOnAccount(page, totp);
  const prompt = field(page, 'Authenticator code');
  const again = async () => {
    await page.goto('about:blank');
    await signOutBrowser(page.context());
    await login(page, who);
    await expect(prompt).toBeVisible(wait);
    expect(await session(page)).toBe(false);
  };
  await again();
  const first = await nextCode(totp, auth.secret, auth.step);
  await prompt.fill(first.code);
  await expectSignedIn(page, who);
  await again();
  await prompt.fill(first.code);
  await expect(notice(page)).toContainText('already used', wait);
  expect(await session(page)).toBe(false);
  await prompt.fill((await nextCode(totp, auth.secret, first.step)).code);
  await expectSignedIn(page, who);
});

// Catches a lock on sign-in changes that opens before its wait is over, one of Support's offered to whoever sits at the page, and a page that says neither.
test('J-identity-04 #5 my own lock on sign-in changes opens only after its wait, and one Support set is never mine to open', async ({
  page,
}) => {
  const sql = await serviceDb('svc_identity');
  try {
    const who = await create(page);
    const { secret, step } = await enrolOnAccount(page, totp);
    const [{ id }] = await sql`SELECT id FROM users WHERE lower(email) = lower(${who.email})`;
    const kept = async () =>
      (await sql`SELECT set_by, unlock_requested_at, unlocks_at FROM account_security_locks WHERE user_id = ${id}`)[0];
    const line = page.locator('.y-row', { hasText: 'Sign-in changes are locked' });
    const account = async () => {
      await page.goto('/uc/account');
      await expectFront(page, 'next');
    };
    const refusedAt = async (width, height) => {
      await page.setViewportSize({ width, height });
      await account();
      await button(page, /^Password/).click(wait);
      // On the phone a press on a sheet that is still rising does nothing, on purpose (#19917).
      const sheet = page.locator('.sh[data-id]').filter({ has: page.getByRole('heading', { name: 'Change password', exact: true }) });
      if (width < 600) await expect(sheet).toHaveAttribute('data-still', '', wait);
      await page.getByLabel(/^Current password/).fill(who.password);
      await page.getByLabel(/^New password/).fill('TEST-' + randomBytes(12).toString('hex') + '-9a');
      const reply = page.waitForResponse((r) => r.url().includes('auth.changePassword'));
      await button(page, 'Save password').click();
      expect((await reply).status()).toBe(412);
      await expect(page.getByRole('alert')).toContainText('Sign-in changes are locked, so nothing changed.', wait);
    };
    await sql`INSERT INTO account_security_locks (user_id, set_by, set_by_user_id) VALUES (${id}, 'self', ${id})`;
    await refusedAt(1440, 900);
    await expect(line.first()).toContainText('You locked them.');
    await line.first().click();
    await button(page, 'Go on').click(wait);
    const next = await nextCode(totp, secret, step);
    await field(page, 'Authenticator code').fill(next.code);
    const asked = page.waitForResponse((r) => r.url().includes('securityLock.requestUnlock'));
    await button(page, 'Confirm').click();
    const answer = await asked;
    expect(answer.ok()).toBe(true);
    const row = await kept();
    expect(row.unlocks_at - row.unlock_requested_at).toBe(86_400_000);
    expect(new Date((await answer.json()).result.data.unlocksAt).getTime()).toBe(row.unlocks_at.getTime());
    await expect(page.getByRole('status').filter({ hasText: 'The waiting period has started. The lock ends' })).toBeVisible(wait);
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ]) {
      await refusedAt(width, height);
      await expect(line.first()).toContainText('You locked them and asked to unlock. The lock ends');
      await expect(line.getByText('Unlock', { exact: true })).toHaveCount(0);
    }
    expect((await kept()).unlocks_at.getTime()).toBe(row.unlocks_at.getTime());

    await sql`UPDATE account_security_locks SET set_by = 'support', unlock_requested_at = NULL, unlocks_at = NULL WHERE user_id = ${id}`;
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ]) {
      await refusedAt(width, height);
      await expect(line.first()).toContainText('Support locked them. Only Support can unlock them.');
      await expect(line.getByText('Unlock', { exact: true })).toHaveCount(0);
    }
    await line.first().click();
    await expect(page.getByRole('radiogroup', { name: 'Topic' })).toBeVisible(wait);
    expect(await kept()).toMatchObject({ set_by: 'support', unlocks_at: null });
  } finally {
    await sql.end();
  }
});

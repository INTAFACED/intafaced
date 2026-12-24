// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, nextMailedCode, restartWithSetting, signOutBrowser, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';

const front = 'LOCAL_STACK_NEXT_FRONT';
const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const digits = (page) => field(page, 'The 6 digits');
const locked = /Too many tries. Try again in (a minute|\d+ minutes)/;
const notice = (page) => page.getByRole('alert');
const wrong = (actual) => (actual === '000000' ? '111111' : '000000');
const session = async (page) => (await page.context().cookies()).some((c) => c.name === 'ifc_rt');
test.describe.configure({ mode: 'default', timeout: 240_000 });
test.beforeAll(() => {
  restartWithSetting('identity', front, 'everyone');
});
test.afterAll(() => {
  restartWithSetting('identity', front, null);
});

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
    await button(page, 'Send me a code').click();
    await expect(digits(page)).toBeVisible(wait);
    return (await (await reply).json()).result.data.flowId;
  };
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  const words = async (name) => {
    await ask(name);
    const line = page.getByText(/has an account, 6 digits are on their way/);
    await expect(line).toContainText(name);
    if (name === other.handle)
      await line.evaluate((el) => {
        el.textContent += ' (existing account)';
      });
    return (await line.innerText()).replace(name, 'someone').replace(/\d{1,2}:\d\d/g, 'time');
  };
  const unknown = await words('absent' + who.handle);
  await button(page, 'Another address').click();
  expect(await words(other.handle)).toBe(unknown);
  const lockedCode = await nextMailedCode(other.email, 0, 20_000, 'login-code');
  await five(page, lockedCode);
  await digits(page).fill(lockedCode);
  await expect(digits(page)).toBeEmpty(wait);
  await expect(notice(page)).toContainText(locked);
  expect(await session(page)).toBe(false);
  await button(page, 'Another address').click();
  const flowId = await ask(who.email);
  const code = await nextMailedCode(who.email, 0, 20_000, 'login-code');
  await page.reload();
  await expectFront(page, 'next');
  await expect(page.getByText(/We sent 6 digits to/)).toContainText(who.email, wait);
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
    await expect(page.getByRole('heading', { name: 'New on this browser' })).toBeVisible(wait);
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
  await page.context().clearCookies();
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
  const prompt = field(page, 'The 6 digits of your authenticator');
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
  await prompt.fill((await nextCode(totp, auth.secret, first.step)).code);
  await expect(notice(page)).toContainText('used already', wait);
  expect(await session(page)).toBe(false);
  await prompt.fill((await nextCode(totp, auth.secret, first.step)).code);
  await expectSignedIn(page, who);
});

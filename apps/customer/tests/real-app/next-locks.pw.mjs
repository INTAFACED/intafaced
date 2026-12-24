// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { mailedLines, nextMailedCode, restartWithSetting, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';

const wait = { timeout: 30_000 };
const front = 'LOCAL_STACK_NEXT_FRONT';
test.describe.configure({ mode: 'default', timeout: 240_000 });
test.beforeAll(() => {
  restartWithSetting('identity', front, 'everyone');
});
test.afterAll(() => {
  restartWithSetting('identity', front, null);
});
const person = () => {
  const handle = 'rl' + randomBytes(7).toString('hex');
  return { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
};
const field = (page, name) => page.getByLabel(name, { exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const signed = async (page) => (await page.context().cookies()).some((c) => c.name === 'ifc_rt');
const response = (page, name) => page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.' + name));
async function elsewhere(browser, who) {
  const context = await browser.newContext();
  try {
    await signUpInBrowser(await context.newPage(), who);
  } finally {
    await context.close();
  }
}
async function invalid(res, code) {
  expect(res.ok()).toBe(false);
  const { error } = await res.json();
  const data = error?.data;
  expect(data?.intafacedCode ?? data?.cause?.code ?? data?.code).toBe(code);
  return data.retryAfterSeconds;
}
async function resend(page) {
  const again = page.getByRole('button', { name: /^Send it again in [1-9]\d* s$/ });
  await expect(again).toBeVisible(wait);
  await expect(again).toBeDisabled(wait);
}

// Catches spending a new person's proof twice, or opening an account before the remaining answers are given.
test('J-identity-01 #5 the email code opens the right next step and cannot be spent twice', async ({ page, browser }) => {
  page.setDefaultTimeout(30_000);
  const ask = async (who) => {
    await page.goto('/register?redirect=/home');
    await expectFront(page, 'next');
    await field(page, 'Email').fill(who.email);
    await button(page, 'Send me a code').click();
    await expect(page.getByText(/We sent 6 digits/)).toContainText(who.email, wait);
    await resend(page);
  };
  const digits = field(page, 'The 6 digits');
  const locked = person();
  await ask(locked);
  const good = await nextMailedCode(locked.email);
  const wrong = good === '000000' ? '111111' : '000000';
  for (let i = 1; i <= 6; i++) {
    const answer = response(page, 'loginWithCode');
    await digits.fill(i === 6 ? good : wrong);
    const seconds = await invalid(await answer, i < 5 ? 'auth.code_invalid' : 'auth.too_many_attempts');
    if (i < 5) await expect(page.getByRole('alert')).toContainText(/didn.t match/);
    else {
      expect(seconds).toBeGreaterThan(0);
      const mins = Math.ceil(seconds / 60);
      await expect(page.getByRole('alert')).toContainText(mins === 1 ? 'a minute' : mins + ' minutes');
    }
    await expect(digits).toBeEmpty(wait);
    expect(await signed(page)).toBe(false);
  }
  const first = person();
  await button(page, 'Another address').click();
  await ask(first);
  await expect(digits).toBeVisible(wait);
  const spent = response(page, 'loginWithCode');
  await digits.fill(await nextMailedCode(first.email));
  const once = await spent;
  expect((await once.json()).result.data.next).toBeTruthy();
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible(wait);
  expect(await signed(page)).toBe(false);
  const replay = await page.request.fetch(once.request());
  Object.assign(replay, { ok: () => true, status: () => 200 });
  expect(replay.status()).toBe(401);
  await invalid(replay, 'auth.code_invalid');
  expect(await signed(page)).toBe(false);
  const known = person();
  await elsewhere(browser, known);
  await ask(known);
  await digits.fill(await nextMailedCode(known.email, 0, 20_000, 'login-code'));
  await expectSignedIn(page, known);
  await expect(page).toHaveURL(/\/home/);
});

// Catches a password changing after the third refused proof, or two successful changes using the same mail.
test('J-identity-03 #2 a reset locks after three misses and a completed link cannot change the password again', async ({
  page,
  browser,
}) => {
  page.setDefaultTimeout(30_000);
  const input = field(page, 'Code from the mail');
  const fresh = person().password;
  async function ask(who) {
    await elsewhere(browser, who);
    await page.goto('/findPwd');
    await expectFront(page, 'next');
    await field(page, 'Email').fill(who.email);
    await button(page, 'Mail me a link').click();
    await expect(input).toBeVisible(wait);
    await resend(page);
    const code = () => /code=([^\s&]+)/.exec(mailedLines(who.email, 'password-reset').at(-1) ?? '')?.[1];
    await expect.poll(() => Boolean(code()), wait).toBe(true);
    return decodeURIComponent(code());
  }
  async function attempt(value) {
    const reply = response(page, 'completePasswordReset');
    await input.fill(value);
    await field(page, 'New password').fill(fresh);
    await button(page, 'Save and sign in').click();
    return reply;
  }
  const right = await ask(person());
  try {
    for (let i = 1; i <= 4; i++) {
      const reply = await attempt(i === 4 ? right : 'wrong-' + i + '-' + right);
      await invalid(reply, i < 3 ? 'auth.reset_proof_invalid' : 'auth.too_many_attempts');
      await expect(page.getByRole('alert')).toContainText(i < 3 ? /doesn.t count/ : /Too many tries/, wait);
      expect(await signed(page)).toBe(false);
    }
  } finally {
    if (await input.isVisible()) await input.clear();
  }
  const other = person();
  const good = await ask(other);
  try {
    const done = await attempt(good);
    expect(done.ok()).toBe(true);
    await expectSignedIn(page, other);
    const replay = await page.request.fetch(done.request());
    Object.assign(replay, { ok: () => true, status: () => 200 });
    await invalid(replay, 'auth.reset_proof_invalid');
  } finally {
    if (await input.isVisible()) await input.clear();
  }
});

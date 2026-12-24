// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { mailedLines, restartWithSetting, signOutBrowser, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn, goToSignIn } from './next-front.mjs';

const front = 'LOCAL_STACK_NEXT_FRONT';
const wait = { timeout: 30_000 };
const pass = () => 'TEST-' + randomBytes(12).toString('hex') + '-9a';
const person = () => {
  const handle = 'nd' + randomBytes(7).toString('hex');
  return { handle, email: handle + '@local-test.invalid', password: pass() };
};
const button = (page, name) => page.getByRole('button', { name, exact: true });
const visit = async (page, path) => {
  await page.goto(path);
  await expectFront(page, 'next');
};
const password = async (page, name, value) => {
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(value);
  await button(page, 'Sign in').click();
};
const denied = async (page) => {
  const reason = page.getByRole('alert').filter({ hasText: /didn.t match/ });
  await expect(reason).toBeVisible(wait);
  await expect(page).toHaveURL(/\/login/);
  return reason.innerText();
};
test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(() => {
  restartWithSetting('identity', front, 'everyone');
});
test.afterAll(() => {
  restartWithSetting('identity', front, null);
});

// Catches a different reply for a real handle, including a message that gives the name away before the email arrives.
test('J-identity-03 #5 the same address gets the same answer before and after it belongs to someone', async ({ page, browser }) => {
  const who = person();
  const ask = async (known = false) => {
    await visit(page, '/login');
    await button(page, 'Can’t get in?').click(wait);
    await page.getByRole('button', { name: /^My handle/ }).click(wait);
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await button(page, 'Mail me my handle').click();
    const line = page.getByRole('status').filter({ hasText: 'its handle is on its way' });
    await expect(line).toBeVisible(wait);
    if (known)
      await line.evaluate((el) => {
        el.textContent += ' (account found)';
      });
    return line.innerText();
  };
  const unknown = await ask();
  expect(mailedLines(who.email, 'handle-recovery')).toHaveLength(0);
  const device = await browser.newContext();
  try {
    await signUpInBrowser(await device.newPage(), who);
  } finally {
    await device.close();
  }
  expect(await ask(true)).toBe(unknown);
  await expect.poll(() => mailedLines(who.email, 'handle-recovery').some((line) => line.includes('handle=' + who.handle)), wait).toBe(true);
  expect(mailedLines(who.email, 'handle-recovery')).toHaveLength(1);
});

// Catches a reset that changes the password but leaves another device signed in or admits the old password.
test('J-identity-03 #4 a new password gets back in and every device with the old session loses access', async ({ page, browser }) => {
  const who = person(),
    fresh = pass();
  const device = await browser.newContext();
  try {
    const other = await device.newPage();
    await signUpInBrowser(other, who);
    await expectFront(other, 'next');
    await expectSignedIn(other, who);
    await visit(page, '/findPwd');
    await page.getByLabel('Email', { exact: true }).fill(who.email);
    await button(page, 'Mail me a link').click();
    const code = page.getByLabel('Code from the mail', { exact: true });
    await expect(code).toBeVisible(wait);
    const proof = () => /code=([^\s&]+)/.exec(mailedLines(who.email, 'password-reset').at(-1) ?? '')?.[1];
    await expect.poll(() => Boolean(proof()), wait).toBe(true);
    const save = async (value) => {
      await page.getByLabel('New password', { exact: true }).fill(value);
      await button(page, 'Save and sign in').click();
    };
    try {
      await code.fill(decodeURIComponent(proof()));
      await save('short');
      await expect(page.getByRole('alert')).toContainText('12 letters');
      await save('TEST-breached-password-0001');
      await expect(page.getByRole('alert')).toContainText('stolen', wait);
      await save(fresh);
      await expectSignedIn(page, who);
    } finally {
      if (await code.isVisible()) await code.clear();
    }
    await visit(other, '/uc/account');
    await expect(other).toHaveURL(/\/login\?redirect=/, wait);
    await expect(button(other, 'Password')).toBeVisible(wait);
    await page.goto('about:blank');
    await signOutBrowser(page.context());
    await visit(page, '/login?redirect=/home');
    await button(page, 'Password').click(wait);
    await password(page, who.email, fresh);
    await denied(page);
    await password(page, who.email, fresh);
    await expectSignedIn(page, who);
  } finally {
    await device.close();
  }
});

// Catches a private address losing its query on sign-in, a session disappearing on reload, or an account lookup disclosing membership.
test('J-identity-02 #8 signing in returns to the precise desk and reloading keeps the same account', async ({ page }) => {
  const who = person();
  await signUpInBrowser(page, who);
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  const desk = '/trade/futures?symbol=ETH-PERP';
  await visit(page, desk);
  await expect(page).toHaveURL(new RegExp('/trade/futures\\?symbol=ETH-PERP$'), wait);
  await goToSignIn(page);
  await button(page, 'Password').click(wait);
  await password(page, 'unused-' + who.email, who.password);
  const unknown = await denied(page);
  await password(page, who.email, pass());
  expect(await denied(page)).toBe(unknown);
  await password(page, who.handle, who.password);
  await expect(page).toHaveURL(/\/trade\/futures\?symbol=ETH-PERP$/, wait);
  await expectSignedIn(page, who);
  await page.evaluate(() => history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP'));
  await page.reload();
  await expectFront(page, 'next');
  await expect(page).toHaveURL(/\/trade\/futures\?symbol=ETH-PERP$/, wait);
  await expectSignedIn(page, who);
});

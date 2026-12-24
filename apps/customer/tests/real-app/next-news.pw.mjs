// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { mailedLines, nextMailedCode, restartWithSetting, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';

const wait = { timeout: 30_000 };
const value = () => 'TEST-' + randomBytes(12).toString('hex') + '-9a';
const front = 'LOCAL_STACK_NEXT_FRONT';
test.beforeAll(() => {
  restartWithSetting('identity', front, 'everyone');
});
test.afterAll(() => {
  restartWithSetting('identity', front, null);
});
// Catches either alert being lost when text messages are unavailable, sent twice, or missing from What happened.
test('J-identity-06 #7 one notice in the account and one mail for each new device and password change', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const handle = 'na' + randomBytes(6).toString('hex');
  const who = { handle, email: handle + '@local-test.invalid', password: value() };
  const lines = (kind) => mailedLines(who.email, kind);
  const devices = () => lines('factor-changed').filter((s) => s.includes(' change=new_device')).length;
  const changes = () =>
    lines('password-changed').length + lines('factor-changed').filter((s) => s.includes(' change=password_changed')).length;
  const account = async () => {
    await page.goto('/uc/account');
    const inbox = page.getByRole('button', { name: 'What happened', exact: true });
    const heading = page.getByRole('heading', { name: 'What happened', exact: true });
    await expect(inbox.or(heading)).toBeVisible(wait);
    if (await inbox.isVisible()) await inbox.click();
    await expectFront(page, 'next');
    await expect(page.getByRole('heading', { name: 'What happened', exact: true })).toBeVisible(wait);
  };
  await signUpInBrowser(page, who);
  expect(devices()).toBe(0);
  const device = await browser.newContext();
  await device.clearCookies();
  const fresh = await device.newPage();
  try {
    await fresh.goto('/login?redirect=/home');
    await expectFront(fresh, 'next');
    await fresh.getByRole('button', { name: 'Password', exact: true }).click(wait);
    await fresh.getByLabel('Email, phone or handle', { exact: true }).fill(who.handle);
    await fresh.getByLabel('Password', { exact: true }).fill(who.password);
    await fresh.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(fresh.getByRole('heading', { name: 'New on this browser' })).toBeVisible(wait);
    const field = fresh.getByLabel('The 6 digits', { exact: true });
    await field.fill(await nextMailedCode(who.email, 0, 20_000, 'new-device-code'));
    await expectSignedIn(fresh, who);
  } finally {
    await device.close();
  }
  await expect.poll(devices, wait).toBe(1);
  await account();
  await page.getByRole('button', { name: /Password.*Change/i }).click(wait);
  await page.getByLabel(/^The one you have/).fill(who.password);
  await page.getByLabel(/^The new one/).fill(value());
  await page.getByRole('button', { name: 'Change it', exact: true }).click();
  await expect.poll(() => lines('password-changed').length, wait).toBe(1);
  expect(lines('password-changed').some((s) => s.includes('anti_phishing='))).toBe(false);
  await page.getByRole('button', { name: 'What happened', exact: true }).click(wait);
  const once = async () => {
    for (const [what, words] of [
      ['New device sign-in', 'A new device was approved and signed in to your account. If that wasn’t you, press “Somebody got in”.'],
      ['Password changed', 'The password of your account was changed. If that wasn’t you, press “Somebody got in”.'],
    ]) {
      const title = page.getByRole('region', { name: 'What happened', exact: true }).getByText(what, { exact: true });
      await expect(title).toHaveCount(1, { timeout: 2500 });
      await expect(title).toBeVisible();
      await expect(title.locator('..')).toContainText(words);
    }
    expect(devices()).toBe(1);
    expect(changes()).toBe(1);
  };
  await expect(async () => {
    await account();
    await once();
  }).toPass({ timeout: 45_000 });
  await page.getByRole('button', { name: /What we tell you/ }).click(wait);
  await expect(page.getByText(/Nothing comes [^.]*by text message|we can’t send mail, text messages/)).toBeVisible(wait);
  // Read the inbox again after the visible notices are marked read, then reopen it from the server.
  await page.reload();
  await account();
  await once();
  for (const what of ['Password changed', 'New device sign-in']) {
    const row = page.getByRole('region', { name: 'What happened', exact: true }).getByText(what, { exact: true }).locator('../..');
    await row.scrollIntoViewIfNeeded();
  }
  // The dot records what was new when this inbox opened. The unread count updates while reading.
  await expect(page.getByRole('button', { name: /^Mark all \d+ read$/ })).toHaveCount(0, wait);
  await account();
  await once();
  await expect(page.getByRole('region', { name: 'What happened', exact: true }).getByRole('img', { name: 'New', exact: true })).toHaveCount(
    0,
    wait,
  );
});

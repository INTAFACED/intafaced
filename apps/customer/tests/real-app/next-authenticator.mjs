import { expect } from './journey.mjs';
import { expectFront } from './next-front.mjs';
import { scanQr } from './qr-read.mjs';

// A phone opening the app, a person typing the setup key and a camera scanning the square must enrol the same factor.
export async function enrolOnAccount(page, totp, phone = false) {
  const wait = { timeout: 30_000 };
  await page.goto('/uc/account');
  await expectFront(page, 'next');
  await page.getByRole('button', { name: /^Add an authenticator\b/ }).click(wait);
  const qr = page.getByRole('img', { name: 'A square code to scan with your authenticator' });
  await expect(qr).toBeVisible(wait);
  const scanned = await scanQr(qr);
  // Keep setup material out of assertion messages, including on a mismatch.
  expect(scanned?.startsWith('otpauth://totp/'), 'An authenticator can scan the displayed square').toBe(true);
  const secret = new URL(scanned).searchParams.get('secret');
  expect(Boolean(secret)).toBe(true);
  const typed = qr.locator('..').locator('code');
  await expect(typed).toBeVisible();
  await typed.evaluate((el) => {
    el.textContent = 'TEST MISMATCH';
  });
  try {
    await expect
      .poll(async () => (await typed.innerText()).replace(/\s/g, '') === secret, {
        message: 'The printed setup key agrees with the square',
      })
      .toBe(true);
  } finally {
    // Do not retain the one-time setup screen in the failure picture.
    await page.goto('about:blank');
  }
  if (phone)
    await expect
      .poll(async () => (await page.getByRole('link', { name: 'Open the app' }).getAttribute('href')) === scanned, {
        message: 'The phone opens the same account',
      })
      .toBe(true);
  let step, code;
  do {
    step = Math.floor(Date.now() / 30_000);
    code = totp(secret);
  } while (Math.floor(Date.now() / 30_000) !== step);
  await page.getByLabel('The 6 digits it shows now', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Turn it on', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Your authenticator is on.' })).toBeVisible(wait);
  await expect(qr).toHaveCount(0);
  return { secret, step };
}

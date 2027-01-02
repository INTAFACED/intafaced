// World: book, restart
import { test, expect, devices } from './journey.mjs';
import { signOutBrowser } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';
import { button, coin, allow, heard, inFull, openReview } from './next-phone.mjs';
import { namedAccount, openAtHome } from './next-phone-wallet.mjs';
import { expectFront, signInThere } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { coinsOnRecord } from './next-coins.mjs';

const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-spot');

// Catches a phone sale reducing a future or selling the whole coin balance instead of the quantity in the sheet.
test('on the phone a coin stays in trading and only the part reviewed is sold', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: (await venueInfo()).chainId });
  const { listed } = run.read();
  const enter = await heard(page);
  // PLANTED, never merged: the form never hears of the amount, and the field is empty again.
  await page.addInitScript(() =>
    addEventListener(
      'input',
      (e) => {
        if (!e.target.closest?.('.f-amount')) return;
        e.stopImmediatePropagation();
        e.target.value = '';
      },
      true,
    ),
  );
  // The first visit, in a browser that was never here. Keep what it remembers and expire just the session.
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await signOutBrowser(page.context());
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, listed);
  await expect(namedAccount(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await openAtHome(page);
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      await coin(page);
      const side = buy ? 'Buy' : 'Sell';
      await button(page.getByRole('dialog', { name: 'Bitcoin', exact: true }), side).tap();
      const form = page.getByRole('dialog', { name: side + ' Bitcoin', exact: true });
      const amount = form.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ });
      await enter([[amount, typed]]);
      const asked = new Set();
      const review = button(form, 'Review');
      await openReview(form, review, asked, browserWallet);
      const sheet = page.getByRole('dialog', { name: buy ? 'Buy BTC' : 'Sell part of your BTC', exact: true });
      const hold = button(sheet, buy ? /^Hold to buy BTC$/i : /^Hold to sell part of your BTC$/i);
      await allow(sheet, hold, asked, browserWallet);
      return { hold, size: sheet.getByText('Size', { exact: true }).locator('..').locator('b') };
    },
    async () => {
      await page.goto('/home');
      return (owned, shown) => owned.getByText(shown + ' BTC', { exact: true });
    },
    6,
    // The first order opens its receipt by itself. The next one says it in a row.
    (title, wait) => inFull(page, title, wait),
  );
});

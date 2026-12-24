// World: book, restart
import { test, expect } from './journey.mjs';
import { coinsOnRecord } from './next-coins.mjs';

import { CHOOSE, chooseWallet, expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('spot');

// Catches: selling more coins than the review named, or buying a future instead of the coin. The old spot desk uses a different ticket.
test('buy a coin and sell part of it from Markets, matching each review and both balances to the fills', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);

  const granted = new Set();
  const button = (name) => page.getByRole('button', { name, exact: true });
  await coinsOnRecord(
    page,
    owner,
    async (buy, typed) => {
      if (buy) await page.goto('/trade');
      else await page.getByRole('tab', { name: 'Markets', exact: true }).click();
      await expectFront(page, 'next');
      await page
        .getByRole('listbox', { name: 'Markets' })
        .getByRole('option', { name: /\bBTC\b/ })
        .click({ timeout: 30_000 });
      await page
        .getByRole('navigation', { name: 'What you can do' })
        .getByRole('button', { name: buy ? 'Buy' : 'Sell', exact: true })
        .click({ timeout: 30_000 });

      await page.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ }).fill(typed);
      const confirm = page.getByRole('button', { name: /^Review\b/, disabled: false });
      const choices = ['Open your wallet', CHOOSE, 'Allow trading', 'Agree to the fee', 'Allow stops'];
      for (let step = 0; step <= choices.length; step++) {
        const next = async () => {
          if (await confirm.isVisible()) return confirm;
          for (const name of choices) {
            const grant = page.getByRole('button', { name: new RegExp('^' + name + '(?: ↵)?$'), disabled: false });
            if (!granted.has(name) && (await grant.isVisible())) return { grant, name };
          }
          return null;
        };
        let choice;
        await expect
          .poll(
            async () => {
              choice = await next();
              return Boolean(choice);
            },
            { timeout: 30_000, message: 'Review becomes available without another permission already granted' },
          )
          .toBe(true);
        if (choice === confirm) {
          await confirm.click();
          break;
        }
        await choice.grant.click();
        if (choice.name === CHOOSE) await chooseWallet(page);
        granted.add(choice.name);
      }
      const hold = button(buy ? /^Hold to buy .*BTC/i : /^Hold to sell .*BTC/i);

      return { hold, size: page.getByText('Size', { exact: true }).locator('..').locator('b') };
    },
    async () => {
      await page.getByRole('tab', { name: 'Home', exact: true }).click();
      return (owned, shown) =>
        owned
          .getByText(/^(Bitcoin|BTC)$/)
          .locator('..')
          .getByText(shown, { exact: true });
    },
    '0.00001',
  );
});

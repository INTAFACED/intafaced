import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Catches: account rows grown until the range keys fall under the panel's edge on the default desk; the keys still exist and take a press.
test('desk at 1440x900: the account panel shows its range keys whole on the default desk', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const ranges = page.locator('[data-type="account"] .account-timeframes button');
  await expect(ranges.first()).toBeVisible();
  const under = await ranges.evaluateAll((keys) => {
    const end = keys[0].closest('.pd-panel').getBoundingClientRect().bottom;
    return keys.map((key) => Math.round(end - key.getBoundingClientRect().bottom));
  });
  expect(Math.min(...under), `room under each key: ${under}`).toBeGreaterThanOrEqual(4);
});

// Catches: Buy and Sell on spot wearing one colour because both are the kit's primary key, with or without a size typed; the words differ, so no text check sees it.
test('spot at 1440x900: the Sell key wears the loss colour and the Buy key the gain colour', async ({ page }) => {
  await openDesk(page, 1440, 900, async () => {}, '/trade/spot/PURR-USDC');
  const edge = async (side) => {
    const ticket = page.locator('[data-type="order-entry"]');
    await ticket
      .getByRole('group', { name: 'Buy or sell' })
      .getByRole('button', { name: side === 'buy' ? 'Buy' : 'Sell', exact: true })
      .click();
    const key = ticket.locator(`form[data-side="${side}"] [data-lit-order-side="${side}"]`);
    await expect(key).toBeVisible();
    return key.evaluate((el) => {
      const probe = document.createElement('i');
      el.closest('.pd-panel').append(probe);
      const mix = (role) => {
        const share = el.getAttribute('aria-disabled') === 'true' ? 22 : 45;
        probe.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, var(${role}) ${share}%, transparent)`;
        return getComputedStyle(probe).boxShadow;
      };
      const seen = { edge: getComputedStyle(el).boxShadow, gain: mix('--lit-up-text'), loss: mix('--lit-down-text') };
      probe.remove();
      return seen;
    });
  };
  const [buy, sell] = [await edge('buy'), await edge('sell')];
  expect(buy.edge).toBe(buy.gain);
  expect(sell.edge).toBe(sell.loss);
  expect(sell.edge).not.toBe(buy.edge);
});

import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// Catches: account rows grown until the range keys fall under the panel's edge on the default desk; the keys still exist and take a press.
test('desk at 1440x900: the account panel shows its range keys whole on the default desk', async ({ page }) => {
  await openDesk(page, 1440, 900);
  const ranges = page.locator('[data-type="account"] [data-lit-segmented="ranges"] button');
  await expect(ranges.first()).toBeVisible();
  const under = await ranges.evaluateAll((keys) => {
    const end = keys[0].closest('.pd-panel').getBoundingClientRect().bottom;
    return keys.map((key) => Math.round(end - key.getBoundingClientRect().bottom));
  });
  expect(Math.min(...under), `room under each key: ${under}`).toBeGreaterThanOrEqual(4);
});

// Catches: a key with nothing to review looking as ready as one that has, and Buy and Sell on spot wearing one colour because both are the kit's primary key; the words differ, so no text check sees it.
test('spot at 1440x900: with no amount the key is neutral; with one, Sell wears the loss colour and Buy the gain colour', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {}, '/trade/spot/PURR-USDC');
  const edge = async (side) => {
    const ticket = page.locator('[data-type="order-entry"]');
    await ticket
      .getByRole('group', { name: 'Buy or sell' })
      .getByRole('button', { name: side === 'buy' ? 'Buy' : 'Sell', exact: true })
      .click();
    const key = ticket.locator(`form[data-side="${side}"] [data-lit-order-side="${side}"]`);
    await expect(key).toBeVisible();
    const amount = ticket.locator(`form[data-side="${side}"]`).getByTestId('perps-ticket-size');
    await amount.fill('');
    await expect(key).toHaveAttribute('data-blocked', '');
    const waits = await key.evaluate((el) => getComputedStyle(el).color);
    await amount.fill('5');
    await expect(key).not.toHaveAttribute('data-blocked');
    expect(await key.evaluate((el) => getComputedStyle(el).color)).not.toBe(waits);
    return key.evaluate((el) => {
      const probe = document.createElement('i');
      el.closest('.pd-panel').append(probe);
      const mix = (role) => {
        probe.style.boxShadow = `inset 0 0 0 1px color-mix(in srgb, var(${role}) 52%, transparent)`;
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

import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeDeskAlerts, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const refusals = (form) => form.locator('[role="alert"]:visible');
const fromOld = (value, old) => value !== '' && Math.abs(Number(value) / Number(old) - 1) < 0.5;

async function pickMarket(page, opener, symbol) {
  await opener.click();
  const picker = page.getByRole('dialog', { name: 'Search markets' });
  await picker.locator(':focus').fill(symbol);
  await picker.getByRole('button', { name: `Choose ${symbol}`, exact: true }).focus();
  await page.keyboard.press('Enter');
}

// Each refused field is put right by typing; the refusal must go before the form is sent again.
async function refusalsGoWhenCorrected(form, send, fields) {
  const stuck = [];
  for (const [name, bad, good] of fields) {
    const box = form.getByRole('textbox', { name, exact: true });
    await box.fill(bad);
    await send.click();
    await expect(refusals(form), `"${name}" at ${bad} is refused`).not.toHaveCount(0);
    await box.fill(good);
    await box.blur();
    const left = await refusals(form).allInnerTexts();
    if (left.length) stuck.push(`"${name}" corrected to ${good} still shows: ${left.join(' / ')}`);
  }
  return stuck;
}

// Catches: a ticket or alert field whose refusal stays after the person corrects it, and a ticket price typed for one market,
// or an untouched alert target seeded from it, left in place once the market changes. Each desk form keeps its own refusal and seed state, so
// a new field or path repeats the mistake, and types can't see stale state.
test('desk at 1440x900: a corrected ticket or alert field drops its refusal, and a market change leaves no price from the old market', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeDeskAlerts(page);
  });
  const ticket = page.getByTestId('perps-ticket');
  const price = await ticket.getByRole('textbox', { name: 'Price', exact: true }).inputValue();
  await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.01');
  const stuck = await refusalsGoWhenCorrected(ticket, ticket.getByRole('button', { name: 'Review long' }), [
    ['Size (BTC)', '0', '0.01'],
    ['Price', '0', price],
    ['Take profit (optional)', '1', ''],
    ['Stop loss (optional)', String(Number(price) * 2), ''],
  ]);

  await page.getByTestId('perps-chart').getByRole('button', { name: 'Set an alert at the last price' }).click();
  const alert = page.getByRole('dialog', { name: 'Add price alert' });
  const target = await alert.getByRole('textbox', { name: 'Target price' }).inputValue();
  stuck.push(...(await refusalsGoWhenCorrected(alert, alert.getByRole('button', { name: 'Save alert' }), [['Target price', '0', target]])));
  await alert.getByRole('button', { name: 'Cancel' }).click();
  await page.getByTestId('perps-chart').getByRole('button', { name: 'Set an alert at the last price' }).click();
  await pickMarket(page, alert.getByRole('button', { name: /^Market: BTC-PERP/ }), 'ETH-PERP');
  await expect(alert.getByRole('button', { name: /^Market: ETH-PERP/ })).toBeVisible();
  const ethTarget = await alert.getByRole('textbox', { name: 'Target price' }).inputValue();
  await alert.getByRole('button', { name: 'Cancel' }).click();

  await ticket.getByRole('textbox', { name: 'Take profit (optional)' }).fill(String(Number(price) * 1.2));
  await ticket.getByRole('textbox', { name: 'Stop loss (optional)' }).fill(String(Number(price) * 0.8));
  const chart = page.getByTestId('perps-chart').locator('input.chart-symbol');
  await chart.click();
  await chart.fill('ETH-PERP');
  await page
    .getByTestId('perps-chart')
    .getByTestId('perps-chart-search')
    .getByRole('option', { name: /^ETH-PERP\b/ })
    .click();
  await expect(ticket.getByRole('textbox', { name: 'Size (ETH)', exact: true })).toBeVisible();
  const ethPrice = Number(await ticket.getByRole('textbox', { name: 'Price', exact: true }).inputValue());
  expect(fromOld(ethTarget, target), `an untouched alert target on ETH-PERP (${ethTarget}) is not BTC's (${target})`).toBe(false);
  for (const name of ['Take profit (optional)', 'Stop loss (optional)']) {
    const left = await ticket.getByRole('textbox', { name }).inputValue();
    if (fromOld(left, price)) stuck.push(`"${name}" keeps ${left}, typed for BTC-PERP, on ETH-PERP`);
  }
  expect(Number(price) / ethPrice, 'BTC and ETH prices are far apart, so a stale price shows').toBeGreaterThan(5);
  expect(stuck).toEqual([]);
});

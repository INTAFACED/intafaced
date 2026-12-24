// World: book, restart
import { test, expect } from './journey.mjs';
import { FRONT, wallet } from './next-venue.mjs';
import { signUp, verify } from './desk.mjs';
import { fundAtPartner, holdAtPartner, partnerBookMoves, partnerMainBalance } from './partner.mjs';
import { venueForThisFile, venueRecord, testVenue } from './venue.mjs';
import { api, restartService, restartWithSetting, toUnits, fromUnits } from './stack.mjs';
import { openToTrade, expectFront, openWallet, walletPress, numbersIn } from './next-front.mjs';
const wait = { timeout: 30000 };
venueForThisFile(test);
test.afterAll(() => {
  restartWithSetting('identity', FRONT, null);
});
const cash = (n) => {
  const c = (n + toUnits('0.005')) / toUnits('0.01');
  return '$' + (c / 100n).toLocaleString('en-US') + '.' + String(c % 100n).padStart(2, '0');
};
// Catches displaying gross coin quantity after a fee in BTC or taking any part of a trade from Spending.
test('J-derivatives-25 #4 buy 0.01 BTC in trading while Spending keeps every cent', async ({ page }) => {
  test.setTimeout(260000);
  page.setDefaultTimeout(30000);
  const who = await signUp(page, 'coinsp');
  await verify(page, who);
  const session = await api(who);
  const user = session.userId;
  await holdAtPartner(who);
  await fundAtPartner(who, 'in-' + who.handle, 'USDC', '400');
  const moves = await partnerBookMoves(user);
  const balance = async () => toUnits(await partnerMainBalance(user, 'USDC'));
  const spending = await balance();
  expect(spending).toBe(toUnits('400'));
  const ledger = await session.balances();
  const tradingSetup = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };
  expect((await testVenue('/test/switches', tradingSetup)).body).toMatchObject(tradingSetup);
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  restartWithSetting('identity', FRONT, user);
  expect((await testVenue('/test/market-triggers', { symbol: 'BTC-PERP', sources: ['mark'] })).status).toBe(200);
  const { owner, privateKey } = await wallet('BTC-PERP');
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  const balances = async () => Object.fromEntries((await read('/balances')).map((b) => [b.asset, toUnits(b.free)]));
  const before = await balances();
  expect(before.BTC ?? 0n).toBe(0n);
  await openToTrade(page, who, privateKey);
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  await button(page, 'Home').click();
  await page.getByRole('tab', { name: 'Markets', exact: true }).click();
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: /\bBTC\b/ })
    .click();
  await button(page.getByRole('navigation', { name: 'What you can do' }), 'Buy').click();
  await page.getByRole('tablist', { name: 'Counted in' }).getByRole('tab', { name: 'BTC' }).click();
  await page.getByRole('textbox', { name: /^You get/ }).fill('0.01');
  const reviewed = button(page, /^Review\b/);
  await expect(reviewed).toBeEnabled(wait);
  await reviewed.focus();
  await page.keyboard.press('Enter');
  const hold = button(page, /^Hold to buy .*BTC/i);
  await expect(hold).toBeEnabled(wait);
  const size = page.getByText('Size', { exact: true }).locator('..').locator('b');
  await expect.poll(async () => toUnits(numbersIn(await size.innerText())[0]), wait).toBe(toUnits('0.01'));
  await hold.click({ delay: 1200 });
  await expect(page.getByRole('heading', { name: 'Bought', exact: true })).toBeVisible(wait);
  const fills = await read('/fills', { since: new Date(0).toISOString() });
  let gross = 0n,
    fee = 0n,
    cost = 0n;
  for (const f of fills) {
    expect(f).toMatchObject({ symbol: 'BTC-USDC', side: 'buy', feeAsset: 'BTC' });
    gross += toUnits(f.amount);
    fee += toUnits(f.venueFee) + toUnits(f.builderFee);
    cost += (toUnits(f.amount) * toUnits(f.price)) / toUnits('1');
  }
  expect(gross).toBe(toUnits('0.01'));
  expect(fee).toBeGreaterThan(0n);
  const now = await balances();
  now.BTC = gross;
  expect(now.BTC).toBe(gross - fee);
  expect(now.USDC).toBe(before.USDC - cost);
  const shown = fromUnits((now.BTC / toUnits('0.00001')) * toUnits('0.00001'));
  await page.goto('/money');
  await expectFront(page, 'next');
  const ask = walletPress(page);
  const money = page.getByRole('region', { name: 'All your money', exact: true });
  const trading = page.getByRole('region', { name: 'Trading', exact: true });
  const coin = trading.getByRole('button', { name: /Bitcoin|\bBTC\b/ });
  await expect(ask.or(coin).first()).toBeVisible(wait);
  if (await ask.isVisible()) await openWallet(page);
  await expect(coin).toContainText(shown, wait);
  const account = await read('/account-summary');
  await expect(button(money, /^Dollars in trading/)).toContainText(cash(toUnits(account.withdrawable)), wait);
  await expect(button(money, /^Spending/)).toContainText(cash(spending), wait);
  await expect(page.getByRole('region', { name: 'Spending', exact: true }).getByRole('button', { name: /Bitcoin|\bBTC\b/ })).toHaveCount(0);
  expect(await balance()).toBe(spending);
  expect(await partnerBookMoves(user)).toEqual(moves);
  expect(await session.balances()).toEqual(ledger);
  expect(await balances()).toEqual(now);
});

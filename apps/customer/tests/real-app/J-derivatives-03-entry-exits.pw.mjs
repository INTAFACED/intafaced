// World: book, gates, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { connectWhenAsked } from './dex.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import {
  continueInWallet,
  openVenueDesk,
  otherTraderKey,
  otherTraderRun,
  sameDecimal,
  testDeposit,
  testVenue,
  venueForThisFile,
  venueInfo,
  venueRecord,
} from './venue.mjs';

// J-derivatives-03 #4 on a venue that links no exits to an entry order, as Hyperliquid's adapter: the entry
// rests, the person opens another market and then reloads the page, and each part that fills still gets its take profit
// and stop loss, set by our engine under the agent permission. ETH-PERP's TEST venue links none while this file runs
// (/test/attached-exits), put back after it. J-derivatives-03.pw.mjs proves the venue that links them. Every figure is TEST.
const J = 'J-derivatives-03';
const SYMBOL = 'ETH-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;

const set = async (path, body) => {
  const answer = await testVenue(path, { symbol: SYMBOL, ...body });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};

venueForThisFile(test);
test.beforeAll(async () => {
  await set('/test/set-mark', { price: '3000' });
  await set('/test/ladder-mid', { price: '3000' });
  await set('/test/attached-exits', { on: false });
});
test.afterAll(async () => {
  await set('/test/attached-exits', { on: true }).catch(() => undefined);
});

test(`${J} #4 attaches a take profit and a stop loss to an entry order on a venue that links none: another market opened and a reload while it rests, and each still arms on the filled size`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const account = await signUp(page, 'jd3e');
  await verify(page, account);
  const wallet = await openVenueDesk(page, account, DESK, testWalletKey());
  const owner = wallet.address;
  const { chainId } = await venueInfo();
  const fund = async (address) =>
    expect(await testDeposit(address, 'USDC', '3000', `${chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await fund(owner);
  const margin = page.getByTestId('venue-margin');
  await margin.getByRole('textbox', { name: 'Leverage (times)', exact: true }).fill('5');
  await margin.getByRole('button', { name: 'Sign this leverage setting', exact: true }).click();
  await continueInWallet(page);
  await expect(margin.getByTestId('venue-outcome')).toContainText('The venue accepted it.', { timeout: 15_000 });

  // A limit long of 0.8 at 3000, inside the TEST ladder, so it rests unfilled.
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'Long', exact: true }).click();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Size (ETH)', exact: true }).fill('0.8');
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('3000');
  await ticket.getByRole('textbox', { name: 'Take profit (optional)', exact: true }).fill('3200');
  await ticket.getByRole('textbox', { name: 'Stop loss (optional)', exact: true }).fill('2850');
  await ticket.getByRole('button', { name: 'Review long', exact: true }).click();
  const sheet = page.getByTestId('venue-review');
  await sheet.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true }).click();
  await continueInWallet(page);
  await expect(sheet.locator('[data-line="builder-approval"]')).toHaveText(/Signed, up to/, { timeout: 15_000 });
  await sheet.getByRole('button', { name: 'Open long', exact: true }).click();
  await continueInWallet(page);
  await expect(sheet.getByTestId('venue-outcome').last()).toContainText('Open on the venue.', { timeout: 15_000 });
  await expect(sheet.getByTestId('venue-attached')).toContainText('our engine sets the take profit and stop loss on that part');
  // The agent permission our engine signs them with, asked for once.
  await continueInWallet(page);
  await sheet.getByRole('button', { name: 'Back', exact: true }).click();
  const held = page.getByTestId('entry-exits');
  await expect(held).toContainText(`${SYMBOL}: Stop loss at 2,850 is set as the order fills.`);

  const exits = async () =>
    (await venueRecord(owner, '/open-orders')).value
      .filter((o) => o.symbol === SYMBOL && o.trigger)
      .map((o) => `${o.trigger.role} ${o.trigger.price} ${o.amount}`)
      .sort();
  expect(await exits()).toEqual([]);

  const name = `j-derivatives-03-entry-exits-seller-${randomBytes(4).toString('hex')}`;
  const seller = otherTraderKey(name).address.toLowerCase();
  await fund(seller);
  await otherTraderRun(name, { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' });
  const sell = async (amount) =>
    otherTraderRun(name, {
      kind: 'place_order',
      symbol: SYMBOL,
      side: 'sell',
      type: 'limit',
      amount,
      price: '3000',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${seller}:${name}:${amount}`,
    });

  // Another market opened while the entry rests, then a part fills.
  await page
    .getByTestId('venue-contract-list')
    .getByRole('button', { name: /^BTC-PERP/ })
    .click();
  await expect(page.getByTestId('venue-contract-strip').getByRole('heading')).toContainText('BTC-PERP');
  await expect(held).toContainText(`${SYMBOL}: Stop loss at 2,850 is set as the order fills.`);
  await sell('0.5');
  await expect.poll(exits, { timeout: 40_000 }).toEqual(['stop_loss 2850 0.5', 'take_profit 3200 0.5']);

  // The page reloaded while the rest still rests, then that fills.
  await page.reload();
  await expect(page.getByTestId('venue-header')).toBeVisible({ timeout: 30_000 });
  await sell('0.3');
  await expect
    .poll(exits, { timeout: 40_000 })
    .toEqual(['stop_loss 2850 0.3', 'stop_loss 2850 0.5', 'take_profit 3200 0.3', 'take_profit 3200 0.5']);

  await page.goto(DESK);
  await connectWhenAsked(page, page.getByTestId('venue-wallet-address'));
  const row = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  await expect.poll(async () => sameDecimal(await row.locator('[data-cell="size"]').innerText(), '0.8'), { timeout: 20_000 }).toBe(true);
  await row.getByRole('button', { name: `Exit orders ${SYMBOL}`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Exit orders for ${SYMBOL}`, exact: true });
  for (const size of ['0.5', '0.3']) {
    await expect(dialog).toContainText(`Stop loss for ${size}: Armed`);
    await expect(dialog).toContainText(`Take profit for ${size}: Armed`);
  }
  await dialog.locator('li').last().scrollIntoViewIfNeeded();
  await stepPicture();
});

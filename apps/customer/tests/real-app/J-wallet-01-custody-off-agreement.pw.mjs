// World: restart
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, restartService, toUnits } from './stack.mjs';
import { openSpendable, signIn, signUp, verify } from './desk.mjs';
import { CHAIN_ID, connectWhenAsked, testChain } from './dex.mjs';
import { TEST_WALLET, installTestWallet, testWalletKey } from './test-wallet.mjs';
import { fundAtPartner, holdAtPartner } from './partner.mjs';
import { signedOnVenue } from './sources.mjs';
import { testDeposit, venueForThisFile, venueRecord } from './venue.mjs';
import { connectedNow } from './venue-wallet-room.mjs';
import { search } from './header-search.mjs';
import { closeWhere, openWhere } from './money-where.mjs';
import { activityRows, openAccountLines, openActivityFilters, openTradeLines } from './activity-lines.mjs';
import { closeSheet, moreFees, tierDetails } from './cex-spot-10.mjs';

// Cross-screen agreement under the launch model (custody off: money held at the partner and venue, INTAFACED's ledger
// empty). Guards against any screen falling back to a custodial branch or showing $0 while another shows the live
// balance:
//   - Home, Money, Withdraw, Activity, P&L, Fees and Trade > Orders agree on the same TEST $1,000 total and
//     withdrawable figure;
//   - Withdraw (partner send form and venue withdraw room) and Activity/Trades CSV export are live;
//   - no custodial or own-book fee schedule, 30-day own-book tier programme or own-book orders empty state appears.
// Every figure is TEST.

const AMOUNT = '1000';
const DOLLARS = '$1,000.00';
const PARTNER_BANK = 'TEST partner bank';
const DESKTOP = { width: 1440, height: 900 };

test.describe.configure({ mode: 'default' });

/** Activity's export header: the row's own columns, then each trade fill's market, side, price, size, fees and result, blank on other rows. */
const EXPORT_HEAD = [
  'Date (UTC)',
  'Activity',
  'Source',
  'Direction',
  'Asset',
  'Amount',
  'Status',
  'Reference',
  'Market',
  'Side',
  'Price',
  'Size',
  'Venue fee',
  'Builder fee',
  'Fee asset',
  'Realised PnL',
];
venueForThisFile(test);
test.beforeAll(async () => {
  test.setTimeout(240_000);
  await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: 'test' });
});
test.afterAll(async () => {
  test.setTimeout(240_000);
  await restartService('ops', { LOCAL_STACK_VALUATION_PRICES: null });
});

const spokenHero = (scope) => scope.getByTestId('standing-figure').locator('[data-slot="hero-number"] [role=img]');

/** Asserts INTAFACED's ledger holds zero balance for `who`. */
async function expectEmptyLedger(who) {
  const balances = await (await api(who)).balances();
  const nonZero = Object.entries(balances ?? {}).filter(([, b]) => toUnits(b.total) !== 0n);
  expect(nonZero, 'INTAFACED ledger must stay empty under custody off').toEqual([]);
}

/** Opens Trade > Order history from the header search (must land on /trade/orders, never /money/activity?tab=orders). */
async function openTradeOrdersFromMenu(page) {
  const panel = await search(page, 'Order history');
  await panel
    .getByRole('option')
    .filter({ has: page.getByText('Order history', { exact: true }) })
    .filter({ hasText: 'Trade > Order history' })
    .first()
    .click();
  await expect(page).toHaveURL(/\/trade\/orders(?:\?.*)?$/);
}

/** Clicks Export CSV in `scope` and parses the downloaded UTF-8 CSV file. */
async function exportCsv(page, scope) {
  const button = scope.getByTestId('money-export').getByRole('button', { name: 'Export CSV', exact: true });
  await expect(button).toBeVisible({ timeout: 30_000 });
  const download = page.waitForEvent('download');
  await button.click();
  const file = await download;
  const text = readFileSync(await file.path(), 'utf8');
  expect(text.startsWith('\uFEFF'), 'CSV starts with UTF-8 BOM').toBe(true);
  const [head, ...rows] = text
    .slice(1)
    .replace(/\r\n$/, '')
    .split('\r\n')
    .map((line) => line.split(','));
  return { name: file.suggestedFilename(), head, rows };
}

/** Checks /fees and /fees/my-tier show only the venue's schedule and withdrawal terms, never the custodial own-book schedule. */
async function expectLaunchFeesOnly(page) {
  await page.goto('/fees');
  const venueFees = page.locator('[data-fees="venue"]');
  await expect(venueFees).toBeVisible({ timeout: 30_000 });
  await expect(venueFees.locator('[data-fees="venue-tiers"]')).toBeVisible();
  await expect(page.locator('[data-fees="withdrawal"]')).toBeVisible();
  // Each market and anything of our own book are one tap away, under Fee schedule's Learn more.
  const more = await moreFees(page);
  await expect(more.locator('[data-fees="venue-markets"]')).toBeVisible();
  await expect(page.locator('[data-pair-group]')).toHaveCount(0);
  await expect(page.locator('[data-fees="network"]')).toHaveCount(0);
  await expect(page.getByRole('main')).not.toContainText('okx-regular-spot-reference');
  await closeSheet(page);

  await page.goto('/fees/my-tier');
  await expect(page.locator('[data-tier-page="venue"]')).toBeVisible({ timeout: 30_000 });
  // The tier's details, beside the VIP application: the venue's tier, none of ours.
  const details = await tierDetails(page);
  await expect(details.locator('[data-tier-page="own-book-off"]')).toBeVisible();
  await expect(page.locator('[data-tier-page="volume"]')).toHaveCount(0);
  await expect(page.locator('[data-tier-page="snapshot"]')).toHaveCount(0);
  await expect(page.locator('[data-tier-page="snapshots"]')).toHaveCount(0);
  await closeSheet(page);
}

test('custody-off agreement (partner-funded TEST $1,000, empty ledger): Home, Money, Withdraw, Activity, P&L, Fees and Trade > Orders agree', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize(DESKTOP);
  expect(testChain().chain, 'the stack runs its TEST chain').toBe('running');

  const who = await signUp(page, 'coap');
  await verify(page, who);
  await holdAtPartner(who);
  const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}-${randomBytes(4).toString('hex')}`;
  const funded = await fundAtPartner(who, `coap-${tag}`, 'USDT', AMOUNT);
  expect(funded).toMatchObject({ label: PARTNER_BANK, assetId: 'USDT', balance: AMOUNT });
  await expectEmptyLedger(who);

  const walletKey = testWalletKey();
  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);

  // Trade > Orders before wallet is connected: menu opens /trade/orders (not Activity), says "No orders to show", never
  // custodial "You have no past orders."
  await page.goto('/home');
  await openTradeOrdersFromMenu(page);
  await expect(page.getByText('No orders to show', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('You have no past orders.', { exact: true })).toHaveCount(0);

  // Home: total $1,000.00 and partner part $1,000.00.
  await page.goto('/home');
  const homeStanding = page.getByTestId('home-standing');
  await connectWhenAsked(page, homeStanding);
  await expect(homeStanding.locator('[data-testid="standing-part"][data-state="reading"]')).toHaveCount(0, { timeout: 30_000 });
  await expect(spokenHero(homeStanding)).toHaveAttribute('aria-label', DOLLARS, { timeout: 30_000 });
  await expect(homeStanding.locator('[data-testid="standing-part"][data-part="partner"]')).toContainText(DOLLARS);

  // Money: same total $1,000.00 and Withdrawable now $1,000.00.
  await page.goto('/money');
  await connectWhenAsked(page, page.getByTestId('assets-wallet-card'));
  // The total worked out and the tiles sit in "Where your money sits", one tap from the drawn page.
  await openWhere(page);
  const assetsTotal = page.getByTestId('assets-total');
  await expect(assetsTotal.locator('[data-testid="standing-part"][data-state="reading"]')).toHaveCount(0, { timeout: 30_000 });
  await expect(spokenHero(assetsTotal)).toHaveAttribute('aria-label', DOLLARS, { timeout: 30_000 });
  const withdrawableTile = page.locator('[data-testid="assets-tile"][data-tile="withdrawable"]');
  await expect(withdrawableTile).toHaveAttribute('data-value-usd', AMOUNT, { timeout: 30_000 });
  await expect(withdrawableTile).not.toContainText('Nothing is free to withdraw');

  // Withdraw (partner): same 1,000 USDT withdrawable and live send form.
  await page.getByTestId('source-partner').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page).toHaveURL(/\/money\?withdraw=partner$/);
  const sheet = page.getByTestId('partner-withdraw-sheet');
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  const holds = sheet.locator('[data-testid="partner-withdrawable"][data-asset="USDT"]');
  await expect(holds).toHaveAttribute('data-balance', AMOUNT);
  await expect(holds).toHaveAttribute('data-withdrawable', AMOUNT);
  await expect(holds.locator('[data-cell="withdrawable"]')).toHaveText('1,000 USDT');
  const sendForm = sheet.getByTestId('partner-send');
  await expect(sendForm).toBeVisible();
  await sendForm.getByLabel('Coin', { exact: true }).selectOption('USDT');
  await sendForm.getByLabel('Network', { exact: true }).selectOption('base');
  await sendForm.getByLabel('Address', { exact: true }).fill(`0x${randomBytes(20).toString('hex')}`);
  await sendForm.getByLabel('Amount', { exact: true }).fill('10');
  await sendForm.getByRole('button', { name: 'Get the fee', exact: true }).click();
  await expect(sendForm.getByTestId('partner-send-refused')).toHaveAttribute('data-code', 'bank.partner_send_address_not_ready', {
    timeout: 30_000,
  });

  // Activity: shows +1,000 USDT deposit and exports live CSV; Trades tab also has live Export CSV.
  await page.goto('/money/activity');
  await expect(activityRows(page).and(page.locator('[data-source="partner"]')).first().getByTestId('money-act__amount')).toContainText(
    '+1,000.00 USDT',
    { timeout: 30_000 },
  );
  const activity = await openAccountLines(page, { connect: false });
  const partnerRow = activity.locator('[data-testid="money-act"][data-source="partner"]').first();
  await expect(partnerRow).toBeVisible({ timeout: 30_000 });
  await expect(partnerRow.getByTestId('money-act__amount')).toContainText('1,000 USDT');
  const csv = await exportCsv(page, activity);
  expect(csv.name).toMatch(/^intafaced-activity-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.head).toEqual(EXPORT_HEAD);
  expect(csv.rows.some((row) => row[4] === 'USDT' && row[5] === AMOUNT && row.slice(8).every((cell) => cell === ''))).toBe(true);
  await openTradeLines(page, '/money/activity');
  const venueTrades = page.getByTestId('money-venue-trades');
  await expect(venueTrades).toBeVisible({ timeout: 30_000 });
  await expect(venueTrades.getByTestId('money-export').getByRole('button', { name: 'Export CSV', exact: true })).toBeVisible();

  // P&L: loads without error, worth and change in value both agree on $1,000.00.
  await page.goto('/money/pnl');
  await expect(page.getByRole('heading', { name: 'Profit and loss', level: 1, exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Couldn’t load your profit and loss', { exact: true })).toHaveCount(0);
  const bridge = page.locator('table[data-bridge="value"]');
  await expect(bridge).toBeVisible({ timeout: 30_000 });
  await expect(bridge.locator('tr[data-leg="deposits"]')).toHaveAttribute('data-usd', AMOUNT);
  await expect(bridge.locator('tr[data-leg="deposits"]')).toContainText(`+${DOLLARS}`);
  await expect(bridge.locator('tr[data-leg="closing"]')).toHaveAttribute('data-usd', AMOUNT);
  await expect(bridge.locator('tr[data-leg="closing"]')).toContainText(DOLLARS);
  const worthSection = page.locator('section[aria-label="What your money was worth"]');
  await expect(worthSection.locator('tr[data-value-point]').last()).toHaveAttribute('data-usd', AMOUNT);

  // Fees & My tier: venue fees and withdrawal terms only, no own-book schedule.
  await expectLaunchFeesOnly(page);

  // Trade > Orders with wallet connected: lands on /trade/orders venue view, never custodial.
  await openTradeOrdersFromMenu(page);
  await connectWhenAsked(page, page.getByRole('button', { name: 'Open orders', exact: true }));
  await expect(page.getByRole('button', { name: 'Open orders', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('You have no past orders.', { exact: true })).toHaveCount(0);

  await expectEmptyLedger(who);
});

test('custody-off agreement (venue-funded TEST $1,000, empty ledger): Home, Money, Venue Withdraw, Activity CSV, Fees and Trade > Orders agree', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.setViewportSize(DESKTOP);
  expect(testChain().chain, 'the stack runs its TEST chain').toBe('running');

  const who = await signUp(page, 'coav');
  await verify(page, who);
  const walletKey = testWalletKey();
  const owner = privateKeyToAccount(walletKey).address.toLowerCase();
  expect(await testDeposit(owner, 'USDC', AMOUNT, `${CHAIN_ID}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
  await expectEmptyLedger(who);

  await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey, rpcUrl: testChain().gateUrl });
  await signIn(page, who);

  // Home: total $1,000.00; Spendable now is what the venue lets leave, its withdrawal fee kept out.
  const venueLets = (await venueRecord(owner, '/account-summary')).value.withdrawable;
  expect(toUnits(venueLets) < toUnits(AMOUNT), 'the venue keeps its withdrawal fee out of what it lets leave').toBe(true);
  const shownUnits = (text) => toUnits(text.replace(/,/g, '').replace(/ USD$/, ''));
  await page.goto('/home');
  const homeStanding = page.getByTestId('home-standing');
  await connectWhenAsked(page, homeStanding);
  await expect(homeStanding.locator('[data-testid="standing-part"][data-state="reading"]')).toHaveCount(0, { timeout: 30_000 });
  await expect(spokenHero(homeStanding)).toHaveAttribute('aria-label', DOLLARS, { timeout: 30_000 });
  await openSpendable(page);
  await expect
    .poll(async () => shownUnits(await page.getByTestId('spendable-total').innerText()), { timeout: 30_000 })
    .toBe(toUnits(venueLets));

  // Money: same total $1,000.00, and Withdrawable now the venue's own withdrawable figure.
  await page.goto('/money');
  await connectWhenAsked(page, page.getByTestId('assets-wallet-card'));
  // The total worked out and the tiles sit in "Where your money sits", one tap from the drawn page.
  await openWhere(page);
  const assetsTotal = page.getByTestId('assets-total');
  await expect(assetsTotal.locator('[data-testid="standing-part"][data-state="reading"]')).toHaveCount(0, { timeout: 30_000 });
  await expect(spokenHero(assetsTotal)).toHaveAttribute('aria-label', DOLLARS, { timeout: 30_000 });
  const withdrawableTile = page.locator('[data-testid="assets-tile"][data-tile="withdrawable"]');
  await expect
    .poll(async () => toUnits((await withdrawableTile.getAttribute('data-value-usd')) ?? 'none'), { timeout: 30_000 })
    .toBe(toUnits(venueLets));

  // Venue Withdraw: Money's Withdraw opens Move money at Withdraw, from the trading account; the trading account's
  // venue room holds 1000 TEST USDC with live withdraw controls.
  await closeWhere(page);
  await page.getByTestId('assets-actions').getByRole('button', { name: 'Withdraw', exact: true }).click();
  const move = page.getByRole('dialog', { name: 'Move money', exact: true });
  await expect(move.getByRole('tab', { name: 'Withdraw', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(move.getByText('Trading account', { exact: true })).toBeVisible({ timeout: 30_000 });
  await move.getByRole('button', { name: 'Close', exact: true }).click();
  await openWhere(page);
  await page.getByRole('link', { name: 'Deposits and withdrawals on the venue', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/venue$/);
  const connectBrowser = page.getByRole('button', { name: `Connect ${TEST_WALLET.name}`, exact: true });
  const connectedHeading = page.getByRole('heading', { name: 'Connected', exact: true });
  const connectAccount = page.getByRole('button', { name: 'Connect to my account', exact: true });
  await expect(connectBrowser.or(connectedHeading).or(connectAccount)).toBeVisible({ timeout: 30_000 });
  if (await connectBrowser.isVisible()) await connectBrowser.click();
  await connectedNow(page);
  await expect(page.getByTestId('venue-balance')).toHaveText(`${AMOUNT} TEST USDC`, { timeout: 30_000 });
  const actions = page.getByRole('region', { name: 'Venue actions', exact: true });
  await expect(actions.getByLabel('Amount', { exact: true })).toBeVisible();
  await expect(actions.getByTestId('withdraw-destination')).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Withdraw TEST USDC', exact: true })).toBeEnabled();

  // Fees & My tier: no own-book schedule anywhere.
  await expectLaunchFeesOnly(page);

  // Rest one small venue limit buy far below market, verify Trade > Orders, Activity Orders and Activity CSV all show it,
  // then cancel it cleanly.
  const clientOrderKey = `order:${owner}:coav-${randomBytes(4).toString('hex')}`;
  await signedOnVenue(walletKey, {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '30000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey,
    builderFee: null,
  });
  try {
    const open = (await venueRecord(owner, '/open-orders')).value;
    const resting = open.find((o) => o.symbol === 'BTC-USDC' && o.status === 'open');
    expect(resting?.venueClientOrderId, 'resting venue order has a client id').toBeTruthy();

    await openTradeOrdersFromMenu(page);
    await connectWhenAsked(page, page.getByRole('button', { name: 'Open orders', exact: true }));
    await page.getByRole('button', { name: 'Open orders', exact: true }).click();
    await expect(page.getByTestId('venue-open-orders').locator(`tr[data-client-order-id="${resting.venueClientOrderId}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('You have no past orders.', { exact: true })).toHaveCount(0);

    // Activity: lists the venue order, exports it as CSV, and its Orders & Trades tabs show the venue panels.
    const activity = await openAccountLines(page, { connect: false });
    await expect(activity.locator(`[data-testid="money-act"][data-source="venue"][data-ref="${resting.venueClientOrderId}"]`)).toBeVisible({
      timeout: 30_000,
    });
    const csv = await exportCsv(page, activity);
    expect(csv.head).toEqual(EXPORT_HEAD);
    expect(csv.rows.some((row) => row[7] === resting.venueClientOrderId)).toBe(true);

    await page.goto('/money/activity');
    await (await openActivityFilters(page)).getByRole('link', { name: /^Your orders/ }).click();
    await expect(page.getByTestId('money-venue-orders-full')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('venue-order-history').locator(`tr[data-client-order-id="${resting.venueClientOrderId}"]`)).toBeVisible({
      timeout: 30_000,
    });

    await openTradeLines(page, '/money/activity');
    await expect(
      page.getByTestId('money-venue-trades').getByTestId('money-export').getByRole('button', { name: 'Export CSV', exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await signedOnVenue(walletKey, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey });
  }

  await expectEmptyLedger(who);
});

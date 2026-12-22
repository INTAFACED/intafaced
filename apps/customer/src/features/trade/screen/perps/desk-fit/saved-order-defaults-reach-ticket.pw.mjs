import { node, openDesk, routeDeskSettings, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shot = async (page, name) => {
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` });
};

// Catches: a default size or a size key saved in Settings that the ticket, the next market or the keyboard never sees, or that a reload loses; each part passes alone.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: a default size and own size keys set once stand in every ticket, and nothing is sent by them`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const sent = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/api\/v1\/venue\/(preview|prepare|submit)/.test(r.url())) sent.push(r.url());
    });
    await openDesk(page, width, height, () => routeDeskSettings(page, 'trade.desk.tickets'));
    const ticket = page.getByTestId('perps-ticket');
    const size = ticket.getByTestId('perps-ticket-size');
    await expect(size).toHaveValue('', { timeout: 30_000 });
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-orders').click();
    const choose = async (row, name, kind = 'perpetual') => {
      const list = page.getByTestId(`perps-settings-ticket-${row}-${kind}`);
      await list.getByRole('combobox').click();
      await list.getByRole('option', { name, exact: true }).click();
    };
    await choose('size', 'Dollars');
    const amount = page.getByTestId('perps-settings-ticket-size-perpetual-amount');
    await amount.fill('1000');
    await amount.press('Enter');
    await choose('keys', 'Dollars');
    await expect(page.getByTestId('perps-settings-ticket-keys-perpetual-2')).toHaveValue('250');
    await shot(page, `order-defaults-settings-${width}`);
    await choose('size', '% of available', 'spot');
    const share = page.getByTestId('perps-settings-ticket-size-spot-amount');
    await share.fill('120');
    await share.press('Enter');
    await expect(share).toHaveAttribute('aria-invalid', 'true');
    await share.fill('20');
    await share.press('Enter');
    await expect(share).not.toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.press('Escape');

    const stands = async () => {
      await expect(size).toHaveValue('1000', { timeout: 30_000 });
      await expect(ticket.getByText('Your default')).toBeVisible();
    };
    await stands();
    await shot(page, `order-defaults-ticket-${width}`);
    await page.reload();
    await connectDeskWallet(page);
    await stands();
    await page.keyboard.press('2');
    await expect(size).toHaveValue('250');
    await expect(ticket.getByText('Your default')).toHaveCount(0);
    await page.goto('/trade/spot/PURR-USDC');
    await connectDeskWallet(page);
    const spot = page.getByTestId('dk-order');
    await expect(spot.getByTestId('perps-ticket-size')).toHaveValue('20', { timeout: 30_000 });
    await expect(spot.getByText('Your default')).toBeVisible();
    await shot(page, `order-defaults-spot-${width}`);
    expect(sent).toEqual([]);
  });

test('desk at 1440x900: perpetual order defaults saved in Settings start the ticket, reach the order, and Reset clears them', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        test: true,
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '100' },
          role: 'maker',
          venueFee: known({ asset: 'USDC', amount: '0.15' }),
          builderFee: known({ asset: 'USDC', amount: '0.1' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('100'), liquidationPrice: known('45500') },
        },
      },
    });
  });
  const previews = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && /\/api\/v1\/venue\/preview(\?|$)/.test(r.url())) previews.push(r.postDataJSON().intent);
  });
  const markets = demoAnswer('http://demo/api/v1/venue/markets', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.value;
  const btc = markets.find((m) => m.symbol === 'BTC-PERP');
  expect(btc.timeInForce).toEqual(['GTC', 'IOC', 'ALO']);

  const open = async () => {
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  };
  const openOrdersSettings = async () => {
    await page.getByTestId('perps-settings-key').click();
    await page.getByTestId('perps-menu-settings').click();
    await page.getByTestId('perps-settings-tab-orders').click();
  };
  const ticket = page.getByTestId('perps-ticket');
  const tif = ticket.getByTestId('venue-ticket-tif');
  const unit = ticket.getByRole('combobox', { name: 'Size in', exact: true });

  await open();
  await expect(tif).toHaveAttribute('data-value', 'GTC');
  await expect(unit).toHaveValue('base');

  await openOrdersSettings();
  const perpTif = page.getByTestId('perps-settings-tif-perpetual');
  await perpTif.getByRole('combobox').click();
  await perpTif.getByRole('option', { name: 'Post only', exact: true }).click();
  await expect(perpTif).toHaveAttribute('data-value', 'ALO');
  const perpUnit = page.getByTestId('perps-settings-unit-perpetual');
  await perpUnit.getByRole('combobox').click();
  await perpUnit.getByRole('option', { name: 'Dollars', exact: true }).click();
  await expect(perpUnit).toHaveAttribute('data-value', 'quote');

  await page.reload();
  await open();
  await expect(tif).toHaveAttribute('data-value', 'ALO');
  await expect(tif.getByRole('combobox', { name: 'Time in force' })).toHaveValue('ALO');
  await expect(unit).toHaveValue('quote');

  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('50000');
  await ticket.getByRole('textbox', { name: 'Size (USDC)', exact: true }).fill('1000');
  await expect(ticket.getByTestId('perps-ticket-value-size')).toHaveAttribute('data-size', '0.02');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  await expect.poll(() => previews.length).toBe(1);
  expect(previews[0]).toMatchObject({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.02',
    price: '50000',
    timeInForce: 'ALO',
  });
  const review = page.getByRole('dialog', { name: 'Review: add to your long' });
  const size = review.locator('[data-line="order-size"]');
  await expect(size).toHaveAttribute('data-size', '0.02');
  await expect(size).toHaveText('0.02 BTC');
  const worth = review.locator('[data-line="order-value"]');
  await expect(worth).toHaveAttribute('data-value', '1000');
  await expect(worth).toHaveText(/^1,?000(\.0+)? USDC$/);

  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);

  await openOrdersSettings();
  await page.getByTestId('perps-settings-orders-reset').click();
  await expect(perpTif).toHaveAttribute('data-value', '');
  await expect(perpUnit).toHaveAttribute('data-value', 'base');
  await page.reload();
  await open();
  await expect(tif).toHaveAttribute('data-value', 'GTC');
  await expect(unit).toHaveValue('base');
  await expect(ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true })).toBeVisible();
});

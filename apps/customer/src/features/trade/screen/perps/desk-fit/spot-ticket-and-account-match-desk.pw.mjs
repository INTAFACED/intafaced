import { expect, test } from '@playwright/test';
import { across, boxOf, openDesk, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SYMBOL = 'PURR-USDC';
const panelOf = (page, type) => page.locator(`section.pd-panel[data-type="${type}"]`).first();
const shot = (target, name) =>
  process.env.PERPS_FIT_SHOTS ? target.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}.png` }) : undefined;

// Catches: the old spot product coming back piece by piece: a second form, a boxed ticket, refused types crossed out, explanations in the open.
test('spot at 1440x900: one flat ticket with only what the venue takes, and an account that shows balances before explanations', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), `/trade/spot/${SYMBOL}`);
  const ticket = panelOf(page, 'order-entry');
  await expect(ticket.locator('form[data-side="buy"]')).toBeVisible();
  await expect(ticket.locator('form')).toHaveCount(1);
  await expect(ticket.locator('[data-not-offered]')).toHaveCount(0);
  await expect(ticket.getByText(/not offered/i)).toHaveCount(0);
  const kinds = ticket.getByTestId('venue-order-types');
  await expect(kinds.getByRole('tab')).toHaveText(['Limit', 'Market']);
  await kinds.getByRole('combobox').click();
  await expect(kinds.getByRole('option')).toHaveText([/^Stop limit/, /^Stop market/, /^OCO/i, /^Bracket/, /./]);
  await page.keyboard.press('Escape');

  const boxed = await ticket.evaluate((panel) => {
    const inner = [...panel.querySelectorAll('form, form .pdt-fields')];
    return inner.filter((el) => parseFloat(getComputedStyle(el).borderTopWidth) > 0 && getComputedStyle(el).borderTopStyle !== 'none')
      .length;
  });
  expect(boxed, 'a box inside the ticket panel').toBe(0);

  const account = panelOf(page, 'account');
  const free = account.locator('[data-asset="USDC"] [data-cell="free"]');
  await expect(free).toBeInViewport({ ratio: 1 });
  await expect(account.locator('details[open]:not([data-testid="venue-session"])')).toHaveCount(0);
  const balancesEnd = (await boxOf(free)).bottom;
  for (const fold of await account.locator('details').all()) expect((await boxOf(fold)).top).toBeGreaterThanOrEqual(balancesEnd);
  await shot(ticket, 'spot-ticket-1440');
  await shot(account, 'spot-account-1440');
});

// Catches: a spread that wraps to a second line drawn over the best bid, where a press on one takes the other, or a price key
// too low to press beside it; each has the right text.
test('spot at 1440x900: the middle line of the ladder covers no price row, and every price key is a full press target', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), `/trade/spot/${SYMBOL}`);
  const book = panelOf(page, 'depth');
  await expect(book.getByTestId('perps-book-spread')).toBeVisible();
  await expect(book.locator('[data-half="bid"] [data-at]').first()).toBeVisible();
  const over = await book.evaluate((panel) => {
    const letterRoom = 2;
    const box = (el) => el.getBoundingClientRect();
    const middle = [
      ...panel.querySelectorAll('[data-half="middle"] :is([data-testid="perps-book-last"], [data-testid="perps-book-spread"])'),
    ];
    const rows = [...panel.querySelectorAll('[data-half="bid"] tr, [data-half="ask"] tr')].map(box).filter((row) => row.height > 0);
    return middle.flatMap((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      const at = box(words);
      return rows
        .filter((row) => at.bottom > row.top + letterRoom && at.top < row.bottom - letterRoom)
        .map((row) => [el.textContent, at.bottom - row.top]);
    });
  });
  expect(over).toEqual([]);
  const small = await page.locator('.dp-table .dp-pick').evaluateAll((picks) =>
    picks
      .map((el) => [el.textContent, el.getBoundingClientRect()])
      .filter(([, box]) => box.width > 2 && box.height > 2 && box.height < 24)
      .map(([words, box]) => [words, box.height]),
  );
  expect(small).toEqual([]);
});

// Catches: every spot price drawn at the market's 8-place tick, or rounded past what the venue takes.
test('spot at 1440x900: lists and the ticket show prices at the step the venue takes', async ({ page }) => {
  test.setTimeout(180_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), `/trade/spot/${SYMBOL}`);
  await expect(panelOf(page, 'order-entry').getByRole('textbox', { name: 'Price', exact: true })).not.toHaveValue('');
  await expect(page.getByTestId('venue-contract-list').first()).toBeVisible();
  const long = await page.locator('.pd-room').evaluate((room) => {
    const publishedRules = '[data-testid="venue-rules"]';
    const words = document.createTreeWalker(room, NodeFilter.SHOW_TEXT);
    const seen = [];
    while (words.nextNode()) {
      const { data, parentElement } = words.currentNode;
      if (/\d\.\d{7,}/.test(data) && !parentElement.closest(publishedRules)) seen.push(data);
    }
    return seen;
  });
  expect(long).toEqual([]);
});

// Catches: a choice drawn under the fields' scroll edge, the panel's edge or another part, so a pointer never lands on it.
test('spot at 1440x900: every choice of the ticket and the order form on the chart takes a press where it is drawn', async ({ page }) => {
  test.setTimeout(180_000);
  await openDesk(page, 1440, 900, () => routeChartMarkets(page), `/trade/spot/${SYMBOL}`);
  const ticket = panelOf(page, 'order-entry');
  const form = ticket.locator('form[data-side="buy"]');
  await expect(form).toBeVisible();
  const tif = ticket.getByTestId('venue-tif').getByRole('combobox');
  for (const name of [/^Immediate or cancel/, /^Post only/, /^Good till cancelled/]) {
    await tif.click();
    await ticket.getByRole('option', { name }).click();
    await expect(tif).toHaveText(name);
  }
  await form.getByRole('button', { name: /^More order options/ }).click();
  const ownId = form.getByRole('textbox', { name: 'Your client order id (optional)', exact: true });
  await ownId.click();
  await ownId.fill('TEST-1');
  const own = ticket.getByTestId('venue-self-trade');
  const ruleKey = await boxOf(own.getByRole('combobox'));
  expect(ruleKey.width, 'a rule longer than a control has the whole row').toBeCloseTo((await boxOf(ownId)).width, 0);
  await own.getByRole('combobox').click();
  await expect(own.getByRole('option').first()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(own.getByRole('option')).toHaveCount(0);
  await shot(ticket, 'spot-ticket-more-1440');

  const kinds = ticket.getByTestId('venue-order-types');
  await kinds.getByRole('combobox').click();
  await kinds.getByRole('option', { name: /^Stop limit/ }).click();
  for (const name of ['Size (PURR)', 'Trigger price', 'Limit price']) {
    const box = ticket.getByRole('textbox', { name, exact: true });
    await box.click();
    await box.fill('5');
  }
  await expect(ticket.getByRole('button', { name: 'Review', exact: true })).toBeInViewport({ ratio: 1 });
  await shot(ticket, 'spot-ticket-stop-1440');

  const chart = panelOf(page, 'chart');
  await chart.getByRole('button', { name: 'Order on chart', exact: true }).click();
  const onChart = page.getByRole('form', { name: 'Order from the chart' });
  await onChart.getByLabel(/^Limit price/).click();
  const place = onChart.getByRole('button', { name: 'Place', exact: true });
  await expect(place).toBeInViewport({ ratio: 1 });
  expect(across(await boxOf(place), await boxOf(chart)), 'Place is inside the chart').toBe(true);
  const door = await boxOf(chart.getByRole('button', { name: 'Order on chart', exact: true }));
  expect((await boxOf(onChart.getByLabel('Side'))).left, 'the order form starts where its door does').toBeGreaterThanOrEqual(door.left);
  await shot(chart, 'spot-order-on-chart-1440');
});

const WAITING = {
  id: 'TEST-1',
  clientOrderId: 'sc-TEST',
  kind: 'bracket',
  symbol: SYMBOL,
  side: 'buy',
  quantity: '30',
  status: 'armed',
  restsOn: 'engine',
  label: 'INTAFACED engine (test)',
  agentPermission: { agentAddress: '0x2222222222222222222222222222222222222222' },
  triggerSource: 'last',
  triggerPrice: '4.2',
  limitPrice: null,
  takeProfitPrice: '5.2',
  entryPrice: '4.5795',
  entryTif: 'GTC',
  closePrice: null,
  exitQuantity: '30',
  expireAt: null,
  referencePrice: '4.58',
  failure: null,
  cancelReason: null,
  createdAt: new Date(DEMO_NOW - 600_000).toISOString(),
  legs: [
    ['entry', 'buy', '4.5795', null, 'filled'],
    ['take_profit', 'sell', '5.2', null, 'open'],
    ['stop_loss', 'sell', null, '4.2', 'armed'],
  ].map(([role, side, price, triggerPrice, status]) => ({
    role,
    side,
    type: price ? 'limit' : 'market',
    price,
    triggerPrice,
    quantity: '30',
    restsOn: status === 'armed' ? 'engine' : 'venue',
    signedBy: role === 'entry' ? 'wallet' : 'agent',
    status,
    orderKey: null,
    venueClientOrderId: null,
    filled: status === 'filled' ? '30' : null,
    locked: null,
    lockedAsset: null,
    linkedTo: null,
  })),
};

for (const width of [1440, 2560])
  // Catches: exits waiting on a buy listed nowhere on the desk, or in a row whose Cancel sits past the edge of its panel.
  test(`spot at ${width} wide: exits waiting on a buy show under Open orders, and their Cancel opens a review`, async ({ page }) => {
    test.setTimeout(180_000);
    await openDesk(
      page,
      width,
      900,
      async () => {
        await routeChartMarkets(page);
        await page.route(/\/api\/v1\/venue\/spot-orders(\?|$)/, (route) =>
          route.request().method() === 'GET' ? route.fulfill({ json: { orders: [WAITING] } }) : route.fallback(),
        );
      },
      `/trade/spot/${SYMBOL}`,
    );
    const orders = panelOf(page, 'positions');
    const row = orders.getByTestId('spot-conditional-pending').locator('tr[data-id="TEST-1"]');
    const cancel = row.getByRole('button', { name: /^Cancel/ });
    await cancel.scrollIntoViewIfNeeded();
    await expect(cancel).toBeInViewport({ ratio: 1 });
    expect(across(await boxOf(cancel), await boxOf(orders)), 'Cancel is inside its panel').toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(orders, `spot-waiting-${width}`);
    await cancel.click();
    await expect(page.getByTestId('spot-conditional-cancel')).toBeVisible();
  });

import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openLinkedDesk, settled, shot } from '../testing/link-desk.test-util.mjs';
import { readChartLibrary, savedDeskOf } from '../testing/many-charts.test-util.mjs';

useDemoNode();
test.use({ actionTimeout: 15_000 });

const MARKET = 'BTC-PERP';
const AT = new Date(DEMO_NOW).toISOString();
const answerTo = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const STATUS = answerTo('http://demo/api/v1/venue/status');
const idOf = (n) => `0x${String(n).padStart(32, '0')}`;
const known = (amount) => ({ known: true, value: { asset: 'USDC', amount } });

const HELD = [
  { n: 1, side: 'buy', price: '58400', amount: '0.3', filled: '0.1', status: 'partially_filled' },
  { n: 2, side: 'sell', price: '59300', amount: '0.2', filled: '0', status: 'open', reduceOnly: true },
  { n: 3, side: 'buy', price: '58050', amount: '0.1', filled: '0', status: 'open' },
  { n: 4, side: 'buy', price: '58050', amount: '0.4', filled: '0', status: 'open' },
];

const answered = (body) => (route) => route.fulfill({ json: body(route) });

async function openDoor(page) {
  const door = { resting: [], sent: [], placed: 0, failsReads: false };
  const like = answerTo('http://demo/api/v1/venue/orders/open').value.find((one) => one.symbol === MARKET);
  const orderOf = ({ n, amount, filled, ...rest }) => ({
    ...like,
    venueOrderId: String(930_000 + n),
    venueClientOrderId: idOf(n),
    amount,
    filled,
    remaining: String(Math.round((Number(amount) - Number(filled)) * 1000) / 1000),
    ...rest,
  });
  door.resting = HELD.map(orderOf);
  const gone = new Map();
  const asOf = (value) => ({ venueId: STATUS.venue.id, asOf: AT, reportedAt: AT, test: true, value });
  const prepared = new Map();
  const take = (id) => {
    const order = door.resting.find((one) => one.venueClientOrderId === id);
    door.resting = door.resting.filter((one) => one !== order);
    if (order) gone.set(id, { ...order, status: 'canceled' });
    return { definite: true, accepted: true, venueRef: id, order: gone.get(id) ?? null, asOf: AT };
  };
  const answer = (intent) => {
    if (intent.kind === 'cancel_orders') {
      const legs = intent.orders.map((one) => take(one.venueClientOrderId));
      return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf: AT };
    }
    door.placed += 1;
    const order = orderOf({
      n: 50 + door.placed,
      side: intent.side,
      price: intent.price,
      amount: intent.amount,
      filled: '0',
      status: 'open',
    });
    door.resting = [...door.resting, { ...order, reduceOnly: intent.reduceOnly }];
    return { definite: true, accepted: true, venueRef: order.venueOrderId, order, asOf: AT };
  };
  const post = (route) => route.request().postDataJSON();
  await page.route(
    /\/api\/v1\/venue\/status(\?|$)/,
    answered(() => ({ ...STATUS, tradesSignedBy: 'owner_wallet', replacesCarryBuilderFee: false, replacedOrdersPostOnly: true })),
  );
  await page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) =>
    door.failsReads
      ? route.fulfill({ status: 504, json: { code: 'trade.venue_unavailable', message: 'TEST no answer' } })
      : route.fulfill({
          json: asOf([...answerTo(route.request().url()).value.filter((one) => one.symbol !== MARKET), ...door.resting]),
        }),
  );
  await page.route(
    /\/api\/v1\/venue\/orders\/by-client-id(\?|$)/,
    answered((route) => {
      const id = new URL(route.request().url()).searchParams.get('clientOrderId');
      return asOf(door.resting.find((one) => one.venueClientOrderId === id) ?? gone.get(id) ?? null);
    }),
  );
  await page.route(
    /\/api\/v1\/venue\/preview(\?|$)/,
    answered((route) => {
      const { intent } = post(route);
      return asOf({
        symbol: intent.symbol,
        kind: 'perpetual',
        lock: { asset: 'USDC-PERP', amount: '58.4' },
        role: 'maker',
        venueFee: known('0.17'),
        builderFee: known('0.06'),
        builderFeeBps: null,
        perpetual: {
          leverageBps: 100000,
          marginMode: 'cross',
          initialMargin: { known: true, value: '58.4' },
          liquidationPrice: { known: true, value: '53000' },
        },
      });
    }),
  );
  await page.route(
    /\/api\/v1\/venue\/prepare(\?|$)/,
    answered((route) => {
      const { intent, signer } = post(route);
      const actionKey = `TEST-action-${prepared.size + 1}`;
      prepared.set(actionKey, intent);
      const typedData = {
        domain: { name: 'TEST venue', version: '1', chainId: STATUS.chainId },
        types: { Order: [{ name: 'action', type: 'string' }] },
        primaryType: 'Order',
        message: { action: actionKey },
      };
      const one = { venueId: STATUS.venue.id, signer, nonce: String(prepared.size), venueClientOrderId: idOf(900 + prepared.size) };
      return {
        actionKey,
        prepared: { ...one, typedData, digest: `0x${'ab'.repeat(32)}` },
        reused: false,
        signed: false,
        lastOutcome: null,
      };
    }),
  );
  await page.route(
    /\/api\/v1\/venue\/submit(\?|$)/,
    answered((route) => {
      const { actionKey } = post(route);
      const intent = prepared.get(actionKey);
      door.sent.push(intent);
      return { actionKey, outcome: answer(intent), readBack: null };
    }),
  );
  return door;
}

const signed = async (page) => {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Continue in wallet' }).click();
  await expect(sheet).toHaveCount(0);
};
const tagAt = (chart, price) => chart.locator(`[data-testid="chart-tag"]:visible[data-price="${price}"]`);
const middle = async (locator) => {
  const box = await locator.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const pull = async (page, [x, y], by) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + by / 2);
  await page.mouse.move(x, y + by);
};

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  // Catches: a trader who can see an order on the chart and can't move, cancel or start one there; the drag, the menu's place and the ticket's focus exist only in a browser's own layout.
  test(`desk at ${width}x${height}: orders are moved, cancelled and started from the chart`, async ({ page }) => {
    test.setTimeout(180_000);
    let door;
    await readChartLibrary(page);
    await openLinkedDesk(page, width, height, async () => {
      door = await openDoor(page);
    });
    const chart = page.getByTestId('perps-chart').first();
    const buy = tagAt(chart, '58400');
    await expect(buy).toBeVisible();
    const box = await buy.boundingBox();
    const hit = await buy.evaluate((el) => {
      const { top, left, width: wide } = el.getBoundingClientRect();
      const on = (y) => el.contains(document.elementFromPoint(left + wide / 2, y));
      let tall = 0;
      for (let y = Math.floor(top) - 8; y < top + 34; y += 1) if (on(y)) tall += 1;
      return tall;
    });
    expect(hit, 'a tag is a whole target').toBeGreaterThanOrEqual(24);

    await pull(page, await middle(buy), 48);
    const draft = chart.locator('[data-testid="chart-tag"]:visible[data-at="draft"]');
    await expect(draft).toBeVisible();
    await shot(page, `chart-orders-${width}-drag`);
    await page.mouse.up();
    const review = page.getByTestId('chart-move-review');
    const note = chart.getByTestId('chart-orders-note');
    await expect(review.or(note).first()).toBeVisible();
    await shot(page, `chart-orders-${width}-dropped`);
    expect(await note.allInnerTexts()).toEqual([]);
    await expect(review).toContainText('Replace Buy 0.2 BTC at 58,400');
    await shot(page, `chart-orders-${width}-review`);
    expect(door.sent).toHaveLength(0);
    await review.getByRole('button', { name: 'Confirm' }).click();
    await signed(page);
    await signed(page);
    await expect.poll(() => door.sent.length).toBe(2);
    expect(door.sent[0]).toMatchObject({ kind: 'cancel_orders', orders: [{ symbol: MARKET, venueClientOrderId: idOf(1) }] });
    expect(door.sent[1]).toMatchObject({
      kind: 'place_order',
      symbol: MARKET,
      side: 'buy',
      type: 'limit',
      amount: '0.2',
      reduceOnly: false,
    });
    expect(Number(door.sent[1].price)).toBeLessThan(58400);
    await expect(chart.getByTestId('chart-orders-note')).toHaveAttribute('data-tone', 'good');
    await expect(chart.getByTestId('chart-orders-note')).toContainText('and locks 58.4 USDC.');
    await expect(buy).toHaveCount(0);

    const sell = tagAt(chart, '59300');
    await sell.hover();
    const drop = chart.getByTestId('chart-tag-cancel');
    await expect(drop).toBeVisible();
    const key = await drop.boundingBox();
    const tip = await chart.getByTestId('chart-tag-detail').boundingBox();
    expect(tip.x + tip.width, 'the order’s own words never cover its cancel key').toBeLessThanOrEqual(key.x);
    await shot(page, `chart-orders-${width}-cancel-key`);
    await drop.click();
    await signed(page);
    await expect.poll(() => door.sent.length).toBe(3);
    expect(door.sent[2]).toMatchObject({ kind: 'cancel_orders', orders: [{ symbol: MARKET, venueClientOrderId: idOf(2) }] });
    await expect(chart.getByTestId('chart-cancel-answer')).toContainText('Sell 0.2 BTC at 59,300');
    await expect(sell).toHaveCount(0);

    const plot = await chart.getByTestId('pc-host').boundingBox();
    const two = chart.locator(`[data-testid="chart-tag"]:visible[data-orders*="${idOf(3)}"]`);
    await two.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByTestId('chart-order-menu');
    await expect(menu.getByTestId('chart-order-cancel').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(two).toBeFocused();

    const lineY = await chart.getByTestId('pc-host').evaluate((host) => {
      const made = window.__charts.findLast((one) => host.contains(one.element));
      const candles = made.series.findLast((one) => one.seriesType() !== 'Histogram');
      return host.getBoundingClientRect().top + candles.priceToCoordinate(58050);
    });
    await page.mouse.click(plot.x + plot.width * 0.3, lineY, { button: 'right' });
    const rows = menu.locator('.lt-menu-rows [role="group"]');
    await expect(rows.nth(0)).toHaveText(/^Buy 0\.1 BTC58,050EditCancel$/);
    await expect(rows.nth(1)).toHaveText(/^Buy 0\.4 BTC58,050EditCancel$/);
    const sizes = await menu.evaluate((el) => {
      const box = (one) => one.getBoundingClientRect();
      const prices = [...el.querySelectorAll('.chart-nearby-price')].map((one) => Math.round(box(one).right));
      const keys = [...el.querySelectorAll('.lt-menu-rows [role="menuitem"]')].map(box);
      return {
        wide: Math.round(box(el).width),
        rows: [...new Set([...el.querySelectorAll('.lt-menu-rows [role="group"]')].map((one) => Math.round(box(one).height)))],
        starts: [...el.querySelectorAll('.lt-menu-foot [role="menuitem"]')].map((one) => Math.round(box(one).height)),
        prices: new Set(prices).size,
        keys: Math.min(...keys.flatMap(({ width: w, height: h }) => [w, h])),
      };
    });
    expect(sizes).toMatchObject({ wide: 320, rows: [36], starts: [30, 30], prices: 1 });
    expect(sizes.keys, 'each key is a whole target').toBeGreaterThanOrEqual(24);
    await shot(page, `chart-orders-${width}-two-at-one-price`);
    await menu.getByTestId('chart-order-change').first().click();
    await expect(page.getByTestId('venue-edit')).toBeVisible();
    await page.getByTestId('venue-edit').getByRole('button', { name: 'Close' }).click();

    const under = plot.y + plot.height * 0.72;
    await page.mouse.move(plot.x + plot.width * 0.3, under);
    await page.mouse.click(plot.x + plot.width * 0.3, under, { button: 'right' });
    await expect(menu.getByTestId('chart-start-buy')).toBeVisible();
    await expect(menu.getByTestId('chart-start-sell')).toHaveText('Sell limitMay fill immediately');
    await expect(menu.getByTestId('chart-start-buy')).toHaveText('Buy limit');
    await shot(page, `chart-orders-${width}-right-click`);
    const at = (await menu.innerText()).match(/New limit at ([\d,.]+)/)[1];
    await menu.getByTestId('chart-start-buy').click();
    const ticket = page.getByTestId('perps-ticket');
    await expect(ticket.getByRole('textbox', { name: 'Price', exact: true })).toHaveValue(at.replaceAll(',', ''));
    const size = ticket.getByRole('textbox', { name: /^Size/ });
    await expect(size).toBeFocused();
    await size.fill('0.05');
    await expect(menu).toHaveCount(0);

    await page.mouse.move(plot.x + plot.width * 0.35, plot.y + plot.height * 0.3);
    const plus = chart.getByTestId('chart-order-at-pointer');
    await expect(plus).toBeVisible();
    expect((await plus.boundingBox()).width).toBeGreaterThanOrEqual(24);
    await shot(page, `chart-orders-${width}-plus`);
    await plus.click();
    await expect(size).toBeFocused();
    await expect(size).toHaveValue('0.05');
    expect(door.sent, 'starting an order sends nothing').toHaveLength(3);
    expect(box.width).toBeGreaterThan(24);
  });

// Catches: an order sent at the new price after the old one filled under the trader's hand, and a line that can only be taken by its small tag.
test('desk at 1440x900: an order that fills while it is dragged sends nothing, and the line itself can be taken', async ({ page }) => {
  test.setTimeout(120_000);
  let door;
  await openLinkedDesk(page, 1440, 900, async () => {
    door = await openDoor(page);
  });
  const chart = page.getByTestId('perps-chart').first();
  const [, y] = await middle(tagAt(chart, '58400'));
  const plot = await chart.getByTestId('pc-host').boundingBox();
  const x = plot.x + plot.width * 0.3;
  await pull(page, [x, y], 40);
  await expect(chart.locator('[data-testid="chart-tag"]:visible[data-at="draft"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(chart.locator('[data-testid="chart-tag"]:visible[data-at="draft"]')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.getByTestId('chart-move-review')).toHaveCount(0);

  await pull(page, [x, y], 40);
  door.resting = door.resting.filter((one) => one.price !== '58400');
  await page.mouse.up();
  await expect(chart.getByTestId('chart-orders-note')).toContainText('no longer rests on the venue');
  expect(door.sent).toHaveLength(0);
});

// Catches: orders that can be seen and not worked on the small charts of a desk with many, where the parts that hold the big chart's handles are left out.
test('desk at 2560x1440 with nine charts: an order is cancelled from a small chart', async ({ page }) => {
  test.setTimeout(120_000);
  let door;
  await readChartLibrary(page);
  await openDesk(page, 2560, 1440, async () => {
    door = await openDoor(page);
    await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(9));
  });
  await settled(page);
  const chart = page.getByTestId('perps-chart').first();
  const tag = chart.locator('[data-testid="chart-tag"]:visible[data-orders]').first();
  await expect(tag).toBeVisible();
  await tag.click();
  const menu = page.getByTestId('chart-order-menu');
  await expect(menu).toBeVisible();
  await shot(page, 'chart-orders-nine-charts');
  await menu.getByTestId('chart-order-cancel').first().click();
  await signed(page);
  await expect.poll(() => door.sent.length).toBe(1);
  expect(door.sent[0].kind).toBe('cancel_orders');
});

// Catches: Edit and Cancel on a resting row scrolled out of the panel or under another cell, so a press lands on nothing; where a pinned cell lands exists only in a browser.
test('desk at 2560x1440: a resting order in Recent orders is cancelled from its own row', async ({ page }) => {
  test.setTimeout(120_000);
  let door;
  await openLinkedDesk(page, 2560, 1440, async () => {
    door = await openDoor(page);
  });
  const recent = page.getByTestId('perps-recent-orders').first();
  const row = recent
    .locator('tbody tr[data-client-order-id]')
    .filter({ has: page.locator('td[data-status="open"]') })
    .first();
  await row.hover();
  const cancel = row.getByRole('button', { name: /^Cancel (Buy|Sell) / });
  await shot(page, 'recent-orders-2560-cancel');
  const [room, key] = [await recent.locator('.lt-table-scroll').boundingBox(), await cancel.boundingBox()];
  expect(key.x, 'the keys stay in the panel').toBeGreaterThan(room.x);
  expect(key.x + key.width, 'the keys stay in the panel').toBeLessThanOrEqual(room.x + room.width + 1);
  const id = await row.getAttribute('data-client-order-id');
  await cancel.click();
  await signed(page);
  await expect.poll(() => door.sent.length).toBe(1);
  expect(door.sent[0]).toMatchObject({ kind: 'cancel_orders', orders: [{ venueClientOrderId: id }] });
});

// Catches: the ladder's list of the trader's own orders only showing them, or closing on the way to its keys and taking the answer with it; which part closes when the pointer crosses the book exists only in a browser.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: a resting order is changed and cancelled from the ladder`, async ({ page }) => {
    test.setTimeout(120_000);
    let door;
    await openLinkedDesk(page, width, height, async () => {
      door = await openDoor(page);
    });
    const ladder = page.getByTestId('perps-depth').first();
    await ladder.getByTestId('perps-book-own-orders').click();
    const list = page.getByRole('dialog', { name: 'Your orders on BTC-PERP' });
    await expect(list.getByRole('listitem')).toHaveCount(HELD.length);
    await ladder.locator('.dp-pick').first().hover();
    await expect(list, 'crossing the book keeps the list').toBeVisible();
    await shot(page, `ladder-orders-${width}`);
    const change = await list.getByRole('button', { name: /^Edit Sell 0.2 / }).boundingBox();
    const room = await list.boundingBox();
    expect(change.x + change.width).toBeLessThanOrEqual(room.x + room.width);

    await list.getByRole('button', { name: /^Edit Sell 0.2 / }).click();
    await expect(page.getByTestId('venue-edit')).toBeVisible();
    await shot(page, `ladder-order-change-${width}`);
    await page.getByTestId('venue-edit').getByRole('button', { name: 'Close' }).click();
    expect(door.sent).toHaveLength(0);

    await list.getByRole('button', { name: /^Cancel Sell 0.2 / }).click();
    await signed(page);
    await expect.poll(() => door.sent.length).toBe(1);
    expect(door.sent[0]).toMatchObject({ kind: 'cancel_orders', orders: [{ symbol: MARKET, venueClientOrderId: idOf(2) }] });
    await expect(list.getByRole('listitem')).toHaveCount(HELD.length - 1);
    await shot(page, `ladder-order-cancelled-${width}`);
  });

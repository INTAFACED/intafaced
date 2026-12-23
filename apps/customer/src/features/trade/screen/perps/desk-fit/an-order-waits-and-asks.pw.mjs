import { openDesk, routeDeskAlerts, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, row, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SENTENCE = 'if btc closes the hour below 44k, close half';
const WAIT_ID = '0b8f6a5e-5d0b-4c57-9f5d-1f1d6a4d2c11';
const HALF_AT_44K = {
  symbol: 'BTC-PERP',
  direction: 'below',
  targetPrice: '44000',
  wait: {
    sentence: SENTENCE,
    frame: '1h',
    plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
    owner: null,
    held: '0.25',
  },
};
const at = (ms) => new Date(DEMO_NOW + ms).toISOString();
const shots = process.env.PERPS_FIT_SHOTS;
const picture = (page, name) => (shots ? page.screenshot({ path: `${shots}/wait-${name}.png` }) : null);
const reply = (route, data) => route.fulfill({ json: { result: { data } } });

/** The notify service as this walk needs it: it keeps the waiting order, and `happen` says that its candle closed. */
async function waitingWorld(page) {
  await venueAnswers(page);
  const alerts = await routeDeskAlerts(page);
  const world = { alerts, notices: [], answers: [] };
  world.wait = ({ symbol, direction, targetPrice, wait }) => {
    const alert = {
      id: WAIT_ID,
      userId: '00000000-0000-4000-8000-000000000001',
      marketId: symbol,
      market: { kind: 'venue', symbol },
      kind: 'price',
      direction,
      targetPrice,
      status: 'active',
      firedAt: null,
      createdAt: at(0),
      updatedAt: at(0),
      condition: 'crossing',
      name: null,
      message: null,
      extras: [],
      frequency: 'once',
      source: 'mark',
      fireCount: 0,
      lastFiredAt: null,
      stopReason: null,
      channels: null,
      webhookUrl: null,
      expiresAt: at(72 * 3_600_000),
      wait,
    };
    alerts.items.unshift(alert);
    return alert;
  };
  await page.route(/\/api\/notify\/trpc\/notify\.createWait(\?|$)/, (route) =>
    reply(route, { alert: world.wait(route.request().postDataJSON()) }),
  );
  await page.route(/\/api\/notify\/trpc\/notify\.answerWait(\?|$)/, (route) => {
    const { id, answer } = route.request().postDataJSON();
    world.answers.push(answer);
    const alert = alerts.items.find((one) => one.id === id);
    alert.wait = { ...alert.wait, answer };
    return reply(route, { alert });
  });
  await page.route(/\/api\/notify\/trpc\/notify\.list(\?|$)/, (route) => reply(route, { items: world.notices, nextCursor: null }));
  await page.route(/\/api\/notify\/trpc\/notify\.markRead(\?|$)/, (route) => {
    world.notices = [];
    return reply(route, { marked: 1 });
  });
  world.happen = () => {
    const [alert] = alerts.items;
    Object.assign(alert, { status: 'fired', firedAt: at(0), wait: { ...alert.wait, fired: { price: '43900', at: at(0), late: null } } });
    world.notices = [
      {
        id: '6f1c3c2e-8f43-4c8f-9a39-2b7a1f0e5d11',
        userId: alert.userId,
        kind: 'trade.wait.ready',
        titleKey: 'notify.wait.ready.title',
        bodyKey: 'notify.wait.closed.ready.body',
        title: 'It happened: review your BTC order',
        body: `BTC closed the hour at 43900, below 44000. You asked: “${SENTENCE}”. Nothing is sent until you confirm.`,
        params: { waitId: WAIT_ID, standing: 'ready' },
        href: `/trade/futures?symbol=BTC-PERP&wait=${WAIT_ID}`,
        severity: 'action',
        readAt: null,
        sourceSubject: 'intafaced.notify.wait.ready',
        sourceIdempotencyKey: `${WAIT_ID}:once`,
        createdAt: at(0),
      },
    ];
  };
  return world;
}

const orders = (page) =>
  page
    .getByTestId('venue-blotter')
    .getByRole('button', { name: /^(Open orders|Orders)/ })
    .first()
    .click();

async function asksThenReviews(page, world, size) {
  const waiting = page.getByTestId('waiting-order');
  await expect(waiting).toContainText(SENTENCE);
  await expect(waiting.getByRole('button', { name: `Stop: ${SENTENCE}` })).toBeVisible();
  expect(await waiting.evaluate((el) => el.scrollWidth - el.clientWidth), 'the row fits').toBeLessThanOrEqual(0);
  await picture(page, `listed-${size}`);
  world.happen();
  const question = page.locator('[data-slot="toast"]').filter({ hasText: 'review your BTC order' });
  await expect(question).toBeVisible({ timeout: 40_000 });
  await expect(waiting).toHaveAttribute('data-state', 'asks');
  await picture(page, `message-${size}`);
  expect(world.answers).toEqual([]);
  await question.getByRole('button', { name: 'Review order' }).click();
  const review = page.getByTestId('venue-close-review');
  await expect(review.locator('[data-line="close-size"]')).toHaveAttribute('data-value', '0.125');
  await picture(page, `review-${size}`);
  expect(world.answers).toEqual(['opened']);
  expect(page.url()).not.toContain('wait=');
  await expect(waiting, 'the desk stays as it was, on the same tab').toHaveCount(0);
  await expect(
    page
      .getByTestId('venue-blotter')
      .getByRole('button', { name: /^(Open orders|Orders)/ })
      .first(),
  ).toHaveAttribute('aria-pressed', 'true');
}

// Catches: a conditional sentence that acts at once, a waiting order nobody can find or stop, and a message that sends instead of asking.
test('a sentence with "if" waits, asks when it happens, and opens the review', async ({ page }) => {
  let world;
  const { input, sent } = await openWindow(page, { answers: async (on) => void (world = await waitingWorld(on)) });
  await input.fill('if btc closes the hour below 44k');
  await expect(page.locator('.finder-dialog .finder-results')).not.toContainText('Close half');
  await input.fill(SENTENCE);
  const asked = row(page, 'When Bitcoin closes an hour below 44,000.00: Close half of your Bitcoin long');
  await expect(asked).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('finder-say')).toContainText('Nothing is sent by itself');
  await picture(page, 'asked-1440');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect(page.locator('[data-slot="toast"]')).toContainText('This order waits');
  await orders(page);
  await asksThenReviews(page, world, '1440');
  expect(sent.filter((url) => !/notify/.test(url))).toEqual([]);
});

// Catches: a message opened from outside the app whose order is lost, because its first reads fail while the app still starts.
test('the link in the message opens the review, also when the first reads fail', async ({ page }) => {
  let world;
  await openDesk(page, 1440, 900, async () => {
    world = await waitingWorld(page);
    world.wait(HALF_AT_44K);
  });
  world.happen();
  const [{ href }] = world.notices;
  let refused = 0;
  await page.route(/\/api\/notify\/trpc\/notify\.alerts(\?|$)/, (route) => {
    refused += 1;
    return refused > 4
      ? route.fallback()
      : route.fulfill({ status: 503, json: { code: 'edge.upstream_unreachable', message: 'No answer.' } });
  });
  await page.goto(href);
  const review = page.getByTestId('venue-close-review');
  await expect(review.locator('[data-line="close-size"]')).toHaveAttribute('data-value', '0.125', { timeout: 40_000 });
  expect(refused).toBeGreaterThan(4);
  expect(world.answers).toEqual(['opened']);
  await expect(page.locator('[data-slot="toast"]').filter({ hasText: 'review your BTC order' })).toHaveCount(0);
  expect(page.url()).not.toContain('wait=');
  await picture(page, 'link-1440');
});

// Catches: a phone that answers the sentence with "No match", or gets the message and has no way to stop, review or answer it.
test('on a phone the same sentence waits, is listed, asks, and opens the same review', async ({ page }) => {
  let world;
  await openDesk(page, 390, 844, async () => {
    world = await waitingWorld(page);
  });
  await page.keyboard.press('Control+k');
  await page.locator('.finder-dialog input[name=global-search]').fill(SENTENCE);
  const asked = row(page, 'When Bitcoin closes an hour below 44,000.00: Close half of your Bitcoin long');
  await expect(page.getByTestId('finder-say')).toContainText('Nothing is sent by itself');
  expect(
    await asked.locator('.app-row__name').evaluate((el) => el.scrollWidth - el.clientWidth),
    'its words are not cut off',
  ).toBeLessThanOrEqual(1);
  await picture(page, 'asked-390');
  await asked.click();
  await expect(page.locator('[data-slot="toast"]')).toContainText('This order waits');
  await showPart(page, 'Positions');
  await orders(page);
  await asksThenReviews(page, world, '390');
});

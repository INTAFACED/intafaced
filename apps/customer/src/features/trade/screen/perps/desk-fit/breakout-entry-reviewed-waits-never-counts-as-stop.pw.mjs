import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, useDemoNode, venueAsks } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/breakout-${name}.png` }) : undefined;
const known = (value) => ({ known: true, value });
const usdc = (amount) => known({ asset: 'USDC', amount });

const sleepDiag = (page) => new Promise((r) => setTimeout(r, 4000));
async function routeVenue(page, held) {
  const on = (path, change) =>
    page.route(new RegExp(`/api/v1/venue/${path}(\\?|$)`), (route) => {
      const asked = route.request();
      const answer = demoAnswer(asked.url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ json: change(structuredClone(answer?.json), asked) });
    });
  await on('status', (json) => ({ ...json, entersOnTrigger: true }));
  await on('markets', (json) => ({
    ...json,
    value: json.value.map((one) => ({ ...one, triggerSources: ['mark'], mark: one.symbol === 'BTC-PERP' ? known('59990') : one.mark })),
  }));
  await on('orders/open', (json) => {
    const [seeded] = json.value;
    const waits = {
      ...seeded,
      venueClientOrderId: `0x${'43'.padStart(32, '0')}`,
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      timeInForce: 'IOC',
      price: '56715',
      amount: '0.02',
      filled: '0',
      remaining: '0.02',
      status: 'open',
      reduceOnly: false,
      locked: '0',
      origin: 'user',
      trigger: { price: '57000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
    };
    return { ...json, value: held.waits ? [waits, ...json.value.filter((one) => !one.trigger)] : json.value };
  });
  await on('preview', (_json, asked) => {
    const { intent } = asked.postDataJSON();
    const worth = Number(intent.amount) * Number(intent.price);
    const value = {
      symbol: intent.symbol,
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: (worth / 10).toFixed(6) },
      role: 'taker',
      venueFee: usdc((worth * 0.00045).toFixed(6)),
      builderFee: usdc((worth * 0.0001).toFixed(6)),
      atTrigger: { holds: { known: false } },
      perpetual: {
        leverageBps: 100_000,
        marginMode: 'cross',
        initialMargin: known((worth / 10).toFixed(6)),
        liquidationPrice: known('54270'),
      },
    };
    const at = new Date(DEMO_NOW).toISOString();
    return {
      venueId: demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id,
      asOf: at,
      value,
    };
  });
}

// Catches: the entry's fields or its review falling below the fold or cut on a 1440x900 desk, and a waiting sell under a long drawn as that long's stop on the list, the chart or the risk strip; each part's words are right alone and only the drawn desk shows them together.
test('desk at 1440x900: a breakout is asked, reviewed whole and sent by nobody, and one that waits is an entry everywhere, never a stop', async ({
  page,
}) => {
  const held = { waits: false };
  const asks = venueAsks(page);
  await openDesk(page, 1440, 900, async () => {
    await publishLiveFigures(page);
    await routeVenue(page, held);
  });
  const ticket = page.getByTestId('perps-ticket').first();
  page.on('console', (m) => console.log('DIAG console', m.type(), m.text().slice(0, 400)));
  page.on('response', async (r) => { if (/venue\/(preview|status|markets)/.test(r.url())) console.log('DIAG res', r.request().method(), r.url(), r.status(), (await r.text().catch(() => '')).slice(0, 900)); });
  await expect(page.getByTestId('venue-positions').first()).toBeVisible({ timeout: 30_000 });
  await ticket.getByTestId('venue-order-types').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Breakout entry' }).click();
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  const trigger = ticket.getByTestId('venue-trigger-price');
  await trigger.fill('50000');
  await trigger.blur();
  await expect(ticket.getByTestId('venue-ticket-fault-trigger')).toContainText('so this would buy at once');
  await expect(ticket.getByTestId('venue-entry-other-kind')).toBeInViewport({ ratio: 1 });
  await shot(page, 'wrong-side');
  await trigger.fill('61000');
  await trigger.blur();
  await expect(ticket.getByTestId('venue-ticket-fault-trigger')).toBeHidden();
  await shot(page, 'ticket');
  await ticket.getByRole('button', { name: 'Review long' }).click();
  const review = page.getByTestId('venue-review');
  await sleepDiag(page);
  console.log('DIAG ticket', JSON.stringify(await ticket.innerText()));
  console.log('DIAG dialogs', JSON.stringify(await page.locator('dialog,[role=dialog]').allInnerTexts()));
  console.log('DIAG asks', JSON.stringify(asks));
  await shot(page, 'pressed');
  await expect(review.locator('[data-line="entry-when"]')).toHaveText('The mark price rises to 61,000 USDC');
  await expect(review.locator('[data-line="entry-then"]')).toContainText('Buys 0.01 BTC at market, at most at');
  await expect(review.getByRole('button', { name: /^(Add to|Open) / })).toBeInViewport({ ratio: 1 });
  await shot(page, 'review');
  expect(asks.previews.at(-1)).toMatchObject({ trigger: { price: '61000', role: 'stop_loss' }, reduceOnly: false });
  expect(asks.sent).toEqual([]);

  held.waits = true;
  await page.reload();
  const blotter = page.getByTestId('venue-blotter').first();
  await expect(page.getByTestId('venue-positions').first()).toBeVisible({ timeout: 30_000 });
  await blotter.getByRole('button', { name: 'Open orders', exact: true }).click();
  const row = blotter.locator('tr').filter({ hasText: '57,000' }).first();
  await expect(row).toContainText('Breakout 57,000');
  await expect(row).not.toContainText(/stop/i);
  await expect(row.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /^Edit/ })).toHaveCount(0);
  await shot(page, 'waiting');
  const risk = page.getByTestId('venue-risk-strip').first();
  await risk.locator('summary').click();
  await expect(risk.getByTestId('venue-risk-no-stop')).toContainText('BTC-PERP');
});

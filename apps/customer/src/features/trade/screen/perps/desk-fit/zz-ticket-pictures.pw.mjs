import path from 'node:path';
import { expect, test } from '@playwright/test';
import { boxOf, connectDeskWallet, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shots = process.env.PERPS_FIT_SHOTS;
const known = (value) => ({ known: true, value });

async function answerPreviews(page) {
  const venueId = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.venue.id;
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const value = answer.json.value.map((market) => ({ ...market, triggerSources: ['mark'] }));
    return route.fulfill({ status: answer.status, json: { ...answer.json, value } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    return route.fulfill({
      json: {
        venueId,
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
}

const soft = (does) => does.catch((error) => console.log('NOT DONE', String(error).split('\n')[0]));
for (const [w, h] of [
  [1440, 900],
  [2560, 1300],
])
  test(`pictures of the ticket at ${w}`, async ({ page }) => {
    test.setTimeout(120_000);
    await openDesk(page, w, h, () => answerPreviews(page));
    const ticket = page.getByTestId('perps-ticket');
    const shoot = (name) => ticket.screenshot({ path: path.join(shots, `t-${w}-${name}.png`) });
    const click = (loc) => soft(loc.click({ timeout: 4_000 }));
    const fill = (id, value) => soft(ticket.getByTestId(id).fill(value, { timeout: 4_000 }));
    await shoot('0-rest');
    await fill('perps-ticket-size', '0.01');
    await fill('perps-ticket-price', '58000');
    await click(ticket.getByRole('button', { name: '% from entry', exact: true }));
    await fill('venue-ticket-take_profit', '5');
    await fill('venue-ticket-stop_loss', '2');
    await shoot('1-exits-percent');
    await click(ticket.getByRole('button', { name: 'USDC won or lost', exact: true }));
    await fill('venue-ticket-take_profit', '50');
    await fill('venue-ticket-stop_loss', '20');
    await shoot('2-exits-money');
    await soft(ticket.getByTestId('perps-ticket-unit').selectOption({ index: 1 }, { timeout: 4_000 }));
    await shoot('3-size-unit-chosen');
    await fill('perps-ticket-size', '500');
    await shoot('4-size-dollars');
    await click(ticket.getByRole('button', { name: '25%', exact: true }));
    await shoot('5-size-share');
    await click(ticket.getByRole('button', { name: 'Market', exact: true }));
    await shoot('6-market');
    await click(ticket.locator('[data-lit-part="sides"]').getByRole('button', { name: 'Short' }));
    await shoot('7-short');
    await click(ticket.getByRole('button', { name: 'Limit', exact: true }));
    await soft(ticket.getByTestId('perps-ticket-unit').selectOption({ index: 0 }, { timeout: 4_000 }));
    await click(ticket.getByRole('button', { name: 'Price', exact: true }));
    await fill('venue-ticket-take_profit', '57000');
    await fill('venue-ticket-stop_loss', '60000');
    await fill('perps-ticket-size', '0.00002');
    await fill('perps-ticket-price', '58900');
    await click(ticket.getByRole('button', { name: /^Review/ }));
    await expect(ticket.getByRole('alert').first())
      .toBeVisible({ timeout: 8_000 })
      .catch(() => {});
    await shoot('8-refused');
    await page.screenshot({ path: path.join(shots, `t-${w}-9-desk.png`) });
  });

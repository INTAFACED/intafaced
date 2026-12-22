import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const at = (page, ms) => page.clock.setFixedTime(new Date(DEMO_NOW + ms));
const priceOf = (page) => page.getByTestId('perps-chart').getByTestId('perps-chart-last');

async function tradesAt(page, price) {
  await page.route(/\/api\/v1\/venue\/trades(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    const [first, ...rest] = answer.json.value;
    return route.fulfill({
      status: answer.status,
      json: { ...answer.json, value: [{ ...first, price: price(), tradeId: `${first.tradeId}-${price()}` }, ...rest] },
    });
  });
}

test('desk at 1440x900: the price stream freezes without closing, and the desk drops it, reads the real price and opens a new one', async ({
  page,
}) => {
  let read = '60001';
  let frozen = false;
  let asked = 0;
  const streams = [];
  await openDesk(page, 1440, 900, async () => {
    await tradesAt(page, () => read);
    await page.routeWebSocket(/\/ws\/stream/, (ws) => {
      streams.push(ws);
      ws.onMessage((raw) => {
        const op = JSON.parse(raw);
        if (op.op === 'resync') asked += 1;
        if (frozen) return;
        const results = op.channels.map((c, i) => ({ i, ch: c.ch, market: c.market, ok: c.ch === 'trades' }));
        ws.send(JSON.stringify({ op: 'ack', for: op.op, id: op.id, results }));
        if (op.op !== 'subscribe') return;
        for (const c of op.channels.filter((one) => one.ch === 'trades')) {
          const print = {
            type: 'trade',
            marketId: c.market,
            tradeId: 'stream-1',
            price: '60777',
            quantity: '0.1',
            side: 'buy',
            ts: new Date(DEMO_NOW + 1_000).toISOString(),
          };
          ws.send(JSON.stringify({ ch: 'trades', market: c.market, data: print }));
        }
      });
    });
  });
  await expect(priceOf(page)).toHaveText('60,777');

  frozen = true;
  read = '61234.5';
  const before = streams.length;
  await at(page, 12_000);
  await expect.poll(() => asked).toBe(1);
  await at(page, 20_000);
  await expect(priceOf(page)).not.toHaveText('60,777');
  await expect.poll(() => streams.length).toBeGreaterThan(before);
});

test('desk at 1440x900: the network goes, the desk says so once and keeps the typed order; it returns and everything catches up by itself', async ({
  page,
}) => {
  let gone = false;
  let price = '60001';
  await openDesk(page, 1440, 900, async () => {
    await tradesAt(page, () => price);
    await page.route(/\/api\//, (route) => (gone ? route.abort('internetdisconnected') : route.fallback()));
    await page.route(
      (url) => url.port !== '' && /^\/(info|exchange)?$/.test(url.pathname),
      (route) => (gone && route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()),
    );
  });
  await page.evaluate(() => void (window.__sameDesk = true));
  await expect(priceOf(page)).toHaveText('60,001');
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await ticket.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57125');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.37');

  gone = true;
  await page.context().setOffline(true);
  const told = page.getByTestId('venue-read-problem').filter({ hasText: 'You’re offline' });
  await expect(told).toHaveCount(1);
  await expect(page.getByTestId('venue-read-problem')).toHaveCount(1);
  await at(page, 45_000);
  await expect(priceOf(page)).toHaveText('—');
  await expect(ticket).not.toContainText('not published by this venue');
  await expect(told).toHaveCount(1);

  gone = false;
  price = '61234.5';
  await page.context().setOffline(false);
  await expect(priceOf(page)).toHaveText('61,234.5');
  await expect(told).toHaveCount(0);
  await expect(ticket.getByRole('textbox', { name: 'Price', exact: true })).toHaveValue('57125');
  await expect(ticket.getByRole('textbox', { name: /^Size/ })).toHaveValue('0.37');
  expect(await page.evaluate(() => window.__sameDesk)).toBe(true);
});

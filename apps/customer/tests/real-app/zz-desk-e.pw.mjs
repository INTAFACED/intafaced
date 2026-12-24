// World: book, restart
import { test, expect } from './journey.mjs';
import { still, setUp, walker, say, mark, held, record, nf } from './zz-desk-walk.mjs';

setUp(test);
test('the new desk on play money: a reload while sending, an answer that is lost, a chart that waits its turn', async ({ browser }) => {
  test.setTimeout(900_000);
  await mark('ETH-PERP', 3000);
  await mark('BTC-PERP', 60000);
  const w = await walker(browser, { file: 'e' });
  const { page, owner, step } = w;
  const size = async () => (await held(owner)).positions.map((p) => p.split(' ').slice(0, 3).join(' ')).join(', ');
  const until = (words) => expect.poll(size, { timeout: 30_000 }).toBe(words);
  const orders = async () =>
    (await record(owner, '/order-history')).map((o) => `${o.order.side} ${o.order.amount} ${o.order.trigger?.role ?? 'entry'}`);
  const send = async (one) => {
    await nf.fillTicket(page, one);
    await still(page);
    const { sends, words } = await nf.review(nf.theTrade(page));
    say('   review:', sends, words.replace(/\s*\n\s*/g, ' · ').slice(0, 260));
    await page
      .locator('dialog.review')
      .getByRole('button', { name: /^Confirm / })
      .click();
  };
  /** Presses what the ticket still asks for, until a trade can be reviewed. */
  const allowAgain = async () => {
    const button = page.locator('form[aria-label^="Order for"] .orderAction button');
    for (let i = 0; i < 6; i += 1) {
      await still(page);
      const words = (await button.first().innerText()).replace(/\s+/g, ' ');
      say('   the ticket asks:', words);
      if (/Review/.test(words)) return;
      await button.first().click();
    }
  };
  await step('allow trading', async () => {
    await w.allow();
  });
  await step('the first trade, which sets the leverage too', async () => {
    await send({ market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2850' });
    await until('long 0.1 ETH-PERP');
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('a reload while sending', async () => {
    const before = await orders();
    const sent = [];
    let gone = () => {};
    const reloaded = new Promise((done) => {
      gone = done;
    });
    await page.route('**/api/v1/venue/submit', async (route) => {
      const answer = await route.fetch();
      sent.push(answer.status());
      await reloaded;
      await route.fulfill({ response: answer }).catch(() => {});
    });
    await send({ market: 'ETH-PERP', side: 'long', size: '0.05', stop: '2850' });
    await until('long 0.15 ETH-PERP');
    say('   the exchange has it, the desk says:', await w.windows(), 'sent', sent);
    await page.reload();
    gone();
    await page.unroute('**/api/v1/venue/submit');
    await nf.expectFront(page, 'next');
    await still(page, { quiet: 4_000, within: 40_000 });
    await w.pic('after-the-reload');
    say('   after the reload:', await w.windows(), '| ticket:', await w.ticket());
    say('   orders before', before, 'after', await orders());
    await w.away();
    await w.compare();
    await allowAgain();
    await w.away();
    await until('long 0.15 ETH-PERP');
    await w.compare();
  });
  await step('the answer is lost after the exchange got the order', async () => {
    const before = await orders();
    let sent = 0;
    await page.route('**/api/v1/venue/submit', async (route) => {
      sent += 1;
      if (sent > 1) return route.continue();
      await route.fetch();
      return route.abort('connectionreset');
    });
    await send({ market: 'ETH-PERP', side: 'long', size: '0.02', stop: '2850' });
    await until('long 0.17 ETH-PERP');
    await still(page, { quiet: 4_000, within: 40_000 });
    say('   the desk says:', await w.windows(), 'sent', sent);
    await w.pic('answer-lost');
    say('   orders before', before.length, 'after', (await orders()).length);
    await page.unroute('**/api/v1/venue/submit');
    await w.away();
    await w.compare();
  });
  await step('stop to entry, typed first', async () => {
    await mark('ETH-PERP', 3100);
    await expect(page.locator('table.openPositions tbody')).toContainText('3,100', { timeout: 30_000 });
    await w.type('eth stop to entry');
    await w.pic('typed');
    await w.away();
  });
  await step('charts that wait their turn, in the command window and on the desk', async () => {
    let on = true;
    const asked = [];
    await page.route('**/api/v1/venue/candles**', async (route) => {
      const q = new URL(route.request().url()).searchParams;
      asked.push(`${q.get('symbol')} ${q.get('interval')} ${on ? 'held' : 'through'}`);
      if (!on) return route.continue();
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'ExchangeNotAvailable',
          intafacedCode: 'trade.venue.venue_down',
          message: "The real market's history is on its way.",
          retryAfterSeconds: 2,
          requestId: 'walk',
        }),
      });
    });
    const main = page.locator('section.strip button b:visible').first();
    await main.click();
    await page.getByRole('combobox').fill('AVAX');
    await page.keyboard.press('Enter');
    await expect(main).toHaveText('AVAX-PERP', { timeout: 30_000 });
    await still(page, { quiet: 1_000, within: 4_000 });
    const words = async () =>
      (await page.locator('body').innerText()).split('\n').filter((l) => /reach|loading|on its way|waits|history|Reading/i.test(l));
    say('   while held:', await words());
    await w.pic('chart-held');
    on = false;
    await still(page, { quiet: 4_000, within: 20_000 });
    say('   when it is there:', await words(), 'asked', asked.length, asked.slice(-4));
    await w.pic('chart-came');
    await page.unroute('**/api/v1/venue/candles**');
  });
  await step('close all', async () => {
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await w.confirm();
    await expect.poll(async () => (await held(owner)).positions.length, { timeout: 30_000 }).toBe(0);
    await still(page);
    await w.away();
    await w.compare();
  });
  await w.done();
});

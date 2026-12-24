// World: book, restart
import { test, expect } from './journey.mjs';
import { still, setUp, walker, say, mark, held, nf } from './zz-desk-walk.mjs';

setUp(test);
test('the new desk on play money: orders that wait, smallest sizes and price steps', async ({ browser }) => {
  test.setTimeout(1_500_000);
  await mark('ETH-PERP', 3000);
  await mark('BTC-PERP', 60000);
  const w = await walker(browser, { file: 'b' });
  const { page, owner, step } = w;
  const form = page.getByRole('form', { name: /^Order for / });
  const until = (what, ms = 30_000) => expect.poll(async () => what(await held(owner)), { timeout: ms }).toBe(true);
  await step('allow trading', async () => {
    await w.allow();
    await w.compare();
  });

  const tries = async (name, trade, more = async () => {}) =>
    step(name, async () => {
      await nf.fillTicket(page, trade);
      await more();
      await still(page);
      const button = form.locator('button[type="submit"]');
      say('   ticket:', await w.ticket(), '| can be pressed:', await button.isEnabled().catch(() => 'no button'));
      if (await button.isEnabled().catch(() => false)) {
        await button.click();
        await w.confirm();
        await still(page);
      }
    });
  const eth = { market: 'ETH-PERP', side: 'long', stop: '2850' };
  await tries('smaller than the smallest order: 0.0033 ETH, worth 9.90', { ...eth, size: '0.0033' });
  await tries('just the smallest order: 0.0034 ETH, worth 10.20', { ...eth, size: '0.0034' });
  await step('half of a position that is too small to halve', async () => {
    await w.away();
    await w.compare();
    await nf.closeHalf(page, 'ETH-PERP').button.click();
    await w.confirm();
    await w.away();
  });
  await step('close it', async () => {
    await w.through(nf.closeAll(page, 'ETH-PERP'));
    await until((h) => h.positions.length === 0);
    await w.away();
  });
  await tries('a size finer than the step: 0.00345 ETH', { ...eth, size: '0.00345' });
  await tries('a stop with six figures: 2850.12', { ...eth, size: '0.1', stop: '2850.12' });
  await tries('a limit with six figures: 2950.55', { ...eth, size: '0.1', price: '2950.55' });
  await tries('a stop on the wrong side: 3100', { ...eth, size: '0.1', stop: '3100' });
  await tries('BTC limit at 59001.5, six figures', { market: 'BTC-PERP', side: 'long', size: '0.01', price: '59001.5', stop: '58000' });
  await tries('BTC limit at 59001, whole dollars', { market: 'BTC-PERP', side: 'long', size: '0.01', price: '59001', stop: '58000' });
  await step('cancel it', async () => {
    await w.compare();
    await w.through(nf.cancel(page, '59001'));
    await until((h) => h.orders.length === 0);
    await w.away();
  });

  await tries('a limit that rests, with stop and target', { ...eth, size: '0.1', price: '2900', stop: '2800' }, async () => {
    await form.getByRole('button', { name: '+ Target', exact: true }).click();
    await form.locator('.field[data-label="Target price"] input').fill('3200');
  });
  const change = async (shown, name, value) => {
    await w.away();
    await w.orders();
    await w.orderAt(shown).getByRole('button', { name: shown, exact: true }).click();
    const card = page.getByRole('dialog');
    await card.locator(`.field[data-label="${name}"] input`).fill(value);
    await still(page);
    say('   its window:', await w.windows());
    await card.getByRole('button', { name: 'Review change', exact: true }).click();
    await w.confirm();
    await still(page);
    await w.away();
    await w.compare();
  };
  await step('change its price', () => change('2,900.0', 'Price', '2880'));
  await step('change its size', () => change('2,880.0', 'Size', '0.05'));
  await step('it fills when the price gets there, and its stop and target stand', async () => {
    await mark('ETH-PERP', 2870);
    await until((h) => h.positions.length === 1, 45_000);
    await still(page);
    await w.compare();
    await mark('ETH-PERP', 3000);
  });
  const limitClose = async (share) => {
    await w.away();
    await still(page);
    const only = form.locator('label', { hasText: 'Reduce only' }).locator('input');
    if (!(await only.isChecked())) await only.check();
    await form.getByRole('button', { name: 'limit', exact: true }).click();
    await form.locator('.field[data-label="Limit price"] input').fill('3100');
    await form.locator('.field[data-label="Close"] input').fill(share);
    await still(page);
    say('   ticket:', await w.ticket());
    await form.locator('button[type="submit"]').click();
    await w.confirm();
    await still(page);
    await w.away();
    await w.compare();
  };
  await step('close all of it with a limit, while its stop and target rest', () => limitClose('100'));
  await step('take the target off, then close all of it with a limit', async () => {
    await page
      .locator('table.openPositions tbody tr')
      .getByRole('button', { name: /^Edit .* exits$/ })
      .click();
    const card = page.getByRole('dialog');
    await card.locator('.field[data-label="Take profit"] input').fill('');
    await card.getByRole('button', { name: 'Review exits', exact: true }).click();
    await w.confirm();
    await still(page);
    await limitClose('100');
  });
  await step('cancel all orders', async () => {
    await w.orders();
    await page.getByRole('button', { name: 'Cancel all', exact: true }).click();
    await w.confirm();
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('close', async () => {
    await w.through(nf.closeAll(page, 'ETH-PERP'));
    await until((h) => h.positions.length === 0);
    await w.away();
  });

  await tries('post only', { ...eth, size: '0.1', price: '2900', stop: '2800' }, async () => {
    const lasts = form.locator('.expires select');
    say('   how long it lasts:', await lasts.locator('option').allInnerTexts());
    await lasts.selectOption({ label: 'Post only' });
  });
  await step('cancel the post only one', async () => {
    await w.away();
    await w.orders();
    await w
      .orderAt('2,900.0')
      .getByRole('button', { name: /^Cancel / })
      .click();
    await w.confirm();
    await until((h) => h.orders.length === 0);
    await w.away();
    await w.compare();
  });
  await tries('post only at a price that would trade at once', { ...eth, size: '0.1', price: '3010' }, async () => {
    await form.locator('.expires select').selectOption({ label: 'Post only' });
  });
  await step('nothing came of it', async () => {
    await w.away();
    await w.compare();
  });

  // ⌘K: orders that wait
  await step('an order that waits and asks', async () => {
    await mark('ETH-PERP', 3000);
    await expect(page.locator('section.strip')).toContainText('3,000', { timeout: 30_000 });
    await w.type('if eth falls to 2950, long eth risk 25 stop 2850', { enter: true });
    await still(page);
    say('   windows:', await w.windows());
    await w.away();
    await w.orders();
    say('   rows:', await w.table('openOrders'));
    const began = Date.now();
    await mark('ETH-PERP', 2945);
    await page.locator('.waitReady').waitFor({ timeout: 60_000 });
    say('   it asked after ms:', Date.now() - began, '|', (await page.locator('.waitReady').innerText()).replace(/\s*\n\s*/g, ' · '));
    await w.pic('it-asks');
    say('   the exchange before the yes:', await held(owner));
    await page.locator('.waitReady .waitGo').click();
    await w.confirm();
    await until((h) => h.positions.length === 1);
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('one that sends itself, closing half', async () => {
    await w.type('if eth rises to 3050, close half eth');
    await page.keyboard.press('Control+K');
    await still(page);
    say('   actions:', await page.locator('.inkmenu .k-act').allInnerTexts());
    await page.locator('.inkmenu .k-act', { hasText: 'Send it by itself' }).click();
    await still(page);
    say('   asks:', await w.windows());
    await page.getByRole('button', { name: /Let it wait/ }).click();
    await still(page);
    await w.away();
    await w.orders();
    say('   rows:', await w.table('openOrders'));
    const [before] = (await held(owner)).positions;
    await mark('ETH-PERP', 3055);
    await until((h) => h.positions[0] !== before && h.positions.length === 1, 60_000);
    await still(page);
    await w.compare();
  });
  await step('one whose price is taken away', async () => {
    await w.type('if eth falls to 2900, long eth risk 25 stop 2800', { enter: true });
    await still(page);
    await w.away();
    await w.orders();
    say('   rows:', await w.table('openOrders'));
    await page.getByRole('button', { name: 'Take away' }).first().click();
    await still(page);
    say('   rows after:', await w.table('openOrders'));
  });
  await step('an entry that waits at the exchange', async () => {
    await w.type('buy eth above 3100 risk 25 stop 3000');
    await w.away();
    const names = await form.getByRole('button').allInnerTexts();
    say('   buttons of the ticket:', names);
  });
  await w.done();
});

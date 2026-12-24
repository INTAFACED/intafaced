// World: book, restart
import { test, expect } from './journey.mjs';
import { setUp, walker, say, mark, held, record, nf } from './zz-desk-walk.mjs';

setUp(test);
test('the new desk on play money: open, move, halve, close', async ({ browser }) => {
  test.setTimeout(1_500_000);
  await mark('ETH-PERP', 3000);
  await mark('BTC-PERP', 60000);
  const w = await walker(browser, { file: 'a' });
  const { page, owner, step } = w;
  const row = (coin) =>
    page.locator('table.openPositions tbody tr').filter({ has: page.locator('.marketLink b', { hasText: new RegExp(`^${coin}$`) }) });
  const until = (what, ms = 30_000) => expect.poll(async () => what(await held(owner)), { timeout: ms }).toBe(true);

  await step('allow trading', async () => {
    const asked = [];
    page.on('console', (m) => m.type() === 'error' && asked.push(m.text().slice(0, 160)));
    await nf.openToTrade(page, w.who, w.privateKey);
    say('   ticket:', await w.ticket(), '| console errors:', asked.slice(0, 5));
    say('   signed by the wallet:', 'see requests');
    await w.compare();
  });

  await step('buy with a stop and a target', async () => {
    await nf.fillTicket(page, { market: 'ETH-PERP', side: 'long', size: '0.2', stop: '2850' });
    const form = page.getByRole('form', { name: /^Order for / });
    await form.getByRole('button', { name: '+ Target', exact: true }).click();
    await form.locator('.field[data-label="Target price"] input').fill('3200');
    await page.waitForTimeout(1500);
    say('   ticket:', await w.ticket(), '| fee shown', await nf.feeShown(page));
    await w.through(nf.theTrade(page));
    await until((h) => h.positions.length === 1);
    say(
      '   fills:',
      (await record(owner, '/fills', { since: new Date(0).toISOString() })).map(
        (f) => `${f.side} ${f.amount} at ${f.price} fee ${f.venueFee} ours ${f.builderFee}`,
      ),
    );
    await page.waitForTimeout(5000);
    await w.away();
    await w.compare();
  });

  await step('move the stop with S', async () => {
    await w.away();
    await row('ETH').locator('td').nth(4).click();
    await page.keyboard.press('s');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Shift+ArrowUp');
    await page.waitForTimeout(300);
    say('   row:', await w.table('openPositions'));
    await page.keyboard.press('Enter');
    await w.confirm();
    await page.waitForTimeout(3000);
    await w.compare();
  });

  await step('move the stop to break-even with S and E while it is not in profit', async () => {
    await w.away();
    await row('ETH').locator('td').nth(4).click();
    await page.keyboard.press('s');
    await page.keyboard.press('e');
    await page.waitForTimeout(500);
    say('   row:', await w.table('openPositions'), await w.windows());
    await page.keyboard.press('Escape');
  });

  await step('drag the stop on the chart', async () => {
    await w.away();
    const canvas = page.locator('.chart canvas, canvas').first();
    const found = await page.evaluate(() => {
      const host = [...document.querySelectorAll('canvas')]
        .map((c) => c.getBoundingClientRect())
        .sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return { x: host.x, y: host.y, w: host.width, h: host.height };
    });
    say(
      '   marks:',
      await page.locator('.markKeys button').evaluateAll((all) => all.map((one) => one.ariaLabel)),
      'canvas',
      found,
      await canvas.count(),
    );
    const x = found.x + found.w * 0.45;
    const hits = [];
    for (let y = found.y + 10; y < found.y + found.h - 10; y += 3) {
      await page.mouse.move(x, y);
      const cursor = await page.evaluate(
        ([px, py]) => {
          for (let one = document.elementFromPoint(px, py); one; one = one.parentElement) if (one.style.cursor) return one.style.cursor;
          return '';
        },
        [x, y],
      );
      if (cursor === 'ns-resize') hits.push(y);
    }
    const groups = hits.reduce((all, y) => (all.length && y - all.at(-1).at(-1) <= 4 ? (all.at(-1).push(y), all) : [...all, [y]]), []);
    say(
      '   lines that can be dragged at y:',
      groups.map((g) => g[Math.floor(g.length / 2)]),
    );
    // the stop of a long lies lowest
    const y = groups.at(-1)?.[Math.floor(groups.at(-1).length / 2)];
    if (!y) throw new Error('no line could be grabbed');
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(x, y - i * 2);
    await page.waitForTimeout(400);
    await w.pic('while-dragging');
    await page.mouse.up();
    await w.confirm();
    await page.waitForTimeout(3000);
    await w.compare();
  });

  await step('take the target off and set another in the window', async () => {
    const one = await nf.anotherStop(page, 'ETH-PERP', '2890');
    await page.getByRole('dialog').locator('.field[data-label="Take profit"] input').fill('3300');
    await w.through(one);
    await page.waitForTimeout(3000);
    await w.compare();
  });

  await step('half, by a tap', async () => {
    await w.through(nf.closeHalf(page, 'ETH-PERP'));
    await until((h) => /^long 0\.10* /.test(h.positions[0] ?? ''));
    await page.waitForTimeout(4000);
    await w.away();
    await w.compare();
  });

  const holds = async (button, done) => {
    await w.away();
    await button.waitFor();
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(1200);
    const began = Date.now();
    await page.mouse.down();
    let after = null;
    for (let i = 0; i < 40 && after === null; i += 1) {
      await page.waitForTimeout(100);
      if (i === 6) await w.pic('while-holding');
      if (done(await held(owner))) after = Date.now() - began;
    }
    await page.mouse.up();
    say('   held down, done after ms:', after, '| windows:', await w.windows());
  };
  await step('half, by holding', async () => {
    await holds(row('ETH').getByRole('button', { name: /^Close half of / }), (h) => /^long 0\.050* /.test(h.positions[0] ?? ''));
    await page.waitForTimeout(3000);
    await w.compare();
  });
  await step('a tap that is let go at once closes nothing', async () => {
    const before = await held(owner);
    await w.away();
    const button = row('ETH').getByRole('button', { name: 'Close', exact: true });
    const box = await button.boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.waitForTimeout(1200);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.up();
    await page.waitForTimeout(2500);
    say('   same position:', JSON.stringify((await held(owner)).positions) === JSON.stringify(before.positions), await w.windows());
    await w.away();
  });
  await step('close, by holding', async () => {
    await holds(row('ETH').getByRole('button', { name: 'Close', exact: true }), (h) => h.positions.length === 0);
    await page.waitForTimeout(4000);
    await w.away();
    await w.compare();
  });

  await step('sell with a stop and a target', async () => {
    await nf.fillTicket(page, { market: 'BTC-PERP', side: 'short', size: '0.01', stop: '62000' });
    const form = page.getByRole('form', { name: /^Order for / });
    const more = form.getByRole('button', { name: '+ Target', exact: true });
    if (await more.count()) await more.click();
    await form.locator('.field[data-label="Target price"] input').fill('57000');
    await page.waitForTimeout(1000);
    say('   ticket:', await w.ticket());
    await w.through(nf.theTrade(page));
    await until((h) => h.positions.length === 1);
    await page.waitForTimeout(4000);
    await w.away();
    await w.compare();
  });
  await step('add to it, with its own stop', async () => {
    await nf.fillTicket(page, { market: 'BTC-PERP', side: 'short', size: '0.005', stop: '61500' });
    await page.waitForTimeout(1000);
    await w.through(nf.theTrade(page));
    await page.waitForTimeout(4000);
    await w.away();
    await w.compare();
  });
  await step('a second position, then close all', async () => {
    await nf.fillTicket(page, { market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2900' });
    await w.through(nf.theTrade(page));
    await until((h) => h.positions.length === 2);
    await page.waitForTimeout(3000);
    await w.away();
    await w.compare();
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await w.confirm();
    await until((h) => h.positions.length === 0 && h.orders.length === 0);
    await page.waitForTimeout(4000);
    await w.away();
    await w.compare();
  });

  await step('close by a tap', async () => {
    await nf.fillTicket(page, { market: 'ETH-PERP', side: 'long', size: '0.1', stop: '2900' });
    await w.through(nf.theTrade(page));
    await until((h) => h.positions.length === 1);
    await w.through(nf.closeAll(page, 'ETH-PERP'));
    await until((h) => h.positions.length === 0 && h.orders.length === 0);
  });

  await step('leverage: the liquidation price before and after', async () => {
    await nf.fillTicket(page, { market: 'ETH-PERP', side: 'long', size: '3', stop: '2950' });
    await page.waitForTimeout(1500);
    say('   ticket:', await w.ticket());
    await w.through(nf.theTrade(page));
    await until((h) => h.positions.length === 1);
    await page.waitForTimeout(3000);
    await w.away();
    await w.compare();
    await row('ETH')
      .getByRole('button', { name: /^Edit .* exits$/ })
      .click();
    const card = page.getByRole('dialog');
    await card.locator('summary', { hasText: 'Margin and leverage' }).click();
    say('   position window:', await w.windows());
    await card
      .locator('select[aria-label="Margin mode"]')
      .selectOption('isolated')
      .catch((e) => say('   margin mode:', String(e).slice(0, 120)));
    await card.getByRole('button', { name: 'Review leverage' }).click();
    await w.confirm();
  });
  await step('turn it around', async () => {
    await w.away();
    await row('ETH')
      .getByRole('button', { name: /^Reverse/ })
      .click();
    await w.confirm();
    await page.waitForTimeout(3000);
    await w.away();
    await w.compare();
  });
  await step('the price reaches the stop', async () => {
    const [one] = (await held(owner)).positions;
    say('   before:', one);
    const edit = row('ETH').getByRole('button', { name: /^Edit .* exits$/ });
    await edit.click();
    const card = page.getByRole('dialog');
    await card.locator('.field[data-label="Stop loss"] input').fill(one.startsWith('long') ? '2950' : '3050');
    await card.getByRole('button', { name: 'Review exits', exact: true }).click();
    await w.confirm();
    await w.away();
    await mark('ETH-PERP', one.startsWith('long') ? 2940 : 3060);
    await until((h) => h.positions.length === 0, 60_000);
    await page.waitForTimeout(6000);
    await w.compare();
    say('   page says:', (await page.locator('.after').allInnerTexts()).join(' / ').replace(/\s+/g, ' ').slice(0, 600));
  });
  await w.done();
});

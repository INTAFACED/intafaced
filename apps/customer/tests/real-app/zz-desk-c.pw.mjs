// World: book, restart
import { test, expect } from './journey.mjs';
import { still, setUp, walker, say, mark, held, record, nf } from './zz-desk-walk.mjs';
import { testVenue } from './venue.mjs';

setUp(test);
test('the new desk on play money: typed, shared, taken, and what can hurt', async ({ browser }) => {
  test.setTimeout(1_500_000);
  await mark('ETH-PERP', 3000);
  await mark('BTC-PERP', 60000);
  const w = await walker(browser, { file: 'c' });
  const { page, owner, step } = w;
  const until = (what, ms = 30_000) => expect.poll(async () => what(await held(owner)), { timeout: ms }).toBe(true);
  await step('allow trading', async () => {
    const { body } = await testVenue('/markets', { account: null }).catch((e) => ({ body: String(e) }));
    say(
      '   markets:',
      (body?.value ?? []).map(
        (m) =>
          `${m.symbol} ${m.mark?.value ?? ''} lot ${m.lotSize} tick ${m.tickSize} ${m.maxLeverageBps / 10000}x ${m.marginModes?.join('/')}`,
      ),
    );
    await w.allow();
    await w.compare();
  });
  await step('a typed trade', async () => {
    await w.type('long eth risk 25 stop 2850', { enter: true });
    await w.confirm({ double: true });
    await until((h) => h.positions.length === 1);
    say(
      '   fills:',
      (await record(owner, '/fills', { since: new Date(0).toISOString() })).map(
        (f) => `${f.side} ${f.amount} at ${f.price} fee ${f.venueFee} ours ${f.builderFee}`,
      ),
    );
    await still(page);
    await page.getByRole('button', { name: /^Show ETH/ }).click();
    await expect(page.locator('section.strip')).toContainText('ETH-PERP', { timeout: 30_000 });
    await w.away();
    await w.compare();
  });
  await step('typed: close half', async () => {
    await w.type('close half', { enter: true });
    await w.confirm();
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('typed: stop to entry, in profit', async () => {
    await mark('ETH-PERP', 3100);
    await expect(page.locator('table.openPositions tbody')).toContainText('3,100', { timeout: 30_000 });
    await w.type('stop to entry', { enter: true });
    await w.confirm();
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('what can hurt me, with a coin', async () => {
    await w.type('what can hurt me');
    await w.risk();
    await w.away();
  });
  await step('a stock, with a stop', async () => {
    const { body } = await testVenue('/markets', { account: null });
    const one = (body.value ?? []).find((m) => /TSLA/.test(m.symbol)) ?? (body.value ?? []).find((m) => m.symbol.includes(':'));
    say(
      '   stock:',
      one && {
        symbol: one.symbol,
        mark: one.mark,
        lot: one.lotSize,
        modes: one.marginModes,
        marginAccount: one.marginAccount,
        listedBy: one.listedBy,
      },
    );
    if (!one) return;
    const now = Number(one.mark.value);
    await w.type(`long tsla risk 20 stop ${(now * 0.96).toFixed(1)}`, { enter: true });
    await w.confirm();
    await until((h) => h.positions.length === 2);
    await still(page);
    await w.away();
    await w.compare();
  });
  await step('what can hurt me, with a stock as well', async () => {
    await w.type('what can hurt me');
    await w.risk();
    await w.away();
  });
  await step('what can hurt me, with only the stock', async () => {
    await w.through(nf.closeAll(page, 'ETH-PERP'));
    await until((h) => h.positions.length === 1);
    await w.away();
    await w.type('what can hurt me');
    await w.risk();
    await w.away();
  });
  await step('what can hurt me, with only a coin', async () => {
    await mark('ETH-PERP', 3000);
    await page.getByRole('button', { name: 'Close all', exact: true }).click();
    await w.confirm();
    await until((h) => h.positions.length === 0);
    await w.away();
    await w.type('long eth risk 25 stop 2850', { enter: true });
    await w.confirm();
    await until((h) => h.positions.length === 1);
    await still(page);
    await w.away();
    await w.type('what can hurt me');
    await w.risk();
    await w.away();
  });
  await step('⌘K with the arrow down through the charts', async () => {
    const bad = [];
    const hear = async (r) => {
      if (/candles/.test(r.url()) && r.status() >= 400) bad.push(`${r.status()} ${(await r.text().catch(() => '')).slice(0, 120)}`);
    };
    page.on('response', hear);
    await page.keyboard.press('Control+K');
    await still(page);
    await page.keyboard.press('Backspace');
    await page.getByRole('combobox').first().fill('');
    await still(page);
    const seen = [];
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('ArrowDown');
      await still(page);
      const on = (await page.locator('[role="option"][aria-selected="true"]').allInnerTexts())
        .join('')
        .replace(/\s*\n\s*/g, ' ')
        .slice(0, 60);
      const drawn = await page.evaluate(() => {
        const dialog = document.querySelector('dialog[open]') ?? document;
        return {
          canvases: dialog.querySelectorAll('canvas').length,
          sparks: dialog.querySelectorAll('svg.spark').length,
          words: [...dialog.querySelectorAll('.pending,.warn')].map((o) => o.innerText.slice(0, 80)),
        };
      });
      seen.push(`${on} [${drawn.canvases}c ${drawn.sparks}s${drawn.words.length ? ` ${drawn.words.join('/')}` : ''}]`);
      if (i === 3 || i === 30) await w.pic(`chart-${i}`);
    }
    page.off('response', hear);
    say('   stepped through:', seen);
    say('   candle reads refused:', bad.length, bad.slice(0, 3));
    await w.away();
  });
  let link = null;
  await step('share a trade', async () => {
    await page
      .locator('table.openPositions tbody tr')
      .first()
      .getByRole('button', { name: /^Edit .* exits$/ })
      .click();
    await page.getByRole('button', { name: 'Share this trade', exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Trade link' });
    await input.waitFor({ timeout: 30_000 });
    say('   window:', await w.windows());
    link = await input.inputValue();
    await page.getByRole('button', { name: 'Copy link', exact: true }).click();
    say(
      '   link ends:',
      link.replace(/^https?:\/\/[^/]+/, ''),
      '| copied:',
      (await page.evaluate(() => navigator.clipboard.readText())) === link,
    );
    await w.pic('share-window');
    await w.away();
  });
  const other = await walker(browser, { file: 'd' });
  await other.step('somebody else allows trading', async () => {
    await other.allow();
  });
  await other.step('sees a changed link', async () => {
    await other.page.goto('about:blank');
    await other.page.goto(link.slice(0, -1) + (link.endsWith('A') ? 'Q' : 'A'));
    await other.page.getByRole('dialog').waitFor({ timeout: 30_000 });
    await still(other.page);
    say('   says:', await other.windows());
  });
  await other.step('sees and takes the trade', async () => {
    await other.page.goto('about:blank');
    await other.page.goto(link);
    await other.page.getByRole('dialog').waitFor({ timeout: 30_000 });
    await still(other.page);
    say('   says:', await other.windows());
    await other.pic('shared-trade');
    await other.page.getByRole('dialog').locator('.field[data-label="Risk"] input').fill('20');
    await still(other.page);
    say('   with 20 at risk:', await other.windows());
    const card = other.page.getByRole('dialog');
    const allow = card.getByRole('button', { name: 'Allow trading', exact: true });
    if (await allow.count()) {
      await allow.click();
      await expect(allow).toHaveCount(0, { timeout: 30_000 });
      await still(other.page);
      say('   trading allowed from here:', await other.windows());
    }
    await card
      .getByRole('button', { name: /^Review/ })
      .first()
      .click();
    await other.confirm();
    await still(other.page);
    await other.away();
    await other.compare();
  });
  await other.step('a reload while sending', async () => {
    const before = (await record(other.owner, '/order-history')).length;
    // The answer is held back: the order has reached the exchange, and the page is gone before it hears so.
    let out = 0;
    let gone = () => {};
    const reloaded = new Promise((done) => {
      gone = done;
    });
    await other.page.route('**/api/v1/venue/submit', async (route) => {
      out += 1;
      const answer = await route.fetch();
      await reloaded;
      await route.fulfill({ response: answer }).catch(() => {});
    });
    await nf.fillTicket(other.page, { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '58000' });
    const { sends, words } = await nf.review(nf.theTrade(other.page));
    say('   review:', sends, words.replace(/\s*\n\s*/g, ' · ').slice(0, 300));
    await other.page
      .locator('dialog.review')
      .getByRole('button', { name: /^Confirm / })
      .click();
    await expect.poll(async () => (await held(other.owner)).positions.length, { timeout: 30_000 }).toBeGreaterThan(before === 0 ? 0 : 1);
    say('   while sending:', await other.windows(), 'sent', out);
    await other.page.reload();
    gone();
    await nf.expectFront(other.page, 'next');
    await still(other.page);
    await other.pic('after-the-reload');
    say(
      '   after the reload:',
      await other.windows(),
      '| words:',
      (await other.page.locator('.after,[role=status]:visible,[role=alert]:visible').allInnerTexts())
        .map((t) => t.replace(/\s+/g, ' '))
        .filter(Boolean)
        .slice(0, 8),
    );
    say(
      '   sent',
      out,
      'orders more at the exchange:',
      (await record(other.owner, '/order-history'))
        .slice(0, 6)
        .map((o) => `${o.order.side} ${o.order.amount} ${o.order.symbol} ${o.order.trigger?.role ?? 'entry'} ${o.order.status}`),
      'before',
      before,
    );
    await other.page.unroute('**/api/v1/venue/submit');
    await other.compare();
  });
  await other.step('the network goes away before the order leaves, and it is reviewed again', async () => {
    await other.away();
    let cut = 0;
    await other.page.route('**/api/v1/venue/submit', (route) => {
      cut += 1;
      return cut === 1 ? route.abort('connectionreset') : route.continue();
    });
    await nf.fillTicket(other.page, { market: 'ETH-PERP', side: 'long', size: '0.05', stop: '2900' });
    await still(other.page);
    say('   ticket:', await other.ticket());
    await still(other.page);
    const { sends } = await nf.review(nf.theTrade(other.page));
    if (sends) {
      await other.page
        .locator('dialog.review')
        .getByRole('button', { name: /^Confirm / })
        .click();
      await still(other.page);
      say('   says:', await other.windows());
      const [first] = await other.windows();
      await expect
        .poll(async () => (await other.windows())[0] !== first, { timeout: 60_000 })
        .toBe(true)
        .catch(() => say('   it says the same a minute later'));
      await still(other.page);
      say('   in the end:', await other.windows());
    }
    await other.page.unroute('**/api/v1/venue/submit');
    await other.compare();
  });
  await step('the first one closes, and the reader sees that it is over', async () => {
    await w.through(nf.closeAll(page, 'ETH-PERP'));
    await until((h) => h.positions.length === 0);
    await other.page.goto('about:blank');
    await other.page.goto(link);
    await other.page.getByRole('dialog').waitFor({ timeout: 30_000 });
    await still(other.page);
    say('   says:', await other.windows());
    await other.pic('shared-trade-over');
  });
  await step('money that cannot leave', async () => {
    await w.type('withdraw 50');
    await w.type('deposit');
    await w.type('buy hype 20 usdc');
    await w.type('share');
    await w.away();
    await page.goto('/home?plain');
    await still(page);
    say('   the plain money page:', (await page.locator('body').innerText()).replace(/\s*\n\s*/g, ' · ').slice(0, 3500));
  });
  await other.done();
  await w.done();
});

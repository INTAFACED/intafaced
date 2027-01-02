// World: book, gates, restart, stack
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { expectFront } from './next-front.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { allow, button, coin, openReview } from './next-phone.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { hyperliquidForThisFile, sameDecimal, venueInfo } from './venue.mjs';

// What a trader has in one hand with Pro on, on Hyperliquid's own test network once a day: the book, a size in coins, a largest slippage of their
// own, a stop that follows from the entry on, and a ladder that only ever waits. After each step the exchange is asked what it got.
// next-hl-venue.pw.mjs says how these walks run live and in a pull request. Every figure is TEST.
const { defaultBrowserType: _, ...phone } = devices['Pixel 7'];
test.use(phone);
const SYMBOL = 'BTC-PERP';
const { run, exchange, pace, trader, around, quiet } = nextOnHyperliquid('hl-phone', () =>
  hyperliquidForThisFile(test, 'next-hl-phone-venue'),
);

/** The order page of Pro for a long in Bitcoin, with the TEST wallet in the browser. */
async function pro(page, privateKey) {
  const { chainId } = await venueInfo();
  const browserWallet = await installTestWallet(page, { privateKey, chainId });
  await signIn(page, run.read().person, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await coin(page);
  await button(page, 'Long').tap({ timeout: 60_000 });
  const on = page.getByRole('switch', { name: /^Pro\b/ });
  await expect(on).toBeVisible({ timeout: 30_000 });
  if ((await on.getAttribute('aria-checked')) !== 'true') await on.tap();
  const sheet = page.getByRole('dialog').filter({ has: page.getByRole('group', { name: 'Order type' }) });
  await expect(sheet.getByRole('group', { name: 'Order book' })).toBeVisible({ timeout: 30_000 });
  const field = (name) => sheet.getByRole('textbox', { name, exact: true });
  const way = (name) => button(sheet.getByRole('group', { name: 'Order type' }), name).tap();
  const inCoins = async (size) => {
    await sheet.getByRole('combobox', { name: 'Size in', exact: true }).selectOption('base');
    await field('Size').fill(size);
    await field('Size').blur();
  };
  /** Through its review and a hold. Answers what the review said. */
  const send = async () => {
    const asked = new Set();
    await openReview(sheet, button(page, 'Review'), asked, browserWallet);
    const hold = button(page, /^Hold to /);
    const review = page.getByRole('dialog').filter({ has: hold });
    await allow(review, hold, asked, browserWallet);
    const words = (await review.innerText()).replace(/\s+/g, ' ');
    await hold.click({ delay: 1_200 });
    return words;
  };
  return { sheet, field, way, inCoins, send };
}

// Catches: a phone that shows another book than the exchange's, a size in coins that leaves as dollars, an order at the market that may fill further away than
// the person allowed, and a stop that is called a following one and isn't there once the order fills.
test('on Hyperliquid’s test network the phone buys coins within its own slippage, with a stop that follows from the entry on', async ({
  page,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const size = halfAt(under(100));
  const began = Date.now() - 1_000;
  await quiet();
  const { sheet, field, way, inCoins, send } = await pro(page, privateKey);

  const shown = async () => {
    const [words, top] = await Promise.all([
      sheet.getByRole('button', { name: /^Bid / }).first().getAttribute('aria-label'),
      exchange.top(SYMBOL),
    ]);
    const bid = /^Bid ([\d,.]+),/.exec(words)?.[1].replace(/,/g, '');
    return sameDecimal(bid, top.bid) ? 'the same' : `${bid}, at the exchange ${top.bid}`;
  };
  await expect.poll(shown, { timeout: 60_000, message: 'the best bid of the phone’s book is the exchange’s' }).toBe('the same');

  await way('Market');
  await inCoins(size);
  await sheet.getByRole('checkbox', { name: 'Trailing stop', exact: true }).check();
  await button(sheet, '5%').tap();
  await sheet.getByRole('button', { name: /^Max slippage / }).tap();
  await field('Market orders').fill('0.3');
  await button(sheet.getByRole('group', { name: 'Max slippage' }), 'Save').tap();
  await expect(sheet.getByRole('button', { name: /^Max slippage 0\.3%/ })).toBeVisible({ timeout: 30_000 });

  const { ask } = await exchange.top(SYMBOL);
  const words = await send();
  for (const part of [size, '0.3%', '5%']) expect(words, 'the review names it').toContain(part);
  await exchange.holds(
    owner,
    { positions: [`long ${size} ${SYMBOL}`], exits: ['stop_loss follows 5%'] },
    'the coins, with one stop that the exchange moves',
  );
  const [entry, ...more] = (await exchange.placed(owner, began)).filter((one) => !one.reduceOnly);
  expect(more, 'one hold is one order').toEqual([]);
  // The book may have moved by a little between the two looks: a tenth of a percent on top. Without their own limit it is half a percent.
  expect(
    toUnits(entry.price) <= (toUnits(ask) * 1_004n) / 1_000n,
    `it could fill up to ${entry.price}, and 0.3% above ${ask} was the most`,
  ).toBe(true);

  await quiet();
  await coin(page);
  await button(page, 'Close').tap({ timeout: 60_000 });
  const close = button(page, /^Hold to close /);
  await allow(page.getByRole('dialog').filter({ has: close }), close, new Set());
  await close.click({ delay: 1_200 });
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
});

// Catches: a ladder whose orders leave as one, twice or at other prices, one that isn't marked as waiting only, and one without the stop of its own part.
test('on Hyperliquid’s test network a ladder from the phone rests as post only orders, each with its stop', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt, twice } = await around(SYMBOL);
  const [near, far, stop] = [under(80), under(75), under(60)];
  const each = halfAt(far);
  const began = Date.now() - 1_000;
  await quiet();
  const { sheet, field, way, inCoins, send } = await pro(page, privateKey);

  await way('Ladder');
  await field('From, a price').fill(near);
  await field('To, a price').fill(far);
  // Two orders fit into what a daily wallet has free at 1×.
  await sheet.getByRole('button', { name: 'One order fewer' }).tap();
  await sheet.getByRole('checkbox', { name: 'Post only', exact: true }).check();
  await inCoins(twice(each));
  await field('Stop loss, a price').fill(stop);
  await field('Stop loss, a price').blur();
  const words = await send();
  expect(words, 'the review says that it only waits').toMatch(/post.only/i);
  const waits = Array(2).fill(`stop_loss ${stop} waits`);
  await exchange.holds(owner, { exits: waits, orders: [near, far].map((at) => `buy ${each} at ${at}`) }, 'two orders, each with its stop');
  const placed = (await exchange.placed(owner, began)).filter((one) => !one.reduceOnly);
  expect(
    placed.map((one) => `${fromUnits(toUnits(one.price))} ${one.lasts}`).sort(),
    'the exchange took both as orders that may only wait',
  ).toEqual([near, far].map((at) => `${at} post only`).sort());
  expect(await exchange.fills(owner, began), 'nothing filled').toEqual([]);
});

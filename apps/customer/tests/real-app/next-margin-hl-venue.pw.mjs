// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { chooseMargin, marginOf } from './next-coins.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { madeAndCost, reviewedAndSent } from './next-hl-trade.mjs';
import { hyperliquidForThisFile } from './venue.mjs';
import { closeAll, fillTicket, openToTrade, readyToTrade, theTrade } from './next-front.mjs';

// Own the same setup and cleanup as the other trade walks, including on the daily TEST network run.
const SYMBOL = 'ETH-PERP';
const { run, exchange, pace, trader, around, quiet, margined } = nextOnHyperliquid('hl-margin', () =>
  hyperliquidForThisFile(test, 'next-margin-hl-venue'),
);

// Catches: margin that goes in twice, into another trade or as another amount than was reviewed, and a stop that is lost with it.
test('on Hyperliquid’s test network more margin goes into a trade and part of it comes out again', async ({ page }) => {
  test.setTimeout(900_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const { under, halfAt } = await around(SYMBOL);
  const [size, stop] = [halfAt(under(100)), under(90)];
  // A new account there shares its margin, and only a trade with a margin of its own has some to add. The TEST exchange has only that one.
  const shares = exchange.live;
  await margined(privateKey, SYMBOL, 10_000, shares ? 'cross' : 'isolated');
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, run.read().person, privateKey);
  await quiet();
  // Half of how a trade stands is typed, and the page has to read the other half: no page has looked at this market before.
  await chooseMargin(page, 'ETH', shares ? 'isolated' : '2x');
  await expect
    .poll(() => exchange.setting(owner, 'ETH'), { timeout: 60_000, message: 'the margin that was typed' })
    .toBe(shares ? '1x isolated' : '2x isolated');
  await quiet();
  await page.goto('/trade/futures');
  await readyToTrade(page);
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop });
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  const stands = { positions: [`long ${size} ${SYMBOL}`], exits: [`stop_loss ${stop}`] };
  await exchange.holds(owner, stands, 'the trade and its stop');
  expect((await exchange.positions(owner)).map((one) => one.marginMode)).toEqual(['isolated']);

  for (const [way, amount, said] of [
    ['add', '3', 'Margin added'],
    ['take', '2', 'Margin taken out'],
  ]) {
    await quiet();
    const was = toUnits(await exchange.behind(owner, SYMBOL)) + 1n;
    const { hold } = await marginOf(page, { coin: 'ETH', way, amount });
    await expect(hold).toBeEnabled({ timeout: 60_000 });
    expect(toUnits(await exchange.behind(owner, SYMBOL)), 'a review moves nothing').toBe(was);
    await hold.click({ delay: 1_200 });
    const moved = async () => fromUnits(toUnits(await exchange.behind(owner, SYMBOL)) - was);
    await expect.poll(moved, { timeout: 60_000, message: 'what was reviewed, once' }).toBe(way === 'add' ? amount : `-${amount}`);
    await expect(page.getByText(said, { exact: true })).toBeVisible({ timeout: 60_000 });
    await exchange.holds(owner, stands, 'the trade and its stop are as they were');
  }

  await quiet();
  await page.goto('/trade/futures');
  await readyToTrade(page);
  await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before, began, exchange });
  if (shares) await margined(privateKey, SYMBOL, 10_000, 'cross');
});

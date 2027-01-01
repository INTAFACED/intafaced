// World: book, gates, restart, stack
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { closeAll, expectFront, fillTicket, openToTrade, readyToTrade, STEP_WEIGHT, theTrade } from './next-front.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { wayIn } from './next-hl-bridge.mjs';
import { chooseWay, dollarsAndCents, moneyOut } from './next-hl-money.mjs';
import { madeAndCost, reviewedAndSent } from './next-hl-trade.mjs';
import { totp } from './person-door.mjs';
import { hyperliquidForThisFile } from './venue.mjs';

// Money that comes into trading over the exchange's own bridge, is traded with and goes out again, on Hyperliquid's own test network once a day. After each
// step the chain and the exchange are asked themselves. next-hl-venue.pw.mjs says how these walks run live and in a pull request. Every
// figure is TEST.
const { run, venue, exchange, pace, trader, around, quiet } = nextOnHyperliquid('hl-deposit', () =>
  hyperliquidForThisFile(test, 'next-hl-deposit-venue'),
);
const { toTheirWallet } = moneyOut({ run, exchange, chain: exchangeReads(venue.kind) });
/** TEST: the least that the bridge takes. Less than that would be lost. */
const BROUGHT = '5';
const SYMBOL = 'ETH-PERP';

// Catches: a deposit that the page calls done and nobody sent, one that goes to another address, in another coin or as another amount than
// was reviewed, one that leaves twice, and money that arrived at the exchange while the page says something else.
test('on Hyperliquid’s test network dollars come from the wallet over the bridge into trading, once and to the cent, are traded with, and go out again', async ({
  page,
}) => {
  test.setTimeout(2_400_000);
  page.setDefaultTimeout(30_000);
  await pace.ready();
  const { privateKey, owner } = await trader();
  const bridge = await wayIn(exchange.live);
  await bridge.ready(privateKeyToAccount(privateKey), BROUGHT);
  await quiet();
  const wallet = await openToTrade(page, run.read().person, privateKey, STEP_WEIGHT, { rpcUrl: bridge.rpcUrl });
  const deposits = () => wallet.sends.filter((one) => one.method === 'eth_sendTransaction');
  run.write({ codes: await enrolOnAccount(page, totp) });

  await quiet();
  const before = { wallet: await bridge.holds(owner), trading: await exchange.dollars(owner) };
  const began = Date.now() - 1_000;
  await page.goto('/money');
  await expectFront(page, 'next');
  await chooseWay(page, 'Your wallet', 'Trading');
  await page
    .getByRole('region', { name: 'Move, send, add', exact: true })
    .getByRole('textbox', { name: /^Amount/ })
    .fill(BROUGHT);
  await page.getByRole('button', { name: /^Review\b/ }).click({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Move to trading' })).toBeVisible();
  const money = dollarsAndCents(toUnits(BROUGHT));
  await expect(page.getByText('Arrives', { exact: true }).locator('..')).toContainText(money, { timeout: 60_000 });
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  const hold = page.getByRole('button', { name: `Hold to move ${money}` });
  await expect(hold).toBeEnabled({ timeout: 60_000 });
  expect(deposits(), 'a review sends nothing').toEqual([]);
  await hold.click({ delay: 1_200 });

  await expect.poll(() => deposits()[0]?.hash, { timeout: 60_000, message: 'the wallet sent it' }).toBeTruthy();
  const { hash } = deposits()[0];
  await expect
    .poll(() => bridge.did(hash), {
      timeout: 60_000,
      intervals: [2_000],
      message: 'the chain itself has it: from them, to the bridge, once',
    })
    .toEqual({ status: 'success', from: owner, moved: [{ token: bridge.token, from: owner, to: bridge.door, amount: BROUGHT }] });
  await bridge.blocks();
  const than = (now, then) => fromUnits(toUnits(now) - toUnits(then));
  expect(than(before.wallet, await bridge.holds(owner)), 'their wallet holds that much less').toBe(BROUGHT);
  await expect
    .poll(() => bridge.listed(owner, began), { timeout: 300_000, intervals: [5_000], message: 'the exchange lists it, once' })
    .toEqual([{ hash, amount: BROUGHT }]);
  await expect
    .poll(async () => than(await exchange.dollars(owner), before.trading), { timeout: 60_000, message: 'trading holds that much more' })
    .toBe(BROUGHT);

  const receipt = page.getByRole('region', { name: 'Move, send, add' });
  await expect(receipt.getByRole('heading', { name: 'Arrived in trading', exact: true })).toBeVisible({ timeout: 120_000 });
  await expect(receipt.getByText('Arrived', { exact: true }).locator('..').locator('b, strong').first()).toHaveText(money);
  await receipt.getByRole('button', { name: 'Back', exact: true }).click();

  // One trade with its stop, opened and closed. The money lies in one account, so it can't be told which dollar stood behind it.
  await quiet();
  const { under, halfAt } = await around(SYMBOL);
  const [size, stop] = [halfAt(under(100)), under(90)];
  const flat = await exchange.account(owner);
  const opened = Date.now() - 1_000;
  await page.goto('/trade/futures');
  await readyToTrade(page);
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop });
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  await exchange.holds(owner, { positions: [`long ${size} ${SYMBOL}`], exits: [`stop_loss ${stop}`] }, 'the trade and its stop');
  await quiet();
  await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  await madeAndCost(page, owner, { before: flat, began: opened, exchange });

  await quiet();
  await toTheirWallet(page, owner, BROUGHT);
  expect(deposits(), 'one press sent one deposit').toHaveLength(1);
  expect(await bridge.listed(owner, began), 'and the exchange still lists one').toEqual([{ hash, amount: BROUGHT }]);
  await bridge.ahead(privateKeyToAccount(privateKey), BROUGHT);
});

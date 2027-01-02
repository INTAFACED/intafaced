// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { signUpViaApi } from './desk.mjs';
import { api, restartService } from './stack.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { madeAndCost, reviewedAndSent } from './next-hl-trade.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { hyperliquidForThisFile, venueInfo } from './venue.mjs';
import { closeAll, closeHalf, expectFront, fillTicket, openToTrade, openWallet, theTrade } from './next-front.mjs';

// Somebody froze their account and a trade is still open, on the exchange that takes no close from a wallet itself. The switch for it is off everywhere
// else (TRADE_CLOSE_WHILE_FROZEN), so this file is the one place where the whole way runs: the daily run tries it on Hyperliquid's own test network. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
const { venue, exchange, pace, trader, around, quiet } = nextOnHyperliquid('hl-frozen', () =>
  hyperliquidForThisFile(test, 'next-hl-frozen-venue'),
);
test.beforeAll(async () => {
  test.setTimeout(300_000);
  await restartService('trade', { ...venue.settings, LOCAL_STACK_CLOSE_WHILE_FROZEN: 'on' });
});

// Catches: a freeze that traps somebody in a trade on the real exchange; a close that takes the stop along or opens something; and a key that
// was let in to close and still stands there afterwards.
test('on Hyperliquid’s test network somebody whose account is frozen closes half of a trade and then the rest', async ({
  page,
  browser,
}) => {
  test.setTimeout(900_000);
  await pace.ready();
  const person = await signUpViaApi('nexthf');
  const { privateKey, owner } = await trader();
  const { under, halfAt, twice } = await around(SYMBOL);
  const half = halfAt(under(100));
  const [size, stop] = [twice(half), under(85)];
  const before = await exchange.account(owner);
  const began = Date.now() - 1_000;
  await quiet();
  await openToTrade(page, person, privateKey);
  await quiet();
  await fillTicket(page, { market: SYMBOL, side: 'long', size, stop });
  await reviewedAndSent(page, theTrade(page), [size, stop]);
  const exits = [`stop_loss ${stop}`];
  await exchange.holds(owner, { positions: [`long ${size} ${SYMBOL}`], exits }, 'the trade and its stop');
  const known = await exchange.permissions(owner);

  const elsewhere = await api(person);
  const froze = await elsewhere.post('/api/identity/trpc/account.compromised.start', { password: person.password });
  expect(froze.status).toBe(200);
  // Another browser of theirs: the trading permission of the first one stays there, and the freeze gives no new one.
  const context = await browser.newContext({ storageState: { cookies: await page.context().cookies(), origins: [] } });
  const there = await context.newPage();
  await installTestWallet(there, { privateKey, chainId: (await venueInfo()).chainId });
  await there.goto('/login?redirect=/trade/futures');
  await expectFront(there, 'next');
  const press = (name) => there.getByRole('button', { name, exact: true }).click({ timeout: 30_000 });
  await press('Password');
  await there.getByLabel('Email, phone or handle', { exact: true }).fill(person.email);
  await there.getByLabel('Password', { exact: true }).fill(person.password);
  await press('Sign in');
  // The door says first that the account is frozen.
  await press('Go on');
  await expect(there).toHaveURL(/\/trade\/futures/, { timeout: 30_000 });
  await openWallet(there);

  await quiet();
  const began2 = Date.now();
  await reviewedAndSent(there, closeHalf(there, SYMBOL), [half]);
  // The exchange leaves it as large as it was. It can only close, so it takes what is left and no more.
  const larger = [`stop_loss ${stop} for ${size}`];
  await exchange.holds(owner, { positions: [`long ${half} ${SYMBOL}`], exits: larger }, 'half is left, and its stop stands');
  const added = (await exchange.permissions(owner)).filter((one) => !known.includes(one));
  expect(added, 'one key was let in to close').toHaveLength(1);

  await reviewedAndSent(there, closeAll(there, SYMBOL), [half]);
  await exchange.holds(owner, {}, 'nothing is open and nothing rests');
  const later = (await exchange.permissions(owner)).filter((one) => !known.includes(one));
  // Within its five minutes the same key closes again. A slow machine may have needed another one.
  if (Date.now() - began2 < 240_000) expect(later, 'the wallet confirmed once for both').toEqual(added);
  await madeAndCost(there, owner, { before, began, exchange });
  await context.close();
});

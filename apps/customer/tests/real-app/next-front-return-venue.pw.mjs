// World: book, restart
import { test, expect } from './journey.mjs';
import { signOutBrowser } from './stack.mjs';
import { sameDecimal } from './venue.mjs';
import { wallet, START } from './next-venue.mjs';
import { frontVenue, stands, entries, honestAccount, reviewed } from './next-front-checks.mjs';
import {
  accountShown,
  anotherPrice,
  cancel,
  expectFront,
  expectSignedIn,
  fillTicket,
  goToSignIn,
  lastTotalShown,
  moneyShown,
  openToTrade,
  ordersShown,
  positionsShown,
  review,
  send,
  signInThere,
  theTrade,
} from './next-front.mjs';
import { retryAlone } from './gathered.mjs';

const run = frontVenue('front-return');

// Catches: a browser that was never here and finds no way in; and one that lost its sign-in finding no way back in: the desk drawn at the
// sign-in page too, or a button that leads nowhere (#17252). The unit tests of the door press nothing and draw no page.
test('a new browser gets in, and a browser whose sign-in is gone signs in again', async ({ page }) => {
  test.setTimeout(180_000);
  const { other } = run.read();
  await page.goto('/');
  await expectFront(page, 'next');
  // An address of the app before this one says that its page isn't part of the app.
  await page.goto('/status');
  await expectFront(page, 'next');
  await expect(page.getByText('The page behind this link isn’t part of the app.')).toBeVisible({ timeout: 30_000 });
  // Help is the letter to Support: whoever isn't signed in stands at the door first, and it leads on to the letter.
  await page.goto('/help');
  await expectFront(page, 'next');
  await expect(page).toHaveURL(/\/login\?redirect=%2Fhelp$/, { timeout: 30_000 });
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await signInThere(page, other);
  await expectFront(page, 'next');
  await expectSignedIn(page, other);

  // The cookies go, as when a sign-in has run out.
  await signOutBrowser(page.context());
  await page.goto('/trade/futures?symbol=ETH-PERP');
  await expectFront(page, 'next');
  await goToSignIn(page);
  await signInThere(page, other);
  await expect(page, 'back where the person was').toHaveURL(/\/trade\/futures\?.*ETH-PERP/);
  await page.reload();
  await expectFront(page, 'next');
  await expectSignedIn(page, other);

  // The same by the address of the sign-in page alone.
  await signOutBrowser(page.context());
  await page.goto('/login?redirect=/verification');
  await expectFront(page, 'next');
  await signInThere(page, other);
  // A link from Support that is over says so, and leaves somebody who is signed in where they were.
  await page.goto('/support/guest/verify');
  await expectFront(page, 'next');
  await expect(page.getByRole('heading', { name: 'This link doesn’t work any more' })).toBeVisible({ timeout: 30_000 });
  await page.goto('/home');
  await expectFront(page, 'next');
  await expectSignedIn(page, other);
});

// Catches: a changed order that rests twice, at its old price or without its stop, and a cancel that leaves something resting.
test('an order that waits gets another price and keeps its stop, and a cancel takes both away', async ({ page }) => {
  test.setTimeout(240_000);
  const trade = { market: 'BTC-PERP', side: 'long', size: '0.01', price: '58500', stop: '57000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  const rests = (price) => ({ positions: [], stops: ['stop_loss 57000 waits'], orders: [`buy 0.01 at ${price}`] });

  await fillTicket(page, trade);
  await reviewed(page, theTrade(page), [trade.size, trade.price, trade.stop]);
  await send(theTrade(page));
  await stands(owner, rests(58500), 'the order and the stop that waits for it');

  const change = await anotherPrice(page, trade.price, '58000');
  await reviewed(page, change, ['58000']);
  await send(change);
  await stands(owner, rests(58000), 'one order, at its new price, with its stop');
  const shown = async () => {
    const all = await ordersShown(page);
    return Array.isArray(all) ? all.map((one) => one.price).sort() : all;
  };
  await expect.poll(shown, { timeout: 30_000, message: 'the page shows the order at its new price' }).toEqual(['57000', '58000']);
  await honestAccount(page, owner);

  const off = cancel(page, '58000');
  await reviewed(page, off, ['58000']);
  await send(off);
  await stands(owner, { positions: [], stops: [], orders: [] }, 'nothing rests');
  await expect.poll(() => ordersShown(page), { timeout: 30_000 }).toBe('none');
  await honestAccount(page, owner);
  expect(sameDecimal((await accountShown(page)).free, START), 'all of it is free again').toBe(true);
});

// Catches: an account that can't be read shown as zero or as empty, and a new trade that goes out while nobody knows what is held.
test('an account that can’t be read is never shown as zero or empty, and no new trade leaves', async ({ page }) => {
  test.setTimeout(180_000);
  const trade = { market: 'BTC-PERP', side: 'long', size: '0.01', stop: '58000' };
  const { privateKey, owner } = await wallet(trade.market);
  await openToTrade(page, run.read().listed, privateKey);
  await honestAccount(page, owner);

  // The person's connection loses these reads, and only these. The page starts again and knows only what it saw last.
  let lost = 0;
  const lostPaths = ['/api/v1/venue/account-summary', '/api/v1/venue/positions', '/api/v1/venue/orders/open'];
  await retryAlone(page, lostPaths);
  await page.route(
    (url) => lostPaths.includes(url.pathname),
    (route) => {
      lost += 1;
      return route.abort('connectionreset');
    },
  );
  await page.reload();
  await expectFront(page, 'next');
  await expect.poll(() => positionsShown(page), { timeout: 45_000, message: 'the page says that it can’t tell' }).toBe('unknown');
  await expect.poll(() => ordersShown(page), { timeout: 45_000 }).toBe('unknown');
  const now = await accountShown(page);
  expect(now.free, 'what can be used is never an old figure').toBeNull();
  // The last total may stay, as what it is: the one that was read before, with its time beside it. Nothing else passes for the account.
  if (now.equity !== null) {
    const then = await lastTotalShown(page);
    expect(then, `${now.equity} stands there and says from when it is`).not.toBeNull();
    expect(sameDecimal(then, START), `${then} is the total that was read before`).toBe(true);
  }
  expect(
    Object.keys(await moneyShown(page)).filter((name) => name.startsWith('trading-')),
    'nobody knows what changed',
  ).toEqual([]);
  expect(lost, 'it asked, and got no answer').toBeGreaterThan(0);

  await fillTicket(page, trade);
  expect((await review(theTrade(page))).sends, 'a trade that can’t be checked isn’t reviewed').toBe(false);
  expect(await entries(owner)).toBe(0);
});

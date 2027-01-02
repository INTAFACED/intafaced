// World: book, restart
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { expectFront, openWallet } from './next-front.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';
import { venueInfo, venueRecord } from './venue.mjs';

const run = nextVenue('one-line');
const market = 'ETH-PERP';
const wait = { timeout: 30_000 };

/** Runs in the page: how far each card under the sentence was ever away from where it stood first. Where it is laid out counts, not how it comes in. */
function watchCards(names) {
  const first = new Map();
  window.__moved = {};
  const look = () => {
    for (const card of document.querySelectorAll('[aria-label]')) {
      const name = card.getAttribute('aria-label');
      if (!names.includes(name) || !card.offsetHeight) continue;
      let top = 0;
      for (let one = card; one; one = one.offsetParent) top += one.offsetTop;
      if (!first.has(name)) first.set(name, top);
      window.__moved[name] = Math.max(window.__moved[name] ?? 0, Math.abs(top - first.get(name)));
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

const SCREENS = [
  {
    name: 'phone',
    under: ['Open positions', 'Since you left', 'What you own'],
    opens: { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } },
  },
  {
    name: 'computer',
    under: ['Since you left', 'Upcoming', 'What you own', 'Coins you can own'],
    opens: { viewport: { width: 1440, height: 900 } },
  },
];
for (const { name, under, opens } of SCREENS)
  // Catches the sentence, or its sum, pushing the trades away under a finger when the account's answer is late, fails and comes back.
  test(`J-home-ia-01 #9 on the ${name} nothing under the one sentence moves while the account is read, can't be read and is back`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(240_000);
    const { owner, privateKey } = await wallet(market);
    const venue = await venueNow(),
      key = privateKeyToAccount(privateKey);
    await signedOnVenue(venue, key, { kind: 'update_leverage', symbol: market, leverageBps: 200_000, marginMode: 'isolated' });
    await signedOnVenue(venue, key, {
      kind: 'place_order',
      symbol: market,
      side: 'buy',
      type: 'limit',
      amount: '0.5',
      price: '3050',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:${randomBytes(6).toString('hex')}:buy`,
    });
    await expect.poll(async () => (await venueRecord(owner, '/positions')).value, wait).toMatchObject([{ symbol: market, side: 'long' }]);

    const { defaultBrowserType: _, ...screen } = opens;
    const context = await browser.newContext({ ...screen, storageState: await page.context().storageState() });
    const home = await context.newPage();
    home.setDefaultTimeout(30_000);
    await installTestWallet(home, { privateKey, chainId: (await venueInfo()).chainId });
    await signIn(home, run.read().listed, '/verification');
    await home.goto('/home');
    await expectFront(home, 'next');
    await openWallet(home);
    const card = home.getByRole('region', { name: 'Needs you', exact: true });
    await expect(card).toContainText('would close your ETH trade', wait);
    // Each card keeps the height it has here for the next visit, once it stands still. An app that keeps none shows it below, by the pixels.
    await home
      .waitForFunction(() => Object.keys(localStorage).some((key) => key.includes('height-while')), null, { timeout: 5_000 })
      .catch(() => undefined);
    await home.goto('about:blank');

    // The next visit. Its account is held back first, then it can't be read, then it is there.
    let answers = 'held';
    const held = [];
    const no = { status: 503, contentType: 'application/json', body: '{"code":"VenueUnavailable","message":"TEST"}' };
    await home.route(
      (url) => /\/venue\/(positions|account-summary)/.test(decodeURIComponent(url.href)),
      (route) => (answers === 'held' ? void held.push(route) : answers === 'fail' ? route.fulfill(no) : route.continue()),
    );
    await home.addInitScript(watchCards, under);
    await home.goto('/home');
    await expectFront(home, 'next');
    const trades = home.getByRole('region', { name: 'Open positions', exact: true });
    await expect(trades).toContainText('ETH', wait);
    await expect.poll(() => held.length, wait).toBeGreaterThan(0);
    await expect(trades).toContainText('Reading the newest');
    await expect(card).toHaveCount(0);
    // Its place is no hole meanwhile.
    await expect(home.getByRole('region', { name: 'Account status', exact: true })).toContainText('Reading your account…');
    answers = 'fail';
    for (const route of held.splice(0)) await route.fulfill(no);
    await expect(trades).toContainText(/As of \d/, wait);
    answers = 'there';
    await expect(card).toContainText('would close your ETH trade', { timeout: 60_000 });
    const moved = await home.evaluate(async () => {
      for (let frame = 0; frame < 30; frame++) await new Promise(requestAnimationFrame);
      return window.__moved;
    });
    expect(Object.keys(moved).sort(), 'every card under it was there to be watched').toEqual([...under].sort());
    expect(
      Object.entries(moved).filter(([, far]) => far > 1),
      'cards that moved, and how many pixels',
    ).toEqual([]);
    await context.close();
  });

// World: restart
import { test, expect } from './journey.mjs';
import { signUpViaApi } from './desk.mjs';
import {
  answer,
  closeAll,
  expectFront,
  fillTicket,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
} from './next-front.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { testVenue, venueForThisFile } from './venue.mjs';

// The play-money exchange of the beta, on made-up prices: the one that reads a real market over a line that can fall silent.
venueForThisFile(test, 'practice-test');

const market = 'BTC-PERP';
const cut = async (seconds) => expect((await testVenue('/test/cut-line', { seconds })).body).toEqual({ ok: true });
const SOON = { timeout: 45_000 };

// Catches: a room that calls old prices live, loses its markets or says the service can't be reached because the market behind the
// practice exchange is silent for a moment, and a close that stays refused once the prices are back.
test('keeps the last prices, says of when they are, and goes on by itself once they are back', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1920, height: 945 });
  const who = await signUpViaApi('nextsilent');
  await openToTrade(page, who, testWalletKey());
  await fillTicket(page, { market, side: 'long', size: '0.01', stop: '55000' });
  const buy = theTrade(page);
  expect(await review(buy)).toMatchObject({ sends: true });
  await send(buy);
  expect(await answer(buy)).toMatchObject({ result: 'accepted' });
  await windowsAway(page);

  const live = page.getByText('Live prices', { exact: true });
  const old = page.getByText(/^Prices of (\d+ \w+, )?\d\d:\d\d$/).first();
  const markets = page.locator('button.watchrow');
  // What nobody may read meanwhile, watched for as long as the line is away and not only at one look.
  const frightens = (seconds) =>
    page
      .waitForFunction(() => /could not be reached|market closed|no open positions/i.exec(document.body.innerText)?.[0], undefined, {
        timeout: seconds * 1000,
      })
      .then(
        (said) => said.jsonValue(),
        (error) => {
          if (error.name !== 'TimeoutError') throw error;
          return null;
        },
      );
  await expect(live).toBeVisible(SOON);
  await expect(page.getByText(/^Most traded/)).toBeVisible(SOON);
  const listed = await markets.count();
  await fillTicket(page, { market, side: 'long', size: '0.01', stop: '55000' });

  await cut(10);
  expect(await frightens(20), 'while ten seconds are missing').toBeNull();
  await expect(live, 'live again by itself').toBeVisible(SOON);

  // Longer than anybody waits, and ended by hand: a minute here is one of a slow machine.
  await cut(300);
  await expect(old).toBeVisible(SOON);
  await expect(live).toHaveCount(0);
  await expect(page.getByText('Waiting for fresh prices', { exact: true }), 'the ticket says why it waits').toBeVisible(SOON);
  expect(await frightens(5), 'on the desk').toBeNull();
  expect(await markets.count(), 'no market leaves the list').toBe(listed);
  expect(await positionsShown(page)).toMatchObject([{ market, side: 'long' }]);

  const close = closeAll(page, market);
  const waits = await review(close);
  expect(waits.sends).toBe(false);
  expect(waits.words).toContain('Waiting for fresh BTC prices.');

  await cut(0);
  await expect(page.getByRole('button', { name: /^Confirm close/ }), 'the same review goes on by itself').toBeEnabled(SOON);
  await send(close);
  await expect.poll(() => positionsShown(page), SOON).toBe('none');
  await windowsAway(page);
  await expect(live).toBeVisible(SOON);
  await expect(page.getByText(/^Most traded/)).toBeVisible();
  expect(await markets.count(), 'and no market is missing').toBe(listed);

  // A room that is opened in the middle of it.
  await cut(300);
  await expect(old).toBeVisible(SOON);
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(old).toBeVisible(SOON);
  expect(await frightens(5), 'at Home').toBeNull();
  await cut(0);
  await expect(page.getByText('Live', { exact: true })).toBeVisible(SOON);
});

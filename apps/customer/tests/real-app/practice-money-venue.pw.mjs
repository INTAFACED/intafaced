// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { continueInWallet, openVenueDesk, otherTraderSecret, startVenueSession, testVenue, venueForThisFile } from './venue.mjs';

// The one browser walk on our own play-money exchange (packages/venue-practice), at TEST prices this stack makes up. The
// accounts, fills, fees and stops are the exchange's own; it reads no real price and signs nothing anywhere.
const SYMBOL = 'ETH-PERP';
const DESK = `/trade/futures?symbol=${SYMBOL}`;

venueForThisFile(test, 'practice-test');

const priceIs = async (price) => {
  const answer = await testVenue('/test/set-mark', { symbol: SYMBOL, price });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
};
test.beforeAll(() => priceIs('3000'));

const number = async (locator) => Number((await locator.innerText()).replace(/,/g, '').match(/\d+(?:\.\d+)?/)[0]);
const row = (sheet, name) =>
  sheet
    .locator('[data-slot="key-value-row"]')
    .filter({ has: sheet.page().getByText(name, { exact: true }) })
    .locator('dd');

/** A TEST stack keeps a wallet connection for a minute, so the wallet can be asked at any step: signs each time, until `done` holds. */
async function signsUntil(page, done) {
  const asked = page.getByRole('dialog', { name: 'Check before you sign', exact: true });
  await expect(async () => {
    if (await asked.isVisible()) await continueInWallet(page);
    await done();
  }).toPass({ timeout: 60_000 });
}

/** One press, once the button takes it. A slow answer is never a reason to press again: the first press may have sent the order. */
async function press(page, button) {
  await signsUntil(page, () => expect(button).toBeEnabled({ timeout: 500 }));
  await button.click();
}

/** Types `line` in the command window and takes its first row, once that is `row`. A window that is still open closes first. */
async function typed(page, line, row) {
  const window = page.getByRole('dialog');
  await expect(async () => {
    if (await window.count()) await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press('ControlOrMeta+K');
  const box = window.getByRole('combobox');
  await box.fill(line);
  await expect(window.getByRole('option').first()).toContainText(row);
  await box.press('Enter');
}

// Catches: a play-money desk on which a typed trade loses its stop, a half close or a moved stop leaves another size or a
// second stop at the exchange, or a shared trade shows anything but what the exchange recorded.
test('on play money a typed trade keeps its stop, closes half, moves the stop to entry and is shared from the record', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(420_000);
  page.setDefaultTimeout(30_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const run = randomBytes(4).toString('hex');
  const trader = await signUp(page, 'practice1');
  await verify(page, trader);
  await openVenueDesk(page, trader, DESK, otherTraderSecret(`practice-${run}`));
  const held = page.getByTestId('venue-positions').locator(`tr[data-symbol="${SYMBOL}"]`);
  const cell = (name) => held.locator(`[data-cell="${name}"]`);

  // This exchange shows an account only to the person whose wallet it is, so the wallet is connected first: the session does that.
  // What was refused until then is asked again by itself, and a typed trade is sized with the person's own fee.
  await startVenueSession(page);
  const ownFee = page.getByTestId('venue-my-fees').locator('[data-family="perpetual"] [data-line="family-rates"] [data-cell="taker"]');
  await expect(ownFee).toHaveAttribute('data-value', /^\d/, { timeout: 30_000 });

  // A whole trade in one line: the size comes from what it may lose at its stop.
  await typed(page, 'long eth risk 25 stop 2850', /^Long 0\.\d+ ETH/);
  const review = page.getByTestId('venue-review');
  await signsUntil(page, () => expect(review).toBeVisible({ timeout: 500 }));
  await expect(review.locator('[data-line="stop_loss"]')).toHaveAttribute('data-price', /^2850(\.0+)?$/);
  // A first order also asks the wallet to approve the fee, and says so once it has read that it needs to.
  // Asked for as a button that can be pressed: `isEnabled()` would wait for it when it goes away after `isVisible()` saw it (#17574).
  const approve = review.getByRole('button', { name: 'Approve our builder fee in your wallet', exact: true, disabled: false });
  const send = review.getByRole('button', { name: 'Open long', exact: true });
  await signsUntil(page, async () => {
    if (await approve.isVisible()) await approve.click();
    await expect(send).toBeEnabled({ timeout: 500 });
  });
  await send.click();
  await signsUntil(page, () => expect(held).toBeVisible({ timeout: 500 }));
  const [whole, entry] = [await number(cell('size')), await number(cell('entry'))];
  expect(await number(cell('stop'))).toBe(2850);
  expect(whole * (entry - 2850)).toBeLessThanOrEqual(25);
  expect(whole * (entry - 2850)).toBeGreaterThan(20);

  // Half of it closes, and the stop still stands.
  await typed(page, 'close half', /half/i);
  // The label "Practice" stands before every button of a window, and never takes the Enter that was meant for one.
  const closes = page.getByRole('dialog').getByRole('button', { name: 'Confirm close', exact: true });
  await expect(closes).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Practice', exact: true })).not.toBeFocused();
  await press(page, closes);
  await signsUntil(page, async () => expect(await number(cell('size'))).toBeCloseTo(whole / 2, 3));
  const half = await number(cell('size'));
  expect(await number(cell('stop'))).toBe(2850);

  // In profit, the stop moves to where the trade can't lose any more, fees included. It is moved, not added.
  await priceIs('3100');
  await expect.poll(() => number(cell('mark')), { timeout: 30_000 }).toBe(3100);
  await typed(page, 'stop to entry', /stop/i);
  await press(page, page.getByRole('dialog').getByRole('button', { name: 'Confirm breakeven', exact: true }));
  await signsUntil(page, async () => expect(await number(cell('stop'))).toBeGreaterThan(entry));
  const stop = await number(cell('stop'));
  expect(stop).toBeLessThan(entry * 1.005);
  await expect(page.getByRole('button', { name: new RegExp(`^Stop line for ${SYMBOL}`) })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The link holds no figure and no address, only a code of our server's.
  await held.getByRole('button', { name: /^Share this trade/ }).click();
  const share = page.getByTestId('share-trade');
  await share.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect(share.getByTestId('share-trade-says')).toHaveText('Link copied');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#take=p[\w-]{22}$/);

  // Somebody else sees that one trade as the exchange records it, and nothing of a changed link.
  const theirs = await browser.newContext();
  const other = await theirs.newPage();
  other.setDefaultTimeout(30_000);
  const reader = await signUp(other, 'practice2');
  await verify(other, reader);
  await openVenueDesk(other, reader, DESK, otherTraderSecret(`practice-reader-${run}`));
  const taken = other.getByTestId('taken-trade');
  const opens = async (to) => {
    await other.goto('about:blank');
    await other.goto(to);
    await expect(taken).toBeVisible({ timeout: 30_000 });
    await expect(taken).toContainText('Practice money');
  };
  await opens(link.slice(0, -1) + (link.endsWith('A') ? 'Q' : 'A'));
  await expect(taken).toContainText('This isn’t the trade on record');
  await expect(taken).not.toContainText(SYMBOL);

  await opens(link);
  const shown = taken.getByTestId('taken-trade-theirs');
  await expect(shown.getByRole('heading')).toHaveText(`Their trade: Long ${SYMBOL}`);
  expect(await number(row(shown, 'Size'))).toBe(half);
  expect(await number(row(shown, 'Entry'))).toBe(entry);
  expect(await number(row(shown, 'Stop'))).toBe(stop);
  await expect(taken.getByTestId('taken-trade-late')).toContainText('no loss left to size yours by');
  await theirs.close();
});

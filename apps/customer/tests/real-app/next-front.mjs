import { expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo } from './venue.mjs';

// Where a person presses and reads in the new front (apps/customer/src/next), each thing once. Its look isn't chosen, so a new
// screen changes this file and leaves the walks (next-front-venue.pw.mjs) as they are: they say what a person can do and which
// amounts are true. Nothing in here decides what is right, and what the page doesn't know is never read as a number.

/** Which front is drawn: `next`, `today`, or null while there is none yet. The page's own mark says it, not a look (app/front.ts). */
export const frontShown = (page) =>
  page.evaluate(() => {
    const drawn = (document.getElementById('root')?.childElementCount ?? 0) > 0;
    return drawn ? (document.documentElement.hasAttribute('data-front-asking') ? 'next' : 'today') : null;
  });
export const expectFront = (page, front) =>
  // A page that starts again in the other front is between two documents for a moment.
  expect
    .poll(() => frontShown(page).catch(() => null), { timeout: 30_000, message: `the front this person gets is "${front}"` })
    .toBe(front);

const person = (page) => page.locator('[data-bare="who"]');
/** Signs out where the new front offers it. */
export const signOutThere = (page) => person(page).getByRole('button', { name: 'Sign out', exact: true }).click();
export const expectSignedIn = (page, { handle }) => expect(person(page)).toContainText(handle, { timeout: 20_000 });

/**
 * Signs in on today's sign-in page, as everybody does, and opens the new front with a TEST wallet in the browser. Then gives
 * each permission the page asks for, one at a time, until it says that this person can trade.
 */
export async function openToTrade(page, who, privateKey) {
  const { chainId } = await venueInfo();
  const wallet = await installTestWallet(page, { chainId, privateKey });
  await signIn(page, who, '/verification');
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  const next = person(page)
    .getByRole('button')
    .filter({ hasNotText: /^(Sign out|Waiting for your wallet)$/ });
  // As written: "Still checking that you can trade." is no yes.
  const ready = person(page).filter({ hasText: /\bYou can trade\./ });
  // The wallet, trading in this tab, our fee and the stops: a fifth question would be a new one, or one that comes back.
  for (let asked = 0; asked < 5; asked += 1) {
    await expect(ready.or(next).first(), 'the page says that this person can trade, or what comes first').toBeVisible({ timeout: 30_000 });
    if (await ready.isVisible()) return wallet;
    const words = await next.textContent();
    await next.click();
    await expect(next.filter({ hasText: words }), `"${words}" is done`).toHaveCount(0, { timeout: 30_000 });
  }
  throw new Error(`the new front still asks for something before this person can trade: ${await person(page).textContent()}`);
}

/** Every number in a text, as plain decimals. */
export const numbersIn = (text) => (text.replace(/−/g, '-').match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map((one) => one.replace(/,/g, ''));
const numberIn = (text) => numbersIn(text)[0] ?? null;

/** The trading account's figures as shown; null for one that isn't shown. */
export async function accountShown(page) {
  const figure = async (name) => {
    const shown = page.locator(`[data-bare="${name}"]`);
    return (await shown.count()) === 0 ? null : numberIn(await shown.first().innerText());
  };
  return { equity: await figure('equity'), free: await figure('free') };
}

/** The parts of what changed in the trading account and the sums of the activity, as shown; null for one that isn't shown. */
export async function moneyShown(page) {
  const all = await page
    .locator('[data-bare^="trading-"], [data-bare^="sum-"]')
    .evaluateAll((found) => found.map((one) => [one.dataset.bare, one.innerText]));
  return Object.fromEntries(all.map(([name, text]) => [name, numberIn(text)]));
}

/** A list as the page shows it: its rows, `none` when it says there are none, `unknown` when it can't say, null while it reads. */
async function listShown(page, name, none) {
  const section = page.getByRole('region', { name, exact: true });
  const rows = await section.locator('tbody tr').evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.innerText)));
  if (rows.length > 0) return rows;
  const text = (await section.count()) === 0 ? '' : await section.innerText();
  return text.includes(none) ? 'none' : text.includes('not known') ? 'unknown' : null;
}
export async function positionsShown(page) {
  const rows = await listShown(page, 'Positions', 'You have no positions.');
  if (!Array.isArray(rows)) return rows;
  return rows.map(([market, side, size, entry, , , , stop]) => ({
    market,
    side: side.split(' ')[0],
    size: numberIn(size),
    entry: numberIn(entry),
    stop: numberIn(stop),
  }));
}
export async function ordersShown(page) {
  const rows = await listShown(page, 'Orders', 'You have no open orders.');
  if (!Array.isArray(rows)) return rows;
  return rows.map(([market, , , size, , price]) => ({ market, size: numberIn(size), price: numberIn(price) }));
}

const ticket = (page) => page.getByRole('region', { name: 'Order', exact: true });
/** Fills the ticket for a trade of so many coins, with its stop. Nothing is reviewed yet. */
export async function fillTicket(page, { market, side, size, price = null, stop }) {
  await page.getByRole('combobox', { name: 'Market', exact: true }).selectOption(market, { timeout: 30_000 });
  await ticket(page).getByRole('combobox', { name: 'Side' }).selectOption(side);
  await ticket(page)
    .getByRole('combobox', { name: 'Kind' })
    .selectOption(price === null ? 'market' : 'limit');
  await ticket(page).getByRole('textbox', { name: 'Size', exact: true }).fill(size);
  if (price !== null) await ticket(page).getByRole('textbox', { name: 'Price', exact: true }).fill(price);
  await ticket(page).getByRole('textbox', { name: 'Stop', exact: true }).fill(stop);
}
/** The fee the ticket says this trade costs, or null while it doesn't say. */
export const feeShown = async (page) => {
  const fee = ticket(page).locator('[data-bare="fee"]');
  return (await fee.count()) === 0 ? null : numberIn(await fee.innerText());
};

/** Each button that ends in the one review, by what it does. */
const act = (place, name) => place.locator('[data-bare="do"]').filter({ has: place.page().getByRole('button', { name, exact: true }) });
const position = (page, market) => page.locator(`[data-bare="position ${market}"]`);
const order = (page, price) => page.locator('[data-bare^="order "]').filter({ has: page.getByRole('cell', { name: price, exact: true }) });
export const theTrade = (page) => act(ticket(page), 'Review this trade');
export const closeHalf = (page, market) => act(position(page, market), 'Close half');
export const closeAll = (page, market) => act(position(page, market), 'Close all');
export async function anotherStop(page, market, stop) {
  await position(page, market).getByRole('textbox', { name: 'New stop', exact: true }).fill(stop);
  return act(position(page, market), 'Move the stop');
}
export async function anotherPrice(page, from, to) {
  await order(page, from).getByRole('textbox', { name: 'New price', exact: true }).fill(to);
  return act(order(page, from), 'Change it');
}
export const cancel = (page, price) => act(order(page, price), 'Cancel');

/** Presses it and waits for the review or the refusal: `{ sends, words }`. Nothing has left the browser then. */
export async function review(one) {
  await one.getByRole('button').first().click();
  await expect(one, 'a review, or why there is none').toHaveAttribute('data-at', /^(reviewed|refused)$/, { timeout: 30_000 });
  const sends = (await one.getAttribute('data-at')) === 'reviewed';
  return { sends, words: await one.locator(sends ? '[data-bare="reviewed"]' : '[role="alert"]').innerText() };
}
/** Sends what was reviewed, with an impatient second press. */
export const send = (one) => one.getByRole('button', { name: 'Send', exact: true }).dblclick();
/** What the page says became of it: `accepted`, `refused` or `unanswered`. */
export async function answer(one) {
  const said = one.locator('[data-bare="answer"]');
  await expect(said).toBeVisible({ timeout: 45_000 });
  return { result: await said.getAttribute('data-result'), words: await said.innerText() };
}

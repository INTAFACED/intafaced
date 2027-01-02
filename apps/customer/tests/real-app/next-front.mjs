import { expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits } from './stack.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { testVenueMinuteHasRoom, venueInfo } from './venue.mjs';

// Where a person presses and reads in the new front (apps/customer/src/next), each thing once. A new screen changes this file and
// leaves both sets of next-front walks as they are: they say what a person can do and which amounts are true. Nothing in
// here decides what is right, and what the page doesn't know is never read as a number.

/** `next` once the app is drawn, and null before. There is only this one. The desk's frame, which stands there before it with the same words, has to be gone. */
export const frontShown = (page) =>
  page.evaluate(() => {
    const drawn = (document.getElementById('root')?.childElementCount ?? 0) > 0;
    return drawn && !document.getElementById('desk-frame') ? 'next' : null;
  });
export const expectFront = (page, front) =>
  // A page that starts again is between two documents for a moment.
  expect.poll(() => frontShown(page).catch(() => null), { timeout: 30_000, message: 'the app is drawn' }).toBe(front);

const windowOf = (page) => page.getByRole('dialog');
/** The person's own name at the top of Home: whose it is, and behind it their account with the way out. A sign that something is new belongs to the same button. */
const nameAbove = (page) => page.locator('.me > button', { has: page.locator('.me-name') });
/** The desk says whose it is in the card of the trading account. */
async function accountCard(page) {
  await page.getByRole('button', { name: 'Trading account', exact: true }).click({ timeout: 30_000 });
  const card = page.getByRole('dialog', { name: 'Trading account', exact: true });
  await expect(card).toBeVisible();
  return card;
}
export async function expectSignedIn(page, { handle }) {
  if (!new URL(page.url()).pathname.startsWith('/trade/'))
    return expect(nameAbove(page), 'Home says whose it is').toHaveText(handle, { timeout: 30_000 });
  await expect(await accountCard(page)).toContainText(handle, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await expect(windowOf(page)).toHaveCount(0);
}
/** Empties a field that holds a code, so that no picture of a failed step shows it. Its page may leave in between: then nothing is left to empty. */
export const emptyIfThere = (field) =>
  expect(async () => {
    if (await field.isVisible()) await field.clear({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
/** Signs out in the account behind the name: its line, and then the press that does it. */
export async function signOutThere(page) {
  await nameAbove(page).click({ timeout: 30_000 });
  const press = (within) => within.getByRole('button', { name: 'Sign out', exact: true }).click({ timeout: 30_000 });
  await press(page.getByRole('region', { name: 'You', exact: true }));
  // The page loads itself again once they are out. A step that reloads it at that moment ends with "Not attached to an active page".
  const again = page.waitForEvent('load', { timeout: 10_000 }).catch(() => null);
  await press(page.getByRole('region', { name: 'Sign out here', exact: true }));
  await again;
}
/** Signs in with the password at the new front's own door, where the page stands now. */
export async function signInThere(page, { email, password }) {
  await page.getByRole('button', { name: 'Password', exact: true }).click({ timeout: 30_000 });
  await page.getByLabel('Email, phone or handle').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 });
}
/** Presses what the bar on top offers a visitor for signing in. The desk's empty account box offers the same once more. */
export const goToSignIn = (page) => page.locator('header').getByRole('button', { name: 'Sign in', exact: true }).click({ timeout: 30_000 });

/**
 * The press that opens a wallet. The first time on a device it asks which one, unless we made them one. In a second tab the wallet they chose
 * hasn't let the page in yet: after a few seconds the same press names it, because it stands closed (#22073).
 */
const OPENS = `Open (?:your wallet|${TEST_WALLET.name})`;
export const walletPress = (within) => within.getByRole('button', { name: new RegExp(`^(?:${OPENS}|Choose your wallet)`) }).first();
export const CHOOSE = 'Choose your wallet';
/** What the new front asks for before an order can go, each by the start of its button. The fee stands there with its number, by itself or in one step with another. */
export const ASKS = ['Open your wallet', CHOOSE, 'Allow trading', 'Agree to the fee', 'Allow stops'];
const OF = String.raw` of (?:up to )?\d+(?:\.\d+)?%`;
export const asksFor = (name) =>
  new RegExp(
    `^${name}${name === 'Agree to the fee' ? `(?:${OF})?` : name.startsWith('Allow') ? `(?:, agree to the fee${OF})?` : ''}(?: (?:↵|Enter))?$`,
  );
/** What a press on it gives: "Allow trading, agree to the fee of 0.05%" is two of them, and none may be asked for again. */
export const givenBy = (name, words) => [name, ...(/agree to the fee/.test(words) ? ['Agree to the fee'] : [])];
/** Says on the wallet card that they trade with the wallet in their own browser. */
export async function chooseWallet(page, how = 'click') {
  const card = page.getByRole('dialog', { name: /^(Set up your wallet|Your wallet)$/ });
  await card.getByRole('button', { name: new RegExp(`^${TEST_WALLET.name}\\b`) })[how]({ timeout: 30_000 });
  await expect(card, 'the wallet opened').toHaveCount(0, { timeout: 30_000 });
}
/** Opens the wallet from wherever the page asks for it. */
export async function openWallet(page, how = 'click') {
  const press = walletPress(page);
  await expect(press).toBeVisible({ timeout: 30_000 });
  const asks = (await press.and(page.getByRole('button', { name: new RegExp(`^${CHOOSE}`) })).count()) > 0;
  await press[how]({ timeout: 30_000 });
  if (asks) await chooseWallet(page, how);
}
/**
 * Opens the wallet on Money, unless it is open already. The places to move money between stand there before the page knows whether a wallet is open,
 * so they say nothing about it (#19057): only the button that asks for the wallet does, or the total, which nobody sees without one.
 */
export async function openWalletOnMoney(page) {
  const asks = walletPress(page);
  const total = page.getByRole('region', { name: 'Everything you have', exact: true }).locator('strong').filter({ hasText: '$' });
  await expect(asks.or(total).first(), 'Money asks for the wallet, or shows what it holds').toBeVisible({ timeout: 60_000 });
  if (await asks.isVisible()) await openWallet(page);
}

/** Room for a whole step: it opens the desk, looks at the money and comes back. The heaviest one spent 7,900 of the TEST venue's 20,000. */
export const STEP_WEIGHT = 10_000;
const ticket = (page) => page.getByRole('form', { name: /^Order for / });
const reviewButton = (page) => ticket(page).locator('button[type="submit"]');
/**
 * Signs in on today's sign-in page, as everybody does, and opens the new front with a TEST wallet in the browser. Then gives
 * each permission the ticket asks for, one at a time, until its button offers the review of the order that stands in it.
 * `node` connects that wallet to its chain (`{ rpcUrl }`), for a walk in which it sends something there.
 */
export async function openToTrade(page, who, privateKey, weight = STEP_WEIGHT, node = {}) {
  const { chainId } = await venueInfo();
  const wallet = await installTestWallet(page, { chainId, privateKey, ...node });
  await signIn(page, who, '/verification');
  await testVenueMinuteHasRoom(weight);
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  await readyToTrade(page);
  return wallet;
}

export async function secondDesk(page, privateKey) {
  const { chainId } = await venueInfo();
  await installTestWallet(page, { chainId, privateKey });
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  const connect = ticket(page).getByRole('button', { name: new RegExp(`^${OPENS}$`) });
  await connect.click({ timeout: 30_000 });
  await expect(connect, 'the wallet opened').toHaveCount(0, { timeout: 30_000 });
}

/**
 * TEST dollars for a draft that is never sent. A ticket starts at 1x, so it has to fit into what is free: $1,000 on the simulator, but on the
 * daily run's wallet what is left beside an open trade ($70 on 26 December), and Review stays asleep over an amount that doesn't fit.
 */
const DRAFT = process.env.HL_VENUE_LIVE === '1' ? '20' : '100';

export async function readyToTrade(page) {
  const granted = new Set();
  // Where the review will stand, the ticket puts the one step that is missing. A review that can be pressed is the yes:
  // "Waiting for account" and "Still checking that you can trade" leave it asleep.
  const next = ticket(page)
    .locator('.orderAction button.cta[type="button"]')
    .filter({ hasNotText: /^(Waiting for your wallet|Allowing .+…|Agreeing to the fee…)$/ });
  const ready = ticket(page).locator('button[type="submit"]:enabled');
  // A first order asks how much to buy, in Dollars. After a reload the remembered coin unit also starts blank.
  // Choose dollars for this unsent draft, as on the original $1,000 account with $100 suggested.
  // Never replace an amount already entered by a walk, or count an empty ticket as ready.
  const empty = ticket(page)
    .filter({ has: page.locator('button[type="submit"]:disabled') })
    .locator('.field:has(input[value=""]) .unitNow')
    .filter({ hasNotText: /^USDC$/ });
  let sized = false;
  // The wallet, trading in this tab, our fee and the stops: a fifth question would be a new one, or one that comes back.
  const step = ready.or(next);
  while (granted.size < 5) {
    await expect((sized ? step : step.or(empty)).first(), 'the page says that this person can trade, or what comes first').toBeVisible({
      timeout: 30_000,
    });
    if (await ready.isVisible()) return;
    if (!sized && (await empty.isVisible())) {
      await sizeIn(ticket(page), 'quote');
      await field(ticket(page), 'Size').fill(DRAFT);
      sized = true;
      continue;
    }
    const words = await next.textContent();
    expect(granted.has(words), 'a permission granted in this tab is not asked twice').toBe(false);
    granted.add(words);
    await next.click();
    if (words.startsWith(CHOOSE)) await chooseWallet(page);
    await expect(next.filter({ hasText: words }), `"${words}" is done`).toHaveCount(0, { timeout: 30_000 });
  }
  throw new Error(`the new front still asks for something before this person can trade: ${await ticket(page).innerText()}`);
}

/** Every number in a text, as plain decimals. */
export const numbersIn = (text) => (text.replace(/−/g, '-').match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []).map((one) => one.replace(/,/g, ''));
const numberIn = (text) => numbersIn(text)[0] ?? null;

/**
 * An amount the desk rounds for the eye and keeps whole in `<data value>`: the whole one. The words a person reads have to be that
 * amount, off by less than their last digit; null when there is no amount.
 */
function wholeOf(one) {
  if (!one) return null;
  const { whole, words } = one;
  const said = numberIn(words.replace('$', ''));
  const lastDigit = said?.includes('.') ? `0.${'0'.repeat(said.split('.')[1].length - 1)}1` : '1';
  const off = said === null ? null : toUnits(said) - toUnits(whole);
  if (off === null || (off < 0n ? -off : off) >= toUnits(lastDigit)) throw new Error(`the page says "${words}" for ${whole}`);
  return whole;
}
/** What can be used or can leave, as it is written: a part of a cent that nobody can use is left out, never rounded up. */
export const wholeCents = (units) => (units / toUnits('0.01')) * toUnits('0.01');
/** Read in one look: what is counted first can be gone before it is read. */
const amountIn = async (place) =>
  wholeOf((await place.evaluateAll((all) => all.map((one) => ({ whole: one.value, words: one.innerText }))))[0]);

const fact = (place, name) => place.locator('.pair').filter({ hasText: name });
/** The trading account's figures as shown; null for one that isn't shown. */
export async function accountShown(page) {
  const panel = page.locator('section.wallet');
  return {
    equity: await amountIn(panel.locator('strong data')),
    free: await amountIn(fact(panel, /^Available/).locator('data')),
  };
}

/** The total of the last visit, which may stand while the newest can't be told: with the words of its time, or null where nothing says that it is one. */
export async function lastTotalShown(page) {
  const panel = page.locator('section.wallet');
  const [words, equity] = await Promise.all([panel.locator('strong + small').innerText(), amountIn(panel.locator('strong data'))]);
  return equity !== null && /^As of (\d{1,2} \w+ )?\d{2}:\d{2}$/.test(words.trim()) ? equity : null;
}

/** Where an exchange keeps the money for futures apart, the two sides of the account as shown; null for one that isn't shown. */
export async function sidesShown(page) {
  const panel = page.locator('section.wallet');
  return {
    futures: await amountIn(fact(panel, /^For futures/).locator('data')),
    dollars: await amountIn(fact(panel, /^Dollars for coins/).locator('data')),
  };
}

const onPlain = (page) => new URL(page.url()).searchParams.has('plain');
/**
 * The parts of what changed in the trading account and the sums of the activity, as shown; null for one that isn't shown. The desk
 * has no place for them: until the Money room stands, they are read on this front's plain page, in the same tab.
 */
export async function moneyShown(page) {
  if (!onPlain(page)) {
    await page.goto('/home?plain');
    await expectFront(page, 'next');
  }
  const parts = page.getByRole('region', { name: 'What changed in trading', exact: true });
  await expect(parts, 'what changed is read').not.toContainText('reading…', { timeout: 45_000 });
  await expect(parts).toBeVisible();
  const all = await page
    .locator('[data-bare^="trading-"], [data-bare^="sum-"]')
    .evaluateAll((found) => found.map((one) => [one.dataset.bare, one.innerText]));
  return Object.fromEntries(all.map(([name, text]) => [name, numberIn(text)]));
}
/** Back at the desk, for whoever looked at the money in between. */
async function atTheDesk(page) {
  if (!onPlain(page)) return;
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
}

/** One list of the desk. Where several share a place, its tab is pressed first, as a person does. */
async function listOf(page, name) {
  const called = new RegExp(`^${name}`);
  // A list that isn't in front stays in the page, hidden, with a copy of the tabs: only what a person sees counts.
  const alone = page.locator('section.ledger:visible').filter({ has: page.locator('.head > b', { hasText: called }) });
  // Read by the page's own marks: a receipt that lies over the desk hides what stands behind it from a search by role.
  const tab = page.locator('[role="tab"]:visible').filter({ hasText: called });
  if ((await tab.count()) === 0) return alone;
  if ((await tab.getAttribute('aria-selected')) !== 'true') {
    await windowsAway(page);
    await tab.click();
  }
  return page.locator('section.ledger:visible').filter({ has: page.locator('[role="tab"][aria-selected="true"]', { hasText: called }) });
}
/** A list as the page shows it: its rows, `none` when its head counts none, `unknown` when it can't say, null while it reads. */
async function listShown(page, name, amounts = {}) {
  const list = await listOf(page, name);
  if ((await list.count()) === 0) return null;
  // Below or in place of its rows the desk shows other tables, such as what fits in the account.
  // All of it in one look: a position that closes takes its row away while somebody reads.
  // A list of the last visit, which stands with its time while the newest can't be told, never counts as what is open now.
  const rows = await list.locator('table:is(.openPositions, .openOrders):not([data-last]) > tbody > tr').evaluateAll(
    (all, places) =>
      all.map((row) => ({
        cells: [...row.cells].map((cell) => cell.innerText),
        amounts: places.map(([cell, place]) => {
          const one = row.querySelector(place);
          return [cell, one && { whole: one.value, words: one.innerText }];
        }),
      })),
    Object.entries(amounts),
  );
  if (rows.length > 0)
    return rows.map(({ cells, amounts: found }) => {
      for (const [cell, one] of found) cells[cell] = wholeOf(one);
      return cells;
    });
  const count = list.locator('.tally').or(list.locator('[role="tab"][aria-selected="true"] small'));
  if ((await count.allInnerTexts()).join('').trim() === '0') return 'none';
  // In place of its rows it says why there are none: "Unknown", or what went wrong.
  const instead = (await list.locator('.pending').allInnerTexts()).join('').trim();
  return instead && !/^(Loading|Offline)/.test(instead) ? 'unknown' : null;
}
export async function positionsShown(page) {
  const rows = await listShown(page, 'Positions', { 3: '.entryPrice data' });
  if (!Array.isArray(rows)) return rows;
  return rows.map(([market, size, , entry, , , , , exits]) => ({
    market: `${market.split(/\s/)[0]}-PERP`,
    side: /Long/.test(market) ? 'long' : 'short',
    size: numberIn(size),
    entry,
    // "58,000 / None": the stop, and the target behind it.
    stop: numberIn(exits.split('/')[0]),
  }));
}
export async function ordersShown(page) {
  const rows = await listShown(page, 'Open orders');
  if (!Array.isArray(rows)) return rows;
  return rows.map(([market, , , price, size]) => ({ market: `${market.trim()}-PERP`, size: numberIn(size), price: numberIn(price) }));
}

const field = (place, name) => place.locator(`.field[data-label="${name}"] input`);
/** Chooses what the size of an order is counted in: `quote`, `base`, `percent` (of what is free) or `risk`. */
export async function sizeIn(order, unit) {
  const now = order.getByRole('combobox', { name: 'Size in', exact: true });
  await now.click();
  await order.getByRole('listbox', { name: 'Size in', exact: true }).locator(`[role=option][data-unit="${unit}"]`).click();
  await expect(now).toHaveAttribute('aria-expanded', 'false');
}
const follow = (place) => place.getByRole('checkbox', { name: 'Trailing', exact: true });
/** Several targets: each its price and the percent of the trade it closes there. */
async function fillTargets(place, targets) {
  for (let more = 1; more < targets.length; more += 1) await place.getByRole('button', { name: '+ Add take profit', exact: true }).click();
  for (const [i, { at, percent }] of targets.entries()) {
    const row = place.locator('.targetRow').nth(i);
    await field(row, `Take profit ${i + 1}`).fill(at);
    await field(row, 'Closes').fill(percent);
  }
}
/**
 * Fills the ticket for a trade of so many coins, with its stop. Nothing is reviewed yet. `trail`: the stop follows the price at so many percent.
 * `targets`: several, each for a part of the trade. `minutes`: it is bought or sold in equal pieces over that time.
 */
export async function fillTicket(page, { market, side, size, price = null, stop, trail, target, targets, minutes }) {
  await atTheDesk(page);
  await windowsAway(page);
  // The group's own button stands before it, and on a narrower screen its words are hidden.
  const shown = page.locator('section.strip button b:visible').first();
  if ((await shown.innerText({ timeout: 30_000 })) !== market) {
    await shown.click();
    await page.getByRole('combobox').fill(market.split('-')[0]);
    await page.keyboard.press('Enter');
    await expect(shown).toHaveText(market, { timeout: 30_000 });
  }
  const order = page.getByRole('form', { name: `Order for ${market}`, exact: true });
  await order.getByRole('button', { name: side === 'long' ? 'Buy / Long' : 'Sell / Short', exact: true }).click({ timeout: 30_000 });
  await order.getByRole('button', { name: price === null ? 'market' : 'limit', exact: true }).click();
  await sizeIn(order, 'base');
  await field(order, 'Size').fill(size);
  if (price !== null) await field(order, 'Limit price').fill(price);
  if (trail) {
    await follow(order).check();
    await field(order, 'Stop loss distance').fill(trail);
  } else await field(order, 'Stop loss price').fill(stop);
  const first = target ?? targets?.[0].at;
  if (first) {
    await order.getByRole('button', { name: '+ Take profit', exact: true }).click();
    await order.getByRole('textbox', { name: 'Take profit price', exact: true }).fill(first);
  }
  if (targets) await fillTargets(order, targets);
  if (!minutes) return;
  await order.getByRole('checkbox', { name: 'Spread over time', exact: true }).check();
  await order.getByRole('spinbutton', { name: 'Minutes', exact: true }).fill(String(minutes));
  await order.getByRole('checkbox', { name: 'Vary sizes', exact: true }).uncheck();
}
/** What the list of open orders says about a large order that is worked off over time. */
export async function spreadShown(page, market) {
  await listOf(page, 'Open orders');
  return page.locator('.spreadLine', { hasText: `${market.split('-')[0]} ·` }).first();
}
const marginFace = (page) => page.getByRole('button', { name: 'Margin mode and leverage', exact: true });
/** The panel under "Cross · 1×" in the head of the ticket, where the margin and the leverage of the next order are chosen. */
export async function marginPanel(page) {
  await marginFace(page).click({ timeout: 30_000 });
  const panel = page.getByRole('dialog', { name: 'Margin mode and leverage', exact: true });
  await expect(panel).toBeVisible();
  return panel;
}
/** Sets the leverage of the next order while nothing is open. Enter closes the panel. */
export async function ticketLeverage(page, leverage) {
  const panel = await marginPanel(page);
  await panel.getByRole('textbox', { name: 'Leverage', exact: true }).fill(String(leverage));
  await page.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(marginFace(page)).toHaveText(new RegExp(`(· |Leverage )${leverage}×$`));
}
/** The fee the ticket says this trade costs, or null while it doesn't say. */
export const feeShown = (page) => amountIn(fact(ticket(page), /fee/i).locator('data'));

/** What the desk says about an order lies over it until somebody closes it, as a person does before the next press. */
export async function windowsAway(page) {
  for (let open = 0; open < 3 && (await windowOf(page).count()) > 0; open += 1) {
    await page.keyboard.press('Escape');
    await expect
      .poll(() => windowOf(page).count(), { timeout: 5_000 })
      .toBe(0)
      .catch(() => {});
  }
  await expect(windowOf(page), 'the desk is free again').toHaveCount(0);
}

/** Each button that ends in the one review, by what it does. */
const act = (page, button, more = {}) => ({ page, button, list: null, refusal: null, inWindow: false, ...more });
const row = (page, list, cell) => page.locator(`table.${list} tbody tr`).filter({ has: cell });
const position = (page, market) =>
  row(page, 'openPositions', page.locator('.marketLink b', { hasText: new RegExp(`^${market.split('-')[0]}$`) }));
/** The page writes a price with the digits of its market: 1252 stands there as "1,252.0". */
const written = (price) => {
  const [whole, digits = ''] = Number(price).toLocaleString('en-US', { maximumFractionDigits: 8 }).split('.');
  return new RegExp(digits ? `^${whole}\\.${digits}0*$` : `^${whole}(\\.0+)?$`);
};
const order = (page, price) => row(page, 'openOrders', page.getByRole('button', { name: written(price) }));
export const theTrade = (page) =>
  act(page, reviewButton(page), {
    refusal: ticket(page).locator('.orderAction [role="status"]'),
    // Only a waiting order with a stop needs it, so the ticket asks for it there, where Review will stand, and never before.
    stops: ticket(page).getByRole('button', { name: asksFor('Allow stops') }),
  });
export const closeHalf = (page, market) =>
  act(page, position(page, market).getByRole('button', { name: /^Close half of / }), { list: 'Positions' });
export const closeAll = (page, market) =>
  act(page, position(page, market).getByRole('button', { name: 'Close', exact: true }), { list: 'Positions' });
export const reverse = (page, market) =>
  act(page, position(page, market).getByRole('button', { name: /^Reverse / }), { list: 'Positions' });
/** The window where a position's stop, target and leverage are changed. */
async function windowOfPosition(page, market) {
  await windowsAway(page);
  await listOf(page, 'Positions');
  await position(page, market)
    .getByRole('button', { name: /^Edit .* exits$/ })
    .click();
}
export async function anotherLeverage(page, market, leverage) {
  await windowOfPosition(page, market);
  await windowOf(page)
    .getByText(/^Margin and leverage/)
    .click();
  await windowOf(page).getByRole('combobox', { name: 'Position leverage', exact: true }).selectOption(String(leverage));
  return act(page, windowOf(page).getByRole('button', { name: 'Review leverage', exact: true }), { inWindow: true });
}
export async function anotherStop(page, market, stop, target) {
  await windowOfPosition(page, market);
  await windowOf(page)
    .getByRole('textbox', { name: /^Stop loss$/ })
    .fill(stop);
  if (target !== undefined) await windowOf(page).getByRole('textbox', { name: 'Take profit', exact: true }).fill(target);
  return act(page, windowOf(page).getByRole('button', { name: 'Review exits', exact: true }), { inWindow: true });
}
/** The stop of an open trade follows the price at so many percent from now on. */
export async function anotherTrail(page, market, percent) {
  await windowOfPosition(page, market);
  await follow(windowOf(page)).check();
  await field(windowOf(page), 'Stop loss distance').fill(percent);
  return act(page, windowOf(page).getByRole('button', { name: 'Review exits', exact: true }), { inWindow: true });
}
/** A stop that follows the price gives way to one that stands at this price. */
export async function standingStop(page, market, stop) {
  await windowOfPosition(page, market);
  await follow(windowOf(page)).uncheck();
  await windowOf(page)
    .getByRole('textbox', { name: /^Stop loss$/ })
    .fill(stop);
  return act(page, windowOf(page).getByRole('button', { name: 'Review exits', exact: true }), { inWindow: true });
}
export async function anotherPrice(page, from, to) {
  await windowsAway(page);
  await listOf(page, 'Open orders');
  await order(page, from)
    .getByRole('button', { name: written(from) })
    .click({ timeout: 30_000 });
  await field(windowOf(page), 'Price').fill(to);
  return act(page, windowOf(page).getByRole('button', { name: 'Review change', exact: true }), { inWindow: true });
}
export const cancel = (page, price) => act(page, order(page, price).getByRole('button', { name: /^Cancel / }), { list: 'Open orders' });

const reviewOf = (page) => page.locator('dialog.review');
/** The one button that sends. For a stop or a target it says what it does: "Set BTC stop to 45,200", "Move BTC stop to 45,200", "Let BTC stop follow by 5%", "Remove BTC target". */
const yes = (page) =>
  reviewOf(page)
    .locator('.confirmFoot')
    .getByRole('button', { name: /^(Confirm|Set|Move|Change|Let|Remove) / });
/**
 * Gives the permission for stops where the ticket asks for it instead of Review. A walk that watches what a review sends calls it first, because the wallet's
 * yes is sent too: that one signature, and no order with it.
 */
export async function allowStops({ page, button, stops }) {
  if (!stops) return;
  await windowsAway(page);
  await expect(button.and(page.locator(':enabled')).or(stops))
    .toBeVisible({ timeout: 15_000 })
    .catch(() => {});
  if (!(await stops.isVisible())) return;
  const sent = [];
  const watch = (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && /^\/api\/v1\/venue\/(prepare|submit)$/.test(path)) sent.push(path.split('/').at(-1));
  };
  page.on('request', watch);
  await stops.click();
  await expect.poll(() => sent.length, { timeout: 30_000, message: 'the wallet’s yes is sent' }).toBeGreaterThan(0);
  // Its words change to "Allowing stops…" or "Waiting for your wallet" while it is under way.
  const step = ticket(page).getByRole('button', { name: /^(Waiting for your wallet|Allowing stops…|Allow stops)/ });
  await expect(step, 'the stops are allowed').toHaveCount(0, { timeout: 30_000 });
  page.off('request', watch);
  expect(sent, 'the permission for stops sends itself and no order').toEqual(['submit']);
}
/** Presses it and waits for the review or the refusal: `{ sends, words }`. Nothing has left the browser then. `patient`: "Trying again…" is no refusal yet. */
export async function review({ page, button, list, refusal, stops, inWindow, patient = false }) {
  if (!inWindow) await windowsAway(page);
  if (list) await listOf(page, list);
  if (stops) await allowStops({ page, button, stops });
  // The ticket says why under a button that can't be pressed. The other buttons are pressed and answer in the window.
  if (
    refusal &&
    !(await expect(button)
      .toBeEnabled({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      ))
  )
    return { sends: false, words: await refusal.innerText() };
  await button.click();
  const alert = reviewOf(page).locator('.statement[role="alert"]');
  // The exchange didn't answer in time once, and the review asks again by itself.
  const no = patient ? alert.filter({ hasNotText: 'Trying again…' }) : alert;
  await expect(yes(page).or(no), 'a review, or why there is none').toBeVisible({ timeout: 30_000 });
  const sends = await yes(page).isVisible();
  // What will be sent: its one sentence and its figures, without what else the window says about the account.
  const said = sends ? reviewOf(page).locator('.statement, .facts') : reviewOf(page);
  return { sends, words: (await said.allInnerTexts()).join('\n') };
}
/** A stop further away than the one that stands risks more: the review sends it only after a yes to that. */
export async function acceptWider(page) {
  await expect(yes(page), 'a wider stop waits for its own yes').toBeDisabled();
  await reviewOf(page).getByRole('checkbox', { name: 'Accept wider stop' }).check();
}
/** Sends what was reviewed, with an impatient second press. */
export const send = async ({ page }) => {
  asked.set(page, await page.evaluate(() => Date.now()));
  await yes(page).dblclick();
};
/** When the last order of a page was sent: a line that stood before says nothing about it. */
const asked = new WeakMap();
/** The desk says what became of an order in a line at its foot. A press on the newest one opens its receipt in full. */
export async function openReceipt(page) {
  const lines = page.locator('.sentOne:is([data-sent="accepted"], [data-sent="refused"], [data-sent="unanswered"])');
  const all = await lines.evaluateAll((every) => every.map((one) => Number(one.dataset.at)));
  const newest = Math.max(...all);
  if (!(newest >= (asked.get(page) ?? 0))) return;
  // What went well leaves by itself. A receipt that opened meanwhile lies over it.
  await lines
    .nth(all.indexOf(newest))
    .locator('.sentWords')
    .click({ timeout: 2_000 })
    .catch(() => {});
}
/** What the page says became of it: `accepted`, `refused` or `unanswered`. Its receipt is open then. */
export async function answer({ page }) {
  const said = { Receipt: 'accepted', Declined: 'refused', Unconfirmed: 'unanswered' };
  let got = null;
  // Its name and its words in one look: a short word such as "Change accepted" leaves by itself.
  const look = async () => {
    const [seen] = await reviewOf(page).evaluateAll((all) => all.map((one) => ({ name: one.ariaLabel, words: one.innerText })));
    got = seen && said[seen.name] ? { result: said[seen.name], words: seen.words } : null;
    if (!seen) await openReceipt(page);
    return got?.result ?? null;
  };
  await expect.poll(look, { timeout: 45_000, message: 'the page says what became of it' }).not.toBeNull();
  return got;
}

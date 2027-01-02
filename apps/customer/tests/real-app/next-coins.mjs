import { expect } from './journey.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { START } from './next-venue.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy, windowsAway } from './next-front.mjs';

/** `receipt` waits for what the page says became of the order. Where that can leave by itself it is read before the exchange's own record. */
export async function coinsOnRecord(
  page,
  owner,
  review,
  home,
  decimals,
  receipt = (title, wait) => expect(page.getByRole('heading', { name: title })).toBeVisible(wait),
) {
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  const history = async () => (await read('/order-history')).map(({ order }) => order);
  const balances = async () => {
    const all = await read('/balances');
    return Object.fromEntries(all.filter((b) => ['BTC', 'USDC'].includes(b.asset)).map((b) => [b.asset, toUnits(b.free)]));
  };
  let prior = 0;
  let coins = 0n;
  let dollars = toUnits(START);
  for (const side of ['buy', 'sell']) {
    const buy = side === 'buy';

    const typed = buy ? '200' : '0.001';
    const { hold, size } = await review(buy, typed);
    await expect(hold).toBeEnabled({ timeout: 30_000 });

    await expect(size).toHaveText(/^[0-9.]+ BTC$/);
    const reviewed = toUnits((await size.innerText()).split(' ')[0]);
    if (!buy) expect(reviewed).toBe(toUnits(typed));
    expect(await history()).toHaveLength(prior);
    await hold.click({ delay: 1200 });
    prior++;
    await expect.poll(history, { timeout: 30_000 }).toHaveLength(prior);
    // Before the page is left, so that a slow answer isn't cut off on its way and held back on the next review.
    await receipt(buy ? /^Bought\b/ : /^Sold\b/, { timeout: 30_000 });
    const orders = (await history()).filter((o) => o.side === side);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ symbol: 'BTC-USDC', status: 'filled' });
    const fills = (await read('/fills', { since: new Date(0).toISOString() })).filter((f) => f.side === side);
    expect(fills.reduce((n, f) => n + toUnits(f.amount), 0n)).toBe(reviewed);
    const before = dollars;
    for (const f of fills) {
      expect(f.symbol).toBe('BTC-USDC');
      expect(['BTC', 'USDC']).toContain(f.feeAsset);
      const delta = toUnits(f.amount) * (buy ? 1n : -1n);
      const fee = toUnits(f.venueFee) + toUnits(f.builderFee);
      coins += delta - (f.feeAsset === 'BTC' ? fee : 0n);
      dollars -= (delta * toUnits(f.price)) / toUnits('1') + (f.feeAsset === 'USDC' ? fee : 0n);
    }
    if (buy) expect(before - dollars).toBeLessThanOrEqual(toUnits(typed));
    expect(await balances()).toEqual({ BTC: coins, USDC: dollars });
    expect(await read('/positions')).toEqual([]);
    expect(await read('/open-orders')).toEqual([]);
    const locate = await home();
    await expectFront(page, 'next');
    // Home writes an amount below one coin whole up to eight decimals. A longer one is cut to `decimals` and has to say so with "…".
    // The two balances above stay exact.
    const exact = fromUnits(coins);
    const [ones, rest = ''] = exact.split('.');
    const shown = rest.length > 8 ? `${ones}.${rest.slice(0, decimals)}…` : exact;
    const owned = page.getByRole('region', { name: 'What you own', exact: true });

    await expect(locate(owned, shown)).toBeVisible({ timeout: 30_000 });
  }
}

/** Gives what the page still asks for, each once, until `goal` stands there. The key for trading lives in the page's memory, so `granted` lasts for one page load. */
export async function allowUntil(page, goal, granted) {
  for (let step = 0; step <= ASKS.length; step++) {
    const next = async () => {
      if (await goal.isVisible()) return goal;
      for (const name of ASKS) {
        const grant = page.getByRole('button', { name: asksFor(name), disabled: false });
        if (!granted.has(name) && (await grant.isVisible())) return { grant, name };
      }
      return null;
    };
    let choice;
    await expect
      .poll(
        async () => {
          choice = await next();
          return Boolean(choice);
        },
        { timeout: 30_000, message: 'the next step stands there, without another permission already granted' },
      )
      .toBe(true);
    if (choice === goal) return;
    const words = await choice.grant.innerText();
    await choice.grant.click();
    if (choice.name === CHOOSE) await chooseWallet(page);
    for (const one of givenBy(choice.name, words)) granted.add(one);
  }
}

/** On the page of a coin: opens its ticket, gives what that still asks for, each once, and reads the review. `granted` lasts for the browser. */
export async function reviewCoin(page, { coin, buy, typed, granted }) {
  await page
    .getByRole('navigation', { name: 'What you can do' })
    .getByRole('button', { name: buy ? 'Buy' : 'Sell', exact: true })
    .click({ timeout: 30_000 });

  await page.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ }).fill(typed);
  const confirm = page.getByRole('button', { name: /^Review\b/, disabled: false });
  await allowUntil(page, confirm, granted);
  await confirm.click();
  const hold = page.getByRole('button', { name: new RegExp(`^Hold to ${buy ? 'buy' : 'sell'} .*${coin}`, 'i') });

  return { hold, size: page.getByText('Size', { exact: true }).locator('..').locator('b') };
}

/** Types "ETH isolated" where a person says what to do, and holds the review of it. The exchange takes that only while nothing is open there. */
export async function chooseMargin(page, coin, mode) {
  await page.goto('/trade');
  await expectFront(page, 'next');
  const line = page.getByRole('combobox', { name: 'Search or say what to do', exact: true });
  const typed = `${coin} ${mode}`;
  await line.fill(typed, { timeout: 30_000 });
  // While the page still reads what stands there, Enter takes the nearest thing it knows ("eth leverage "). The same words are typed again then.
  await expect(async () => {
    const stands = await line.inputValue();
    if (stands !== typed && stands !== '') await line.fill(typed);
    if (stands !== '') await line.press('Enter');
    await expect(line).toHaveValue('', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const hold = page.getByRole('button', { name: 'Hold to change the leverage', exact: true, disabled: false });
  await allowUntil(page, hold, new Set());
  await hold.click({ delay: 1_200 });
}

/** In a coin's own room: opens the margin of the trade that is open in it, and reads the review. `hold` sends it. */
export async function marginOf(page, { coin, way, amount }) {
  await windowsAway(page);
  await page.goto('/trade');
  await expectFront(page, 'next');
  await page
    .getByRole('listbox', { name: 'Markets' })
    .getByRole('option', { name: new RegExp(`\\b${coin}\\b`) })
    .click({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Its own margin/ }).click({ timeout: 60_000 });
  if (way === 'take') await page.getByRole('tab', { name: 'Take out', exact: true }).click();
  await page.getByRole('textbox', { name: way === 'add' ? 'Put into this trade' : 'Take out of this trade' }).fill(amount);
  await page.getByRole('button', { name: /^Review\b/, disabled: false }).click({ timeout: 60_000 });
  const does = way === 'add' ? `add margin to ${coin}` : `take margin out of ${coin}`;
  // Before the page knows that this browser may trade, the button stands there asleep, and then makes way for that question.
  const hold = page.getByRole('button', { name: `Hold to ${does}`, exact: true, disabled: false });
  await allowUntil(page, hold, new Set());
  return { hold };
}

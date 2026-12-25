// World: book, restart
import { test, expect } from './journey.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy, numbersIn } from './next-front.mjs';
import { toUnits } from './stack.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
const run = nextVenue('sell-all');
const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function ready(page, done) {
  console.log('LOOK', new Date().toISOString(), 'ready begins');
  const review = page.getByRole('button', { name: /^Review\b/, disabled: false });
  for (let i = 0; i <= ASKS.length; i++) {
    let found;
    await expect
      .poll(async () => {
        if (await review.isVisible()) {
          found = undefined;
          return true;
        }
        for (const name of ASKS) {
          const choice = page.getByRole('button', { name: asksFor(name), disabled: false });
          if (await choice.isVisible()) {
            found = { choice, name };
            return true;
          }
        }
        return false;
      }, wait)
      .toBe(true);
    console.log('LOOK', new Date().toISOString(), 'found', found?.name ?? 'Review');
    if (!found) {
      await review.focus();
      return page.keyboard.press('Enter');
    }
    const given = givenBy(found.name, await found.choice.innerText());
    for (const one of given) expect(done.has(one), 'asked for the same permission twice').toBe(false);
    await found.choice.click();
    if (found.name === CHOOSE) await chooseWallet(page);
    await expect(page.getByRole('button', { name: asksFor(found.name) })).toBeHidden(wait);
    for (const one of given) done.add(one);
  }
  throw new Error('The order never reached Review');
}

// Catches selling the gross purchase instead of what arrived after fees, or selling a second time after an answer was lost.
test('J-cex-spot-05 #8 a first purchase from Markets and one sale of all the spendable coins, even on a repeated delivery', async ({
  page,
}) => {
  test.setTimeout(270_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  await installTestWallet(page, { chainId, privateKey });
  await signIn(page, who, '/verification');
  page.on('console', (m) => m.text().startsWith('LOOK') && console.log(m.text()));
  page.on('request', (r) => r.method() !== 'GET' && console.log('LOOK', new Date().toISOString(), r.method(), new URL(r.url()).pathname));
  await page.addInitScript(() => {
    let last = '';
    const look = () => {
      const now = [...document.querySelectorAll('button.press, button.hold')]
        .map((b) => `${b.innerText.replace(/\s+/g, ' ')}${b.ariaDisabled === 'true' ? ' OFF' : ''}`)
        .join(' ; ');
      const says = document.querySelector('.press')?.previousElementSibling?.textContent ?? '';
      const all = `${now} | ${says.slice(0, 120)}`;
      if (all !== last) console.log('LOOK', new Date().toISOString(), (last = all));
      requestAnimationFrame(look);
    };
    look();
  });
  await page.goto('/trade');
  await expectFront(page, 'next');
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  const orders = async () => (await read('/order-history')).map((h) => h.order);
  const listing = (await read('/markets')).find((m) => m.symbol === 'BTC-USDC');
  const lot = toUnits(listing.lotSize),
    unit = toUnits('1');
  const permissions = new Set();
  let coins = 0n,
    dollars = toUnits(START);
  const calls = doorCalls(page);
  for (const buy of [true, false]) {
    const side = buy ? 'buy' : 'sell';
    const before = buy ? 0 : 1;
    if (!buy) await page.getByRole('tab', { name: 'Markets', exact: true }).click();
    await page
      .getByRole('listbox', { name: 'Markets' })
      .getByRole('option', { name: /\bBTC\b/ })
      .click(wait);
    await button(page.getByRole('navigation', { name: 'What you can do' }), buy ? 'Buy' : 'Sell').click();
    if (buy) await page.getByRole('textbox', { name: /^You pay/ }).fill('200');
    else {
      await button(page, 'All of it').click();
      await expect.poll(async () => toUnits(await page.getByRole('textbox', { name: /^You sell/ }).inputValue()), wait).toBe(coins);
    }
    // Check the venue before starting the short-lived quote. The browser capture
    // below covers every submit through the instant of confirmation.
    expect(await orders()).toHaveLength(before);
    const price = page
      .waitForResponse((r) => r.url().endsWith('/venue/convert/quote') && r.ok(), { timeout: 90_000 })
      .then((r) => r.json());
    await ready(page, permissions);
    const hold = button(page, buy ? /^Hold to buy .*BTC/i : /^Hold to sell .*BTC/i);
    const [quote] = await Promise.all([price, expect(hold).toBeEnabled(wait)]);
    expect(quote.market).toBe('BTC-USDC');
    expect(quote.side).toBe(side);
    const size = toUnits(quote.size);
    const limit = toUnits(quote.limitPrice);
    const shown = (label) => page.getByText(label, { exact: true }).locator('..').locator('b');
    await expect(shown('Size')).toHaveText(/^[0-9.]+ BTC$/);
    await expect.poll(async () => toUnits(numbersIn(await shown('Size').innerText())[0]), wait).toBe(size);
    expect(size).toBeGreaterThan(0n);
    expect(size % lot).toBe(0n);
    if (buy) expect(size * limit).toBeLessThanOrEqual(toUnits('200') * unit);
    else expect(size).toBe((coins / lot) * lot);
    expect(calls.of('convert/submit').length).toBe(before);
    const [accepted, res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/venue/convert/accept')),
      page.waitForResponse((r) => r.url().endsWith('/venue/convert/submit')),
      hold.click({ delay: 1200 }),
    ]);
    expect(accepted.ok()).toBe(true);
    const made = await accepted.json();
    expect(res.status()).toBe(200);
    await expect(page.getByRole('heading', { name: buy ? 'Bought' : 'Sold', exact: true })).toBeVisible(wait);
    const writes = calls.of('convert/submit');
    expect(writes.length).toBe(before + 1);
    expect(Boolean(writes.at(-1).body.signature)).toBe(true);
    expect(writes.at(-1).body.actionKey === made.actionKey && made.actionKey === 'convert:' + owner + ':' + quote.quoteId).toBe(true);
    const oid = made.prepared.venueClientOrderId;
    expect(Boolean(oid)).toBe(true);
    await expect.poll(orders, wait).toHaveLength(before + 1);
    const [order] = (await orders()).filter((o) => o.side === side);
    expect(order).toMatchObject({ symbol: 'BTC-USDC', status: 'filled', venueClientOrderId: oid });
    expect(toUnits(order.price)).toBe(limit);
    expect(toUnits(order.filled)).toBe(size);
    const fills = async () => (await read('/fills', { since: new Date(0).toISOString() })).filter((f) => f.side === side);
    const sold = await fills();
    expect(sold.reduce((n, f) => n + toUnits(f.amount), 0n)).toBe(size);
    for (const f of sold) {
      expect(f.symbol).toBe('BTC-USDC');
      expect(['BTC', 'USDC']).toContain(f.feeAsset);
      const fee = toUnits(f.venueFee) + toUnits(f.builderFee);
      const delta = toUnits(f.amount) * (buy ? 1n : -1n);
      expect((toUnits(f.price) - limit) * delta).toBeLessThanOrEqual(0n);
      coins += delta - (f.feeAsset === 'BTC' ? fee : 0n);
      dollars -= (delta * toUnits(f.price)) / unit + (f.feeAsset === 'USDC' ? fee : 0n);
    }
    const balances = async () =>
      (await read('/balances'))
        .filter((b) => b.asset === 'BTC' || b.asset === 'USDC')
        .map((b) => [b.asset, toUnits(b.free), toUnits(b.locked)])
        .sort();
    const exact = [
      ['BTC', coins, 0n],
      ['USDC', dollars, 0n],
    ];
    expect(await balances()).toEqual(exact);
    expect(await read('/positions')).toEqual([]);
    expect(await read('/open-orders')).toEqual([]);
    if (!buy) {
      expect(coins >= 0n && coins < lot).toBe(true);
      const replay = await page.request.fetch(res.request());
      expect(replay.status()).toBe(200);
      const again = await replay.json();
      expect(again.outcome.order.venueClientOrderId).toBe(oid);
      expect(await orders()).toHaveLength(2);
      expect(await fills()).toEqual(sold);
      expect(await balances()).toEqual(exact);
    }
    await page.getByRole('tab', { name: 'Home', exact: true }).click();
    await expect(page.getByRole('region', { name: 'What you own', exact: true })).toBeVisible(wait);
  }
  expect(permissions.has('Allow trading')).toBe(true);
});

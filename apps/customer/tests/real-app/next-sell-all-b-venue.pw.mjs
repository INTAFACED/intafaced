// World: book, restart
import { test, expect } from './journey.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy, numbersIn } from './next-front.mjs';
import { toUnits } from './stack.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { signIn } from './desk.mjs';
import { installTestWallet } from './test-wallet.mjs';
const run = nextVenue('sell-all-b');
const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function ready(page, done) {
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
test('J-cex-spot-05 #8b a first purchase from Markets and one sale of all the spendable coins, even on a repeated delivery', async ({
  page,
}) => {
  test.setTimeout(270_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  await installTestWallet(page, { chainId, privateKey });
  await signIn(page, who, '/verification');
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
let cdp;
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true });
  });
  cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 5000 });
  await cdp.send('Profiler.start');
});
test.afterEach(async ({ page }, info) => {
  const long = await page.evaluate(() => window.__long.filter((x) => x[1] > 700)).catch(() => []);
  const text = (await page.locator('main').innerText({ timeout: 5000 }).catch(() => '?')).slice(0, 900);
  const { profile } = await cdp.send('Profiler.stop');
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const up = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) up.set(c, n.id);
  const self = new Map();
  profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000));
  const name = (n) => `${n.callFrame.functionName || '(anon)'}@${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`;
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 14);
  const texts = new Map();
  const out = [];
  for (const [id, ms] of top) {
    const n = byId.get(id);
    const stack = [];
    for (let at = id; at && stack.length < 9; at = up.get(at)) stack.push(name(byId.get(at)));
    let near = '';
    const { url, lineNumber, columnNumber } = n.callFrame;
    if (/^http/.test(url)) {
      if (!texts.has(url)) texts.set(url, await fetch(url).then((r) => r.text()).catch(() => ''));
      near = (texts.get(url).split('\n')[lineNumber] ?? '').slice(Math.max(0, columnNumber - 60), columnNumber + 260);
    }
    out.push({ ms: Math.round(ms), stack: stack.join(' < '), near });
  }
  console.log('LOOK ' + JSON.stringify({ status: info.status, retry: info.retry, long, text }));
  for (const one of out) console.log('PROF ' + JSON.stringify(one));
});
import { spawn } from 'node:child_process';
let burn = [];
test.beforeEach(() => {
  burn = [1, 2, 3].map(() => spawn(process.execPath, ['-e', 'for(;;);']));
});
test.afterEach(() => burn.forEach((x) => x.kill('SIGKILL')));

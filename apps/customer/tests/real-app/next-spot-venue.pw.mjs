// World: book, restart
import { test, expect } from './journey.mjs';
import { toUnits, fromUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { expectFront, openToTrade } from './next-front.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';

const run = nextVenue('spot');

// Catches: selling more coins than the review named, or buying a future instead of the coin. The old spot desk uses a different ticket.
test('buy a coin and sell part of it from Markets, matching each review and both balances to the fills', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, extra) => (await venueRecord(owner, path, extra)).value;
  const history = async () => (await read('/order-history')).map(({ order }) => order);
  const balances = async () => {
    const all = await read('/balances');
    return Object.fromEntries(all.filter((b) => ['BTC', 'USDC'].includes(b.asset)).map((b) => [b.asset, toUnits(b.free)]));
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  const granted = new Set();
  let prior = 0;
  let coins = 0n;
  let dollars = toUnits(START);
  for (const side of ['buy', 'sell']) {
    const buy = side === 'buy';
    if (buy) await page.goto('/trade');
    else await page.getByRole('tab', { name: 'Markets', exact: true }).click();
    await expectFront(page, 'next');
    await page
      .getByRole('listbox', { name: 'Markets' })
      .getByRole('option', { name: /\bBTC\b/ })
      .click({ timeout: 30_000 });
    await page
      .getByRole('navigation', { name: 'What you can do' })
      .getByRole('button', { name: buy ? 'Buy' : 'Sell', exact: true })
      .click({ timeout: 30_000 });
    const typed = buy ? '200' : '0.001';
    await page.getByRole('textbox', { name: buy ? /^You pay/ : /^You sell/ }).fill(typed);
    const confirm = page.getByRole('button', { name: /^Review\b/, disabled: false });
    const choices = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
    for (let step = 0; step <= choices.length; step++) {
      const next = async () => {
        if (await confirm.isVisible()) return confirm;
        for (const name of choices) {
          const grant = page.getByRole('button', { name: new RegExp('^' + name + '(?: ↵)?$'), disabled: false });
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
          { timeout: 30_000, message: 'Review becomes available without another permission already granted' },
        )
        .toBe(true);
      if (choice === confirm) {
        await confirm.click();
        break;
      }
      await choice.grant.click();
      granted.add(choice.name);
    }
    const hold = button(buy ? /^Hold to buy .*BTC/i : /^Hold to sell .*BTC/i);
    await expect(hold).toBeEnabled({ timeout: 30_000 });
    const size = page.getByText('Size', { exact: true }).locator('..').locator('b');
    await expect(size).toHaveText(/^[0-9.]+ BTC$/);
    if (buy)
      await size.evaluate((el) => {
        el.textContent = '0.005 BTC';
      });
    const reviewed = toUnits((await size.innerText()).split(' ')[0]);
    if (!buy) expect(reviewed).toBe(toUnits(typed));
    expect(await history()).toHaveLength(prior);
    await hold.press('Enter', { delay: 3000 });
    prior++;
    await expect.poll(history, { timeout: 30_000 }).toHaveLength(prior);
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
    await page.getByRole('tab', { name: 'Home', exact: true }).click();
    await expectFront(page, 'next');
    // Home truncates a small coin to five decimal places. The two balances above stay exact.
    const step = toUnits('0.00001');
    const shown = fromUnits((coins / step) * step);
    const owned = page.getByRole('region', { name: 'What you own', exact: true });
    await expect(
      owned
        .getByText(/^(Bitcoin|BTC)$/)
        .locator('..')
        .getByText(shown, { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  }
});

import { expect, test } from './journey.mjs';
import { toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { expectFront } from './next-front.mjs';

// Round half up once, after summing the exchange's full-precision amounts. Keep the sign and both cents in the comparison.
function dollars(units, signed = false) {
  const cent = toUnits('0.01');
  const n = ((units < 0n ? -units : units) + cent / 2n) / cent;
  const sign = n === 0n ? '' : units < 0n ? '−' : signed ? '+' : '';
  return sign + '$' + (n / 100n).toLocaleString('en-US') + '.' + String(n % 100n).padStart(2, '0');
}

const visible = async (where, amount) => {
  await expect(where).toBeVisible({ timeout: 30_000 });
  await expect(where).toHaveText(amount, { useInnerText: true, timeout: 30_000 });
};

// This wallet started empty, received one deposit and has closed every position. There is no other asset or funding.
export async function afterClosing(page, owner, deposit, phone = false) {
  const { value: fills } = await venueRecord(owner, '/fills', { since: new Date(0).toISOString() });
  const { value: account } = await venueRecord(owner, '/account-summary');
  const closed = fills.reduce((n, f) => n + toUnits(f.realisedPnl ?? '0'), 0n);
  const fees = fills.reduce((n, f) => n - toUnits(f.venueFee) - toUnits(f.builderFee), 0n);
  expect(fees).toBeLessThan(0n);
  const net = closed + fees;
  const equity = toUnits(account.equity);
  expect(toUnits(deposit) + net, 'deposit plus closed trades less both fees').toBe(equity);
  const region = (name) => page.getByRole('region', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name });
  const visit = async (path) => {
    await page.goto(path);
    await expectFront(page, 'next');
    await expect(page.locator('html[data-phone]')).toHaveCount(phone ? 1 : 0);
  };

  await visit('/money');
  if (phone) {
    const trading = region('Where it lies').getByRole('button', { name: /^Trading\b/ });
    await visible(trading.getByText(/^\$/), dollars(equity));
    await visible(heading('Can leave now').locator('..').locator('strong'), dollars(toUnits(account.withdrawable)));
  } else {
    const money = region('All your money');
    await visible(money.locator('strong'), dollars(equity));
    await visible(money.getByRole('button', { name: /^Dollars in trading/ }).getByText(/^\$/), dollars(toUnits(account.withdrawable)));
  }

  await visit('/money/activity');
  if (phone) {
    await visible(
      heading(/^Made by your trades/)
        .locator('..')
        .locator('strong'),
      dollars(net, true),
    );
  } else {
    const activity = region('What trading made');
    await visible(activity.locator('strong'), dollars(net, true));
    for (const [name, n] of [
      ['Trades closed', closed],
      ['Fees', fees],
      ['Funding', 0n],
    ]) {
      await visible(activity.getByText(name, { exact: true }).locator('..').locator('b'), dollars(n, true));
    }
  }

  await page.screenshot({ path: test.info().outputPath('activity-after-closing.png'), animations: 'disabled' });
  await visit('/home');
  const total = heading(/^(Everything you have|What could be read|In your trading account)$/);
  await expect(total).toBeVisible({ timeout: 30_000 });
  await visible(
    phone
      ? total
          .locator('../..')
          .locator('strong')
          .filter({ has: page.getByRole('img', { name: /^\$/ }) })
      : total.locator('..').locator('strong'),
    dollars(equity),
  );
  if (phone) {
    const daily = region('Since you left');
    const result = dollars(net, true);
    await expect(daily).toContainText(result);
    await expect(daily.getByRole('button', { name: /^BTC sold/ })).toHaveCount(2);
    await expect(daily).toHaveCSS('opacity', '1');
    const readings = await page.evaluate(async (amount) => {
      const start = performance.now();
      let samples = 0,
        missing = 0,
        faded = 0,
        longestGap = 0,
        last = start;
      do {
        await new Promise((next) => requestAnimationFrame(next));
        const now = performance.now();
        longestGap = Math.max(longestGap, now - last);
        last = now;
        const pane = document.querySelector('.ph .home .pane.while');
        if (
          !pane?.textContent.includes(amount) ||
          Array.from(pane.querySelectorAll('button')).filter((b) => b.textContent.includes('BTC sold')).length !== 2
        )
          missing++;
        if (!pane || getComputedStyle(pane).opacity !== '1' || !pane.getClientRects().length) faded++;
        samples++;
      } while (performance.now() < start + 6500);
      return { samples, missing, faded, longestGap };
    }, result);
    console.log('WIRE_FIGURES', JSON.stringify(readings));
    expect(readings.missing).toBe(0);
    expect(readings.faded).toBe(0);
  }
}

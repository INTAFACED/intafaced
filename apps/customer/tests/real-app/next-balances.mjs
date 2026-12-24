import { expect } from './journey.mjs';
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
    await visible(heading('Dollars you can use now').locator('..').locator('strong'), dollars(toUnits(account.withdrawable)));
  } else {
    const money = region('All your money');
    // Test-only mutation on this disposable branch. Wait for the real amount first, then display one cent too much.
    await visible(money.locator('strong'), dollars(equity));
    await money.locator('strong').evaluate(
      (node, wrong) => {
        node.textContent = wrong;
      },
      dollars(equity + toUnits('0.01')),
    );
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
      ['Trades that ended', closed],
      ['Fees', fees],
      ['Funding', 0n],
    ]) {
      await visible(activity.getByText(name, { exact: true }).locator('..').locator('b'), dollars(n, true));
    }
  }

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
}

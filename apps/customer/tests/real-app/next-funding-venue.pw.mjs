// World: book, restart
import { test, expect } from './journey.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { nextVenue, wallet } from './next-venue.mjs';
import { toUnits } from './stack.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { ledgerView, signedOnVenue, venueNow } from './venue-door.mjs';
import { openToTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('funding');
const symbol = 'XFND-PERP';
const wait = { timeout: 45_000 };
test.use({ timezoneId: 'UTC' });
const venue = async (path, data = {}) => {
  const result = await testVenue('/test/' + path, { symbol, ...data });
  expect(result.status).toBe(200);
  return result.body;
};
const index = (price) => venue('set-index', { price });
function cash(amount) {
  const cent = toUnits('0.01');
  const digits = ((amount < 0n ? -amount : amount) + cent / 2n) / cent;
  expect(digits).toBeGreaterThan(0n);
  return (amount < 0n ? '−' : '+') + '$' + digits / 100n + '.' + String(digits % 100n).padStart(2, '0');
}

// Catches reporting a payment with the sign of the rate instead of the sign of the person's own receipt.
test('J-derivatives-08 #3 and #4 one funding charge and one credit follow the two periods and the change in margin', async ({ page }) => {
  test.setTimeout(270_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet(symbol);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const history = () => read('/funding-payments', { since: new Date(0).toISOString() });
  const position = async () => (await read('/positions')).find((p) => p.symbol === symbol);
  await venue('set-mark', { price: '100' });
  await index('100');
  await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), {
    kind: 'place_order',
    symbol,
    side: 'buy',
    amount: '2',
    type: 'limit',
    price: '100.5',
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: 'order:' + owner + ':funding:entry',
    builderFee: null,
  });
  expect(await position()).toMatchObject({ symbol, side: 'long', size: '2', marginMode: 'isolated' });
  const ledger = await ledgerView(who);
  await openToTrade(page, who, privateKey);
  await windowsAway(page);
  await page.getByRole('button', { name: 'Add a box', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Add a box' })
    .getByRole('button', { name: /^Funding\b/ })
    .click();
  await expect(page.getByText('No funding payments yet', { exact: true })).toBeVisible(wait);
  expect(await history()).toEqual([]);
  const table = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Funding', exact: true }) });
  const rows = table.getByRole('row').filter({ has: page.getByRole('cell') });
  const expected = [];
  const ids = new Set();
  try {
    for (const [at, paid] of [
      ['99.5', true],
      ['100.5', false],
    ]) {
      await index(at);
      const before = toUnits((await position()).margin);
      const period = await venue('settle-funding');
      expect(paid ? toUnits(period.rate) > 0n : toUnits(period.rate) < 0n).toBe(true);
      const payments = await history();
      expect(payments).toHaveLength(expected.length + 1);
      const now = payments.find((p) => p.periodAt === period.periodAt);
      expect(now).toMatchObject({ symbol, side: 'long', size: '2', rate: period.rate, asset: 'USDC' });
      expect(ids.has(now.paymentId)).toBe(false);
      ids.add(now.paymentId);
      const amount = toUnits(now.amount);
      expect(paid ? amount < 0n : amount > 0n).toBe(true);
      expect(toUnits((await position()).margin)).toBe(before + amount);
      expected.push([cash(amount), new Date(now.periodAt).toISOString().slice(11, 16)]);
      await expect(rows).toHaveCount(expected.length, wait);
      for (const [sum, clock] of expected) {
        await rows
          .first()
          .getByRole('cell')
          .evaluateAll((cells) => {
            for (const cell of cells) if (cell.innerText.includes('$')) cell.textContent = '$0.00';
          });
        const row = rows.filter({ has: page.getByRole('cell', { name: sum, exact: true }) });
        await expect(row).toHaveCount(1, wait);
        await expect(row.getByRole('cell').first()).toContainText('XFND');
        await expect(row.getByRole('cell').last()).toContainText(clock);
      }
    }
    expect(await ledgerView(who)).toEqual(ledger);
  } finally {
    await index('100');
  }
});

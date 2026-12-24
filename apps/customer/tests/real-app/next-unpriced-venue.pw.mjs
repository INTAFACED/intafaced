// World: book, restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { wallet, nextVenue } from './next-venue.mjs';
import { testDeposit, venueInfo, venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import { expectFront, openToTrade, openWallet, walletPress } from './next-front.mjs';

const run = nextVenue('unpriced');
const wait = { timeout: 30_000 };
// Catches a coin with no market silently given a dollar value or excluded without saying which coin was left out.
test('J-wallet-01 #4 an asset without a price keeps its quantity, never a guessed or zero dollar value', async ({ page }) => {
  test.setTimeout(210000);
  page.setDefaultTimeout(30000);
  const { owner, privateKey } = await wallet('ETH-PERP');
  const { chainId } = await venueInfo();
  const asset = 'XYZ';
  const read = async (path) => (await venueRecord(owner, path)).value;
  const holdings = async () => Object.fromEntries((await read('/balances')).map((b) => [b.asset, toUnits(b.free)]));
  expect((await read('/markets')).some((m) => m.symbol.startsWith(asset + '-'))).toBe(false);
  const before = await holdings();
  expect(before.USDC).toBe(toUnits('1000'));
  const ref = chainId + ':0x' + randomBytes(32).toString('hex') + ':0';
  expect(await testDeposit(owner, asset, '17.25', ref)).toBe(true);
  expect(await testDeposit(owner, asset, '17.25', ref)).toBe(false);
  const after = await holdings();
  expect(after).toEqual({ ...before, [asset]: toUnits('17.25') });
  await openToTrade(page, run.read().listed, privateKey);
  await page.goto('/money');
  await expectFront(page, 'next');
  const total = page.getByRole('region', { name: 'All your money', exact: true });
  const trading = page.getByRole('region', { name: 'Trading', exact: true });
  const coin = trading.getByRole('button', { name: /XYZ/ });
  const connect = walletPress(page);
  await expect(connect.or(coin).first()).toBeVisible(wait);
  if (await connect.isVisible()) await openWallet(page);
  await expect(total).toContainText('17.25 XYZ has no price', wait);
  await expect(total.locator('strong')).toHaveText('$1,000.00', wait);
  await expect(coin).toContainText('17.25', wait);
  await coin.evaluate((el) => el.append(' $0.00'));
  await expect(coin).not.toContainText(/\$|\bUSD\b/);
  const summary = await read('/account-summary');
  const cents = toUnits(summary.withdrawable) / toUnits('0.01');
  const available = '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
  await expect(total.getByRole('button', { name: /^Dollars in trading/ })).toContainText(available, wait);
  expect(await holdings()).toEqual(after);
});

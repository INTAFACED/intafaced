// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { signedOnVenue, venueNow, doorCalls } from './venue-door.mjs';
import { fillTicket, openToTrade, theTrade, windowsAway } from './next-front.mjs';
import { toUnits, fromUnits } from './stack.mjs';
const run = nextVenue('session');
const wait = { timeout: 30_000 };
// Catches a ticket offering a signature after a refusal, or giving a generic reason in place of the exchange's terms.
test('J-derivatives-27 #5 and #8 keep the exchange refusal for a stock outside hours and over its open interest cap', async ({ page }) => {
  test.setTimeout(270_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet('XSTK-PERP');
  await signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), {
    kind: 'update_leverage',
    symbol: 'XSTD-PERP',
    leverageBps: 50_000,
    marginMode: 'isolated',
  });
  const read = async (path) => (await venueRecord(owner, path)).value;
  const market = async (symbol) => (await read('/markets')).find((m) => m.symbol === symbol);
  const session = async (state) =>
    expect((await testVenue('/test/session', { symbol: 'XSTK-PERP', state, published: true })).status).toBe(200);
  const ceiling = async (capSize) =>
    expect((await testVenue('/test/open-interest-cap', { symbol: 'XSTD-PERP', capSize })).status).toBe(200);
  for (const symbol of ['XSTK-PERP', 'XSTD-PERP'])
    expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
  const browserWallet = await openToTrade(page, run.read().listed, privateKey);
  const amount = await read('/balances');
  const calls = doorCalls(page);
  const signatures = () => browserWallet.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;
  const count = signatures();
  const refuse = async (symbol, stop, words) => {
    await fillTicket(page, { market: symbol, side: 'long', size: '2', stop });
    const act = theTrade(page);
    const why = page.getByText(words, { exact: false }).first();
    await expect(why.or(act.button.and(page.getByRole('button', { disabled: false }))).first()).toBeVisible(wait);
    if (!(await why.isVisible())) await act.button.click();
    await expect(why).toBeVisible(wait);
    await expect(page.getByRole('button', { name: /^Confirm / })).toHaveCount(0);
    expect(calls.of('submit')).toEqual([]);
    browserWallet.requests.push({ method: 'eth_signTypedData_v4' });
    expect(signatures()).toBe(count);
    expect(await read('/open-orders')).toEqual([]);
    expect(await read('/positions')).toEqual([]);
    expect(await read('/balances')).toEqual(amount);
    await windowsAway(page);
  };
  const original = (await market('XSTD-PERP')).openInterest;
  expect(original.known).toBe(true);
  try {
    await session('off_hours');
    const rules = (await market('XSTK-PERP')).session.value;
    expect(rules.state).toBe('off_hours');
    expect(rules.offHoursRule.known).toBe(true);
    await refuse('XSTK-PERP', '190', rules.offHoursRule.value);
    const open = original.value.size;
    const cap = fromUnits(toUnits(open) + toUnits('1'));
    await ceiling(cap);
    expect((await market('XSTD-PERP')).openInterest.value).toEqual({ size: open, capSize: cap });
    await refuse('XSTD-PERP', '95', "XSTD-PERP's deployer caps its open interest at " + cap + ' XSTD');
  } finally {
    await session('open');
    await ceiling(original.value.capSize);
  }
});

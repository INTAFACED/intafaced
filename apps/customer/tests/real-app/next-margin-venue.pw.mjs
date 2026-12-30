// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { doorCalls } from './venue-door.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import {
  answer,
  numbersIn,
  fillTicket,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
  ticketLeverage,
} from './next-front.mjs';

const run = nextVenue('margin');
const wait = { timeout: 30_000 };
const market = 'ETH-PERP';
const cash = (value) => {
  const cents = ((value < 0n ? -value : value) + toUnits('0.005')) / toUnits('0.01');
  return (value < 0n ? '−' : '') + '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
};
async function confirm(action) {
  await send(action);
  const got = await answer(action);
  expect(got.result, got.words).toBe('accepted');
  await windowsAway(action.page);
}
// Catches an extra debit when adding margin, a stale liquidation level, or a withdrawal past the venue limit.
test('J-derivatives-06 #2 and #3 add margin, refuse a cent too much and take out the permitted amount', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  // All that the exchange has set aside: the margin, and what the stop keeps for its fee.
  const setAside = async () => toUnits((await read('/balances')).find((b) => b.asset === 'USDC').locked);
  const held = async () => {
    const positions = await read('/positions');
    expect(positions).toHaveLength(1);
    return positions[0];
  };
  await fillTicket(page, { market, side: 'long', size: '0.1', stop: '2850' });
  await ticketLeverage(page, '5');
  const entry = theTrade(page);
  const first = await review(entry);
  expect(first.sends, first.words).toBe(true);
  await confirm(entry);
  // Until the desk itself has the position, the search says that there is none. A press in the moment it comes is refused: nobody has read the line yet.
  await expect.poll(() => positionsShown(page), wait).toMatchObject([{ market, size: '0.1' }]);
  const own = () => read('/isolated-margin', { symbol: market });
  const calls = doorCalls(page);
  const sent = () => calls.of('submit').filter((c) => Boolean(c.body.signature));
  const ask = async (command) => {
    await windowsAway(page);
    await page.keyboard.press('Control+k');
    const box = page.getByRole('dialog', { name: 'Search and do anything' });
    await box.getByRole('combobox').fill(command);
    await box.getByRole('option').first().click(wait);
    await expect(box).toBeHidden(wait);
  };
  const reviewBox = page.getByRole('dialog');
  const confirmButton = reviewBox.getByRole('button', { name: /^Confirm / });
  const label = (name) => reviewBox.getByText(name, { exact: true }).locator('..').locator('span').last();
  const initial = await own();
  const listing = (await read('/markets')).find((m) => m.symbol === market);
  const digits = (listing.tickSize.split('.')[1] ?? '').replace(/0+$/, '').length;
  const step = 10n ** BigInt(18 - digits);
  // The exchange keeps the unrounded liquidation level. The desk shows it to the market's price digits, half up.
  const displayed = (px) => ((px + step / 2n) / step) * step;
  const start = await held();
  expect(start.marginMode).toBe('isolated');
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Edit ETH exits' }) });
  const level = row.getByRole('cell').nth(6);
  const money = (value) => fromUnits((toUnits(value) / toUnits('0.01')) * toUnits('0.01'));
  for (const adding of [true, false]) {
    const before = await own();
    const aside = await setAside();
    const n = sent().length;
    const amount = adding ? '20' : before.removable;
    expect(toUnits(amount)).toBeGreaterThan(0n);
    if (!adding) {
      await ask('remove ' + fromUnits(toUnits(amount) + toUnits('0.01')) + ' margin from eth');
      await expect(reviewBox).toContainText('At most $' + money(amount).replace(/\.\d$/, '$&0') + ' can come out', wait);
      await expect(confirmButton).toHaveCount(0);
      expect(sent()).toHaveLength(n);
      expect(await own()).toEqual(before);
    }
    await ask(adding ? 'add 20 margin to eth' : 'remove ' + amount + ' margin from eth');
    await expect(confirmButton).toBeEnabled(wait);
    await reviewBox.getByText('Order details', { exact: true }).click();
    const delta = toUnits(amount) * (adding ? 1n : -1n);
    await expect(label('Set aside')).toHaveText(cash(aside) + ' → ' + cash(aside + delta), wait);
    await expect(label('Liquidation')).toContainText('→');
    expect(await own()).toEqual(before);
    expect(sent()).toHaveLength(n);
    await confirm({ page });
    expect(sent()).toHaveLength(n + 1);
    await expect.poll(async () => toUnits((await own()).margin), wait).toBe(toUnits(before.margin) + delta);
    const now = await own();
    expect(toUnits(now.free)).toBe(toUnits(before.free) - delta);
    expect(await setAside()).toBe(aside + delta);
    const p = await held();
    expect(toUnits(p.size)).toBe(toUnits(start.size));
    expect(toUnits(p.margin)).toBe(toUnits(now.margin));
    expect(now.liquidationPrice.known).toBe(true);
    const at = toUnits(now.liquidationPrice.value);
    const was = toUnits(before.liquidationPrice.value);
    expect(adding ? at < was : at > was).toBe(true);
    expect(toUnits(p.liquidationPrice.value)).toBe(at);
    await expect(level).toBeVisible(wait);
    await expect.poll(async () => toUnits(numbersIn(await level.innerText())[0]), wait).toBe(displayed(at));
    if (!adding) expect(toUnits(now.removable)).toBe(0n);
  }
  expect(toUnits((await own()).margin)).toBe(toUnits(initial.minimumMargin));
});

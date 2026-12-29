// World: book, restart
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { toUnits } from './stack.mjs';
import {
  anotherLeverage,
  answer,
  asideWritten,
  fillTicket,
  openToTrade,
  review,
  send,
  theTrade,
  windowsAway,
  ticketLeverage,
} from './next-front.mjs';

const run = nextVenue('leverage');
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
// Catches applying one position's entire new margin on top of the old one or displaying a release as a debit.
test('J-derivatives-05 #4 leverage in both directions agrees with the account, before and after confirmation', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const account = () => read('/account-summary');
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
  const initial = await held();
  expect(initial.leverageBps).toBe(50000);
  const listing = (await read('/markets')).find((m) => m.symbol === market);
  for (const x of [3, 5]) {
    const before = await account();
    const aside = await setAside();
    const was = await held();
    const ask = { symbol: market, marginMode: 'isolated', leverageBps: x * 10000 };
    const stated = await read('/leverage-change', ask);
    expect(stated.maxLeverageBps).toBe(listing.maxLeverageBps);
    expect(toUnits(stated.positionSize)).toBe(toUnits(initial.size));
    expect(toUnits(stated.marginNow)).toBe(toUnits(was.margin));
    const delta = toUnits(stated.difference);
    expect(delta).toBe(toUnits(stated.marginAfter) - toUnits(stated.marginNow));
    expect(x === 3 ? delta : -delta).toBeGreaterThan(0n);
    // Like the exchange it represents, the first TEST venue withholds the projection from its customers.
    // The journey fixture can still check the actual change after signing. No result is inferred from the setting.
    const published = x === 3 ? page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/venue/leverage-change') : null;
    const action = await anotherLeverage(page, market, String(x));
    const options = page.getByRole('combobox', { name: 'Position leverage' }).getByRole('option');
    await expect(options.last()).toHaveAttribute('value', String(listing.maxLeverageBps / 10000));
    const { sends, words } = await review(action);
    expect(sends, words).toBe(true);
    expect(words).toContain(x + '×');
    const label = (name) => page.getByRole('dialog').getByText(name, { exact: true }).locator('..').locator('span').last();
    const used = toUnits(before.usedMargin);
    await expect(label('Margin change')).toBeVisible(wait);
    await page.getByRole('dialog').getByText('Order details', { exact: true }).click();
    await expect(label('Set aside')).toBeVisible(wait);
    if (published) {
      const reply = await published;
      expect(reply.status()).toBe(422);
      expect((await reply.text()).includes('trade.venue.not_offered')).toBe(true);
    }
    await expect(label('Set aside')).toHaveText(cash(asideWritten(aside, toUnits(before.free))) + ' → Unknown', wait);
    await expect(label('Margin change')).toHaveText('Unknown', wait);
    expect(await held()).toEqual(was);
    expect(await account()).toEqual(before);
    await confirm(action);
    await expect.poll(async () => (await held()).leverageBps, wait).toBe(ask.leverageBps);
    const now = await held();
    expect(toUnits(now.margin)).toBe(toUnits(stated.marginAfter));
    expect(toUnits(now.size)).toBe(toUnits(initial.size));
    const after = await account();
    expect(toUnits(after.free)).toBe(toUnits(before.free) - delta);
    expect(toUnits(after.usedMargin)).toBe(used + delta);
    expect(await setAside()).toBe(aside + delta);
    expect(toUnits(after.equity)).toBe(toUnits(before.equity));
  }
});

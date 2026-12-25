import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { api, fromUnits, journeyState, restartService, signOutBrowser, toUnits } from './stack.mjs';
import { sameDecimal, testVenue, venueForThisFile, venueRecord } from './venue.mjs';
import { accountShown, allowStops, numbersIn, review } from './next-front.mjs';

// The TEST exchange takes orders the way Hyperliquid does: a trading session's key signs them, an order and its stop leave in one
// signed action, and a stop looks at the mark price. Every walk has a wallet of its own, so each stands alone and can be run
// again. Every figure is TEST.
const AS_HYPERLIQUID = { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20 };

/** Each file signs up both people in the browser and keeps its own accounts across worker restarts. */
export function frontVenue(name) {
  const run = journeyState(`next-${name}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
  test.describe.configure({ mode: 'default' });
  venueForThisFile(test);
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    if (!(process.env.JOURNEY_RUN_ID && run.read().listed)) {
      const page = await browser.newPage();
      try {
        const listed = await signUp(page, 'nextyes', { landing: '/verification' });
        await signOutBrowser(page.context());
        const other = await signUp(page, 'nextno', { landing: '/verification' });
        run.reset({ listed: { ...listed, userId: (await api(listed)).userId }, other });
      } finally {
        await page.close();
      }
    }
    expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
    for (const symbol of ['BTC-PERP', 'ETH-PERP'])
      expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  });
  return run;
}

export const record = async (owner, path, more) => (await venueRecord(owner, path, more)).value;
const plain = (amount) => fromUnits(toUnits(amount));
/** What the exchange holds for this wallet: its positions, the stops with what they would leave open, and the orders that wait. */
async function atTheExchange(owner) {
  const [positions, orders] = await Promise.all([record(owner, '/positions'), record(owner, '/open-orders')]);
  const open = positions.reduce((sum, one) => sum + toUnits(one.size), 0n);
  const falls = (one) => (one.waitsForEntry ? ' waits' : toUnits(one.remaining) < open ? ' covers a part' : '');
  return {
    positions: positions.map((one) => `${one.side} ${plain(one.size)} ${one.symbol}`),
    stops: orders
      .filter((one) => one.trigger)
      .map((one) => `${one.trigger.role} ${plain(one.trigger.price)}${falls(one)}`)
      .sort(),
    orders: orders.filter((one) => !one.trigger).map((one) => `${one.side} ${plain(one.remaining)} at ${plain(one.price)}`),
  };
}
export const stands = (owner, what, message) => expect.poll(() => atTheExchange(owner), { timeout: 30_000, message }).toEqual(what);
/** How many orders to open something this wallet ever sent. */
export const entries = async (owner) =>
  (await record(owner, '/order-history')).filter(({ order }) => !order.trigger && !order.reduceOnly).length;

/** Equity and what lies free, on the page, are what the exchange says: to the last digit. */
export async function honestAccount(page, owner) {
  const off = async () => {
    const [shown, summary] = await Promise.all([accountShown(page), record(owner, '/account-summary')]);
    return ['equity', 'free'].flatMap((name) =>
      shown[name] !== null && sameDecimal(shown[name], summary[name]) ? [] : [`${name} ${shown[name]}, on record ${summary[name]}`],
    );
  };
  await expect.poll(off, { timeout: 30_000, message: 'the account on the page is the one on record' }).toEqual([]);
}

/** Its review names these figures, and nothing leaves the browser before Send. */
export async function reviewed(page, one, figures) {
  await allowStops(one);
  const sent = [];
  const watch = (request) => request.url().endsWith('/api/v1/venue/submit') && sent.push(request.url());
  page.on('request', watch);
  const { sends, words } = await review(one);
  page.off('request', watch);
  expect(sends, `reviewed: ${words}`).toBe(true);
  const named = numbersIn(words);
  for (const figure of figures) expect(named, `the review names ${figure}: ${words}`).toContain(figure);
  expect(sent, 'a review sends nothing').toEqual([]);
}

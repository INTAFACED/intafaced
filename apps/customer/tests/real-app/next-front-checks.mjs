import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { api, fromUnits, journeyState, signOutBrowser, toUnits } from './stack.mjs';
import { asHyperliquid } from './next-venue.mjs';
import { sameDecimal, venueForThisFile, venueRecord } from './venue.mjs';
import { accountShown, allowStops, numbersIn, review } from './next-front.mjs';

/** Each file signs up both people in the browser and keeps its own accounts across worker restarts. `ready` as in venueForThisFile. */
export function frontVenue(name, { ready } = {}) {
  const run = journeyState(`next-${name}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
  test.describe.configure({ mode: 'default' });
  venueForThisFile(test, 'on', {
    ready: async () => {
      await asHyperliquid();
      await ready?.();
    },
    beside: async (browser) => {
      if (process.env.JOURNEY_RUN_ID && run.read().listed) return;
      const page = await browser.newPage();
      try {
        const listed = await signUp(page, 'nextyes', { landing: '/verification' });
        await signOutBrowser(page.context());
        const other = await signUp(page, 'nextno', { landing: '/verification' });
        run.reset({ listed: { ...listed, userId: (await api(listed)).userId }, other });
      } finally {
        await page.close();
      }
    },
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
  const named = numbersIn(words).map(toUnits);
  for (const figure of figures) expect(named, `the review names ${figure}: ${words}`).toContain(toUnits(figure));
  expect(sent, 'a review sends nothing').toEqual([]);
}

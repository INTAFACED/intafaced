import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { Draft, Outcome, Refused, Reviewed } from '../../plug';
import { reviewLine } from '../../base/exits';
import { exchange, type Exchange } from './exchange.testkit';

const [BTC, ETH, SOL] = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'];
type Tab = ReturnType<Exchange['tab']>;

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2027-01-02T00:00:00.000Z') }));
afterEach(() => void vi.useRealTimers());
async function running<T>(job: Promise<T>): Promise<T> {
  let over = false;
  void job.finally(() => (over = true)).catch(() => {});
  for (let i = 0; i < 400 && !over; i += 1) await vi.advanceTimersByTimeAsync(250);
  return job;
}
const reviewed = async (tab: Tab, draft: Draft): Promise<Reviewed> => {
  const made: Reviewed | Refused = await running(tab.review(draft));
  if ('refused' in made) throw new Error(made.words);
  return made;
};
const press = async (tab: Tab, draft: Draft): Promise<Outcome> => running(tab.send(await reviewed(tab, draft)));
const open = (market: string, side: 'long' | 'short', amount: string, over: object = {}): Draft => ({
  do: 'open',
  market,
  side,
  size: { in: 'base', amount },
  kind: 'market',
  stop: 'none',
  target: 'none',
  ...over,
});
const limit = (price: string) => ({ kind: 'limit', price }) as const;
/** A BTC long without a stop and an order below it, and an order in ETH where nothing is open. */
async function desk() {
  const x = exchange();
  const tab = x.tab();
  await press(tab, open(BTC, 'long', '0.4'));
  await press(tab, open(BTC, 'long', '0.1', limit('45000')));
  await press(tab, open(ETH, 'long', '1', limit('2800')));
  const ids = x.resting().map((o) => o.venueClientOrderId!);
  return { x, tab, ids, leave: { do: 'leave', orders: ids, stops: [{ market: BTC, stop: '47500' }] } as Draft };
}
const words = (out: Outcome): string => (out.result === 'accepted' ? (out.parts ?? []).map((one) => one.words).join(' ') : out.words);

it('names each order and each stop in one review, and does each of them once', async () => {
  const { x, tab, leave } = await desk();
  const made = await reviewed(tab, leave);
  expect(made.words).toContain('Set a stop loss on one open trade, for all of it.');
  expect(made.words).toContain('Cancel 2 waiting orders.');
  expect(made.preview.guards).toMatchObject([{ market: BTC, side: 'long', stop: '47500' }]);
  expect(made.words).toContain('No position is closed.');
  expect(made.preview.cancels).toMatchObject([
    { market: BTC, side: 'buy', size: '0.1', price: '45000' },
    { market: ETH, side: 'buy', size: '1', price: '2800' },
  ]);
  // Each line has its own tick, so the sentence above them says only what no line does.
  expect(reviewLine(made)).toBe('Losses are from the prices now, closing fees included. No position is closed.');
  const [one, two] = await running(Promise.all([tab.send(made), tab.send(made)]));
  expect(two).toBe(one);
  expect(one).toMatchObject({ result: 'accepted' });
  expect(one.result === 'accepted' && one.parts?.every(({ state }) => state === 'done')).toBe(true);
  expect(x.resting().map((o) => [o.symbol, o.trigger?.price, o.remaining])).toEqual([[BTC, '47500', '0.4']]);
  expect(x.held(BTC)).toBe('0.4');
});

// Catches: a stop that leaves without a word. Its order had filled in part and only made a short smaller, so no part of it is open (Bombadil, 2 Jan 2027).
it('says that the stop of an order ends with it, also where the part that filled is no longer open', async () => {
  const x = exchange();
  const tab = x.tab();
  await press(tab, open(ETH, 'long', '1', { ...limit('2800'), stop: '2700' }));
  const entry = x.resting(ETH).find((o) => !o.trigger)!.venueClientOrderId!;
  await press(tab, open(ETH, 'short', '2'));
  x.fill(entry, '0.4');
  const made = await reviewed(tab, { do: 'leave', orders: [entry], stops: [] });
  expect(made.preview.cancels).toMatchObject([{ market: ETH, side: 'buy', size: '0.6' }]);
  expect(reviewLine(made)).toContain('The waiting ETH stop loss at 2,700 on a cancelled entry also ends.');
  const one = await reviewed(tab, { do: 'cancel', market: ETH, orders: [entry] });
  expect(one.words).toContain('The 0.4 that filled is no longer open. Its waiting stop loss at 2,700 also ends.');
});

// Catches: a receipt that says "a spread may still trade" under "you can go", from what was true before it was sent.
it('says of a stop what it did, and repeats nothing of the review', async () => {
  const { tab, leave } = await desk();
  expect(words(await press(tab, { ...leave, orders: [] } as Draft))).toBe('BTC stop loss at 47,500, for all of it.');
});

// Catches: an order that stays and opens a trade overnight, because the stop beside it was turned down.
it('still cancels where the stop is turned down, and says that it is missing', async () => {
  const { x, tab, leave } = await desk();
  x.faults.set(BTC, 'stops');
  const out = await press(tab, leave);
  expect(x.resting()).toEqual([]);
  expect(out.result === 'accepted' && out.parts?.some((one) => one.market === BTC && one.state === 'refused')).toBe(true);
});

// Catches: a trade nobody knows of, opened by an order that filled on the way out.
it('tells of an order that filled before its cancel arrived, with the stop that its trade lacks', async () => {
  for (const all of [false, true]) {
    const { x, tab, leave } = await desk();
    const made = await reviewed(tab, all ? { do: 'close all', orders: 'cancel' } : leave);
    const eth = x.resting(ETH)[0]!.venueClientOrderId!;
    x.fill(eth, '1');
    const out = await running(tab.send(made));
    expect(x.held(ETH)).toBe('1');
    expect(words(out)).toContain('your ETH long of 1 is open. It has no stop loss.');
    expect(words(out)).not.toContain('That order already filled.');
  }
});

it('says that nobody knows when the account can not be read back', async () => {
  const x = exchange();
  const tab = x.tab();
  await press(tab, open(ETH, 'long', '1', limit('2800')));
  const made = await reviewed(tab, { do: 'close all', orders: 'cancel' });
  x.state.onTheWay = () => void (x.state.reads = false);
  const out = await running(tab.send(made));
  expect(words(out)).toContain("Your positions can't be read back right now.");
  expect(out.result === 'accepted' && out.parts?.some(({ state }) => state !== 'done')).toBe(true);
});

it('closes everything and cancels what waits elsewhere, in one review', async () => {
  const { x, tab } = await desk();
  const plain = await reviewed(tab, { do: 'close all' });
  expect(plain.words).toContain('Your order to buy ETH at 2,800 stays, and can open a new position.');
  const made = await reviewed(tab, { do: 'close all', orders: 'cancel' });
  expect(made.words).toContain('Close 1 position at market');
  expect(made.words).toContain('Also cancel 2 waiting orders: buy 0.1 BTC at 45,000 and buy 1 ETH at 2,800.');
  expect(made.words).not.toContain('stays, and can open');
  // Cancelling sets no result: what the close brings is still said.
  expect(made.preview.earns).toBeDefined();
  expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
  expect([x.held(BTC), x.resting()]).toEqual(['0', []]);
  // With nothing open it still clears what waits.
  await press(tab, open(SOL, 'long', '1', limit('90')));
  await press(tab, { do: 'close all', orders: 'cancel' });
  expect(x.resting()).toEqual([]);
});

// Catches: a second stop or a second cancel from another window, or after the page died without an answer.
it('sends nothing twice from two windows, and holds a market whose cancel has no answer', async () => {
  const { x, tab, leave } = await desk();
  const other = x.tab();
  const [a, b] = [await reviewed(tab, leave), await reviewed(other, leave)];
  const outs = await running(Promise.all([tab.send(a), other.send(b)]));
  expect(outs.some((one) => one.result === 'accepted')).toBe(true);
  expect(x.resting().filter((o) => o.trigger)).toHaveLength(1);

  const y = await desk();
  y.x.faults.set(ETH, 'cut after');
  const lost = await running(y.tab.send(await reviewed(y.tab, y.leave)));
  expect(lost.result === 'accepted' && lost.parts?.find((one) => one.market === ETH)?.state).toBe('unanswered');
  // The page is gone, and another one opens: it doesn't send anything in that market before the exchange has answered.
  const again = await running(y.x.tab().review(open(ETH, 'long', '1')));
  expect(again).toMatchObject({ refused: 'next.held' });
});

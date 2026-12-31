/** One press without a review: what the engine lets out, what our service is told about it, and that it is one order. TEST figures. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed, Underway } from '../../plug';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-27T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});
const buys = (amount: string, over = {}): Draft =>
  ({
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount },
    kind: 'limit',
    price: '49000',
    stop: 'none',
    target: 'none',
    ...over,
  }) as Draft;
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed, atOnce = true): Promise<Outcome> {
  const underway: Underway = { stop: new AbortController().signal, left: () => {}, ...(atOnce ? { atOnce } : {}) };
  let done = false;
  const job = tab.send(made, undefined, undefined, underway).finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
const press = async (tab: Orders, draft: Draft) => sent(tab, await reviewed(tab, draft));

// The engine fetches its rule with the first press. Here it is in hand, as that fetch runs on another clock than these tests.
beforeAll(() => import('./at-once'));

describe('one press without a review', () => {
  // Catches: another size or price going out, the service not told to hold it to the largest order, or a second send of one press making a second order.
  it('sends exactly that limit order, once, and tells our service that nobody read a review', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, buys('0.2'));
    const [one, two] = await Promise.all([sent(tab, made), sent(tab, made)]);
    expect(one).toMatchObject({ result: 'accepted', filled: '0' });
    expect(two).toEqual(one);
    expect(x.state.submits).toBe(1);
    expect(x.resting(BTC).map((o) => [o.side, o.remaining, o.price, o.type])).toEqual([['buy', '0.2', '49000', 'limit']]);
    expect(x.state.atOnce).toEqual([{ amount: '0.2', price: '49000', most: '10000' }]);
  });

  // Catches: "Placed" waiting for another look at the whole account, long after the exchange has said it.
  it('answers with the exchange, and not after one more look at the account', async () => {
    const looksAfter = async (atOnce: boolean) => {
      const x = exchange();
      const tab = x.tab();
      const made = await reviewed(tab, buys('0.2'));
      // Counts down with each look at what is open.
      x.state.onTheWay = () => (x.state.slow = 100);
      expect(await sent(tab, made, atOnce)).toMatchObject({ result: 'accepted', filled: '0' });
      return 100 - x.state.slow;
    };
    expect(await looksAfter(true)).toBe(0);
    expect(await looksAfter(false)).toBeGreaterThan(0);
  });

  // Catches: an order somebody did read being held to the rules of one that nobody read.
  it('says nothing of the kind about an order whose review was read', async () => {
    const x = exchange();
    const tab = x.tab();
    expect(await sent(tab, await reviewed(tab, buys('0.3')), false)).toMatchObject({ result: 'accepted' });
    expect(x.state.atOnce).toEqual([]);
  });

  // Catches: a screen that is wrong about an order getting it out all the same. 0.204 BTC at 49,000 is $9,996, one step more is $10,045.
  it.each([
    ['a market order', buys('0.01', { kind: 'market', price: undefined })],
    ['one step more than the largest order', buys('0.205')],
    ['an order that sets the leverage first', buys('0.01', { leverage: '2' })],
    [
      'several orders',
      {
        do: 'ladder',
        market: BTC,
        side: 'long',
        size: { in: 'base', amount: '0.02' },
        from: '49000',
        to: '48000',
        count: 2,
        stop: 'none',
        target: 'none',
      } as Draft,
    ],
  ])('never lets %s out', async (_name, draft) => {
    const x = exchange();
    expect(await press(x.tab(), draft)).toMatchObject({ result: 'refused', code: 'next.review_first' });
    expect([x.state.submits, x.state.atOnce]).toEqual([0, []]);
  });
  // Catches: the stop that stood beside the key staying behind, or an order going out in two sends with a moment without its stop.
  it('sends the stop and the target signed together with their order, in one send', async () => {
    const x = exchange();
    const answer = await press(x.tab(), buys('0.1', { stop: '48000', target: '52000' }));
    expect(answer).toMatchObject({ result: 'accepted', filled: '0' });
    expect(x.state.submits).toBe(1);
    expect(x.state.atOnce).toHaveLength(1);
    expect(x.resting(BTC).map((o) => [o.side, o.reduceOnly, o.trigger?.role ?? null, o.trigger?.price ?? o.price])).toEqual([
      ['buy', false, null, '49000'],
      ['sell', true, 'stop_loss', '48000'],
      ['sell', true, 'take_profit', '52000'],
    ]);
  });
  // Catches: a stop that hides an order that is too large.
  it('holds an order with a stop to the same largest order', async () => {
    const x = exchange();
    expect(await press(x.tab(), buys('0.205', { stop: '48000' }))).toMatchObject({ result: 'refused', code: 'next.review_first' });
    expect(x.state.submits).toBe(0);
  });
  it('lets the largest order out', async () => {
    const x = exchange();
    expect(await press(x.tab(), buys('0.204'))).toMatchObject({ result: 'accepted' });
    expect(x.state.submits).toBe(1);
  });

  // Catches: closing made harder than opening, or a close at the market going out unread.
  it('takes a limit order that only closes, and no close at the market', async () => {
    const x = exchange();
    const tab = x.tab();
    expect(await sent(tab, await reviewed(tab, buys('0.1', { kind: 'market', price: undefined })), false)).toMatchObject({ filled: '0.1' });
    x.state.submits = 0;
    const close = { do: 'close', market: BTC, share: '1', kind: 'market' } as Draft;
    expect(await press(tab, close)).toMatchObject({ result: 'refused', code: 'next.review_first' });
    expect(x.state.submits).toBe(0);
    expect(await press(tab, { ...close, kind: 'limit', price: '51000' } as Draft)).toMatchObject({ result: 'accepted', filled: '0' });
    expect(x.resting(BTC).map((o) => [o.side, o.remaining, o.price, o.reduceOnly])).toEqual([['sell', '0.1', '51000', true]]);
  });

  // Catches: our service asking for the review after all, and the market staying shut for the order that was then read.
  it('passes on that our service wants a review, and the same order goes once it was read', async () => {
    const x = exchange();
    const tab = x.tab();
    x.state.atOnceNo = 'trade.instant_cap_unset';
    expect(await press(tab, buys('0.2'))).toMatchObject({ result: 'refused', code: 'trade.instant_cap_unset' });
    expect(x.state.submits).toBe(0);
    expect(await sent(tab, await reviewed(tab, buys('0.2')), false)).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toHaveLength(1);
  });

  // Catches: an answer that never came being taken for a no, so that the next press sends the same order on top of it.
  it('holds the market while nobody knows whether it arrived', async () => {
    const x = exchange();
    const tab = x.tab();
    x.faults.set(BTC, 'cut after');
    x.state.settle = false;
    expect(await press(tab, buys('0.2'))).toMatchObject({ result: 'unanswered' });
    expect(await tab.review(buys('0.2'))).toMatchObject({ refused: 'next.held' });
    expect(x.state.submits).toBe(1);
  });
});

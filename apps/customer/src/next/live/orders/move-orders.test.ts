import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const BTC = 'BTC-PERP';
const T0 = Date.parse('2026-12-13T00:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function press(tab: Orders, draft: Draft): Promise<Outcome> {
  const answer = await running(tab.send(await reviewed(tab, draft)));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
const lines = (answer: Outcome): string[] =>
  answer.result === 'accepted' ? (answer.parts ?? []).map((one) => `${one.state}: ${one.words}`) : [answer.words];
const move = (amount: string, over: object = {}): Draft => ({
  do: 'move orders',
  market: BTC,
  side: 'buy',
  by: { in: 'price', amount },
  ...over,
});
/** Bids at these prices, each of 0.1 BTC and each with a stop of its own at 40,000 unless told otherwise. */
async function bids(prices: readonly string[], stop = '40000') {
  const x = exchange();
  const tab = x.tab();
  for (const price of prices)
    await press(tab, {
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'limit',
      price,
      stop,
      target: 'none',
    });
  return { x, tab };
}
const at = (x: Exchange) => x.resting(BTC).flatMap((o) => (o.trigger ? [] : [`${o.price}`]));
const stops = (x: Exchange) => x.resting(BTC).filter((o) => o.trigger).length;
const idAt = (x: Exchange, price: string) => x.resting(BTC).find((o) => !o.trigger && o.price === price)!.venueClientOrderId!;

describe('moving every order that waits', () => {
  it('moves each by the same step, takes its stop along, and answers for each', async () => {
    const { x, tab } = await bids(['45000', '44000', '43000']);
    const made = await reviewed(tab, move('100'));
    // At 40,000: 0.1 × (5,000 + 4,000 + 3,000) = 1,200 lost, and 30 more after the move. In at 1.5 + 1 and out at 4.5 + 1 in 10,000.
    expect(made.words).toBe('3 bids, average 44,000 → 44,100. If all fill, your stop costs 1,239.91 USDC instead of 1,209.90 USDC.');
    expect(made.preview.moves?.map(({ from, to }) => [from, to])).toEqual([
      ['45000', '45100'],
      ['44000', '44100'],
      ['43000', '43100'],
    ]);
    expect(lines(await running(tab.send(made)))).toEqual([
      'done: Buy 0.1 BTC at 45,000 → 45,100',
      'done: Buy 0.1 BTC at 44,000 → 44,100',
      'done: Buy 0.1 BTC at 43,000 → 43,100',
    ]);
    expect([at(x), stops(x)]).toEqual([['45100', '44100', '43100'], 3]);
  });

  it('rounds a share to the price step, never past what was asked, and leaves the other side alone', async () => {
    const { x, tab } = await bids(['45005'], 'none');
    x.place({ symbol: BTC, side: 'sell', amount: '0.1', price: '55005' });
    const made = await reviewed(tab, move('0.001', { by: { in: 'share', amount: '0.001' } }));
    expect(made.words).toBe('1 bid 45,005 → 45,050. It has no stop.');
    await running(tab.send(made));
    expect(at(x)).toEqual(['55005', '45050']);
  });

  // Catches: a bid that a move turns into a market order without a word before the yes.
  it('leaves out, by name, what would fill at once or pass its own stop', async () => {
    const { x, tab } = await bids(['49900', '45000']);
    const up = await reviewed(tab, move('200'));
    expect(up.preview.moves).toHaveLength(1);
    expect(up.preview.problems.map((one) => one.words)).toEqual(['49,900 stays: at 50,100 it would fill at once.']);
    expect(await tab.review(move('-6000'))).toMatchObject({ preview: { moves: [{ to: '43900' }] } });
    expect(await tab.review(move('6000'))).toMatchObject({ refused: 'next.nothing_moves' });
    await running(tab.send(up));
    expect(at(x)).toEqual(['49900', '45200']);
  });

  // Catches: an order that goes to a price where its trade would be closed by force before its stop could help.
  it('leaves an order where it is when the exchange itself would close its trade before its stop', async () => {
    const { x, tab } = await bids(['45000', '44000']);
    x.state.ends = ({ price }) => (price === '45100' ? '40500' : '39000');
    const made = await reviewed(tab, move('100'));
    expect(made.preview.problems[0]?.words).toBe(
      '45,000 stays: this trade would be liquidated near 40,500, before your stop loss can fill.',
    );
    expect(lines(await running(tab.send(made)))).toEqual(['done: Buy 0.1 BTC at 44,000 → 44,100']);
    expect([at(x), stops(x)]).toEqual([['45000', '44100'], 2]);
  });

  it('changes no single order either when the exchange itself would close its trade before its stop', async () => {
    const { x, tab } = await bids(['45000']);
    const change: Draft = { do: 'change order', orderId: idAt(x, '45000'), price: '45100' };
    x.state.ends = '40500';
    expect(await running(tab.review(change))).toMatchObject({ refused: 'next.stop_past_liquidation' });
    expect([at(x), stops(x)]).toEqual([['45000'], 1]);
    x.state.ends = '39000';
    expect((await reviewed(tab, change)).preview.liquidation.after).toBe('39000');
  });

  // Catches: replacing the unfilled remainder without the exits that already protect the first fill.
  it('keeps a partially filled entry with active exits out of both individual and group changes', async () => {
    const { x, tab } = await bids(['45000']);
    const id = idAt(x, '45000');
    x.fill(id, '0.04');
    const stop = x.resting(BTC).find((o) => o.parentClientOrderId === id)!;
    x.orders.set(stop.venueClientOrderId!, { ...stop, remaining: '0.04', waitsForEntry: false });
    const before = x.state.submits;
    for (const terms of [{ price: '45100' }, { size: '0.09' }]) {
      expect(await running(tab.review({ do: 'change order', orderId: id, ...terms }))).toMatchObject({
        refused: 'next.stop_not_together',
      });
    }
    expect(await running(tab.review(move('100')))).toMatchObject({
      refused: 'next.nothing_moves',
      words: expect.stringContaining('already active'),
    });
    expect(x.state.submits).toBe(before);
    expect(
      x
        .resting(BTC)
        .map((o) => o.remaining)
        .sort(),
    ).toEqual(['0.04', '0.06']);
  });

  // Catches: "3 moved" while one of them filled, was cancelled or was changed since the review, or a second order for one that is gone.
  it('names what filled, went or changed meanwhile, and moves the others', async () => {
    const { x, tab } = await bids(['45000', '44000', '43000', '42000', '41000'], 'none');
    const made = await reviewed(tab, move('100'));
    const other = x.device();
    await press(other, { do: 'cancel', orders: [idAt(x, '44000')], market: BTC });
    const [first, part] = [idAt(x, '45000'), idAt(x, '43000')];
    x.orders.set(first, { ...x.orders.get(first)!, status: 'filled', filled: '0.1', remaining: '0' });
    x.orders.set(part, { ...x.orders.get(part)!, status: 'partially_filled', filled: '0.05', remaining: '0.05' });
    await press(other, { do: 'change order', orderId: idAt(x, '42000'), price: '42500' });
    expect(lines(await running(tab.send(made)))).toEqual([
      'refused: Buy 0.1 BTC at 45,000: it filled before it moved',
      'refused: Buy 0.1 BTC at 44,000: it was cancelled before it moved',
      'refused: Buy 0.1 BTC at 43,000: part of it filled before it moved, so the rest stays',
      'refused: Buy 0.1 BTC at 42,000: it was cancelled before it moved',
      'done: Buy 0.1 BTC at 41,000 → 41,100',
    ]);
    expect(at(x)).toEqual(['43000', '42500', '41100']);
  });

  // Catches: an order that filled between its cancel and the new one, which would then trade twice.
  it('places no second order for one that fills while it is on its way out', async () => {
    const { x, tab } = await bids(['45000', '44000'], 'none');
    const made = await reviewed(tab, move('100'));
    const id = idAt(x, '45000');
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.orders.set(id, { ...x.orders.get(id)!, filled: '0.04', remaining: '0.06' });
    };
    expect(lines(await running(tab.send(made)))).toEqual([
      'refused: Buy 0.1 BTC at 45,000: it is cancelled, and no new one was placed. 0.04 BTC of the old order filled before it was gone.',
      'done: Buy 0.1 BTC at 44,000 → 44,100',
    ]);
    expect(at(x)).toEqual(['44100']);
  });

  // Catches: a part that filled on the way out and is left without the stop that its order had, by a move or by a change of one order.
  it.each(['move', 'change'])('keeps the stop on what filled on its way out: %s', async (way) => {
    const { x, tab } = await bids(['45000']);
    const id = idAt(x, '45000');
    const made = await reviewed(tab, way === 'move' ? move('100') : { do: 'change order', orderId: id, price: '45100' });
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.state.stopsAllowed = false;
      x.fill(id, '0.04');
    };
    const answer = await running(tab.send(made));
    expect(answer.result).toBe('refused');
    expect(lines(answer)[0]).toContain('0.04 BTC of the old order filled before it was gone.');
    expect(lines(answer)[0]).toContain('The stop loss at 40,000 covers the 0.04 you keep.');
    expect(x.resting(BTC).map((o) => [o.trigger?.price, o.remaining])).toEqual([['40000', '0.04']]);
  });

  // Catches: the rest sent on after an answer that never came, or the same order sent again.
  it('stops where an answer is lost, says what moved and what was not touched, and sends nothing twice', async () => {
    const { x, tab } = await bids(['45000', '44000', '43000'], 'none');
    const made = await reviewed(tab, move('100'));
    const before = x.state.submits;
    // The first order's two steps, the cancel of the second, and then its new one is lost.
    x.state.onTheWay = () => (x.state.submits === before + 4 ? void x.faults.set(BTC, 'cut after') : undefined);
    const answer = await running(tab.send(made));
    expect(answer.result).toBe('unanswered');
    const said = lines(answer)[0]!;
    expect(said).toMatch(/^The new order to buy 0\.1 BTC at 44,100 was sent at .+ and has no answer yet: we are asking the exchange\./);
    expect(said).toContain('Not touched: buy 0.1 BTC at 43,000.');
    expect(said).toContain('This did go through before it: Buy 0.1 BTC at 45,000 → 45,100.');
    expect(at(x)).toEqual(['43000', '45100', '44100']);
    // The same review again is the same press, and a new one waits for the answer.
    expect(await tab.send(made)).toEqual(answer);
    expect(x.state.submits).toBe(before + 4);
  });

  it('goes on when one is turned down, and says that this one is gone', async () => {
    const { x, tab } = await bids(['45000', '44000'], 'none');
    const made = await reviewed(tab, move('100'));
    const before = x.state.submits;
    x.state.onTheWay = () => void (x.state.submits === before + 2 ? x.faults.set(BTC, 'orders') : x.faults.delete(BTC));
    expect(lines(await running(tab.send(made)))).toEqual([
      'refused: Buy 0.1 BTC at 45,000: it is cancelled, and no new one was placed. Not today.',
      'done: Buy 0.1 BTC at 44,000 → 44,100',
    ]);
  });

  // Catches: two equal bids of which the second is taken for the first sent twice, once its old one is gone already.
  it('moves two orders that come out the same', async () => {
    const { x, tab } = await bids(['45000', '44000'], 'none');
    x.place({ symbol: BTC, side: 'buy', amount: '0.1', price: '45000' });
    const answer = await press(tab, move('100'));
    expect(lines(answer).filter((one) => one.startsWith('done'))).toHaveLength(3);
    expect(at(x).sort()).toEqual(['44100', '45100', '45100']);
  });

  // Catches: an old order that is cancelled for a new one that the person's own rules then refuse.
  it('takes nothing away when the own limit on new orders has no room, or can not be read', async () => {
    const { x, tab: free } = await bids(['45000', '44000'], 'none');
    const rule = (counted: object | null) =>
      x.tab({
        api: () =>
          ({
            call: async (record: { name: string }, input: never) =>
              record.name === 'trade.tradeLimit.get'
                ? { ok: true, data: { active: { mode: 'blocking', perHour: null, perDay: 5 }, counted } }
                : x.asked.api.call(record, input),
          }) as never,
      });
    expect(await rule({ hour: { count: 4 }, day: { count: 4 } }).review(move('100'))).toMatchObject({
      refused: 'trade.trade_limit_reached',
      words: 'Your own limit leaves room for 1 new order today, and each of these 2 counts as new.',
    });
    expect(await rule(null).review(move('100'))).toMatchObject({ refused: 'next.count_unread' });
    expect(await rule({ hour: { count: 3 }, day: { count: 3 } }).review(move('100'))).toHaveProperty('preview');
    expect(at(x)).toEqual(['45000', '44000']);
    expect(await free.review(move('100'))).toHaveProperty('preview');
  });

  it('says in the review when one goes behind the stop of the position it adds to', async () => {
    const { x, tab } = await bids(['45000'], 'none');
    await press(tab, {
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.4' },
      kind: 'market',
      stop: '44800',
      target: 'none',
    });
    const made = await reviewed(tab, move('-300'));
    expect(made.preview.problems.map((one) => one.words)).toEqual([
      '44,700 is behind your stop at 44,800. It would open a new position after your stop closed this one.',
    ]);
    await running(tab.send(made));
    expect(x.held(BTC)).toBe('0.4');
  });
});

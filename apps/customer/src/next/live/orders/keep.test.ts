/** An exchange drops the stop and the target of an order together with its rest, also for the part that filled. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compare, dec, sub, sumOf } from '../../../data/decimal';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { Orders } from './engine';
import { exchange, type Exchange, type Fault } from './exchange.testkit';

const BTC = 'BTC-PERP';
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  let done = false;
  const job = tab.send(made).finally(() => (done = true));
  while (!done) await vi.advanceTimersByTimeAsync(100);
  await vi.advanceTimersByTimeAsync(1_000);
  return job;
}
const press = async (tab: Orders, draft: Draft) => sent(tab, await reviewed(tab, draft));
const lines = (answer: Outcome) =>
  answer.result === 'accepted' ? (answer.parts ?? []).map((one) => `${one.state}: ${one.words}`) : [`${answer.result}: ${answer.words}`];

const buys = (amount: string, over = {}): Draft =>
  ({
    do: 'open',
    market: BTC,
    side: 'long',
    size: { in: 'base', amount },
    kind: 'limit',
    price: '49000',
    stop: '48000',
    target: '52000',
    ...over,
  }) as Draft;
const exits = (x: Exchange, role: string) => x.resting(BTC).filter((o) => o.trigger?.role === role && !o.waitsForEntry);
const stands = (x: Exchange) =>
  [...exits(x, 'stop_loss'), ...exits(x, 'take_profit')].map((o) => `${o.trigger!.role} ${o.remaining} at ${o.trigger!.price}`);
const sum = (x: Exchange, role: string) => sumOf(exits(x, role).map((o) => dec(o.remaining)!));
const entries = (x: Exchange) => x.resting(BTC).filter((o) => !o.trigger);
const exit = (x: Exchange, role: string, price: string, amount: string) =>
  x.place({
    symbol: BTC,
    side: 'sell',
    type: 'market',
    amount,
    price,
    reduceOnly: true,
    trigger: { price, source: 'mark', role } as never,
  });

/** What our engine still has to set, as its list says it. */
function owes(x: Exchange, amount: string, status: 'waiting' | 'failed' = 'waiting', at = { stop: '48000', target: '52000' }) {
  x.state.owed = [
    { id: 'a', symbol: BTC, kind: 'stop_loss', triggerPrice: at.stop, status, unprotected: amount },
    { id: 'b', symbol: BTC, kind: 'take_profit', triggerPrice: at.target, status, unprotected: amount },
  ];
}
/** Our engine sets both on what filled after this long, and takes the order off its list with its next look. */
function engineSets(x: Exchange, id: string, after: number) {
  setTimeout(() => {
    const { filled } = x.orders.get(id)!;
    exit(x, 'stop_loss', '48000', filled);
    exit(x, 'take_profit', '52000', filled);
    setTimeout(() => (x.state.owed = []), 5_000);
  }, after);
}
/** 1 BTC asked at 49,000 with a stop and a target, of which 0.4 filled. `first`: what was open before. */
async function partly(x: Exchange, { first, over = {} }: { first?: Draft; over?: object } = {}) {
  const tab = x.tab();
  if (first) await press(tab, first);
  await press(tab, buys('1', over));
  const { venueClientOrderId } = entries(x)[0]!;
  x.fill(venueClientOrderId!, '0.4');
  return { tab, id: venueClientOrderId! };
}
const cancel = (id: string): Draft => ({ do: 'cancel', orders: [id], market: BTC });
const CANCELLED = 'done: 0.6 BTC at 49,000 is cancelled.';
const KEPT = ['done: The stop loss at 48,000 covers the 0.4 you keep.', 'done: The take profit at 52,000 covers the 0.4 you keep.'];

describe('cancelling the rest of an order that filled in part', () => {
  // Catches: a position whose stop is gone although the person only cancelled what still waited.
  it('says first what stays, puts the stop and the target back on it, and tells the answer for each', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    expect(made.words).toBe(
      'Cancel 0.6 BTC at 49,000. Keep the 0.4 that filled. Your stop loss at 48,000 and take profit at 52,000 are put back on the 0.4.',
    );
    const before = x.state.submits;
    const answer = await sent(tab, made);
    expect(answer).toMatchObject({ result: 'accepted', protected: true });
    expect(lines(answer)).toEqual([CANCELLED, ...KEPT]);
    expect(stands(x)).toEqual(['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']);
    expect(x.state.submits - before).toBe(3);
  });

  it('leaves it to our engine where that is its job, so that no second stop comes of it', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    owes(x, '0');
    engineSets(x, id, 4_000);
    const before = x.state.submits;
    expect(lines(await press(tab, cancel(id)))).toEqual([CANCELLED, ...KEPT]);
    expect([x.state.submits - before, stands(x)]).toEqual([1, ['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']]);
  });

  it('says that they stay where our engine set them before the cancel', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    exit(x, 'stop_loss', '48000', '0.4');
    owes(x, '0');
    x.state.stopsAllowed = false;
    x.state.owed = x.state.owed.map((one) => ({ ...one, unprotected: one.kind === 'stop_loss' ? '0' : '0.4' }));
    const made = await reviewed(tab, cancel(id));
    expect(made.words).toContain('Your stop loss at 48,000 stays on the 0.4. Your take profit at 52,000 is put back on the 0.4.');
    expect(lines(await sent(tab, made))).toEqual([CANCELLED, ...KEPT]);
    expect(stands(x)).toEqual(['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']);
  });

  it('names the stop that is really there where its owner moved it', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    exit(x, 'stop_loss', '47500', '0.4');
    exit(x, 'take_profit', '51000', '0.2');
    exit(x, 'take_profit', '51500', '0.2');
    owes(x, '0');
    const made = await reviewed(tab, cancel(id));
    expect(made.words).toContain('Your stop loss at 47,500 and take profits stay on the 0.4.');
    expect(lines(await sent(tab, made))).toEqual([
      CANCELLED,
      'done: The stop loss at 47,500 covers the 0.4 you keep.',
      'done: The take profits cover the 0.4 you keep.',
    ]);
  });

  // Catches: "your stop is live" while a part that filled on the way has none.
  it('covers what filled while the cancel was on its way too', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.fill(id, '0.1');
      owes(x, '0.5');
    };
    expect(lines(await sent(tab, made))).toEqual([
      CANCELLED,
      'done: The stop loss at 48,000 covers the 0.5 you keep.',
      'done: The take profit at 52,000 covers the 0.5 you keep.',
    ]);
    expect([x.held(BTC), stands(x)]).toEqual(['0.5', ['stop_loss 0.5 at 48000', 'take_profit 0.5 at 52000']]);
  });

  it('is told when all of it filled before the cancel arrived, and what stands on it then', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    const made = await reviewed(tab, cancel(id));
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.priceTo(BTC, '49000');
    };
    expect(lines(await sent(tab, made))).toEqual([
      'refused: That order already filled. The stop loss at 48,000 covers the 1 you keep. The take profit at 52,000 covers the 1 you keep.',
    ]);
    expect(stands(x)).toEqual(['stop_loss 1 at 48000', 'take_profit 1 at 52000']);
  });

  // Catches: a stop on coins whose owner left them without one.
  it('puts back no more than what this order bought, and leaves an older part as its owner left it', async () => {
    const x = exchange();
    const { tab, id } = await partly(x, { first: buys('0.3', { kind: 'market', price: undefined, stop: 'none', target: 'none' }) });
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const answer = await press(tab, cancel(id));
    expect(lines(answer)).toEqual([CANCELLED, ...KEPT]);
    expect([x.held(BTC), stands(x)]).toEqual(['0.7', ['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']]);
    expect(answer).toMatchObject({ protected: false });
  });

  it('sets only the rest where our engine had covered a part before it was stopped', async () => {
    const x = exchange();
    const { tab, id } = await partly(x, { first: buys('0.3', { kind: 'market', price: undefined, stop: 'none', target: 'none' }) });
    exit(x, 'stop_loss', '48000', '0.3');
    exit(x, 'take_profit', '52000', '0.3');
    x.state.stopsAllowed = false;
    owes(x, '0.1');
    expect(lines(await press(tab, cancel(id)))).toEqual([CANCELLED, ...KEPT]);
    expect([sum(x, 'stop_loss'), sum(x, 'take_profit')]).toEqual([dec('0.4'), dec('0.4')]);
  });

  // Catches: an older stop at the same price taken for the one that is still missing.
  it('never takes an older stop at the same price for the one that is missing', async () => {
    const x = exchange();
    const { tab, id } = await partly(x, { first: buys('0.3', { kind: 'market', price: undefined }) });
    owes(x, '0');
    let set = false;
    engineSets(x, id, 6_000);
    setTimeout(() => (set = true), 6_000);
    const made = await reviewed(tab, cancel(id));
    let done = false;
    const job = tab.send(made).finally(() => (done = true));
    while (!done) {
      await vi.advanceTimersByTimeAsync(100);
      if (done) expect(set).toBe(true);
    }
    expect(lines(await job)).toEqual([CANCELLED, ...KEPT]);
    expect(stands(x).filter((one) => one.startsWith('stop'))).toEqual(['stop_loss 0.3 at 48000', 'stop_loss 0.4 at 48000']);
  });

  // Catches: two stops, because the list of our engine and that of the exchange are read at one moment and one of them runs behind.
  it('sets no second one when the line of our engine is gone a moment before its stop shows', async () => {
    const x = exchange();
    const { tab, id } = await partly(x, { first: buys('0.3', { kind: 'market', price: undefined, stop: 'none', target: 'none' }) });
    owes(x, '0');
    const lists = x.state.owed;
    let gone = 0;
    const made = await reviewed(tab, cancel(id));
    Object.defineProperty(x.state, 'owed', {
      get: () => {
        if (x.orders.get(id)!.status !== 'canceled' || gone > 0) return gone > 0 ? [] : lists;
        gone = 1;
        setTimeout(() => {
          exit(x, 'stop_loss', '48000', '0.4');
          exit(x, 'take_profit', '52000', '0.4');
        }, 1_000);
        return [];
      },
    });
    expect(lines(await sent(tab, made))).toEqual([CANCELLED, ...KEPT]);
    expect(stands(x)).toEqual(['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']);
  });

  it('believes the exchange and not our list: a stop that is gone again is set', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    owes(x, '0');
    const made = await reviewed(tab, cancel(id));
    setTimeout(() => (x.state.owed = []), 2_000);
    expect(lines(await sent(tab, made))).toEqual([CANCELLED, ...KEPT]);
    expect(stands(x)).toEqual(['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']);
  });

  it('says so when it cannot see the stop, and sets no second one beside our engine', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    owes(x, '0.4');
    const before = x.state.submits;
    const answer = await press(tab, cancel(id));
    expect(answer).toMatchObject({ result: 'accepted', protected: false });
    expect(lines(answer)).toEqual([
      CANCELLED,
      "refused: We can't see the stop loss at 48,000 on all of the 0.4 you keep yet.",
      "refused: We can't see the take profit at 52,000 on all of the 0.4 you keep yet.",
    ]);
    expect(x.state.submits - before).toBe(1);
  });

  it('sets what our engine could not, and says it where the exchange turns that down too', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    owes(x, '0.4', 'failed');
    const made = await reviewed(tab, cancel(id));
    x.faults.set(BTC, 'stops');
    const answer = await sent(tab, made);
    expect(answer).toMatchObject({ result: 'accepted', protected: false });
    expect(lines(answer)).toEqual([
      CANCELLED,
      'refused: You hold 0.4 without its stop loss at 48,000: No stop today.',
      'refused: You hold 0.4 without its take profit at 52,000: No stop today.',
    ]);
  });

  it('invents no stop for an order that had none, and none for an order that only closes', async () => {
    const x = exchange();
    const { tab, id } = await partly(x, { over: { stop: 'none', target: 'none' } });
    const made = await reviewed(tab, cancel(id));
    expect(made.words).toBe('Cancel 0.6 BTC at 49,000. Keep the 0.4 that filled.');
    const before = x.state.submits;
    await sent(tab, made);
    expect([x.state.submits - before, stands(x)]).toEqual([1, []]);
    await press(tab, { do: 'close', market: BTC, share: '1', kind: 'limit', price: '51000' });
    const closes = entries(x)[0]!.venueClientOrderId!;
    x.fill(closes, '0.1');
    expect((await reviewed(tab, cancel(closes))).words).toBe('Cancel your order: sell 0.3 BTC at 51,000.');
  });

  it('sets nothing on a position that was closed in between', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.place({ symbol: BTC, side: 'sell', type: 'market', timeInForce: 'IOC', amount: '0.4', price: '40000', reduceOnly: true });
    };
    expect(lines(await sent(tab, made))).toEqual([
      CANCELLED,
      "done: What filled is no longer open, so its stop loss at 48,000 isn't needed.",
      "done: What filled is no longer open, so its take profit at 52,000 isn't needed.",
    ]);
    expect(stands(x)).toEqual([]);
  });

  it('touches nothing when the exchange keeps the order', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    x.faults.set(BTC, 'cancels');
    const before = x.state.submits;
    const answer = await press(tab, cancel(id));
    expect(lines(answer)[0]).toMatch(/^refused: The exchange didn't cancel that order, so it still rests/);
    expect([x.state.submits - before, stands(x), entries(x).length]).toEqual([1, [], 1]);
  });

  it('says what is not known when the cancel or the stop has no answer, and sends neither twice', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    x.faults.set(BTC, 'cut after');
    x.state.settle = false;
    const lost = await sent(tab, made);
    expect(lines(lost)[0]).toMatch(
      /^unanswered: The cancel in BTC was sent at .+ and has no answer yet: .+ The stop loss at 48,000 on the 0\.4 BTC that filled isn't confirmed\. The take profit at 52,000 on the 0\.4 BTC that filled isn't confirmed\.$/,
    );
    expect(stands(x)).toEqual([]);
    expect(await tab.review(cancel(id))).toMatchObject({ refused: 'next.held' });
  });

  it('says it when the stop itself has no answer, and lets nothing else out until it has one', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    x.state.onTheWay = () => {
      if (x.state.submits < 3) return;
      x.faults.set(BTC, 'cut after');
    };
    const answer = await sent(tab, made);
    expect(lines(answer)[0]).toMatch(
      /^unanswered: The new stop loss in BTC at 48,000 was sent at .+ and has no answer yet: .+ The take profit at 52,000 on the 0\.4 BTC that filled isn't confirmed\. This did go through before it: 0\.6 BTC at 49,000 is cancelled\.$/,
    );
    expect(stands(x)).toEqual(['stop_loss 0.4 at 48000']);
  });

  it('keeps each stop in one press for several orders, in one market and in two', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    await press(tab, buys('0.2', { price: '47000', stop: '46000', target: 'none' }));
    x.state.stopsAllowed = false;
    owes(x, '0.4');
    const made = await reviewed(tab, { do: 'cancel', orders: 'all', market: BTC });
    const says = 'Of the BTC order at 49,000, 0.4 filled: its stop loss at 48,000 and take profit at 52,000 are put back on the 0.4.';
    expect(made.words).toBe(`Cancel 2 BTC orders. ${says} The waiting stop loss at 46,000 on a cancelled entry also ends.`);
    x.state.stopsAllowed = true;
    await press(tab, buys('1', { market: 'SOL-PERP', price: '90', stop: 'none', target: 'none' }));
    x.state.stopsAllowed = false;
    const all = await reviewed(tab, { do: 'cancel', orders: 'all' });
    expect(all.words).toBe(
      `Cancel 3 orders in BTC and SOL. Your stop losses and take profits on open positions stay. ${says} The waiting BTC stop loss at 46,000 on a cancelled entry also ends.`,
    );
    expect(await sent(tab, all)).toMatchObject({ result: 'accepted' });
    expect([entries(x), stands(x)]).toEqual([[], ['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']]);
    expect(x.orders.get(id)!.status).toBe('canceled');
  });

  // Catches: a receipt for several markets that repeats what was meant, while the position closed or grew on the way.
  it('tells what became of each exit in a press for two markets, not what was planned', async () => {
    const pressed = async (meanwhile: (x: Exchange, id: string) => void, fault?: Fault) => {
      const x = exchange();
      const { tab, id } = await partly(x);
      await press(tab, buys('1', { market: 'SOL-PERP', price: '90', stop: 'none', target: 'none' }));
      x.state.stopsAllowed = false;
      owes(x, '0.4');
      const made = await reviewed(tab, { do: 'cancel', orders: 'all' });
      x.state.onTheWay = () => {
        x.state.onTheWay = null;
        meanwhile(x, id);
      };
      if (fault) x.faults.set(BTC, fault);
      const answer = await sent(tab, made);
      return { x, told: lines(answer).filter((line) => !line.includes('SOL')) };
    };
    const closed = await pressed((x) =>
      x.place({ symbol: BTC, side: 'sell', type: 'market', amount: '0.4', price: '1', reduceOnly: true }),
    );
    expect([closed.x.held(BTC), stands(closed.x)]).toEqual(['0', []]);
    expect(closed.told).toEqual([
      expect.stringMatching(/^done: .+ cancelled\.$/),
      "done: What filled is no longer open, so its stop loss at 48,000 isn't needed.",
      "done: What filled is no longer open, so its take profit at 52,000 isn't needed.",
    ]);
    const grew = await pressed((x, id) => {
      x.fill(id, '0.1');
      owes(x, '0.5');
    });
    expect(stands(grew.x)).toEqual(['stop_loss 0.5 at 48000', 'take_profit 0.5 at 52000']);
    expect(grew.told.slice(1)).toEqual(KEPT.map((line) => line.replace('0.4', '0.5')));
    const refused = await pressed(() => {}, 'stops');
    expect(refused.told.slice(1)).toEqual([
      'refused: You hold 0.4 without its stop loss at 48,000: No stop today.',
      'refused: You hold 0.4 without its take profit at 52,000: No stop today.',
    ]);
  });

  // Catches: "the stop covers what you keep" about a stop that the exchange never lets the price reach.
  it('never says that a stop covers it where the exchange would close the position first', async () => {
    const x = exchange();
    const { tab, id } = await partly(x);
    x.state.stopsAllowed = false;
    x.state.forced = '48500';
    owes(x, '0.4');
    const made = await reviewed(tab, cancel(id));
    const near = 'this trade would be liquidated near 48,500';
    expect(made.words).toContain(`are put back on the 0.4. T${near.slice(1)}, before your stop loss can fill.`);
    const late = `refused: The stop loss at 48,000 stands on the 0.4 you keep, but ${near}, before it is reached.`;
    const answer = await sent(tab, made);
    expect(answer).toMatchObject({ result: 'accepted', protected: false });
    expect(lines(answer)).toEqual([CANCELLED, late, KEPT[1]]);

    const there = exchange();
    const second = await partly(there);
    exit(there, 'stop_loss', '48000', '0.4');
    exit(there, 'take_profit', '52000', '0.4');
    owes(there, '0');
    there.state.forced = '48500';
    const again = await reviewed(second.tab, cancel(second.id));
    expect(again.words).toContain('stay on the 0.4. This trade would be liquidated near 48,500, before your stop loss can fill.');
    expect(lines(await sent(second.tab, again))).toEqual([CANCELLED, late, KEPT[1]]);
    expect(stands(there)).toEqual(['stop_loss 0.4 at 48000', 'take_profit 0.4 at 52000']);
  });

  it('names both waiting stop losses when one entry has two stop prices', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buys('0.4', { target: 'none' }));
    const first = x.resting(BTC).find((o) => o.waitsForEntry)!;
    x.orders.set('second-stop', {
      ...first,
      venueClientOrderId: 'second-stop',
      venueOrderId: 'second-stop',
      trigger: { ...first.trigger!, price: '46000' },
    });
    const made = await reviewed(tab, cancel(entries(x)[0]!.venueClientOrderId!));
    expect(made.words).toContain('Its waiting stop losses at 48,000 and 46,000 also end.');
  });

  // Catches: one of two stops cancelled without a word about the part that loses its own.
  it('says how much the other stops still cover when one of them is cancelled', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, buys('0.4', { kind: 'market', price: undefined, target: 'none' }));
    await press(tab, buys('0.2', { kind: 'market', price: undefined, target: 'none' }));
    const [large, small] = exits(x, 'stop_loss').map((o) => o.venueClientOrderId!);
    expect((await reviewed(tab, cancel(large!))).words).toBe(
      'Cancel your BTC stop loss at 48,000. Your stop losses then cover 0.2 of 0.6 BTC. The rest has no stop loss.',
    );
    await press(tab, cancel(large!));
    expect((await reviewed(tab, cancel(small!))).words).toBe('Cancel your BTC stop loss at 48,000. Your position then has no stop loss.');
  });

  describe('of a position with several stops', () => {
    async function two(first = '0.4', second = '0.2') {
      const x = exchange();
      const tab = x.tab();
      await press(tab, buys(first, { kind: 'market', price: undefined, target: 'none' }));
      await press(tab, buys(second, { kind: 'market', price: undefined, target: 'none' }));
      const [large, small] = exits(x, 'stop_loss').map((o) => o.venueClientOrderId!);
      x.cancels.length = 0;
      return { x, tab, large: large!, small: small!, before: x.state.submits };
    }

    // Catches: the service turning down one of two stops that the person read about and confirmed (#18646).
    it('takes one off with a single request that says so', async () => {
      const { x, tab, large, before } = await two();
      expect(await press(tab, cancel(large))).toMatchObject({ result: 'accepted' });
      expect([x.cancels, x.state.submits - before, stands(x)]).toEqual([[true], 1, ['stop_loss 0.2 at 48000']]);
    });

    it('says nothing of a stop where the others keep covering all of it', async () => {
      const { x, tab, before } = await two();
      const more = exit(x, 'stop_loss', '47500', '0.6').venueClientOrderId!;
      const made = await reviewed(tab, cancel(more));
      expect(made.words).toBe('Cancel your BTC stop loss at 47,500.');
      expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
      expect([x.cancels, x.state.submits - before]).toEqual([[false], 1]);
    });

    it('says nothing of a stop where one larger than the position still covers it', async () => {
      const { x, tab, large } = await two();
      await press(tab, { do: 'close', market: BTC, share: '0.75', kind: 'market', orders: 'keep' });
      const before = x.state.submits;
      expect([x.held(BTC), stands(x)]).toEqual(['0.15', ['stop_loss 0.4 at 48000', 'stop_loss 0.2 at 48000']]);
      const made = await reviewed(tab, cancel(large));
      expect(made.words).toBe('Cancel your BTC stop loss at 48,000.');
      expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
      expect([x.cancels, x.state.submits - before]).toEqual([[false], 1]);
    });

    // Catches: more left without a stop than the sentence said, because another one filled or went between the review and the press.
    it('sends nothing when another stop went since the review, and says how it stands now', async () => {
      const { x, tab, large, small, before } = await two();
      const made = await reviewed(tab, cancel(large));
      x.orders.set(small, { ...x.orders.get(small)!, status: 'canceled' });
      expect(await sent(tab, made)).toEqual({
        result: 'refused',
        code: 'next.account_changed',
        words:
          'Your stop losses have changed since your review. Your BTC position would now have no stop loss at all. Nothing was sent. Review it again.',
      });
      expect([x.cancels, x.state.submits - before]).toEqual([[], 0]);
      expect((await reviewed(tab, cancel(large))).words).toBe('Cancel your BTC stop loss at 48,000. Your position then has no stop loss.');
      expect(await press(tab, cancel(large))).toMatchObject({ result: 'accepted' });
      expect([x.cancels, x.state.submits - before]).toEqual([[true], 1]);
    });

    it('still takes it off where the position only became smaller and is covered', async () => {
      const { x, tab, large, before } = await two();
      const made = await reviewed(tab, cancel(large));
      // Closed at the exchange, not from this page.
      x.place({ symbol: BTC, side: 'sell', type: 'market', price: '49000', amount: '0.45', timeInForce: 'IOC', reduceOnly: true });
      expect(x.held(BTC)).toBe('0.15');
      expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
      expect([x.cancels, x.state.submits - before]).toEqual([[true], 1]);
    });
  });

  // Catches: any mix of an older part, our engine, a late fill and a lost answer that ends in a false word or a stop too many.
  it('holds whatever comes together: a stop it calls there is there, and never for more than what filled', async () => {
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    const one = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)]!;
    const told = { there: 0, not: 0 };
    for (let night = 0; night < 40; night += 1) {
      const x = exchange();
      const older = one(['none', 'covered', 'bare'] as const);
      const first =
        older === 'none'
          ? undefined
          : buys('0.3', { kind: 'market', price: undefined, ...(older === 'bare' ? { stop: 'none', target: 'none' } : {}) });
      const { tab, id } = await partly(x, first ? { first } : {});
      const works = one(['sets', 'late', 'failed', 'not allowed'] as const);
      owes(x, works === 'sets' || works === 'late' ? one(['0', '0.4']) : '0.4', works === 'failed' ? 'failed' : 'waiting');
      x.state.stopsAllowed = works !== 'not allowed';
      const made = await reviewed(tab, cancel(id));
      if (next() < 0.4)
        x.state.onTheWay = () => {
          x.state.onTheWay = null;
          x.fill(id, '0.1');
          if (works === 'failed' || works === 'not allowed') owes(x, '0.5', works === 'failed' ? 'failed' : 'waiting');
        };
      if (works === 'sets') engineSets(x, id, 200 + next() * 5_000);
      const fault = one<Fault | null>([null, null, null, 'cut after', 'cut before', 'cancels']);
      if (fault) x.faults.set(BTC, fault);
      const answer = await sent(tab, made);
      const old = older === 'covered' ? dec('0.3')! : 0n;
      const mine = sub(sum(x, 'stop_loss'), old);
      const filled = dec(x.orders.get(id)!.filled)!;
      const name = `night ${night}: ${older}, ${works}, ${fault}`;
      expect(compare(mine, filled), name).toBeLessThanOrEqual(0);
      const there = lines(answer).some((line) => line.includes('The stop loss at 48,000 covers the'));
      if (there) expect(compare(mine, filled), name).toBe(0);
      told[there ? 'there' : 'not'] += 1;
    }
    expect(told.there).toBeGreaterThan(10);
    expect(told.not).toBeGreaterThan(10);
  });

  // Catches: cancelling a protected entry omitting its attached waiting stop, or cancelling a waiting stop omitting that its entry becomes unprotected.
  describe('linked waiting exits at cancel review', () => {
    it('discloses attached waiting exits when cancelling an unfilled entry while leaving a second protected entry untouched', async () => {
      const x = exchange();
      const tab = x.tab();
      await press(tab, buys('0.2', { price: '47000', stop: '46000', target: '51000' }));
      await press(tab, buys('0.3', { price: '45000', stop: '44000', target: 'none' }));
      const [first, second] = x.resting(BTC).filter((o) => !o.reduceOnly);
      const made = await reviewed(tab, cancel(first!.venueClientOrderId!));
      expect(made.words).toBe(
        'Cancel your order: buy 0.2 BTC at 47,000. Its waiting stop loss at 46,000 and take profit at 51,000 also end.',
      );
      expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
      expect(x.resting(BTC).map((o) => [o.venueClientOrderId, o.reduceOnly, o.trigger?.price ?? o.price])).toEqual([
        [second!.venueClientOrderId, false, '45000'],
        [expect.any(String), true, '44000'],
      ]);
    });

    it('warns when cancelling a waiting stop on its own, stays silent when its parent entry goes with it, and refuses if the entry filled meanwhile', async () => {
      const x = exchange();
      const tab = x.tab();
      await press(tab, buys('0.2', { price: '47000', stop: '46000', target: 'none' }));
      const entry = x.resting(BTC).find((o) => !o.reduceOnly)!;
      const stop = x.resting(BTC).find((o) => o.waitsForEntry && o.trigger?.role === 'stop_loss')!;

      const stopAlone = await reviewed(tab, cancel(stop.venueClientOrderId!));
      expect(stopAlone.preview.waitingExits).toEqual([stop.venueClientOrderId]);
      expect(stopAlone.words).toBe('Cancel your BTC stop loss at 46,000. Your waiting BTC buy at 47,000 then has no stop loss.');

      const bothTogether = await reviewed(tab, {
        do: 'cancel',
        market: BTC,
        orders: [entry.venueClientOrderId!, stop.venueClientOrderId!],
      });
      expect(bothTogether.words).toBe('Cancel 2 BTC orders.');

      // Entry fills while the waiting-stop cancel review is open: stop now covers a live position, so refuse and ask for fresh review.
      x.priceTo(BTC, '47000');
      expect(await sent(tab, stopAlone)).toMatchObject({
        result: 'refused',
        code: 'next.account_changed',
        words: expect.stringContaining('Its entry filled since your review'),
      });
      expect(x.resting(BTC).some((o) => o.venueClientOrderId === stop.venueClientOrderId && !o.waitsForEntry)).toBe(true);
    });
  });
});

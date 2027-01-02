import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import type { VenueApi, VenuePosition } from '../../../features/trade/venue-api';
import { accountChanged, accountHeard } from '../../../shared/account-stands';
import type { Orders } from './engine';
import { exchange, OWNER, type Exchange, type Fault } from './exchange.testkit';
import { dec, str, sub } from '../../../data/decimal';
import { openAfter } from './facts';

const [BTC, ETH, SOL] = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'] as const;
const T0 = Date.parse('2026-12-13T00:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

const open = (market: string, side: 'long' | 'short', amount: string, stop: string, over = {}): Draft =>
  ({ do: 'open', market, side, size: { in: 'base', amount }, kind: 'market', stop, target: 'none', ...over }) as Draft;
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
/** Time passes while something waits for the exchange's lists. */
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function press(tab: Orders, draft: Draft): Promise<Outcome> {
  const answer = await running(tab.send(await reviewed(tab, draft)));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
const refusedIn = async (tab: Orders, draft: Draft) => {
  const made = await tab.review(draft);
  return 'refused' in made ? made : { refused: 'NOT REFUSED', words: made.words };
};
const words = (answer: Outcome): string =>
  answer.result === 'accepted' ? (answer.parts ?? []).map((one) => `${one.state}: ${one.words}`).join(' | ') : answer.words;
/** A long of 0.4 BTC with a stop, a short of 2 ETH with a stop, and an order that waits in SOL. */
async function evening(tab: Orders) {
  await press(tab, open(BTC, 'long', '0.4', '48000'));
  await press(tab, open(ETH, 'short', '2', '3200'));
  await press(tab, open(SOL, 'long', '10', '90', { kind: 'limit', price: '95' }));
}

describe('close everything', () => {
  it('is one review that names each position, one press, and an answer for each', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    const made = await reviewed(tab, { do: 'close all' });
    // Bought 0.4 at 50,001 and sold at 49,999: 0.80 lost. Sold 2 at 2,999.9 and bought at 3,000.1: 0.40 lost.
    // In: 20,000.4 and 5,999.8. Out: 19,999.6 and 6,000.2. At 5.5 in 10,000 that is 52,000 in all: 28.60. Together 29.80.
    expect(made.preview).toMatchObject({ effect: 'closes', removes: ['stop'], earns: { amount: '-29.8', whole: true }, problems: [] });
    // What stood behind both of them comes free, 4,000 and 1,200, and not only what the first one had.
    const { before, after, fee } = made.preview;
    expect(Number(after.marginUsed)).toBe(Number(before.marginUsed) - 5_200);
    // Both close one step away from the price they stand at: 0.40 and 0.20 beside the fee.
    expect(Number(after.free)).toBeCloseTo(Number(before.free) + 5_200 - Number(fee) - 0.6, 6);
    expect(Number(after.equity)).toBeCloseTo(Number(before.equity) - Number(fee) - 0.6, 6);
    // Catches: "Close everything" that never says which order stays behind and can open a trade while its owner is away (seen on the beta).
    expect(made.words).toBe(
      'Close 2 positions at market: BTC long 0.4 and ETH short 2. At the prices now that loses about 29.80 USDC, fees included. Your order to buy SOL at 95 stays, and can open a new position. Each stop loss stays until its position is closed.',
    );
    const answer = await running(tab.send(made));
    expect(words(answer)).toBe('done: BTC long 0.4 closed | done: ETH short 2 closed');
    expect([x.held(BTC), x.held(ETH)]).toEqual(['0', '0']);
    // The stops went with their positions. The order in SOL belongs to no position that closed.
    expect(x.resting().map((o) => o.symbol)).toEqual([SOL, SOL]);
  });

  // Catches: an answer that says only "closed", or a result that isn't the one the list of trades shows for it.
  it('says what each trade that it ended earned, and all of them together', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    // Longer ago than the first look at its fills reaches back.
    vi.setSystemTime(Date.now() + 8 * 86_400_000);
    await press(tab, open(ETH, 'short', '2', '3200'));
    const made = await reviewed(tab, { do: 'close all' });
    x.state.fillsBehind = 1;
    // BTC: 0.80 lost, and 5.5 in 10,000 of 20,000.4 and 19,999.6. ETH: 0.40 lost, and the same of 5,999.8 and 6,000.2.
    expect(await running(tab.send(made))).toMatchObject({
      parts: [
        { market: BTC, state: 'done', result: '-22.8' },
        { market: ETH, state: 'done', result: '-7' },
      ],
      earned: '-29.8',
    });
  });

  it('leaves out a result that the exchange does not show, and then the sum too', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    const made = await reviewed(tab, { do: 'close all' });
    x.state.fillsBehind = 99;
    const answer = await running(tab.send(made));
    expect(words(answer)).toBe('done: BTC long 0.4 closed | done: ETH short 2 closed');
    expect(answer).not.toHaveProperty('earned');
    expect(answer).toHaveProperty('parts', [
      expect.objectContaining({ result: '-22.8' }),
      expect.not.objectContaining({ result: expect.anything() }),
    ]);
  });

  it('leaves what was named, and refuses a name that is no market', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    expect(await refusedIn(tab, { do: 'close all', except: ['BTT-PERP'] })).toMatchObject({
      refused: 'next.market_unknown',
      words: 'There is no market called BTT.',
    });
    expect(await refusedIn(tab, { do: 'close all', except: [' '] })).toMatchObject({ refused: 'next.market_unknown' });
    expect(await refusedIn(tab, { do: 'close all', except: [BTC, ETH] })).toMatchObject({ words: 'Nothing else is open.' });
    const made = await reviewed(tab, { do: 'close all', except: [BTC] });
    expect(made.words).toContain('Close 1 position at market: ETH short 2. BTC stays open.');
    await running(tab.send(made));
    expect([x.held(BTC), x.held(ETH)]).toEqual(['0.4', '0']);
    expect(await press(tab, { do: 'close all', only: [BTC] })).toMatchObject({ result: 'accepted' });
    expect(await refusedIn(tab, { do: 'close all' })).toMatchObject({ words: 'You have no open position.' });
  });

  // Catches: "everything is closed" while one market turned its close down or filled a part of it.
  it.each([
    ['orders', 'refused: ETH: Not today.'],
    ['half', 'refused: ETH short: only 1 of 2 closed. The rest is still open.'],
    ['nothing', 'refused: ETH: Not filled: the price moved. Nothing was bought or sold.'],
  ] as const)('names the market that did not close: %s', async (fault, said) => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    x.faults.set(ETH, fault);
    const answer = await press(tab, { do: 'close all' });
    expect(words(answer)).toBe(`done: BTC long 0.4 closed | ${said}`);
    expect(x.held(BTC)).toBe('0');
    // What stays open keeps its stop.
    expect(x.resting(ETH)).toMatchObject([{ trigger: { price: '3200' } }]);
  });

  it('says that one has no answer yet, and sends that one again only as a close that can do no more', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    x.faults.set(ETH, 'cut after');
    const answer = await press(tab, { do: 'close all' });
    expect(answer).toMatchObject({ result: 'accepted', parts: [{ state: 'done' }, { market: ETH, state: 'unanswered' }] });
    expect(tab.holds.read()).toMatchObject({ value: [{ market: ETH }] });
    expect(x.held(ETH)).toBe('0');
    expect(await refusedIn(tab, { do: 'close all' })).toMatchObject({ refused: 'next.nothing_open' });
  });

  // Catches: partial close-all closing the full size, cancelling stops on remaining open positions, or accepting an out-of-range share;
  // types allow any Dec string for share and existing tests only exercise full close-all.
  it('closes only the requested share of matched positions, keeps their stops, and refuses invalid shares', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    for (const bad of ['0', '-0.5', '1.5', 'abc'])
      expect(await refusedIn(tab, { do: 'close all', share: bad })).toMatchObject({ refused: 'next.invalid_share' });
    const made = await reviewed(tab, { do: 'close all', only: [BTC, ETH], share: '0.5' });
    expect(made.preview).toMatchObject({
      effect: 'shrinks',
      removes: [],
      closes: [
        { market: BTC, size: '0.2' },
        { market: ETH, size: '1' },
      ],
    });
    expect(made.words).toContain('Close half of 2 positions at market: BTC long 0.2 and ETH short 1.');
    expect(made.words).toContain('Your stop losses stay in place.');
    expect(made.preview.restIfStop).toBeUndefined();
    expect(made.preview.aheadIfStop).toBeUndefined();
    expect(made.preview.noLiquidationAfter).toBeUndefined();
    const answer = await running(tab.send(made));
    expect(words(answer)).toBe('done: BTC long 0.2 closed | done: ETH short 1 closed');
    // Half of each position stays open, and their stops stay armed on the exchange.
    expect([x.held(BTC), x.held(ETH)]).toEqual(['0.2', '-1']);
    expect(x.resting(BTC)).toMatchObject([{ trigger: { price: '48000' } }]);
    expect(x.resting(ETH)).toMatchObject([{ trigger: { price: '3200' } }]);
    // Sending the same reviewed object twice never closes a second half.
    expect(await running(tab.send(made))).toEqual(answer);
    expect([x.held(BTC), x.held(ETH)]).toEqual(['0.2', '-1']);
    // A share just under 1 floors strictly below the whole position (BTC lot step 0.001) and never closes 100% while promising stops stay.
    const almostAll = await reviewed(tab, { do: 'close all', only: [BTC], share: '0.999999999999999999' });
    expect(almostAll.preview.closes).toEqual([{ market: BTC, size: '0.199', brings: expect.any(String) }]);
  });
});

// Catches: a close that was reviewed on the person's own account sent to the copy that another tab put in its place since, or the other way round.
// Catches: a close that takes the stop loss with it and never says so. No other line on the review says it.
it.each([
  ['long', '48000', 'Closing cancels the stop loss.'],
  ['short', '52000', 'Closing cancels the stop loss.'],
] as const)('says in its own sentence what goes when a whole %s closes', async (side, stop, says) => {
  const tab = exchange().tab();
  await press(tab, open(BTC, side, '0.4', stop));
  const made = await reviewed(tab, { do: 'close', market: BTC, share: '1', kind: 'market' });
  expect(made.preview).toMatchObject({ effect: 'closes', removes: ['stop'] });
  expect(made.words).toContain(says);
});

describe('another account comes to stand behind the wallet', () => {
  it('sends nothing that was reviewed on the one before, also when that one is back', async () => {
    const x = exchange();
    const tab = x.tab();
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + seconds * 1_000).toISOString() });
    const close: Draft = { do: 'close', market: BTC, share: '1', kind: 'market', orders: 'keep' };
    stands('1', 0);
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    const [before, submits] = [await reviewed(tab, close), x.state.submits];
    stands('2', 1);
    expect(await tab.send(before)).toMatchObject({
      result: 'refused',
      code: 'next.other_account',
      words: 'You switched accounts. Review it again. Nothing was sent.',
    });
    stands('1', 2);
    expect(await tab.send(before)).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect([x.state.submits, x.held(BTC)]).toEqual([submits, '0.4']);
    expect(await press(tab, close)).toMatchObject({ result: 'accepted' });
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: a copy whose Home tells what became of an order of the account before it, which waits for one that it never sent, or calls it never
  // sent because its own exchange doesn't know it.
  it('tells what became of an order only where the account that sent it stands, and asks about it only there', async () => {
    page();
    const x = exchange();
    const [tab, other] = [x.tab(), x.tab()];
    const stops = [tab.start(), other.start()];
    const stands = (account: string, seconds: number) =>
      accountHeard(OWNER, { venueId: 'sim', account, asOf: new Date(Date.now() + 60_000 + seconds * 1_000).toISOString() });
    const seen = () => [tab, other].map((one) => ({ holds: marketsOf(one.holds), told: marketsOf(one.became) }));
    stands('1', 0);
    // One whose answer came late, and one that still has none.
    x.faults.set(BTC, 'cut after');
    expect(await press(tab, open(BTC, 'long', '0.4', '48000'))).toMatchObject({ result: 'unanswered' });
    await vi.advanceTimersByTimeAsync(10_000);
    x.faults.clear();
    x.faults.set(ETH, 'cut before');
    x.state.settle = false;
    expect(await press(tab, open(ETH, 'long', '1', '2000'))).toMatchObject({ result: 'unanswered' });
    other.lookAgain();
    const own = { holds: [ETH], told: [BTC] };
    expect(seen()).toEqual([own, own]);

    const asked = vi.spyOn(x.asked.venue as VenueApi, 'orderByClientId');
    stands('2', 1);
    x.state.settle = true;
    const nothing = { holds: [], told: [] };
    expect(seen()).toEqual([nothing, nothing]);
    await vi.advanceTimersByTimeAsync(180_000);
    expect(asked).not.toHaveBeenCalled();
    expect(seen()).toEqual([nothing, nothing]);
    x.faults.clear();
    expect(await press(tab, open(ETH, 'long', '1', '2000'))).toMatchObject({ result: 'accepted' });

    stands('1', 200);
    expect(seen()).toEqual([own, own]);
    await vi.advanceTimersByTimeAsync(180_000);
    other.lookAgain();
    expect(seen()).toEqual([tab, other].map(() => ({ holds: [], told: [ETH, BTC] })));
    for (const stop of stops) stop();
  });
});
const marketsOf = (list: Orders['holds'] | Orders['became']): string[] | string => {
  const now = list.read();
  return 'value' in now ? now.value.map((one) => one.market) : now.is;
};

describe('post only', () => {
  const post = (over = {}) => open(BTC, 'long', '0.4', '44000', { kind: 'limit', price: '45000', lasts: 'maker only', ...over });

  it('rests with its stop, as an order that the exchange may not let trade at once, and stays one when it is changed', async () => {
    const x = exchange();
    const tab = x.tab();
    const made = await reviewed(tab, post());
    expect(made.words).toContain('Buy 0.4 BTC at 45,000 or better, post only: the exchange turns it down if it would trade at once.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', filled: '0' });
    const [order, stop] = x.resting(BTC);
    expect([order!.timeInForce, stop!.trigger!.price]).toEqual(['ALO', '44000']);
    await press(tab, { do: 'change order', orderId: order!.venueClientOrderId!, price: '46000' });
    expect(x.resting(BTC)[0]).toMatchObject({ price: '46000', timeInForce: 'ALO' });
  });

  // Catches: a review that names the ordinary fee for an order that the exchange would turn down rather than fill, or the lower one for a plain limit.
  it('names our lower fee for it and for its stop, and the ordinary one for a limit that may fill at once', async () => {
    const x = exchange();
    Object.assign(x.state, { ourOther: { waitingFeeBps: '0.6', mostFeeBps: '1' } });
    const tab = x.tab();
    const ours = async (draft: Draft) => (await reviewed(tab, draft)).preview.feeParts?.platform;
    expect(await ours(post())).toBe('1.08');
    expect(await ours(post({ lasts: 'rests' }))).toBe('1.8');
    const atStop = async (draft: Draft) => dec((await reviewed(tab, draft)).preview.ifStop)!;
    // 0.4 bought at 45,000 and sold at 44,000: 35,600 in all, on which 0.004% less is taken.
    expect(str(sub(await atStop(post()), await atStop(post({ lasts: 'rests' }))))).toBe('1.424');
    await press(tab, post());
    expect(await ours({ do: 'change order', orderId: x.resting(BTC)[0]!.venueClientOrderId!, price: '44500' })).toBe('1.068');
  });

  // Catches: a size by what it may lose, worked out with the lower fee and judged with the ordinary one just before it goes: refused every time.
  it('goes out with the size it was reviewed with, when that follows from what it may lose', async () => {
    const x = exchange();
    Object.assign(x.state, { ourOther: { waitingFeeBps: '0.6', mostFeeBps: '1' } });
    x.alone(BTC, '100000');
    const sized = post({ size: { in: 'risk', amount: '1000' } });
    expect(await press(x.tab(), sized)).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)[0]).toMatchObject({ timeInForce: 'ALO' });
  });

  // Catches: an order that was only to wait, and trades at once with the fee of that.
  it('never trades at once: not in its review, not when the price moves before it goes, and not on its way', async () => {
    const x = exchange();
    const tab = x.tab();
    expect(await refusedIn(tab, post({ kind: 'market', price: undefined }))).toMatchObject({ refused: 'next.post_needs_price' });
    expect(await refusedIn(tab, post({ price: '50001' }))).toEqual({
      refused: 'next.post_would_trade',
      words: 'At 50,001 it would trade at once, and post only means that it waits. Set a price below 50,001.',
    });
    const near = post({ price: '49990' });
    const made = await reviewed(tab, near);
    x.priceTo(BTC, '49980');
    expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.post_would_trade' });
    expect(x.state.submits).toBe(0);
    x.priceTo(BTC, '50000');
    x.state.onTheWay = () => x.priceTo(BTC, '49980');
    expect(await press(tab, near)).toMatchObject({ result: 'refused', code: 'next.post_would_trade' });
    expect([x.state.submits, x.took, x.resting()]).toEqual([1, [], []]);
  });

  // Catches: a close that was only to wait and takes the market's price, opens a trade, names another fee than it pays, or turns into a plain limit once it is moved.
  it('closes a trade with an order that only makes it smaller, at our lower fee, and never at once', async () => {
    const x = exchange();
    Object.assign(x.state, { ourOther: { waitingFeeBps: '0.6', mostFeeBps: '1' } });
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '44000'));
    const close = (over = {}): Draft => ({
      do: 'close',
      market: BTC,
      share: '0.5',
      kind: 'limit',
      price: '51000',
      lasts: 'maker only',
      ...over,
    });
    expect(await refusedIn(tab, close({ kind: 'market', price: undefined }))).toMatchObject({ refused: 'next.post_needs_price' });
    expect(await refusedIn(tab, close({ price: '49999' }))).toMatchObject({
      refused: 'next.post_would_trade',
      words: expect.stringContaining('Set a price above'),
    });
    const fee = async (draft: Draft) => dec((await reviewed(tab, draft)).preview.fee)!;
    // 0.2 at 51,000 is 10,200, on which 0.004% less is taken.
    expect(str(sub(await fee(close({ lasts: 'rests' })), await fee(close())))).toBe('0.408');
    const made = await reviewed(tab, close());
    expect(made.words).toContain('at 51,000 or better, post only: the exchange turns it down if it would trade at once.');
    expect(made.preview.orderSummary?.title).toMatch(/· Limit, post only$/);
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', filled: '0' });
    const waits = () => x.resting(BTC).find((one) => !one.trigger)!;
    expect(waits()).toMatchObject({ side: 'sell', price: '51000', reduceOnly: true, timeInForce: 'ALO' });
    const id = waits().venueClientOrderId!;
    expect(await refusedIn(tab, { do: 'change order', orderId: id, price: '49000' })).toMatchObject({ refused: 'next.post_would_trade' });
    await press(tab, { do: 'change order', orderId: id, price: '52000' });
    expect(waits()).toMatchObject({ price: '52000', reduceOnly: true, timeInForce: 'ALO' });
    const sent = x.state.submits;
    const late = await reviewed(tab, close({ share: '0.25' }));
    x.priceTo(BTC, '51500');
    expect(await running(tab.send(late))).toMatchObject({ result: 'refused' });
    expect(x.state.submits).toBe(sent);
  });
});

describe('cancel all', () => {
  it('takes every order that waits, in every market, and no stop of a position', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    await press(tab, open(BTC, 'long', '0.1', 'none', { kind: 'limit', price: '45000' }));
    const made = await reviewed(tab, { do: 'cancel', orders: 'all' });
    expect(made.words).toBe(
      'Cancel 2 orders in SOL and BTC. Your stop losses and take profits on open positions stay. The waiting SOL stop loss at 90 on a cancelled entry also ends.',
    );
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', parts: [{ state: 'done' }, { state: 'done' }] });
    expect(x.resting().map((o) => [o.symbol, o.trigger?.price])).toEqual([
      [BTC, '48000'],
      [ETH, '3200'],
    ]);
    expect(await refusedIn(tab, { do: 'cancel', orders: 'all' })).toMatchObject({ words: 'You have no order that waits.' });
  });

  it('cancels one order that was named without its market, and those of two markets in one press', async () => {
    const x = exchange();
    const tab = x.tab();
    const [a, b, c] = [BTC, BTC, SOL].map(
      (symbol, i) => x.place({ symbol, side: 'buy', amount: '1', price: `${40 + i}` }).venueClientOrderId!,
    );
    expect(await press(tab, { do: 'cancel', orders: [a!] })).toMatchObject({ result: 'accepted' });
    expect(x.resting().map((o) => o.venueClientOrderId)).toEqual([b, c]);
    expect(await press(tab, { do: 'cancel', orders: [b!, c!] })).toMatchObject({
      result: 'accepted',
      parts: [{ market: BTC }, { market: SOL }],
    });
    expect(x.resting()).toEqual([]);
    expect(await refusedIn(tab, { do: 'cancel', orders: [a!] })).toMatchObject({ refused: 'next.no_such_order' });
  });

  // Catches: an "accepted" that only speaks of the action, while the exchange kept an order in it.
  it('names the market where nothing was cancelled, and an order that filled before its cancel arrived', async () => {
    const x = exchange();
    const tab = x.tab();
    for (const symbol of [BTC, SOL]) x.place({ symbol, side: 'buy', amount: '1', price: '40' });
    x.faults.set(BTC, 'cancels');
    expect(words(await press(tab, { do: 'cancel', orders: 'all' }))).toBe(
      "refused: BTC: The exchange didn't cancel that order, so it still rests: cancels are down. | done: Your SOL order at 40 is cancelled.",
    );
    x.faults.clear();
    x.place({ symbol: BTC, side: 'buy', amount: '1', price: '30' });
    const first = x.resting(BTC)[0]!;
    x.state.onTheWay = () => x.orders.set(first.venueClientOrderId!, { ...first, status: 'filled', filled: '1', remaining: '0' });
    const answer = await press(tab, { do: 'cancel', orders: 'all', market: BTC });
    expect(words(answer)).toBe('done: 1 of 2 orders is cancelled. | refused: 1 of 2 orders already filled.');
    expect(x.resting(BTC)).toEqual([]);

    // Distinguish already filled, already expired, and unspecified/missing gone orders.
    for (const [change, expected] of [
      [
        (o: ReturnType<typeof x.place>) => x.orders.set(o.venueClientOrderId!, { ...o, status: 'filled', filled: '1', remaining: '0' }),
        'That order already filled.',
      ],
      [
        (o: ReturnType<typeof x.place>) => x.orders.set(o.venueClientOrderId!, { ...o, status: 'expired', remaining: '0' }),
        'That order had already expired.',
      ],
      [(o: ReturnType<typeof x.place>) => x.orders.delete(o.venueClientOrderId!), 'That order was gone already: filled or cancelled.'],
    ] as const) {
      const rested = x.place({ symbol: BTC, side: 'buy', amount: '1', price: '35' });
      const rev = await reviewed(tab, { do: 'cancel', market: BTC, orders: [rested.venueClientOrderId!] });
      x.state.onTheWay = () => {
        x.state.onTheWay = null;
        change(rested);
      };
      expect(await running(tab.send(rev))).toMatchObject({ result: 'refused', words: expected });
    }
  });

  // Catches: "Cancel your ETH order at 1,400." on the receipt of a cancel that went through, beside another whose answer was lost (#20630).
  it('says of each cancel that went through that it is cancelled, never the instruction', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.1', 'none', { kind: 'limit', price: '45000' }));
    await press(tab, open(ETH, 'long', '1', 'none', { kind: 'limit', price: '1400' }));
    x.faults.set(BTC, 'cut after');
    const made = await reviewed(tab, { do: 'cancel', orders: 'all' });
    expect(made.words).toBe('Cancel 2 orders in BTC and ETH.');
    const lost = words(await running(tab.send(made)));
    expect(lost).toContain('unanswered: BTC: ');
    expect(lost).toContain('done: Your ETH order at 1,400 is cancelled.');
    expect(x.resting()).toEqual([]);

    // Each other shape of a cancel, beside one in another market: several orders, a stop that waited with its entry, a part that filled.
    const told = async (...drafts: readonly Draft[]) => {
      const y = exchange();
      const its = y.tab();
      for (const draft of drafts) await press(its, draft);
      return { y, sends: async () => words(await press(its, { do: 'cancel', orders: 'all' })) };
    };
    const sol = open(SOL, 'long', '1', 'none', { kind: 'limit', price: '90' });
    const eth = (price: string, stop = 'none') => open(ETH, 'long', '1', stop, { kind: 'limit', price });
    expect(await (await told(sol, eth('1400'), eth('1300'))).sends()).toBe(
      'done: Your SOL order at 90 is cancelled. | done: 2 ETH orders are cancelled.',
    );
    expect(await (await told(sol, eth('1400', '1200'))).sends()).toBe(
      'done: Your SOL order at 90 is cancelled. | done: Your ETH order at 1,400 is cancelled. Its waiting stop loss at 1,200 also ends.',
    );
    const part = await told(sol, eth('1400'));
    part.y.fill(part.y.resting(ETH)[0]!.venueClientOrderId!, '0.4');
    expect(await part.sends()).toBe('done: Your SOL order at 90 is cancelled. | done: The rest of your ETH order at 1,400 is cancelled.');
  });

  it('sends no more in one action than the exchange takes, and each of them once', async () => {
    const x = exchange();
    x.state.cancelsPerAction = 2;
    const tab = x.tab();
    for (let i = 0; i < 5; i += 1) x.place({ symbol: BTC, side: 'buy', amount: '1', price: `${40 + i}` });
    expect(await press(tab, { do: 'cancel', orders: 'all', market: BTC })).toMatchObject({ result: 'accepted' });
    expect(x.state.submits).toBe(3);
    expect(x.resting()).toEqual([]);
    expect(await refusedIn(tab, { do: 'cancel', orders: 'all', market: BTC })).toMatchObject({
      words: 'You have no BTC order that waits.',
    });
  });
});

describe('reverse', () => {
  it('closes first, then opens the other side with the stop as far away, signed together', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000', { target: '53000' }));
    const made = await reviewed(tab, { do: 'flip', market: BTC });
    // The price is 50,000: 2,000 below becomes 2,000 above, and 3,000 above becomes 3,000 below.
    expect(made.preview).toMatchObject({ effect: 'turns', size: '0.8', exits: { stop: '52000', target: '47000' } });
    expect(made.words).toContain('Turn your BTC long of 0.4 into a short of the same size.');
    // Catches: "never worse than 49,750" over two orders of which the first may go at 45,000.
    const bounds = [...made.words.matchAll(/at no less than ([\d,.]+\d)/g)].map((one) => Number(one[1]!.replaceAll(',', '')));
    expect(bounds).toHaveLength(2);
    expect(Number(made.preview.worst)).toBe(Math.min(...bounds));
    const answer = await running(tab.send(made));
    expect(answer).toMatchObject({ result: 'accepted', filled: '0.4', protected: true });
    expect(x.took.slice(1).map((one) => [one.reduceOnly, one.from, one.to])).toEqual([
      [true, '0.4', '0'],
      [false, '0', '-0.4'],
    ]);
    expect(x.resting(BTC).map((o) => o.trigger?.price)).toEqual(['52000', '47000']);
  });

  it('says so when the new side has no stop, and refuses one that has no price for it', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    const made = await reviewed(tab, { do: 'flip', market: BTC });
    expect(made.preview.problems).toMatchObject([{ field: 'stop', words: 'The new short has no stop loss.', weight: 'warns' }]);
    expect(await refusedIn(tab, { do: 'flip', market: ETH })).toMatchObject({ refused: 'next.nothing_open' });
    // A short with its stop at 7,000 while the price is 3,000: as far below is less than nothing.
    await press(tab, open(ETH, 'short', '1', '7000'));
    expect(await refusedIn(tab, { do: 'flip', market: ETH })).toMatchObject({ refused: 'next.stop_not_together' });
  });

  // Catches: the other side opened beside what was still there, or silence about a side that never opened.
  it.each([
    ['half', '0.2', 'The new short'],
    ['nothing', '0.4', 'The new short'],
    ['orders', '0.4', 'The new short'],
  ] as const)('opens nothing while the old side is not closed: %s', async (fault, left, said) => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    x.faults.set(BTC, fault);
    const answer = await press(tab, { do: 'flip', market: BTC });
    expect(x.held(BTC)).toBe(left);
    expect(words(answer)).toContain(`${said} wasn't opened.`);
    expect(x.resting(BTC)).toMatchObject([{ trigger: { price: '48000' } }]);
  });

  it('waits for the exchange to show that the old side is gone', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'short', '0.4', '52000'));
    const made = await reviewed(tab, { do: 'flip', market: BTC });
    const sending = tab.send(made);
    x.state.slow = 3;
    expect(await running(sending)).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(x.held(BTC)).toBe('0.4');
  });
});

describe('another price or size for an order that waits', () => {
  const waiting = async (over = {}, stop = 'none') => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', stop, { kind: 'limit', price: '45000', ...over }));
    const id = x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!;
    return { x, tab, id };
  };
  const rests = (x: Exchange) => x.resting(BTC).map((o) => [o.trigger?.price ?? o.price, o.remaining]);

  it('takes the old order away and places the new one, and needs no market', async () => {
    const { x, tab, id } = await waiting();
    const made = await reviewed(tab, { do: 'change order', orderId: id, price: '46000' });
    expect(made.words).toBe(
      'Change your BTC order to buy: from 45,000 to 46,000. The old order is cancelled first, then the new one is placed.',
    );
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', filled: '0' });
    expect(rests(x)).toEqual([['46000', '0.4']]);
    await press(tab, { do: 'change order', orderId: x.resting(BTC)[0]!.venueClientOrderId!, size: '0.1' });
    expect(rests(x)).toEqual([['46000', '0.1']]);
  });

  it('takes its stop along: the old order goes first, and the new one is signed with the stop', async () => {
    const { x, tab, id } = await waiting({}, '44000');
    const made = await reviewed(tab, { do: 'change order', orderId: id, price: '46000', size: '0.5' });
    expect(made.words).toContain('from 45,000 to 46,000, and from 0.4 to 0.5 BTC. Its stop loss at 44,000 stays with it.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect(rests(x)).toEqual([
      ['46000', '0.5'],
      ['44000', '0.5'],
    ]);
  });

  it('refuses in words what is no change, would trade at once, is gone, or passes its own stop', async () => {
    const { x, tab, id } = await waiting({}, '44000');
    const say = async (over: object) => (await refusedIn(tab, { do: 'change order', orderId: id, ...over })).refused;
    expect(await say({ price: '45000', size: '0.4' })).toBe('next.no_change');
    expect(await say({ price: '51000' })).toBe('next.fills_at_once');
    expect(await say({ price: '43000' })).toBe('trade.protection_wrong_side');
    expect(await say({ size: '0' })).toBe('next.size_missing');
    expect(await say({ size: '0.0005' })).toBe('next.size_step');
    expect(await say({ price: '45000.5' })).toBe('next.price_step');
    expect(await say({ size: '900' })).toBe('next.margin_short');
    expect(await refusedIn(tab, { do: 'change order', orderId: 'none', price: '1' })).toMatchObject({ refused: 'next.no_such_order' });
    expect(rests(x)).toHaveLength(2);
  });

  it.each([true, false])(
    'moves the stop of a position by its own order, whether the exchange changes one in its place or not: %s',
    async (inPlace) => {
      const x = exchange();
      x.state.movesInPlace = inPlace;
      const tab = x.tab();
      await press(tab, open(BTC, 'long', '0.4', '48000'));
      const idNow = () => x.resting(BTC)[0]!.venueClientOrderId!;
      const first = idNow();
      expect(await press(tab, { do: 'change order', orderId: first, price: '49000' })).toMatchObject({
        result: 'accepted',
        protected: true,
      });
      expect(rests(x)).toEqual([['49000', '0.4']]);
      expect(idNow() === first).toBe(inPlace);
      expect(await refusedIn(tab, { do: 'change order', orderId: idNow(), price: '51000' })).toMatchObject({
        refused: 'trade.protection_wrong_side',
      });
      expect(await refusedIn(tab, { do: 'change order', orderId: idNow(), size: '0.1' })).toMatchObject({ refused: 'next.not_here' });
    },
  );

  // Catches: a second stop for the whole position asked for while one rests, which our service refuses, so that neither moves; and one that goes unnamed.
  it('moves the one that is for all of it, and takes the other off, where two stops stand', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market' });
    await press(tab, open(BTC, 'long', '0.1', '47000'));
    // 0.3 is open: one stop for 0.4 at 48,000, and one for the 0.1 that was added at 47,000.
    expect(rests(x)).toEqual([
      ['48000', '0.4'],
      ['47000', '0.1'],
    ]);
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    expect(made.words).toBe('Move the stop loss of your BTC long from 48,000 to 49,000. After that the stop loss at 47,000 is cancelled.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', protected: true });
    expect(rests(x)).toEqual([['49000', '0.3']]);
  });

  // Catches: "Set" and "Not set yet" over a sentence that moves the stop, as on a spread that had filled in part, whose stop is for more than is open yet.
  it('tells the screens which of the two it moves, in step with its own sentence', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    const exits = async (stop: string, target: string, over = {}) => {
      const draft = { do: 'protect', market: BTC, stop, target, ...over } as Draft;
      const { preview, words } = await reviewed(tab, draft);
      // The form knows it before the review is there.
      expect(tab.preview(draft).shifts).toEqual(preview.shifts);
      return [preview.shifts, /^(Move|Set|Trail)/.exec(words)?.[0]];
    };
    expect(await exits('48000', 'keep')).toEqual([undefined, 'Set']);
    await press(tab, { do: 'protect', market: BTC, stop: '48000', target: 'keep' });
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market' });
    expect(rests(x)).toEqual([['48000', '0.4']]);
    expect(await exits('49000', 'keep')).toEqual([['stop'], 'Move']);
    expect(await exits('49000', '60000')).toEqual([['stop'], 'Move']);
    expect(await exits('keep', '60000')).toEqual([undefined, 'Set']);
    // One for a part can't be moved to cover all of it: a new one is set and the old one goes.
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    expect(await exits('49000', 'keep')).toEqual([undefined, 'Set']);
  });

  // Catches: the stops from before a position grew left beside the new one, or gone without a word.
  it('puts one stop for all of it where each of the old ones was for a part, and names those', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, open(BTC, 'long', '0.1', '47000'));
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    expect(made.words).toBe(
      'Set the stop loss of your BTC long at a mark price of 49,000, for all of it. After that the stop losses at 48,000 and 47,000 are cancelled.',
    );
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', protected: true });
    expect(rests(x)).toEqual([['49000', '0.5']]);
  });

  // Catches: an order that waits without the stop its review promised, because the exchange turned only the stop down.
  it('leaves no order without its stop when the exchange turns that stop down, new or changed', async () => {
    const { x, tab, id } = await waiting({}, '44000');
    x.faults.set(BTC, 'stops');
    const changed = await press(tab, { do: 'change order', orderId: id, price: '46000' });
    expect(changed).toMatchObject({ result: 'refused', code: 'next.stop_turned_down' });
    expect(words(changed)).toContain("The new order wasn't placed. This did go through before it: The old order at 45,000 is cancelled.");
    expect(await press(tab, open(BTC, 'long', '0.4', '44000', { kind: 'limit', price: '45000' }))).toMatchObject({
      result: 'refused',
      code: 'next.stop_turned_down',
    });
    expect(x.resting()).toEqual([]);
  });

  // Catches: a changed order that trades twice, because the old one filled while it was being replaced.
  it('places no second order when the old one filled, or can not be seen to be gone', async () => {
    for (const trouble of ['filled', 'unseen'] as const) {
      const { x, tab, id } = await waiting({}, '44000');
      const made = await reviewed(tab, { do: 'change order', orderId: id, price: '46000' });
      if (trouble === 'unseen') x.state.settle = false;
      else x.state.onTheWay = () => x.orders.set(id, { ...x.orders.get(id)!, filled: '0.1', remaining: '0.3' });
      const answer = await running(tab.send(made));
      expect(answer).toMatchObject({ result: 'refused' });
      expect(words(answer)).toContain("The new order wasn't placed.");
      expect(words(answer)).toContain('The old order at 45,000 is cancelled.');
      expect(x.resting(BTC).filter((o) => !o.trigger)).toEqual([]);
    }
  });
});

describe('a stop on every open trade', () => {
  const stops = (btc: string, eth: string): Draft => ({
    do: 'protect all',
    stops: [
      { market: BTC, stop: btc },
      { market: ETH, stop: eth },
    ],
  });
  const at = (x: Exchange, market: string) => x.resting(market).map((o) => [o.trigger?.price, o.remaining]);
  async function two(tab: Orders, btc = 'none', eth = 'none') {
    await press(tab, open(BTC, 'long', '0.4', btc));
    await press(tab, open(ETH, 'short', '2', eth));
  }

  it('is one review that names each, one press, and each stop once', async () => {
    const x = exchange();
    const tab = x.tab();
    await two(tab);
    const made = await reviewed(tab, stops('47500', '3150'));
    // Long 0.4 from 50,000 to 47,500 loses 1,000 and 10.45 to leave. Short 2 from 3,000 to 3,150 loses 300 and 3.465.
    expect(made.words).toBe(
      'Set a stop loss on 2 open trades: BTC long at 47,500 and ETH short at 3,150, each for all of it. If all of them are hit, that loses about 1,313.92 USDC from the prices now, the fees of closing included.',
    );
    expect(made.preview).toMatchObject({
      problems: [],
      guards: [
        { market: BTC, side: 'long', stop: '47500', was: null, makes: '-1010.45' },
        { market: ETH, side: 'short', stop: '3150', was: null, makes: '-303.47' },
      ],
      aheadIfStop: '-1313.92',
    });
    const [first, second] = await running(Promise.all([tab.send(made), tab.send(made)]));
    expect(first).toMatchObject({
      result: 'accepted',
      parts: [
        { market: BTC, state: 'done' },
        { market: ETH, state: 'done' },
      ],
    });
    expect(second).toBe(first);
    expect([at(x, BTC), at(x, ETH)]).toEqual([[['47500', '0.4']], [['3150', '2']]]);
    expect([x.held(BTC), x.held(ETH)]).toEqual(['0.4', '-2']);
  });

  // Catches: protection made worse by a press that was meant to add some.
  it('leaves a stop that is nearer already, of a part too, and says so', async () => {
    const x = exchange();
    const tab = x.tab();
    await two(tab, '49000');
    const made = await reviewed(tab, stops('47500', '3150'));
    expect(made.words).toContain('Set a stop loss on one open trade: ETH short at 3,150');
    expect(made.words).toContain('BTC stays as it is: Its stop at 49,000 is nearer already.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', parts: [{ market: ETH, state: 'done' }] });
    expect([at(x, BTC), at(x, ETH)]).toEqual([[['49000', '0.4']], [['3150', '2']]]);
    // One that stands further away comes nearer.
    expect(await press(tab, stops('49500', '3300'))).toMatchObject({ parts: [{ market: BTC, state: 'done' }] });
    expect([at(x, BTC), at(x, ETH)]).toEqual([[['49500', '0.4']], [['3150', '2']]]);
    expect(await refusedIn(tab, stops('47500', '3300'))).toMatchObject({ refused: 'next.stop_nearer' });
  });

  // Catches: a stop sent to an entry it would fire at, and a trail or a nearer stop that one press for all of them takes away.
  it('moves every stop to its own entry with fees, and leaves each trade where that can’t be', async () => {
    const x = exchange();
    const tab = x.tab();
    await two(tab, '47500', '3150');
    const all: Draft = {
      do: 'protect all',
      stops: [
        { market: BTC, stop: 'entry' },
        { market: ETH, stop: 'entry' },
      ],
    };
    // Neither is past its entry yet.
    expect(await refusedIn(tab, all)).toMatchObject({ refused: 'next.past_entry' });
    x.priceTo(BTC, '52000');
    const one = await reviewed(tab, all);
    const alone = await reviewed(tab, { do: 'protect', market: BTC, stop: 'entry', target: 'keep' });
    expect(one.preview.guards).toMatchObject([{ market: BTC, was: '47500', stop: alone.preview.exits!.stop }]);
    expect(one.words).toContain('There each trade ends without a loss, its fees included. From the prices now that gives back about');
    expect(one.words).toContain('ETH stays as it is:');
    expect(await running(tab.send(one))).toMatchObject({ parts: [{ market: BTC, state: 'done' }] });
    expect([at(x, BTC), at(x, ETH)]).toEqual([[[alone.preview.exits!.stop, '0.4']], [['3150', '2']]]);
    // One that is past its entry already stays nearer.
    await press(tab, { do: 'protect', market: BTC, stop: '51500', target: 'keep' });
    expect(await refusedIn(tab, all)).toMatchObject({ refused: 'next.stop_nearer' });
  });

  // Catches: a nearer stop that was set from somewhere else after the review, moved away by the press.
  it('sends nothing where the stop was brought nearer after the review', async () => {
    const x = exchange();
    const tab = x.tab();
    await two(tab);
    const made = await reviewed(tab, stops('47500', '3150'));
    await press(x.device(), { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    const answer = await running(tab.send(made));
    expect(answer).toMatchObject({
      result: 'accepted',
      parts: [
        { market: BTC, state: 'refused' },
        { market: ETH, state: 'done' },
      ],
    });
    expect(at(x, BTC)).toEqual([['49000', '0.4']]);
  });

  // Catches: "all set" while the exchange turned one down.
  it('names the one the exchange turned down, and sets the other', async () => {
    const x = exchange();
    const tab = x.tab();
    await two(tab);
    x.faults.set(ETH, 'stops');
    const answer = await press(tab, stops('47500', '3150'));
    expect(answer).toMatchObject({
      result: 'accepted',
      parts: [
        { market: BTC, state: 'done' },
        { market: ETH, state: 'refused' },
      ],
    });
    expect([at(x, BTC), at(x, ETH)]).toEqual([[['47500', '0.4']], []]);
  });

  it('refuses a trade named twice, one that is not open, and a price it would fire at', async () => {
    const x = exchange();
    const tab = x.tab();
    expect(await refusedIn(tab, stops('47500', '3150'))).toMatchObject({ refused: 'next.nothing_open' });
    await two(tab);
    expect(
      await refusedIn(tab, {
        do: 'protect all',
        stops: [
          { market: BTC, stop: '47500' },
          { market: BTC, stop: '48500' },
        ],
      }),
    ).toMatchObject({ refused: 'next.no_market' });
    expect(await refusedIn(tab, { do: 'protect all', stops: [{ market: SOL, stop: '90' }] })).toMatchObject({
      words: 'SOL: You have nothing open in SOL.',
    });
    const made = await reviewed(tab, stops('51000', '3150'));
    expect(made.words).toContain('BTC stays as it is: The stop loss would fire at once');
    expect(made.words).not.toContain('BTC long at');
  });
});

describe('closing a part', () => {
  // Catches: a stop moved with its old size after half has closed, which an exchange may refuse as more than is open.
  it('moves a stop that is for more than is open, and keeps the old one when the new one is refused', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market' });
    expect(x.resting(BTC)).toMatchObject([{ remaining: '0.4', trigger: { price: '48000' } }]);
    const higher: Draft = { do: 'protect', market: BTC, stop: '49000', target: 'keep' };
    x.faults.set(BTC, 'stops');
    expect(await press(tab, higher)).toMatchObject({ result: 'refused' });
    expect(x.resting(BTC)).toMatchObject([{ remaining: '0.4', trigger: { price: '48000' } }]);
    x.faults.delete(BTC);
    const made = await reviewed(tab, higher);
    expect(made.words).toBe('Move the stop loss of your BTC long from 48,000 to 49,000.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', protected: true });
    expect(x.resting(BTC)).toMatchObject([{ remaining: '0.2', trigger: { price: '49000' } }]);
  });

  it('puts the stop past the entry when the fees ask for it, and refuses while the price is not there yet', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    const half: Draft = { do: 'close', market: BTC, share: '0.5', kind: 'market', stopTo: 'entry' };
    expect(await refusedIn(tab, half)).toMatchObject({ refused: 'next.past_entry' });
    x.priceTo(BTC, '50010');
    expect(await refusedIn(tab, half)).toMatchObject({ refused: 'next.not_even_yet' });
    x.priceTo(BTC, '50070');
    // 0.4 in at 50,001 paid 11.00022. Half out at 50,069 makes 13.60 and pays 5.50759. So 2.90781 is missing, on 0.2 whose own way out
    // costs 5.5 in 10,000: (50,001 + 14.53905) / 0.99945 = 50,043.0637, and up to the next step of 1.
    const made = await reviewed(tab, half);
    expect(made.preview.exits).toEqual({ stop: '50044', target: null });
    await running(tab.send(made));
    x.priceTo(BTC, '50044');
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: a stop moved up for a part that never closed.
  it.each(['nothing', 'orders'] as const)('leaves the stop where it was when the part did not close: %s', async (fault) => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    x.priceTo(BTC, '52000');
    x.faults.set(BTC, fault);
    const answer = await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market', stopTo: 'entry' });
    expect(answer).toMatchObject({ result: 'refused' });
    expect(words(answer)).toContain('The stop loss stayed where it was.');
    expect(x.resting(BTC)).toMatchObject([{ trigger: { price: '48000' } }]);
  });

  // Catches: a stop for the size from before the close, because the exchange's list ran a moment behind.
  it('sets a new stop for what is still open, also when the list shows the old size a while longer', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    x.priceTo(BTC, '52000');
    const made = await reviewed(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market', stopTo: 'entry' });
    x.state.onTheWay = () => (x.state.slow = x.state.submits === 2 ? 2 : 0);
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', protected: true });
    expect(x.resting(BTC)).toMatchObject([{ remaining: '0.2', trigger: { price: '50001' } }]);
  });

  // Catches: replacing a closing order using a reduction as a fill. Both a trade and a cut give the same difference in sizes.
  it.each(['before cancel', 'during cancel'])('never replaces a close when its trades become uncertain %s', async (when) => {
    const x = exchange(),
      tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '53000' });
    const order = x.resting(BTC)[0]!,
      id = order.venueClientOrderId!;
    const edit = { do: 'change order', orderId: id, price: '54000' } as const;
    const cut = { ...order, amount: '0.3', filled: '0.1', remaining: '0.2', status: 'partially_filled' };
    x.orders.set(id, cut);
    const review = await reviewed(tab, edit);
    const sent = x.state.submits;
    const loseRead = () => x.orders.set(id, { ...cut, fillUnverified: true });
    if (when === 'during cancel') {
      x.state.onTheWay = loseRead;
      expect(await running(tab.send(review))).toMatchObject({ result: 'refused', code: 'next.old_order_unsure' });
      expect(x.state.submits).toBe(sent + 1);
      expect(x.resting(BTC)).toEqual([]);
      return;
    }
    loseRead();
    expect(await running(tab.send(review))).toMatchObject({ result: 'refused' });
    expect(await refusedIn(tab, { ...edit, size: '0.35' })).toMatchObject({
      refused: 'next.old_order_unsure',
      words: "How much of it was filled isn't known yet. You can change the price or cancel the order.",
    });
    expect(x.state.submits).toBe(sent);
    expect(await press(tab, { do: 'cancel', orders: [id], market: BTC })).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toEqual([]);
  });

  // Catches: moving the submitted size after a reduction, or replacing a different remainder after the cancel returns.
  it.each(['0.1', '0.15'])('only moves the known remainder if it survives cancellation (reported reduction %s)', async (atCancel) => {
    const x = exchange(),
      tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '53000' });
    const order = x.resting(BTC)[0]!,
      id = order.venueClientOrderId!;
    const cut = { ...order, amount: '0.3', filled: '0.1', remaining: '0.2', fillUnverified: true, status: 'partially_filled' } as const;
    x.orders.set(id, cut);
    const review = await reviewed(tab, { do: 'change order', orderId: id, price: '54000', size: '0.3' });
    expect(review.words).toContain("0.2 BTC remains. How much of it was filled isn't known yet.");
    expect(review.words).not.toContain('has filled');
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.orders.set(id, { ...cut, filled: atCancel, remaining: atCancel === '0.1' ? '0.2' : '0.15' });
    };
    const answer = await running(tab.send(review));
    if (atCancel === '0.1') {
      expect(answer.result).toBe('accepted');
      expect(x.resting(BTC)).toMatchObject([{ price: '54000', amount: '0.2', reduceOnly: true }]);
    } else {
      expect(answer.result).toBe('refused');
      expect(x.resting(BTC)).toEqual([]);
    }
  });

  // Catches: a resting close that is cancelled and never comes back at its new price, because the yes to our fee was taken back meanwhile.
  it('moves a reduce-only limit although the fee was revoked after reviewing its new price', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '53000' });
    const orderId = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId, price: '54000' });
    x.state.feeAgreed = '0';
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toMatchObject([{ price: '54000', remaining: '0.2', reduceOnly: true }]);
  });

  // Catches: an order that is cancelled for its new price and never placed again, because the exchange's list still showed the old one. Seen on its test
  // network on 2 January 2027. One that never shows it as gone still gets no second order beside it.
  it.each([
    [10_000, 'accepted'],
    [60_000, 'refused'],
  ] as const)('places the new order once the old one is seen to be gone, %i ms after its cancel: %s (money)', async (late, result) => {
    const x = exchange(),
      tab = x.tab();
    await press(tab, {
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.1' },
      kind: 'limit',
      price: '45000',
      stop: 'none',
      target: 'none',
    } as Draft);
    const old = { ...x.resting(BTC)[0]! },
      orderId = old.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId, price: '46000' });
    const before = x.state.submits;
    const now = x.orders.get.bind(x.orders);
    let gone = 0;
    vi.spyOn(x.orders, 'get').mockImplementation((id) => {
      const order = now(id);
      if (id !== orderId || order?.status !== 'canceled') return order;
      gone ||= Date.now();
      return Date.now() - gone < late ? old : order;
    });
    const answer = await running(tab.send(made));
    expect(answer).toMatchObject(result === 'accepted' ? { result } : { result, code: 'next.old_order_unsure' });
    expect(x.state.submits - before).toBe(result === 'accepted' ? 2 : 1);
    expect(x.resting(BTC)).toMatchObject(result === 'accepted' ? [{ price: '46000', remaining: '0.1' }] : []);
  });

  // Catches: "nothing was sent" over a move whose old order is cancelled already, because the file of the next step was gone.
  it.each(['change order', 'move orders'] as const)(
    'never says that nothing was sent once the old order is cancelled: %s (money)',
    async (what) => {
      const x = exchange();
      const tab = x.tab();
      await press(tab, { ...open(BTC, 'long', '0.4', 'none'), kind: 'limit', price: '49000' } as Draft);
      const orderId = x.resting(BTC)[0]!.venueClientOrderId!;
      const made = await reviewed(
        tab,
        what === 'change order'
          ? { do: what, orderId, price: '49500' }
          : { do: what, market: BTC, side: 'buy', by: { in: 'price', amount: '100' } },
      );
      x.state.goneAfter = { submits: x.state.submits + 1, why: 'Importing a module script failed.' };
      const answer = await running(tab.send(made));
      expect(x.resting(BTC)).toEqual([]);
      expect(answer).toMatchObject({ result: 'refused', code: 'next.broke_part_way', words: expect.stringContaining('cancelled') });
      expect(JSON.stringify(answer)).not.toMatch(/nothing was sent/i);
    },
  );

  // Catches: cancelling a resting trade after the wallet withdrew permission for its replacement.
  it('keeps a trade that waits when the fee was revoked after reviewing its new price', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, { ...open(BTC, 'long', '0.4', 'none'), kind: 'limit', price: '49000' } as Draft);
    const orderId = x.resting(BTC)[0]!.venueClientOrderId!;
    const made = await reviewed(tab, { do: 'change order', orderId, price: '49500' });
    const sent = x.state.submits;
    x.state.feeAgreed = '0';
    expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.fee_not_allowed' });
    expect(x.state.submits).toBe(sent);
    expect(x.resting(BTC)).toMatchObject([{ venueClientOrderId: orderId, price: '49000', reduceOnly: false }]);
  });

  it('takes half at a price: the order rests, only closes, and nothing else changes', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    const made = await reviewed(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '53000' });
    expect(made.words).toContain('Close 0.2 of your 0.4 BTC long at 53,000 or better. Nothing closes until the limit fills.');
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted', filled: '0', protected: true });
    expect(x.resting(BTC)).toMatchObject([{ trigger: { price: '48000' } }, { price: '53000', remaining: '0.2', reduceOnly: true }]);
    x.priceTo(BTC, '53000');
    expect(x.held(BTC)).toBe('0.2');
    const say = async (over: object) =>
      (await refusedIn(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', ...over } as Draft)).refused;
    expect(await say({})).toBe('next.price_missing');
    expect(await say({ price: '53000.5' })).toBe('next.price_step');
    expect(await say({ price: '40000' })).toBe('next.limit_past_worst');
    expect(await say({ price: '54000', stopTo: 'entry' })).toBe('next.stop_after_close');
  });

  // Catches: a review that says a stop loss stays when the trade has none, so a person believes it is covered while the order waits.
  it.each([
    ['long', '48000', '53000', 'stop loss'],
    ['short', '52000', '47000', 'stop loss'],
  ] as const)('names what guards a %s while the close waits only when something does', async (side, stop, price, noun) => {
    for (const [has, target, share] of [
      [stop, 'none', '1'],
      ['none', 'none', '1'],
      ['none', price, '0.5'],
    ] as const) {
      const tab = exchange().tab();
      await press(tab, open(BTC, side, '0.4', has, target === 'none' ? {} : { target }));
      const made = await reviewed(tab, { do: 'close', market: BTC, share, kind: 'limit', price });
      expect(made.words).toContain(
        has === 'none' ? 'until the limit fills. At that price' : `until the limit fills. Your ${noun} is unchanged.`,
      );
      if (has === 'none') expect(made.words).not.toContain(noun);
    }
  });
});

// Catches: a review that promises an order which our own service then turns down.
describe('a limit for all of a position whose stop and target both rest', () => {
  const all = (over: object = {}): Draft => ({ do: 'close', market: BTC, share: '1', kind: 'limit', price: '51000', ...over }) as Draft;
  const guarded = async (side: 'long' | 'short', stop: string, target: string) => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, side, '0.4', stop, { target }));
    return { x, tab };
  };

  it.each([
    ['long', '48000', '53000', '51000', '49500'],
    ['short', '52000', '47000', '49000', '50500'],
  ] as const)('is refused in the review of a %s, with a way on', async (side, stop, target, waits, atOnce) => {
    const { x, tab } = await guarded(side, stop, target);
    const sent = x.state.submits;
    const said = 'Your stop loss and take profit already close all of your BTC, so a limit close for all of it can’t be added.';
    expect(await refusedIn(tab, all({ price: waits }))).toEqual({
      refused: 'next.whole_close_taken',
      words: `${said} Move take profit instead, or close a part.`,
    });
    expect((await refusedIn(tab, all({ price: atOnce }))).words).toBe(`${said} Close at the market instead, or close a part.`);
    expect(x.state.submits).toBe(sent);
    // Both ways on are open.
    expect(await press(tab, all({ price: waits, share: '0.5' }))).toMatchObject({ result: 'accepted' });
    expect(await press(tab, { do: 'protect', market: BTC, stop: 'keep', target: waits })).toMatchObject({ result: 'accepted' });
  });

  it('goes with only one of them, and then can’t be changed once both rest', async () => {
    const { x, tab } = await guarded('long', '48000', 'none');
    expect(await press(tab, all())).toMatchObject({ result: 'accepted' });
    expect(await press(tab, { do: 'protect', market: BTC, stop: 'keep', target: '53000' })).toMatchObject({ result: 'accepted' });
    const orderId = x.resting(BTC).find((o) => !o.trigger)!.venueClientOrderId!;
    expect((await refusedIn(tab, { do: 'change order', orderId, price: '51500' } as Draft)).refused).toBe('next.whole_close_taken');
    expect(x.resting(BTC)).toHaveLength(3);
  });

  it('is turned down before sending when the target came after the review', async () => {
    const { x, tab } = await guarded('long', '48000', 'none');
    const made = await reviewed(tab, all());
    const trigger = { price: '53000', source: 'mark', role: 'take_profit' } as const;
    x.place({ symbol: BTC, side: 'sell', type: 'market', timeInForce: 'IOC', amount: '0.4', price: '50000', reduceOnly: true, trigger });
    const sent = x.state.submits;
    expect(await running(tab.send(made))).toMatchObject({ result: 'refused', code: 'next.whole_close_taken' });
    expect(x.state.submits).toBe(sent);
  });
});

// Catches: "SOL is closed" over a long that had just opened, because the list of trades was still the one from before the order.
describe('what an accepted order leaves open', () => {
  it('is read after it, for a half, for the rest and for one that turns nothing round', async () => {
    const x = exchange();
    const tab = x.tab();
    const close = (share: string): Draft => ({ do: 'close', market: BTC, share, kind: 'market' });
    expect(await press(tab, open(BTC, 'long', '0.4', '48000'))).toMatchObject({ left: { side: 'long', size: '0.4' } });
    expect(await press(tab, close('0.5'))).toMatchObject({ filled: '0.2', left: { side: 'long', size: '0.2' } });
    expect(await press(tab, close('1'))).toMatchObject({ filled: '0.2', left: null });
  });
  it('is not said by an account that doesn’t show the order yet, nor of a coin', () => {
    const long = (size: string) => ({ side: 'long', size }) as VenuePosition;
    const bought = { side: 'buy', filled: '2.46' } as const;
    expect(openAfter(null, bought, null)).toBeUndefined();
    expect(openAfter(long('1'), bought, long('1'))).toBeUndefined();
    expect(openAfter(long('1'), bought, long('3.46'))).toEqual({ side: 'long', size: '3.46' });
    expect(openAfter(long('2.46'), { side: 'sell', filled: '2.46' }, null)).toBeNull();
    expect(openAfter(long('2.46'), { side: 'sell', filled: '2.46' }, long('2.46'))).toBeUndefined();
    expect(openAfter(long('1'), { side: 'sell', filled: '3' }, { side: 'short', size: '2' } as VenuePosition)).toEqual({
      side: 'short',
      size: '2',
    });
  });
});

describe('a second review of the same draft', () => {
  const half: Draft = { do: 'close', market: BTC, share: '0.5', kind: 'market' };
  const long = async (stop = '45000') => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', stop));
    return { x, tab };
  };
  const news = async (tab: Orders, draft: Draft) => (await reviewed(tab, draft)).changed;

  it('compares the same close only within the current account behind the wallet', async () => {
    accountHeard(OWNER, { venueId: 'sim', account: '1', asOf: new Date().toISOString() });
    const { x, tab } = await long();
    const reduce = () => x.place({ symbol: BTC, side: 'sell', amount: '0.1', price: '49000', reduceOnly: true });
    await reviewed(tab, half);
    accountChanged(OWNER, '2');
    reduce();
    expect(await news(tab, half)).toBeUndefined();
    reduce();
    expect(await news(tab, half)).toEqual(['Your BTC position went from long 0.3 to long 0.2.']);
    accountChanged(OWNER, '1');
    expect(await news(tab, half)).toBeUndefined();
  });

  // Catches: a hold on Half or Close that never sends, because a tick or what the last hold itself did counts as a change.
  it('is no news after a tick, nor after what was sent from here', async () => {
    const { x, tab } = await long();
    await reviewed(tab, half);
    for (const left of ['0.2', '0.1']) {
      x.priceTo(BTC, left === '0.2' ? '50003' : '49990');
      await vi.advanceTimersByTimeAsync(120_000);
      const made = await reviewed(tab, half);
      expect(made.changed).toBeUndefined();
      await running(tab.send(made));
      expect(x.held(BTC)).toBe(left);
    }
    const all: Draft = { ...half, share: '1' };
    expect(await news(tab, all)).toBeUndefined();
    await press(tab, all);
    expect(x.held(BTC)).toBe('0');
  });

  // Catches: a hold that sends although it isn't the position, the stop or the price any more that the person looked at.
  it.each<[string, (x: Exchange) => unknown, string]>([
    [
      'the position',
      (x) => x.place({ symbol: BTC, side: 'sell', amount: '0.1', price: '49000', reduceOnly: true }),
      'Your BTC position went from long 0.4 to long 0.3.',
    ],
    [
      'its stop',
      (x) => press(x.device(), { do: 'protect', market: BTC, stop: '46000', target: 'keep' }),
      'The stop of your BTC position went from 45,000 to 46,000.',
    ],
    [
      'no stop',
      (x) => press(x.device(), { do: 'protect', market: BTC, stop: 'none', target: 'keep' }),
      'Your BTC position no longer has a stop.',
    ],
    // 49,999 with 44,999 as the worst: half of that room is used up below 47,499
    ['a worse price', (x) => x.priceTo(BTC, '47499'), 'The price went from 49,999 to 47,498.'],
    // 0.2 at 49,999, at 5.5 and then at 10 in 10,000
    ['the fee', (x) => void (x.state.taker = '9'), 'The fee went from 5.50 to 10.00 USDC.'],
  ])('says once what is different: %s', async (_, happens, said) => {
    const { x, tab } = await long();
    await reviewed(tab, half);
    await happens(x);
    expect(await news(tab, half)).toEqual([said]);
    expect(await news(tab, half)).toBeUndefined();
  });

  it('counts many small steps in one direction as the one move they are, until a while has passed', async () => {
    const { x, tab } = await long('40000');
    await reviewed(tab, half);
    for (const price of ['49000', '48000']) {
      x.priceTo(BTC, price);
      expect(await news(tab, half)).toBeUndefined();
    }
    x.priceTo(BTC, '47000');
    expect(await news(tab, half)).toEqual(['The price went from 49,999 to 46,999.']);
    x.priceTo(BTC, '44000');
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(await news(tab, half)).toBeUndefined();
  });

  it('says for a new trade when its size, by what it may lose, is another one', async () => {
    const x = exchange();
    x.alone(BTC, '10000');
    const tab = x.tab();
    const risk = open(BTC, 'long', '0', '49500', { size: { in: 'risk', amount: '100' } });
    const first = await reviewed(tab, risk);
    x.priceTo(BTC, '50004');
    expect(await news(tab, risk)).toBeUndefined();
    x.priceTo(BTC, '50100');
    const second = await reviewed(tab, risk);
    expect(second.changed).toEqual([`The size went from ${first.preview.size} to ${second.preview.size} BTC.`]);
  });

  it('names the market that is different when everything closes', async () => {
    const x = exchange();
    const tab = x.tab();
    await evening(tab);
    const all: Draft = { do: 'close all' };
    await reviewed(tab, all);
    x.priceTo(ETH, '3010');
    expect(await news(tab, all)).toBeUndefined();
    x.place({ symbol: ETH, side: 'buy', amount: '1', price: '3100', reduceOnly: true });
    x.priceTo(SOL, '95');
    expect(await news(tab, all)).toEqual(['Your ETH position went from short 2 to short 1.', 'This also closes your SOL long 10 now.']);
    x.place({ symbol: ETH, side: 'buy', amount: '1', price: '3100', reduceOnly: true });
    expect(await news(tab, all)).toEqual(['Your ETH position is no longer open.']);
    await press(tab, half);
    expect(await news(tab, all)).toBeUndefined();
  });
});

const page = () => vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
/** What the page says once the exchange has answered after all. */
async function later(tab: Orders, ms = 5_000): Promise<string[]> {
  const stop = tab.start();
  await vi.advanceTimersByTimeAsync(ms);
  stop();
  const told = tab.told.read();
  return 'value' in told ? told.value.map((one) => one.words) : [];
}

describe('a stop that moves while an answer is lost', () => {
  const at = (x: Exchange) => x.resting(BTC).map((one) => `${one.remaining} at ${one.trigger!.price}`);
  /** What happens to each action on its way, one after the other. The last one stays. */
  const faulty = (x: Exchange, ...plan: (Fault | null)[]) => {
    let sent = 0;
    x.state.onTheWay = () => {
      const fault = plan[Math.min(sent++, plan.length - 1)];
      if (fault) x.faults.set(BTC, fault);
      else x.faults.delete(BTC);
    };
  };

  // Catches: the old stop and the new one both resting, because the answer to one step was lost and the rest of the move never went out.
  it.each<[string, 'long' | 'short', (Fault | null)[]]>(
    (['long', 'short'] as const).flatMap((side) => [
      ['the new one stands', side, ['cut after', null]],
      ['the new one never arrived', side, ['cut before', null]],
      ['the old one is gone', side, [null, 'cut after', null]],
      ['the old one stays', side, [null, 'cut before', null]],
      ['both', side, ['cut after', 'cut before', null]],
    ]),
  )('finishes the move that was agreed: %s, %s', async (_name, side, plan) => {
    const x = exchange();
    const tab = x.tab();
    const [from, to] = side === 'long' ? ['48000', '49000'] : ['52000', '51000'];
    await press(tab, open(BTC, side, '0.4', from));
    faulty(x, ...plan);
    expect(await press(tab, { do: 'protect', market: BTC, stop: to, target: 'keep' })).toMatchObject({
      result: 'accepted',
      protected: true,
    });
    expect(at(x)).toEqual([`0.4 at ${to}`]);
    expect(tab.holds.read()).toMatchObject({ value: [] });
  });

  // Catches: "the stop did reach the exchange" as the last word, on this page or after a reload, while the old one rests beside it.
  it.each<[string, (Fault | null)[]]>([
    ['the new one', ['cut after']],
    ['taking off the old one', [null, 'cut before']],
  ])('says that the old one still rests, when no answer comes at all to %s', async (_name, plan) => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: '49000', target: 'keep' });
    const first = x.state.submits + 1;
    faulty(x, ...plan);
    const goes = x.state.onTheWay!;
    // From the answer that is lost, the connection stays away.
    x.state.onTheWay = () => {
      goes();
      if (x.state.submits === first + plan.length - 1) x.state.reads = false;
    };
    const answer = await running(tab.send(made));
    expect(answer.result).toBe('unanswered');
    expect(words(answer)).toContain('Until then the old one may still rest beside the new one.');
    x.state.reads = true;
    expect(at(x)).toEqual(['0.4 at 48000', '0.4 at 49000']);
    const reloaded = x.tab();
    expect(await later(reloaded, 180_000)).toEqual([
      'The stop loss in BTC at 49,000 did reach the exchange. The old stop loss at 48,000 is still open too. Cancel it if only the new one should stay.',
    ]);
  });
});

describe('an answer that is lost beside the order', () => {
  // Catches: "don't send it again", and later "it did reach the exchange", about an order that never left this browser.
  it('says that the order has not been sent when the leverage before it has no answer, and takes that order again', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    x.faults.set(BTC, 'cut after');
    const draft = open(BTC, 'long', '0.4', '48000', { leverage: '10' });
    const answer = await press(tab, draft);
    expect(answer.result).toBe('unanswered');
    expect(words(answer)).toMatch(
      /^The new leverage in BTC was sent at .+ and has no answer yet: we are asking the exchange\. Your order has not been sent\.$/,
    );
    expect(tab.holds.read()).toMatchObject({ value: [{ market: BTC, words: words(answer) }] });
    expect(x.took).toEqual([]);
    x.faults.clear();
    // On another page: what is known has to outlive this one.
    const next = x.tab();
    expect(await later(next)).toEqual(['The new leverage in BTC did reach the exchange. Your order has not been sent.']);
    // Only an order that is there itself is called a received one.
    expect(next.told.read()).toMatchObject({ value: [{ reached: true }] });
    expect(next.told.read()).not.toMatchObject({ value: [{ whole: true }] });
    // Catches: "Your order has not been sent" beside the very order, sent again and filled, and then a third one.
    expect(await press(tab, open('ETH-PERP', 'long', '0.4', 'none'))).toMatchObject({ result: 'accepted' });
    expect(await later(next)).toHaveLength(1);
    expect(await press(tab, draft)).toMatchObject({ result: 'accepted', filled: '0.4' });
    expect(await later(next)).toEqual([]);
  });

  // Catches: an old notice inviting a third press after the second change succeeded.
  it('says of a lost change when it was made, because it stays told after the same was made again', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    expect(await press(tab, open(BTC, 'long', '0.4', '48000'))).toMatchObject({ result: 'accepted' });
    x.faults.set(BTC, 'cut before');
    expect(await press(tab, { do: 'leverage', market: BTC, leverage: '7', marginMode: 'cross' })).toMatchObject({ result: 'unanswered' });
    x.faults.clear();
    const next = x.tab();
    expect(await later(next)).toEqual([
      expect.stringMatching(
        /^Your change in BTC at \d\d:\d\d never reached the exchange\. Check the current settings before making another change\.$/,
      ),
    ]);
    expect(await press(tab, { do: 'leverage', market: BTC, leverage: '7', marginMode: 'cross' })).toMatchObject({ result: 'accepted' });
    expect((await later(next)).join(' ')).not.toMatch(/send it again|make it again/i);
  });

  // Catches: "Your order has not been sent" beside the very order, sent again and filled, and then a third one.
  it.each<[string, Fault | null]>([
    ['its answer comes', null],
    ['its answer is lost too', 'cut after'],
  ])('no longer calls for an order once it is there, sent again: %s', async (_name, fault) => {
    page();
    const x = exchange();
    const tab = x.tab();
    x.faults.set(BTC, 'cut before');
    const draft = open(BTC, 'long', '0.4', '48000');
    expect(await press(tab, draft)).toMatchObject({ result: 'unanswered' });
    x.faults.clear();
    const next = x.tab();
    const [never] = await later(next);
    expect(never).toMatch(/never reached the exchange, and it can't any more\. You can send it again\.$/);
    if (fault) x.faults.set(BTC, fault);
    expect(await press(tab, draft)).toMatchObject({ result: fault ? 'unanswered' : 'accepted' });
    x.faults.clear();
    const told = await later(next);
    expect(told).toHaveLength(fault ? 1 : 0);
    if (fault) expect(told[0]).toMatch(/^Your order did reach the exchange: bought 0\.4 of 0\.4 BTC/);
    expect(x.took).toHaveLength(1);
  });

  // Catches: "your order did reach the exchange" as the last word after a turn of which only the close went out: flat, and told that all is well.
  it.each<[string, Draft, string]>([
    [
      'a turn',
      { do: 'flip', market: BTC },
      "Your order did reach the exchange: sold 0.4 of 0.4 BTC at 49,999. If anything still rests in BTC, it stays. The new short wasn't opened.",
    ],
    [
      'a close with an order that rests',
      { do: 'close', market: BTC, share: '1', kind: 'market', orders: 'cancel' },
      'Your order did reach the exchange: sold 0.4 of 0.4 BTC at 49,999. Your resting BTC order stays.',
    ],
  ])('says what was never sent after the first order of it: %s', async (_name, draft, says) => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    if (draft.do === 'close') await press(tab, open(BTC, 'long', '0.1', 'none', { kind: 'limit', price: '45000' }));
    const made = await reviewed(tab, draft);
    x.state.onTheWay = () => {
      x.faults.set(BTC, 'cut after');
      x.state.reads = false;
    };
    expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
    x.state.reads = true;
    const next = x.tab();
    expect(await later(next, 180_000)).toEqual([says]);
    expect(next.told.read()).not.toMatchObject({ value: [{ whole: true }] });
  });

  // Catches: "what was sent did reach the exchange" as the last word, because the order itself couldn't be read just then (#17900).
  it.each<[string, Draft, string, string]>([
    [
      'a turn',
      { do: 'flip', market: BTC },
      '48000',
      "What was sent in BTC did reach the exchange. If anything still rests in BTC, it stays. The new short wasn't opened.",
    ],
    [
      'a stop with its target',
      { do: 'protect', market: BTC, stop: '48000', target: '55000' },
      'none',
      "What was sent in BTC did reach the exchange. The new take profit in BTC at 55,000 wasn't sent.",
    ],
  ])('says what was never sent also when the first order of it cannot be read: %s', async (_name, draft, stop, says) => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', stop));
    const made = await reviewed(tab, draft);
    x.state.onTheWay = () => {
      x.faults.set(BTC, 'cut after');
      x.state.reads = false;
    };
    expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
    x.state.reads = true;
    x.state.named = false;
    const next = x.tab();
    expect(await later(next, 180_000)).toEqual([says]);
    expect(next.told.read()).not.toMatchObject({ value: [{ whole: true }] });
  });

  it('says that take profit was never sent when only its stop did reach the exchange', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: '48000', target: '55000' });
    x.state.onTheWay = () => {
      x.faults.set(BTC, 'cut after');
      x.state.reads = false;
    };
    expect(await running(tab.send(made))).toMatchObject({ result: 'unanswered' });
    x.state.reads = true;
    expect(await later(x.tab(), 180_000)).toEqual([
      "The stop loss in BTC at 48,000 did reach the exchange. The new take profit in BTC at 55,000 wasn't sent.",
    ]);
  });

  it('says that the new order was not placed when the cancel before it has no answer', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none', { kind: 'limit', price: '45000' }));
    const id = x.resting(BTC)[0]!.venueClientOrderId!;
    x.faults.set(BTC, 'cut after');
    const answer = await press(tab, { do: 'change order', orderId: id, price: '46000' });
    expect(words(answer)).toMatch(/^The cancel in BTC was sent at .+ and has no answer yet: .+\. The new order wasn't placed\.$/);
    expect(await later(tab)).toEqual([
      "What was to be cancelled in BTC no longer waits at the exchange. It was cancelled, or it filled first. The new order wasn't placed.",
    ]);
    expect(x.resting(BTC)).toEqual([]);
  });

  it('says that the part has closed when only its stop has no answer', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '48000'));
    x.priceTo(BTC, '52000');
    const made = await reviewed(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market', stopTo: 'entry' });
    const first = x.state.submits + 1;
    x.state.onTheWay = () => {
      if (x.state.submits <= first) return;
      x.faults.set(BTC, 'cut after');
      x.state.reads = false;
    };
    const answer = await running(tab.send(made));
    x.state.reads = true;
    const closed = 'This did go through before it: Close 0.2 of your 0.4 BTC long at market, at no less than 46,800.';
    expect(words(answer)).toMatch(/^The new stop loss in BTC at 50,001 was sent at .+ and has no answer yet/);
    expect(words(answer)).toContain(closed);
    expect(x.held(BTC)).toBe('0.2');
    expect(await later(tab)).toEqual([
      `The new stop loss in BTC at 50,001 did reach the exchange. ${closed} The old stop loss at 48,000 is still open too. Cancel it if only the new one should stay.`,
    ]);
  });
});

describe('the stops of a position with more than one, or with a part that has none', () => {
  const stopAt = (x: Exchange, amount: string, price: string) =>
    x.place({
      symbol: BTC,
      side: 'sell',
      type: 'market',
      amount,
      price,
      reduceOnly: true,
      parentClientOrderKey: 'else:0xabc:1',
      trigger: { price, source: 'mark', role: 'stop_loss' },
    });

  // Catches: a loss shown at the stop that was placed first, while a nearer one closes everything before the price gets there.
  it('says what is lost at the stop that the price meets first', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', '45000'));
    stopAt(x, '0.4', '48000');
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: 'keep', target: '55000' });
    // 0.4 from 50,001 to 48,000 is 800.40, and at 5.5 in 10,000 11.00022 in and 10.56 out
    expect(made.preview).toMatchObject({ exits: { stop: '48000' }, ifStop: '-821.96022' });
  });

  // Catches: an order that makes a position larger than its stops, with no word about the part that then has none.
  it.each([
    [
      'a part',
      'The stop losses cover 0.25 of 0.35 BTC. The rest has no stop loss.',
      { covers: '0.25', of: '0.35' },
      '0.25',
      {},
      'what they close loses about 531.60',
    ],
    [
      'a part, once it fills',
      'Once it fills, the stop losses cover 0.25 of 0.35 BTC. The rest has no stop loss.',
      { covers: '0.25', of: '0.35' },
      '0.25',
      { kind: 'limit', price: '49000' },
      'what they close loses about 441.14',
    ],
    ['all of it', 'The stop losses cover all 0.35 BTC.', { covers: '0.35', of: '0.35' }, '0.4', {}, 'the whole trade loses about 744.23'],
    ['nothing', 'No stop loss.', { covers: '0', of: '0.35' }, null, {}, null],
  ] as const)('says before the yes what the stops cover when an order brings none: %s', async (_, said, stops, stands, over, loses) => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.25', 'none'));
    if (stands) stopAt(x, stands, '48000');
    const { words: all, preview } = await reviewed(tab, open(BTC, 'long', '0.1', 'none', over));
    expect(all).toContain(said);
    expect(preview.stops).toEqual(stops);
    const warned = preview.problems.filter((one) => one.field === 'stop').map((one) => one.words);
    expect(warned).toEqual(stands === '0.25' ? [said] : []);
    if (loses) expect(all).toContain(`If they trigger, ${loses} USDC, fees included.`);
    else expect(preview.ifStop).toBeNull();
  });
});

/** The same numbers every time, so that a failure can be repeated. */
function dice(seed: number) {
  let at = seed;
  const next = () => {
    at = (at * 1_103_515_245 + 12_345) % 2_147_483_648;
    return at / 2_147_483_648;
  };
  return { next, one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! };
}

/** Random evenings: trades, orders that wait, prices that move, answers that get lost, two tabs and another device. */
async function storm(seed: number, action: (x: Exchange, d: ReturnType<typeof dice>) => Draft | null) {
  const x = exchange();
  const d = dice(seed);
  const all = [BTC, ETH, SOL];
  const at: Record<string, number> = { [BTC]: 50_000, [ETH]: 3_000, [SOL]: 100 };
  const amount: Record<string, string> = { [BTC]: '0.4', [ETH]: '2', [SOL]: '30' };
  const [a, b, c] = [x.tab(), x.tab(), x.device()];
  for (const market of all) {
    if (d.next() < 0.25) continue;
    const side = d.one(['long', 'short'] as const);
    const away = (share: number) => String(Math.round(at[market]! * (1 + share)));
    const stop = d.next() < 0.7 ? away(side === 'long' ? -0.05 : 0.05) : 'none';
    await press(a, open(market, side, amount[market]!, stop));
    if (d.next() < 0.5)
      await press(
        a,
        open(market, side, amount[market]!, d.next() < 0.5 && stop !== 'none' ? stop : 'none', {
          kind: 'limit',
          price: away(side === 'long' ? -0.02 : 0.02),
        }),
      );
    if (d.next() < 0.3) x.priceTo(market, away((side === 'long' ? 1 : -1) * 0.03 * d.next()));
  }
  const draft = action(x, d);
  if (!draft) return null;
  const before = { took: x.took.length, held: all.map((one) => x.held(one)), resting: x.resting() };
  const made = await Promise.all([a, a, b, c].map((tab) => tab.review(draft)));
  for (const market of all)
    if (d.next() < 0.35) x.faults.set(market, d.one<Fault>(['orders', 'cancels', 'stops', 'cut before', 'cut after', 'half', 'nothing']));
  x.state.slow = d.one([0, 0, 1, 2]);
  const sending = made.flatMap((one, i) => ('refused' in one ? [] : [[a, a, b, c][i]!.send(one), [a, a, b, c][i]!.send(one)]));
  const answers = await running(Promise.all(sending));
  return { x, draft, made, answers, before, took: x.took.slice(before.took) };
}
const seeds = Array.from({ length: 60 }, (_, i) => i * 7_919 + 11);
const smaller = (from: string, to: string) => Number(from) * Number(to) >= 0 && Math.abs(Number(to)) <= Math.abs(Number(from));

describe('attack: random evenings with faults, two tabs, two presses each and a second device', () => {
  it('close everything never opens or turns anything, and names whatever is still open', async () => {
    for (const seed of seeds) {
      const night = await storm(seed, () => ({ do: 'close all' }));
      if (!night) continue;
      for (const one of night.took) expect([seed, one.reduceOnly, smaller(one.from, one.to)]).toEqual([seed, true, true]);
      for (const answer of night.answers) {
        if (answer.result !== 'accepted') continue;
        for (const part of answer.parts!)
          if (part.state === 'done') expect([seed, part.market, night.x.held(part.market)]).toEqual([seed, part.market, '0']);
      }
      // A position that is still open keeps its stop.
      for (const o of night.before.resting)
        if (o.trigger && !o.waitsForEntry && night.x.held(o.symbol) !== '0')
          expect([seed, night.x.orders.get(o.venueClientOrderId!)!.status]).toEqual([seed, 'open']);
    }
  }, 120_000);

  it('cancel all never touches a stop of a position, and trades nothing', async () => {
    for (const seed of seeds) {
      const night = await storm(seed, () => ({ do: 'cancel', orders: 'all' }));
      if (!night) continue;
      expect([seed, night.took]).toEqual([seed, []]);
      for (const o of night.before.resting) {
        const now = night.x.orders.get(o.venueClientOrderId!)!.status;
        if (o.trigger && !o.waitsForEntry) expect([seed, now]).toEqual([seed, 'open']);
      }
      for (const answer of night.answers)
        if (answer.result === 'accepted' && (answer.parts ?? []).every((one) => one.state === 'done'))
          expect([seed, night.x.resting().filter((o) => !o.trigger).length]).toEqual([seed, 0]);
    }
  }, 120_000);

  it('reverse ends flat, as it was, or on the other side with the same size: never more, and never twice', async () => {
    for (const seed of seeds) {
      const night = await storm(seed, (x) => (x.held(BTC) === '0' ? null : { do: 'flip', market: BTC }));
      if (!night) continue;
      const was = Number(night.before.held[0]);
      for (const one of night.took) {
        if (one.reduceOnly) expect([seed, smaller(one.from, one.to)]).toEqual([seed, true]);
        // The other side only ever opens from nothing.
        else expect([seed, Number(one.from), Math.abs(Number(one.to)) <= Math.abs(was)]).toEqual([seed, 0, true]);
      }
      expect([seed, night.took.filter((one) => !one.reduceOnly).length <= 1]).toEqual([seed, true]);
      // One that opened has the stop its review promised, or the answer says that it hasn't.
      const now = Number(night.x.held(BTC));
      const promised = night.made.some((one) => !('refused' in one) && one.preview.exits?.stop);
      const guarded = night.x.resting(BTC).some((o) => o.trigger && !o.waitsForEntry && (o.side === 'sell') === now > 0);
      if (now * was < 0 && promised && !guarded)
        expect([seed, night.answers.some((one) => one.result === 'unanswered' || (one.result === 'accepted' && !one.protected))]).toEqual([
          seed,
          true,
        ]);
    }
  }, 120_000);

  it('a changed order is never there twice, and never larger than its review said', async () => {
    for (const seed of seeds) {
      const night = await storm(seed, (x, d) => {
        const one = x.resting().find((o) => !o.trigger);
        if (!one) return null;
        const price = String(Math.round(Number(one.price) * (one.side === 'buy' ? 0.99 : 1.01)));
        return {
          do: 'change order',
          orderId: one.venueClientOrderId!,
          ...(d.next() < 0.6 ? { price } : {}),
          ...(d.next() < 0.6 ? { size: x.half(one.amount, one.symbol) } : {}),
        };
      });
      if (!night) continue;
      const old = night.before.resting.find((o) => night.draft.do === 'change order' && o.venueClientOrderId === night.draft.orderId)!;
      const now = night.x.resting(old.symbol).filter((o) => !o.trigger);
      expect([seed, now.length <= 1, now.every((o) => Number(o.amount) <= Number(old.amount))]).toEqual([seed, true, true]);
      expect([seed, night.took]).toEqual([seed, []]);
      // Its stop is still there, or the order is gone, or the answer says so.
      const hadStop = night.before.resting.some((o) => o.parentClientOrderId === old.venueClientOrderId);
      const has = now.every((o) => night.x.resting().some((s) => s.parentClientOrderId === o.venueClientOrderId));
      if (hadStop && !has) expect([seed, night.answers.some((one) => one.result === 'unanswered')]).toEqual([seed, true]);
    }
  }, 120_000);

  it('closing a part with its stop to break-even closes that part once, and never leaves less stop than there was', async () => {
    for (const seed of seeds) {
      const night = await storm(seed, (x) => {
        if (x.held(ETH) === '0') return null;
        x.priceTo(ETH, Number(x.held(ETH)) > 0 ? '3200' : '2800');
        return { do: 'close', market: ETH, share: '0.5', kind: 'market', stopTo: 'entry' };
      });
      if (!night) continue;
      const was = Number(night.before.held[1]);
      for (const one of night.took) expect([seed, one.reduceOnly, smaller(one.from, one.to)]).toEqual([seed, true, true]);
      expect([seed, Math.abs(Number(night.x.held(ETH))) >= Math.abs(was) / 2]).toEqual([seed, true]);
      const stop = (all: typeof night.before.resting) => all.some((o) => o.symbol === ETH && o.trigger && !o.waitsForEntry);
      if (stop(night.before.resting)) expect([seed, stop(night.x.resting())]).toEqual([seed, true]);
    }
  }, 120_000);
});

/** On Hyperliquid's own site most orders get no client id. A person who already trades there has such orders when they come here. */
describe('an order that was placed on the exchange’s own site', () => {
  const limit = (price: string) => ({ symbol: BTC, side: 'buy' as const, price, amount: '0.4' });
  const stop = (price: string) => ({
    symbol: BTC,
    side: 'sell' as const,
    type: 'market' as const,
    price,
    amount: '0.4',
    reduceOnly: true,
    trigger: { price, source: 'mark', role: 'stop_loss' },
  });

  it('is cancelled by its number, alone and together with one of ours', async () => {
    const x = exchange();
    const tab = x.tab();
    const there = x.placeThere(limit('45000'));
    const one = await reviewed(tab, { do: 'cancel', market: BTC, orders: [there.venueOrderId!] });
    expect(one.words).toBe('Cancel your order: buy 0.4 BTC at 45,000.');
    expect(await running(tab.send(one))).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toEqual([]);

    x.placeThere(limit('44000'));
    x.place(limit('43000'));
    x.place({ ...limit('90'), symbol: SOL });
    expect(await press(tab, { do: 'cancel', market: BTC, orders: 'all' })).toMatchObject({ result: 'accepted' });
    expect(x.resting().map((o) => o.symbol)).toEqual([SOL]);
  });

  it('goes first where it is an old stop that would sit on the next trade', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    const old = x.placeThere(stop('47000'));
    await press(tab, { do: 'close', market: BTC, share: '1', kind: 'market', orders: 'keep' });
    if (x.resting(BTC).length === 0) x.orders.set(old.venueOrderId!, old);
    const made = await reviewed(tab, open(BTC, 'long', '0.4', '48000'));
    expect(made.words).toContain('The old stop loss or take profit in BTC is cancelled first.');
    await running(tab.send(made));
    expect(x.resting(BTC).map((o) => o.trigger?.price)).toEqual(['48000']);
  });

  it('is taken off as a stop, and can’t be moved: the exchange moves one only by its id', async () => {
    const x = exchange();
    const tab = x.tab();
    await press(tab, open(BTC, 'long', '0.4', 'none'));
    x.placeThere(stop('47000'));
    expect(await refusedIn(tab, { do: 'protect', market: BTC, stop: '48000', target: 'none' })).toEqual({
      refused: 'next.exit_not_ours',
      words: "One BTC stop wasn't set here and can't be moved here. Remove it and set a new one.",
    });
    const made = await reviewed(tab, { do: 'protect', market: BTC, stop: 'none', target: 'none' });
    expect(made.preview.removes).toEqual(['stop']);
    expect(await running(tab.send(made))).toMatchObject({ result: 'accepted' });
    expect(x.resting(BTC)).toEqual([]);
  });

  // Catches: a cancel without an answer that is called done because no order of that name is looked for by its number.
  it('is not called cancelled while the exchange still shows it', async () => {
    page();
    const x = exchange();
    const tab = x.tab();
    const there = x.placeThere(limit('45000'));
    x.faults.set(BTC, 'cut before');
    expect(await press(tab, { do: 'cancel', market: BTC, orders: [there.venueOrderId!] })).toMatchObject({ result: 'unanswered' });
    expect(x.resting(BTC)).toHaveLength(1);
    expect((await later(tab)).join(' ')).not.toContain('did reach the exchange');
  });
});

// Catches: a blanket promise that exits stay when all of them wait on unfilled entries (#20110).
it('cancels two waiting entries with their exits and promises no active protection', async () => {
  const x = exchange();
  const tab = x.tab();
  await press(tab, open(BTC, 'long', '0.1', '45000', { kind: 'limit', price: '47000', lasts: 'maker only' }));
  await press(tab, open(ETH, 'short', '1', '3300', { kind: 'limit', price: '3200', lasts: 'maker only' }));
  const made = await reviewed(tab, { do: 'cancel', orders: 'all' });
  expect(made.words).toContain('waiting BTC stop loss');
  expect(made.words).toContain('waiting ETH stop loss');
  expect(made.words).not.toContain('targets stay');
  const done = await running(tab.send(made));
  expect(done.result).toBe('accepted');
  expect(await running(tab.send(made))).toEqual(done);
  expect(x.resting()).toEqual([]);
});

// Catches: a waiting reduction disappearing without warning, while an unrelated order can still open a position (#20110).
it('explains the resting close on the remainder and leaves the unrelated entry with its stop', async () => {
  const x = exchange();
  const tab = x.tab();
  await press(tab, open(BTC, 'long', '0.4', '48000'));
  await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'market' });
  await press(tab, { do: 'close', market: BTC, share: '0.5', kind: 'limit', price: '53000' });
  await press(tab, open(SOL, 'long', '1', '90', { kind: 'limit', price: '95' }));
  const made = await reviewed(tab, { do: 'close all' });
  expect(made.words).toContain('0.1 BTC at 53,000');
  expect(made.words).toContain('buy SOL at 95 stays');
  const done = await running(tab.send(made));
  expect(done).toMatchObject({ result: 'accepted', parts: [{ words: 'BTC long 0.2 closed', result: '-22.8' }], earned: '-22.8' });
  expect(await running(tab.send(made))).toEqual(done);
  expect(x.held(BTC)).toBe('0');
  expect(x.resting().map((o) => o.symbol)).toEqual([SOL, SOL]);
});

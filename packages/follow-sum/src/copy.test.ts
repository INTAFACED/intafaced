import { abs, max, min, mul, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { begins, decided, heard, missed, type Copied, type Mine } from './copy.js';
import { ownMoney } from './own-money.js';
import { feeOn } from './prices.js';
import { isTurn, ready, run } from './run.js';
import { ALL, type Fill, type Order } from './types.js';
import { $, STEPS_20, TERMS, world } from './world.testkit.js';

const market = { coin: 'BTC', lotDecimals: 4, exchangeFeeBps: $('4.5'), gapBps: ZERO, steps: STEPS_20, margin: 'shared' as const };
const afterOf = ({ side, size, before }: Fill): Amount => (side === 'buy' ? before + size : before - size);

const AS_THEY_DID = { ...ALL, price: 'theirs' as const, gap: false, exchangeFee: false, appFee: false };
/** The same trader and the same prices, asked one trade after the other as it happens. A stop is met here when it was met in the past. */
function live(seed: number, stop: Amount | null = null) {
  const made = world(seed);
  const tape = { ...made, funding: [], fills: made.fills.map((fill) => ({ ...fill, fee: ZERO })) };
  const terms = { ...TERMS, delayMs: 0, mostLoss: stop ? $('0.3') : $('1'), stop, appFeeBps: ZERO };
  const { coins, fills, theirMoney } = ready(tape);
  const [mine, held, seen] = [new Map<string, Copied>(), new Map<string, Amount>(), new Map<string, { price: Amount; at: number }>()];
  /** The dollars that what is held was opened for. */
  const dollars = new Map<string, Amount>();
  const holds = (coin: string, after: Amount, price: Amount): void => {
    const had = held.get(coin) ?? ZERO;
    const kept = after === ZERO || isTurn(had, after) ? ZERO : had;
    const more = abs(after) - abs(kept);
    const old = kept === ZERO ? ZERO : (dollars.get(coin) ?? ZERO);
    if (after === ZERO) dollars.delete(coin);
    else dollars.set(coin, more > ZERO ? old + mul(more, price, 'ceil') : (old * abs(after) + abs(had) - 1n) / abs(had));
    held.set(coin, after);
  };
  const madeAt = (atMs: number): Amount =>
    [...held].reduce((all, [coin, size]) => {
      const [now, then] = [mul(abs(size), mark(coin, atMs), 'floor'), dollars.get(coin) ?? ZERO];
      return size === ZERO ? all : all + (size > ZERO ? now - then : then - now);
    }, ZERO);
  const orders: Pick<Order, 'coin' | 'atMs' | 'after'>[] = [];
  let cash = terms.money;
  const told: Order[] = [];
  const past = run(ready(tape), terms, { counts: AS_THEY_DID, tell: (order) => told.push(order) });
  const met = told.filter(({ fillId, atMs }) => fillId === null && atMs < terms.untilMs);
  const stops = new Map<string, readonly { size: Amount; at: Amount }[]>();
  /** What the stops that are there can take from here, with the exchange's fee of the way out. */
  const taken = (atMs: number): Amount =>
    [...stops].reduce((all, [coin, list]) => {
      const now = held.get(coin) ?? ZERO;
      let rest = abs(now);
      return list.reduce((sum, { size, at }) => {
        const part = min(size, rest);
        rest -= part;
        const away = now > ZERO ? mark(coin, atMs) - at : at - mark(coin, atMs);
        return sum + max(ZERO, mul(part, away, 'ceil')) + feeOn(mul(part, at, 'ceil'), $('4.5'));
      }, all);
    }, ZERO);
  const roomNow = (have: Amount, atMs: number): Amount =>
    min(have, terms.money) - (terms.money - mul(terms.money, terms.mostLoss, 'floor')) - taken(atMs);
  const mark = (coin: string, atMs: number): Amount => {
    const known = coins.get(coin)?.prices.last(atMs);
    const now = seen.get(coin);
    if (known && known.endMs > (now?.at ?? 0)) seen.set(coin, { price: known.close, at: known.endMs });
    return seen.get(coin)?.price ?? ZERO;
  };
  for (const [n, fill] of fills.entries()) {
    const about = coins.get(fill.coin);
    if (!about) continue;
    if (fill.atMs < terms.fromMs) {
      mine.set(fill.coin, begins(afterOf(fill), fill.atMs, fill.price));
      continue;
    }
    if (fill.atMs >= terms.untilMs) break;
    for (let one = met[0]; one && one.atMs <= fill.atMs; one = met[0]) {
      met.shift();
      const { coin, side, size, price, after, atMs } = one;
      cash -= mul(side === 'buy' ? size : -size, price, 'ceil');
      holds(coin, after, price);
      // The nearest one is gone.
      const near = [...(stops.get(coin) ?? [])].sort((a, b) => (a.at === b.at ? 0 : a.at > b.at === (side === 'sell') ? -1 : 1))[0];
      stops.set(coin, after === ZERO ? [] : (stops.get(coin) ?? []).filter((other) => other !== near));
      if (after === ZERO) seen.set(coin, { price, at: atMs });
    }
    const had = held.get(fill.coin) ?? ZERO;
    const have = [...held].reduce((all, [coin, size]) => all + mul(size, mark(coin, fill.atMs), 'floor'), cash);
    const one = mine.get(fill.coin) ?? begins(ZERO, 0, fill.price);
    const came = one.adds && theirMoney.changed(one.adds.atMs, fill.atMs) ? theirMoney.at(fill.atMs - 1) : ZERO;
    const now = heard(one, { ...fill, theirMoney: theirMoney.at(fill.atMs - 1), came }, n + 1);
    const about2: Mine = {
      held: had,
      have,
      own: ownMoney({ worth: have, made: madeAt(fill.atMs) }),
      opened: dollars.get(fill.coin) ?? ZERO,
      market: about.market,
      mayOpen: true,
      left: stop && roomNow(have, fill.atMs),
      others: [...held].flatMap(([coin, size]) => {
        const other = coins.get(coin);
        const worth = stop ? (dollars.get(coin) ?? ZERO) : mul(abs(size), mark(coin, fill.atMs), 'ceil');
        return coin === fill.coin || !other || size === ZERO ? [] : [{ worth, market: other.market }];
      }),
    };
    const turns = isTurn(had, now.theirs);
    if (turns) {
      // What is held goes first, and with it its stop. Only then is it said how much to hold on the other side.
      expect(decided(now, about2, terms)).toBe(now);
      stops.set(fill.coin, []);
      const away = had > ZERO ? mark(fill.coin, fill.atMs) - fill.price : fill.price - mark(fill.coin, fill.atMs);
      const out = max(ZERO, mul(abs(had), away, 'ceil')) + feeOn(mul(abs(had), fill.price, 'ceil'), $('4.5'));
      holds(fill.coin, ZERO, fill.price);
      Object.assign(about2, { held: ZERO, opened: ZERO, left: stop && roomNow(have, fill.atMs) - out });
    }
    const got = decided(now, about2, terms);
    // Written down and read again it is the same, and so is a second answer about the same trade.
    expect(decided(got, { ...about2, held: got.want ?? ZERO, have: have * 2n }, terms)).toEqual(got);
    mine.set(fill.coin, got);
    const want = got.want ?? ZERO;
    if (want === had) continue;
    cash -= mul(want - had, fill.price, 'ceil');
    holds(fill.coin, want, fill.price);
    const isNew = want === ZERO || had === ZERO || want > ZERO !== had > ZERO;
    const [kept, more] = [isNew ? [] : (stops.get(fill.coin) ?? []), abs(want) - (isNew ? ZERO : abs(had))];
    const away = mul(fill.price, stop ?? ZERO, 'floor');
    if (stop) stops.set(fill.coin, more > ZERO ? [...kept, { size: more, at: want > ZERO ? fill.price - away : fill.price + away }] : kept);
    seen.set(fill.coin, { price: fill.price, at: fill.atMs });
    orders.push({ coin: fill.coin, atMs: fill.atMs, after: want });
  }
  return { orders, past, told };
}

// Catches: a copy that trades otherwise than the page said it would.
it.each([null, '0.03', '0.1'])('holds after every trade what the sum over the past would have held, with a stop of %s', (stop) => {
  let [same, all, met] = [0, 0, 0];
  for (let seed = 1; seed <= 60; seed += 1) {
    const { orders, past, told } = live(seed, stop === null ? null : $(stop));
    if (past.forcedAtMs !== null || past.stoppedAtMs !== null) continue;
    const answers = told.filter(({ fillId }) => fillId !== null);
    all += answers.length;
    expect(orders, `seed ${seed}`).toEqual(answers.map(({ coin, atMs, after }) => ({ coin, atMs, after })));
    same += 1;
    met += past.stopped;
  }
  expect(met > 0).toBe(stop !== null);
  expect(same).toBeGreaterThan(stop === null ? 20 : 5);
  expect(all).toBeGreaterThan(stop === null ? 1_000 : 300);
});

const TWENTY = { ...TERMS, mostPerMarket: $('3') };
const mine = (held: string, mayOpen = true): Mine => ({
  held: $(held),
  have: $('1000'),
  own: $('1000'),
  opened: mul($(held), $('100')),
  others: [],
  market,
  mayOpen,
});
const trade = (side: 'buy' | 'sell', size: string, before: string) => ({
  side,
  size: $(size),
  before: $(before),
  price: $('100'),
  atMs: 5,
  theirMoney: $('10000'),
  came: ZERO,
});
const opened = () => decided(heard(begins(ZERO, 0, ZERO), trade('buy', '50', '0'), 1), mine('0'), TWENTY);

it('takes the same part of its money as the trader of theirs', () => expect(opened()).toMatchObject({ want: $('5'), n: 1, why: null }));

// Catches: a copy that is told as sent, and refused at the exchange's door because its stop would sell for less than the smallest order.
it('opens no long whose stop would be too small to be taken once it is met', () => {
  const STOP = { ...TWENTY, stop: $('0.1') };
  const want = (side: 'buy' | 'sell', theirs: string, terms: typeof TWENTY = STOP) => {
    const { want: to, why } = decided(heard(begins(ZERO, 0, ZERO), trade(side, theirs, '0'), 1), mine('0'), terms);
    return { to, why };
  };
  // $10 / (0.9 x 0.9) is a little under $12.35.
  expect(want('buy', '1.23')).toEqual({ to: ZERO, why: 'too_small' });
  expect(want('buy', '1.24')).toEqual({ to: $('0.124'), why: null });
  // A short is worth more at its stop, and without a stop nothing has to be large enough later.
  expect(want('sell', '1')).toEqual({ to: $('-0.1'), why: null });
  expect(want('buy', '1', TWENTY)).toEqual({ to: $('0.1'), why: null });
  // Each part has a stop of its own. What goes off is judged by today.
  const has = decided(heard(begins(ZERO, 0, ZERO), trade('buy', '50', '0'), 1), mine('0'), STOP);
  const then = (side: 'buy' | 'sell', size: string) => decided(heard(has, trade(side, size, '50'), 2), mine('5'), STOP).want;
  expect([then('buy', '1.23'), then('buy', '1.24'), then('sell', '1')]).toEqual([$('5'), $('5.124'), $('4.9')]);
});

// Catches: somebody who comes in the middle of a trade and is put into it at another price, or never into the next one.
it('leaves alone what the trader held before, until they are out of it or on the other side', () => {
  const old = begins($('50'), 0, $('100'));
  expect(decided(heard(old, trade('buy', '10', '50'), 1), mine('0'), TWENTY)).toMatchObject({ want: ZERO, why: 'before_you' });
  const out = heard(old, trade('sell', '50', '50'), 1);
  expect(decided(heard(out, trade('buy', '50', '0'), 2), mine('0'), TWENTY).want).toBe($('5'));
  expect(decided(heard(old, trade('sell', '100', '50'), 1), mine('0'), TWENTY).want).toBe(-$('5'));
});

// Catches: a position that opens long after the trader's, at a price they never had.
it('opens nothing too late, and lets go of everything at any time', () => {
  const late = decided(heard(begins(ZERO, 0, ZERO), trade('buy', '50', '0'), 1), mine('0', false), TWENTY);
  expect(late).toMatchObject({ want: ZERO, follows: false, why: 'too_late' });
  const more = heard(opened(), trade('buy', '50', '50'), 2);
  expect(decided(more, mine('5', false), TWENTY)).toMatchObject({ want: $('5'), why: 'too_late' });
  expect(decided(more, mine('5'), TWENTY).want).toBe($('10'));
  expect(decided(heard(opened(), trade('sell', '25', '50'), 2), mine('5', false), TWENTY).want).toBe($('2.5'));
  expect(decided(heard(opened(), trade('sell', '50', '50'), 2), mine('5', false), TWENTY).want).toBe(ZERO);
  // On the other side now, and too late to go with them: out of the old one all the same.
  expect(decided(heard(opened(), trade('sell', '100', '50'), 2), mine('5', false), TWENTY).want).toBe(ZERO);
});

// Catches: a market given up as "yours was closed already" although no order ever left for it, because the sender was started again just then.
it('takes only what an order left for as closed without the trader', () => {
  const more = heard(opened(), trade('buy', '50', '50'), 2);
  const after = (openedFor: number | null | undefined, late = {}) => decided(more, { ...mine('0'), openedFor, ...late }, TWENTY);
  expect(after(null)).toMatchObject({ want: $('10'), why: null });
  expect(after(null, { mayOpen: false, mayStillJoin: false })).toMatchObject({ want: ZERO, why: 'too_late' });
  // An order left for the first trade, or nobody says so.
  for (const one of [1, undefined]) expect(after(one)).toMatchObject({ want: ZERO, why: 'closed_here' });
  // One for the position before this one says nothing about this one.
  const next = heard(heard(more, trade('sell', '100', '100'), 3), trade('buy', '50', '0'), 4);
  const again = heard(decided(next, mine('0'), TWENTY), trade('buy', '50', '50'), 5);
  expect(decided(again, { ...mine('0'), openedFor: 3 }, TWENTY)).toMatchObject({ want: $('10'), why: null });
  expect(decided(again, { ...mine('0'), openedFor: 4 }, TWENTY)).toMatchObject({ want: ZERO, why: 'closed_here' });
});

// Catches: a turn whose new side is worked out with the room that the stop of the old one still takes, and that so never opens.
it('works out the other side of a turn only once the old one is gone', () => {
  const [turned, terms] = [heard(opened(), trade('sell', '100', '50'), 2), { ...TWENTY, stop: $('0.1') }];
  expect(decided(turned, { ...mine('5'), left: ZERO }, terms)).toBe(turned);
  expect(decided(turned, { ...mine('0'), left: $('300') }, terms)).toMatchObject({ want: -$('5'), why: null });
});

// Catches: a copy that goes on holding what its own money no longer carries, or that sells a part of what is left each time it is asked.
it('holds less once its money no longer carries all of it, and goes on from there with the trader', () => {
  const [copied, terms] = [opened(), { ...TWENTY, stop: $('0.1') }];
  expect(decided(copied, mine('5'), terms)).toBe(copied);
  const less = decided(copied, { ...mine('5'), stays: $('0.6') }, terms);
  expect(less).toMatchObject({ want: $('3'), why: 'limited' });
  // Asked again before that order was through, and once it was.
  expect(decided(less, { ...mine('5'), stays: $('0.6') }, terms)).toBe(less);
  expect(decided(less, mine('3'), terms)).toBe(less);
  expect(decided(heard(less, trade('sell', '25', '50'), 2), mine('3'), terms).want).toBe($('1.5'));
  expect(decided(copied, { ...mine('5'), stays: ZERO }, terms)).toMatchObject({ want: ZERO, follows: false });
});

// Catches: a position that a stop closed and that is bought again a second later, until the money is gone.
it('stays out of what its own stop has closed until the trader begins anew', () => {
  const gone = decided(opened(), mine('0', false), TWENTY);
  expect(gone).toMatchObject({ want: ZERO, follows: false, why: 'closed_here' });
  expect(decided(heard(gone, trade('buy', '10', '50'), 2), mine('0'), TWENTY).want).toBe(ZERO);
  const next = heard(heard(gone, trade('sell', '50', '50'), 2), trade('buy', '20', '0'), 3);
  expect(decided(next, mine('0'), TWENTY).want).toBe($('2'));
});

// Catches: a stop between two trades of theirs. Nobody asked in between, and the copy buys back what it lost because the trader sold a part, or added.
it('buys nothing back that it lost between two trades of theirs', () => {
  for (const next of [trade('sell', '10', '50'), trade('buy', '10', '50')])
    expect(decided(heard(opened(), next, 2), mine('0'), TWENTY)).toMatchObject({ want: ZERO, follows: false, why: 'closed_here' });
  // Half of it is gone. What is left goes down with theirs, and is never filled up while they sell.
  const less = heard(opened(), trade('sell', '10', '50'), 2);
  expect(decided(less, mine('2.5'), TWENTY)).toMatchObject({ want: $('2.5'), why: 'closed_here' });
  expect(decided(heard(opened(), trade('sell', '40', '50'), 2), mine('2.5'), TWENTY).want).toBe($('1'));
  // On the other side it is a new one of theirs, and is copied as any other.
  expect(decided(heard(opened(), trade('sell', '100', '50'), 2), mine('0'), TWENTY).want).toBe(-$('5'));
});

// Catches: a copy that keeps what it holds although nobody knows whether the trader still holds the same.
it('closes what it holds when nobody can say what the trader did in between', () => {
  const lost = decided(missed(opened(), $('50'), { atMs: 9, n: 2 }), mine('5'), TWENTY);
  expect(lost).toMatchObject({ want: ZERO, follows: false, why: 'missed' });
  expect(missed(opened(), ZERO, { atMs: 9, n: 2 })).toMatchObject({ follows: true, want: ZERO, why: null });
});

// Catches: a size worked out from money nobody knows.
it('copies nothing whose part nobody can work out', () => {
  const one = heard(begins(ZERO, 0, ZERO), { ...trade('buy', '50', '0'), theirMoney: null }, 1);
  expect(decided(one, mine('0'), TWENTY)).toMatchObject({ want: ZERO, why: 'money_unknown' });
  expect(decided(one, { ...mine('0'), market: null }, TWENTY).why).toBe('no_market');
});

import type { PublicAccount, PublicOrder, PublicSlicedOrder } from '@intafaced/account-reader';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { expect, test } from 'vitest';
import { leaves, leaving, mayLeave, withStop, type Leaves, type Sight } from './index.js';
import { luckOf, sightOf, wayOf, type Made } from './testing/replay.testkit.js';

/** $5,000 in trading, long 0.5 BTC from 50,000 at 10×, and a stop at 48,000. */
const at = (mark: number, stop = 48_000, shares = false): Made => ({
  cash: 5_000,
  shares,
  at: 0,
  slip: 0,
  trades: [{ coin: 'BTC', way: 1, size: 0.5, entry: 50_000, mark, stop, leverage: 10 }],
});
const ask = (made: Made, more: Partial<PublicAccount> = {}): Leaves => {
  const sight = sightOf(made);
  return leaves({ ...sight, account: { ...sight.account, ...more } }, wayOf(made));
};
const CENT = parseAmount('0.01');
const usd = (x: bigint | null): number | null => (x === null ? null : Number(formatAmount(x)));

test.each([false, true])('a price that rises with the same stop frees nothing more (one balance: %s)', (shares) => {
  const [low, high] = [ask(at(49_000, 48_000, shares)), ask(at(56_000, 48_000, shares))];
  expect(usd(low.amount)).toBeGreaterThan(1_100);
  expect(usd(low.amount)).toBeLessThan(1_300);
  expect(Math.abs(usd(high.amount)! / usd(low.amount)! - 1)).toBeLessThan(0.02);
  expect(high.held).toBe('trades');
});

test('it names the stop that lets more leave, and with that stop just so much may', () => {
  const made = at(56_000);
  const { arrives, next } = ask(made);
  expect(next).toMatchObject({ market: 'BTC', first: false, price: parseAmount('52000') });
  const sight = sightOf(made);
  const then: Sight = { ...sight, account: withStop(sight.account, 'BTC', next!.price) };
  expect(mayLeave(sight, wayOf(made), next!.amount)).toBe(false);
  expect(mayLeave(then, wayOf(made), next!.amount)).toBe(true);
  expect(next!.amount - parseAmount('1') - arrives!).toBe(next!.more);
  expect(usd(next!.more)).toBeGreaterThan(1_000);
});

const waits = (more: Partial<PublicOrder>): PublicOrder => ({
  id: 'waits',
  coin: 'ETH',
  side: 'buy',
  kind: 'limit',
  size: parseAmount('0.2'),
  price: parseAmount('1500'),
  trigger: null,
  triggersLimit: false,
  closesOnly: false,
  placedAtMs: 9,
  ...more,
});
/** The exact account of 31 December: $10,000, long 0.01172 BTC from 50,902 at 1× with a stop for all of it. */
const small: Made = {
  cash: 10_000,
  shares: true,
  at: 0,
  slip: 0,
  trades: [{ coin: 'BTC', way: 1, size: 0.01172, entry: 50_902, mark: 50_864, stop: 49_883, leverage: 1 }],
};
const lookAt = (made: Made, orders: readonly PublicOrder[], marks: Readonly<Record<string, number>> = { ETH: 1_800 }): Sight => {
  const sight = sightOf(made);
  const known = (id: string): bigint | null => sight.look.mark(id) ?? (marks[id] === undefined ? null : parseAmount(String(marks[id])));
  return { ...sight, look: { ...sight.look, mark: known }, account: { ...sight.account, orders } };
};
const FREE = { free: parseAmount('9103.01'), fee: parseAmount('1'), least: null, most: null };
const ALL = { ...FREE, free: parseAmount('10000') };

// Catches: all the free money of an account held back because one small order still waits.
test('a small trade with its stop and one waiting order let all the free money leave', () => {
  const sight = lookAt(small, [...sightOf(small).account.orders, waits({})]);
  expect(leaves(sight, FREE)).toMatchObject({ amount: FREE.free, held: 'free', kept: [] });
  expect(mayLeave(sight, FREE, FREE.free)).toBe(true);
});

test('without its stop a trade holds back what it is worth, a waiting order what it would cost, and each is named', () => {
  const sight = lookAt(small, [waits({})]);
  const { amount, kept } = leaves(sight, ALL);
  expect(kept.map(({ words }) => words)).toEqual([
    'Your BTC trade has no stop loss, so up to $600.60 stays behind it.',
    'Your waiting ETH order can open a trade, so up to $303.30 stays behind it.',
  ]);
  expect(usd(amount)).toBeLessThan(10_000 - 596.13 - 303.3);
  // Its loss since the entry is gone already, and the rest is a cent for a cent.
  expect(usd(amount)).toBe(9_095.65);
  expect(mayLeave(sight, ALL, amount!)).toBe(true);
  expect(mayLeave(sight, ALL, amount! + parseAmount('1'))).toBe(false);
});

test('only an order waits: nothing open shares the money, and still what it would cost stays', () => {
  const sight = lookAt({ ...small, trades: [] }, [waits({}), waits({ id: 'second', price: parseAmount('1400') })]);
  const { amount, kept } = leaves(sight, ALL);
  expect(kept.map(({ words }) => words)).toEqual(['Your 2 waiting ETH orders can open trades, so up to $586.38 stays behind them.']);
  expect(usd(amount)).toBe(10_000 - 586.38);
  expect(mayLeave(sight, ALL, amount!)).toBe(true);
  expect(mayLeave(sight, ALL, amount! + CENT)).toBe(false);
});

// Catches: nothing at all may leave while a small order is worked off in pieces, or what its pieces still need leaves and they find no money.
test('an order worked off in pieces holds back what its rest may cost, and everything where nobody says its size', () => {
  const works = (more: Partial<PublicSlicedOrder>): Sight => {
    const sight = lookAt(small, sightOf(small).account.orders);
    return { ...sight, account: { ...sight.account, slicedOrders: [{ id: 's', coin: 'ETH', closesOnly: false, ...more }] } };
  };
  const buys = works({ rest: { side: 'buy', size: parseAmount('1') } });
  const { amount, kept } = leaves(buys, ALL);
  // 1,800 and a tenth more, with the most a fee can be.
  expect(kept.map(({ words }) => words)).toEqual(['Your ETH order is still being worked, so up to $2,001.78 stays behind it.']);
  expect(mayLeave(buys, ALL, amount!)).toBe(true);
  expect(mayLeave(buys, ALL, amount! + CENT)).toBe(false);
  const free = leaves(works({ closesOnly: true }), ALL).amount!;
  expect(usd(free - amount!)).toBe(2_001.78);
  expect(leaves(works({}), ALL)).toMatchObject({ amount: 0n, reason: { what: 'works' } });
});

test('beside a trade without a stop, a waiting order for a coin counts as paid', () => {
  const coin = waits({ coin: 'BTC/USDC', size: parseAmount('0.06'), price: parseAmount('49000') });
  const [without, beside] = [leaves(lookAt(small, []), ALL), leaves(lookAt(small, [coin]), ALL)];
  expect(usd(without.amount! - beside.amount!)).toBeCloseTo(0.06 * 49_000 * 1.011, 1);
  expect(mayLeave(lookAt(small, [coin]), ALL, beside.amount! + CENT)).toBe(false);
});

test('a sold coin holds back what twice its price would cost, and nothing is said without its price', () => {
  const short: Made = { ...small, trades: [{ ...small.trades[0]!, way: -1, entry: 50_864 }] };
  const [one] = leaves(lookAt(short, []), ALL).kept;
  expect(usd(one!.amount)).toBeGreaterThan(596 * 1.2);
  expect(one!.words).toMatch(/^Your BTC trade has no stop loss, so up to \$[\d.]+ stays behind it in case the price doubles\.$/);
  const sells = waits({ side: 'sell', price: parseAmount('2000') });
  expect(leaves(lookAt(small, [...sightOf(small).account.orders, sells]), ALL).kept).toMatchObject([{ what: 'order', market: 'ETH' }]);
  expect(leaves(lookAt(small, [...sightOf(small).account.orders, sells], {}), ALL)).toMatchObject({
    amount: 0n,
    reason: { what: 'opens' },
  });
});

test('a trade without a stop that is worth more than the account lets nothing leave, and the stop that would is named', () => {
  const answer = ask(at(49_000), { orders: [] });
  expect(answer).toMatchObject({ amount: 0n, arrives: 0n, held: 'missing', reason: { what: 'no stop' }, next: { first: true } });
  expect(answer.kept).toMatchObject([{ what: 'trade', market: 'BTC' }]);
  expect(usd(answer.kept[0]!.amount)).toBeGreaterThan(24_500);
  expect(usd(answer.next!.amount)).toBeGreaterThan(50);
});

test('a trade with margin of its own can lose that margin and holds back nothing else', () => {
  const made = { ...small, trades: [{ ...small.trades[0]!, leverage: 10 }] };
  const sight = lookAt(made, []);
  const [place] = sight.account.places;
  const own = place!.positions.map((p) => ({ ...p, marginOwn: true, margin: parseAmount('59.6'), forcedClose: parseAmount('46358') }));
  const answer = leaves({ ...sight, account: { ...sight.account, places: [{ ...place!, positions: own }] } }, ALL);
  expect(answer.kept).toEqual([]);
  expect(usd(answer.amount)).toBeCloseTo(10_000 - 60.05, 1);
});

// Catches: the margin of such a trade taken off twice, because the one order that waits in its market names that market a second time.
test.each([1, -1])('a trade with margin of its own is held back once, also while an order waits in its market (way %s)', (way) => {
  const made = { ...small, trades: [{ ...small.trades[0]!, way, entry: 50_864, leverage: 10 }] };
  const forcedClose = parseAmount(way === 1 ? '46358' : '55260');
  const most = (orders: readonly PublicOrder[]) => {
    const sight = lookAt(made, orders);
    const [place] = sight.account.places;
    const positions = place!.positions.map((p) => ({ ...p, marginOwn: true, margin: parseAmount('59.6'), forcedClose }));
    const own: Sight = { ...sight, account: { ...sight.account, places: [{ ...place!, positions }] } };
    const { amount, kept } = leaves(own, ALL);
    expect(mayLeave(own, ALL, amount!)).toBe(true);
    expect(mayLeave(own, ALL, amount! + CENT)).toBe(false);
    return { amount: amount!, behind: kept.map((one) => one.amount) };
  };
  const inIt = waits({ coin: 'BTC', size: parseAmount('0.005'), price: parseAmount('40000') });
  // Without a stop, and with one for all of it.
  for (const orders of [[], sightOf(made).account.orders]) {
    const { amount, behind } = most([...orders, inIt]);
    expect(behind).toHaveLength(1);
    expect(amount + behind[0]!).toBe(parseAmount('9940.4'));
  }
  expect(most([])).toEqual({ amount: parseAmount('9940.4'), behind: [] });
});

test('an order that would make an open trade larger also holds back the margin the larger one needs', () => {
  const sight = lookAt(small, [
    ...sightOf(small).account.orders,
    waits({ coin: 'BTC', size: parseAmount('0.01'), price: parseAmount('50000') }),
  ]);
  const steps = [
    { from: 0n, maxLeverage: 40 },
    { from: parseAmount('700'), maxLeverage: 5 },
  ];
  const market = (id: string) => ({ ...sight.look.market(id)!, steps });
  const [one] = leaves({ ...sight, look: { ...sight.look, market } }, ALL).kept;
  // What it costs with its fee, and a tenth of both together.
  expect(usd(one!.amount)).toBeGreaterThan(505.5 + 0.1 * (500 + 596) - 0.0875 * 700);
});

// The law behind it, in plain numbers that share no line with the sums: whatever leaves, everything goes to its worst and the account still stands.
test('after the most has left, every bare trade and every waiting order can lose all it can, and nothing is closed by force', () => {
  const luck = luckOf(31);
  const between = (a: number, b: number): number => a + (b - a) * luck();
  const MOST = { BTC: 40, ETH: 25, SOL: 20 } as const;
  let [seen, tight] = [0, 0];
  for (let i = 0; i < 600; i += 1) {
    const cash = Math.floor(10 ** between(3, 5));
    const coins = (['BTC', 'ETH', 'SOL'] as const).filter(() => luck() < 0.6);
    const trades = coins.map((coin) => {
      const mark = Number(({ BTC: 50_000, ETH: 1_800, SOL: 90 }[coin] * between(0.8, 1.2)).toPrecision(5));
      return {
        coin,
        way: luck() < 0.7 ? 1 : -1,
        size: Number(((cash * between(0.01, 0.4)) / mark).toFixed(4)),
        entry: Number((mark * between(0.9, 1.1)).toPrecision(5)),
        mark,
        stop: 0,
        leverage: 1 + Math.floor(between(0, 10)),
      };
    });
    const made: Made = { cash, trades, shares: luck() < 0.5, at: 0, slip: 0 };
    const orders = coins.flatMap((coin, j) =>
      luck() < 0.5
        ? []
        : [
            waits({
              id: String(j),
              coin,
              side: luck() < 0.7 ? 'buy' : 'sell',
              size: parseAmount(((cash * between(0.01, 0.2)) / trades[j]!.mark).toFixed(4)),
              price: parseAmount((trades[j]!.mark * between(0.9, 1.1)).toPrecision(5)),
            }),
          ],
    );
    const sight = lookAt(made, orders);
    const { amount } = leaves(sight, { ...ALL, free: parseAmount(cash.toFixed(2)) });
    if (amount === null || amount === 0n) continue;
    seen += 1;
    // Every mix of up and down, with every waiting order filled first.
    for (let way = 0; way < 2 ** coins.length; way += 1) {
      let [money, needs] = [cash - usd(amount)!, 0];
      for (const [j, t] of trades.entries()) {
        const price = t.mark * (way & (2 ** j) ? 2 : 0.0001);
        let held = t.way * t.size;
        money += held * (price - t.entry);
        for (const o of orders.filter(({ coin }) => coin === t.coin)) {
          const [size, at] = [(o.side === 'buy' ? 1 : -1) * usd(o.size)!, usd(o.price)!];
          money += size * (price - at) - Math.abs(size) * at * 0.0045;
          held += size;
        }
        needs += (Math.abs(held) * price) / MOST[t.coin] / 2;
      }
      expect(money - needs, JSON.stringify({ made, way })).toBeGreaterThanOrEqual(-1e-6);
      if (money - needs < cash * 0.05) tight += 1;
    }
  }
  expect(seen).toBeGreaterThan(200);
  // Close enough to the edge to prove something.
  expect(tight).toBeGreaterThan(50);
});

test('what can’t be read is no zero', () => {
  const made = at(49_000);
  expect(leaves(sightOf(made), { ...wayOf(made), free: null })).toMatchObject({ amount: null, arrives: null, held: 'unread' });
  const { terms } = sightOf(made).account;
  expect(ask(made, { terms: { ...terms, loans: null } })).toMatchObject({ amount: null, held: 'unread' });
  expect(ask(made, { terms: { ...terms, marginMode: 'portfolio' } })).toMatchObject({ amount: null, held: 'unread' });
});

test('with nothing open, all that the exchange lets go may leave, as long as it is worth a withdrawal', () => {
  const made: Made = { ...at(49_000), trades: [] };
  expect(ask(made)).toMatchObject({ amount: parseAmount('5000'), arrives: parseAmount('4999'), held: 'free', next: null });
  const sight = sightOf(made);
  expect(leaves(sight, { ...wayOf(made), least: parseAmount('6000') })).toMatchObject({ amount: 0n, held: 'small' });
  expect(leaves(sight, { ...wayOf(made), most: parseAmount('100') })).toMatchObject({ amount: parseAmount('100'), held: 'free' });
  expect(leaves(sight, { ...wayOf(made), free: parseAmount('1') })).toMatchObject({ amount: 0n, arrives: 0n, held: 'small' });
});

test('up to the most every stop is reached, and past it the one that comes too late is named', () => {
  const made = at(56_000);
  const sight = sightOf(made);
  const { amount } = leaves(sight, wayOf(made));
  expect(leaving(sight, amount!)).toEqual({ is: 'holds', open: true });
  expect(leaving(sight, amount! + parseAmount('100'))).toEqual({
    is: 'breaks',
    over: parseAmount('100'),
    late: { market: 'BTC', stop: parseAmount('48000') },
  });
  expect(leaving({ ...sight, account: { ...sight.account, orders: [] } }, parseAmount('1'))).toEqual({ is: 'missing' });
  expect(leaving(sightOf({ ...made, trades: [] }), parseAmount('1'))).toEqual({ is: 'holds', open: false });
  const { account } = sight;
  expect(leaving({ ...sight, account: { ...account, terms: { ...account.terms, loans: null } } }, 1n)).toEqual({ is: 'unread' });
});

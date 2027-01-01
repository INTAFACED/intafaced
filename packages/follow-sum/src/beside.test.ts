import { SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { beside, type Beside, type Done, type Side } from './beside.js';
import { ready, run } from './run.js';
import type { Order } from './types.js';
import { $, dice, TERMS, world } from './world.testkit.js';

let nth = 0;
const did = (side: 'buy' | 'sell', size: string, price: string, fill: string | null, more: Partial<Done> = {}): Done => ({
  coin: 'BTC',
  side,
  size: $(size),
  price: $(price),
  fee: ZERO,
  atMs: (nth += 1),
  fill,
  ...more,
});
const orders = (...all: readonly Done[]): Side => ({ orders: all, funding: ZERO });
const against = (page: Side, copy: Side, price = '100', whyNot = 'limit'): Beside =>
  beside({ page, copy }, { prices: new Map([['BTC', $(price)]]), whyNot: () => whyNot, own: () => 'stop' });
const plain = ({ reasons }: Beside) => reasons.map(({ why, amount }) => [why, amount]);

// Catches: a difference put down to the wrong thing, or with the wrong sign.
it('names what each kind of difference took or brought', () => {
  const page = orders(did('buy', '2', '100', 'a'), did('sell', '2', '130', 'b'));
  expect(against(page, orders(did('buy', '2', '100', 'a'), did('sell', '2', '130', 'b')))).toEqual({
    copy: $('60'),
    page: $('60'),
    reasons: [],
  });
  // Bought at a dollar more and sold at two less, for each of the two.
  expect(plain(against(page, orders(did('buy', '2', '101', 'a'), did('sell', '2', '128', 'b'))))).toEqual([['price', $('-6')]]);
  // The way in was refused, so the way out is missing as well.
  expect(plain(against(page, orders()))).toEqual([['limit', $('-60')]]);
  expect(plain(against(orders(did('buy', '2', '100', 'a'), did('sell', '2', '70', 'b')), orders()))).toEqual([['limit', $('60')]]);
  // A stop took it at 90, and the trader sold at 130.
  expect(plain(against(page, orders(did('buy', '2', '100', 'a'), did('sell', '2', '90', null, { atMs: page.orders[0]!.atMs }))))).toEqual([
    ['stop', $('-80')],
  ]);
  // The exchange took it by force at 40, and covered 15 of the loss or kept 5 of the money behind it. Both belong to that reason.
  for (const [settled, all] of [
    ['15', '-165'],
    ['-5', '-185'],
  ] as const) {
    const forced = against(
      page,
      orders(did('buy', '2', '100', 'a'), did('sell', '2', '40', null, { atMs: page.orders[0]!.atMs, settled: $(settled) })),
    );
    expect(plain(forced)).toEqual([['stop', $(all)]]);
    expect(forced.copy).toBe($(all) + $('60'));
  }
  // Half of it filled, at a worse price: the two parts stand apart.
  const half = against(page, orders(did('buy', '1', '110', 'a'), did('sell', '1', '130', 'b')), '100', 'partly');
  expect(plain(half)).toEqual([
    ['partly', $('-30')],
    ['price', $('-10')],
  ]);
  const paid = { orders: page.orders.map((one) => ({ ...one, fee: $('0.5') })), funding: $('-3') };
  expect(plain(against(page, paid))).toEqual([
    ['funding', $('-3')],
    ['fees', $('-1')],
  ]);
});

// Catches: a miss from last week, or a size that is a hair different, that takes the name of everything the two did since.
it('each reason keeps its own part of the position, until the trader is out of it', () => {
  const page = orders(
    did('buy', '1', '100', 'a'),
    did('buy', '1', '50', 'x', { coin: 'ETH' }),
    did('sell', '1', '120', 'b'),
    did('buy', '1', '100', 'c'),
    did('sell', '1', '110', 'd'),
  );
  const copy = orders(did('buy', '1', '51', 'x', { coin: 'ETH' }), did('buy', '1', '103', 'c'), did('sell', '1', '110', 'd'));
  const prices = new Map([
    ['BTC', $('100')],
    ['ETH', $('60')],
  ]);
  const got = beside({ page, copy }, { prices, whyNot: (fill) => `missed ${fill}`, own: () => 'stop' });
  expect(plain(got)).toEqual([
    ['missed a', $('-20')],
    ['price', $('-4')],
  ]);
});

// Catches: a small difference in size that hides behind itself what the limits refused later in the same position.
it('two reasons in one position stand apart', () => {
  const page = orders(did('buy', '1', '100', 'a'), did('buy', '1', '110', 'b'), did('sell', '1', '120', 'c'), did('sell', '1', '130', 'd'));
  // A tenth more at first, and the second one was refused. It went out with them each time, by the same part.
  const copy = orders(did('buy', '1.1', '100', 'a'), did('sell', '0.55', '120', 'c'), did('sell', '0.55', '130', 'd'));
  const why = new Map([
    ['a', 'size'],
    ['b', 'limit'],
  ]);
  const prices = new Map([['BTC', $('999')]]);
  const got = beside({ page, copy }, { prices, whyNot: (fill) => why.get(fill) ?? 'other', own: () => 'stop' });
  expect([got.page, got.copy]).toEqual([$('40'), $('27.5')]);
  expect(plain(got)).toEqual([
    ['limit', $('-15')],
    ['size', $('2.5')],
  ]);
});

/** The same without any reasons: what came in and went out, and what is left at the last price. */
function worthOf({ orders, funding }: Side, prices: ReadonlyMap<string, Amount>): bigint {
  let whole = funding * SCALE;
  for (const { coin, side, size, price, fee } of orders)
    whole += (side === 'buy' ? size : -size) * ((prices.get(coin) ?? ZERO) - price) - fee * SCALE;
  return whole / SCALE;
}

// Catches: a cent between the two that no reason names, whatever went wrong on the way. The second sum knows nothing of reasons.
it('the reasons add up to the whole difference, for copies in which anything can go wrong', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 60; seed += 1) {
    const [roll, tape, told] = [dice(seed * 7), world(seed), new Array<Order>()];
    run(ready(tape), TERMS, { tell: (order) => void told.push(order) });
    const page: Done[] = told.map(({ coin, side, size, price, fee, atMs, fillId }) => ({
      coin,
      side,
      size,
      price,
      atMs,
      fill: fillId,
      fee,
    }));
    const held = new Map<string, Amount>();
    const copy: Done[] = [];
    for (const order of page) {
      const has = held.get(order.coin) ?? ZERO;
      const luck = roll(20);
      const size = luck === 0 ? ZERO : luck === 1 ? order.size / 3n : order.size;
      if (size !== ZERO) copy.push({ ...order, size, price: (order.price * BigInt(9_990 + roll(21))) / 10_000n, fee: size / 990n });
      const now = has + (order.side === 'buy' ? size : -size);
      held.set(order.coin, now);
      if (roll(25) !== 0 || now === ZERO) continue;
      copy.push({ ...order, atMs: order.atMs + 1, fill: null, side: now > ZERO ? 'sell' : 'buy', size: now > ZERO ? now : -now });
      held.set(order.coin, ZERO);
    }
    const prices = new Map([...tape.bars].map(([coin, bars]) => [coin, bars[0]?.rows.at(-1)?.close ?? ZERO]));
    const [ofPage, ofCopy] = [
      { orders: page, funding: BigInt(-roll(1_000)) * SCALE },
      { orders: copy, funding: BigInt(-roll(1_000)) * SCALE },
    ];
    const got = beside({ page: ofPage, copy: ofCopy }, { prices, whyNot: () => 'refused', own: () => 'stop' });
    expect(got.reasons.reduce((all, { amount }) => all + amount, ZERO)).toBe(got.copy - got.page);
    for (const [is, should] of [
      [got.page, worthOf(ofPage, prices)],
      [got.copy, worthOf(ofCopy, prices)],
    ] as const)
      // Each reason is cut at the eighteenth digit.
      expect(is - should < 12n && should - is < 12n, `${seed}: ${is} and ${should}`).toBe(true);
    for (const { why } of got.reasons) seen.add(why);
  }
  expect([...seen].sort()).toEqual(['ended', 'fees', 'funding', 'price', 'refused', 'stop']);
});

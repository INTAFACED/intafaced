import { describe, expect, it } from 'vitest';
import type { Dec, WhatIf } from '../plug.ts';
import { add, cmp, mul, sub } from './dec.ts';
import { ifMoved, withWaits, type Coin, type Waits } from './if-moved.ts';

const NOTHING = (): WhatIf => ({ equity: null, openProfit: '0', free: null, positions: [] });
const xrp = (amount: Dec, waits: readonly Waits[], price: Dec = '0.8'): Coin => ({
  asset: 'XRP',
  market: 'XRP-USDC',
  amount,
  price,
  value: mul(amount, price, 'half-up'),
  waits,
});
const at = (one: Coin, move: Dec, to: Dec | null = null) => ifMoved(NOTHING, [], [one], move, [], to);

// Catches: a coin told as falling past the stop that sells it, or rising past the sale that waits, and a buy that fills on the way left out.
describe('what waits on a coin fills on the way there', () => {
  it('a stop sells at its price, whatever comes after it', () => {
    const own = xrp('9993', [
      { what: 'stop', price: '0.65', size: '9993' },
      { what: 'sell', price: '0.95', size: '9993' },
    ]);
    // 9,993 × (0.65 − 0.80), and not × (0.50 − 0.80)
    const down = at(own, '-0.375', '0.5');
    expect(down.change).toBe('-1498.95');
    expect(down.own).toEqual([expect.objectContaining({ ends: 'stop', left: '0' })]);
    // 9,993 × (0.95 − 0.80), and not × (1 − 0.80)
    const up = at(own, '0.25', '1');
    expect(up.change).toBe('1498.95');
    expect(up.own[0]!.ends).toBe('target');
    // On neither side of the two nothing is sold.
    expect(at(own, '-0.1')).toMatchObject({ change: '-799.44', own: [] });
  });
  it('a buy that waits counts from its own price, also of a coin nobody has yet', () => {
    const [none] = withWaits(
      [],
      [{ market: 'XRP-USDC', side: 'buy', price: '0.65', size: '153' }],
      [],
      () => 'XRP',
      () => '0.8',
    );
    // 153 × (0.50 − 0.65)
    expect(at(none!, '-0.375', '0.5')).toMatchObject({
      change: '-22.95',
      own: [{ asset: 'XRP', left: '153', met: [{ what: 'buy', makes: '-22.95' }] }],
    });
    expect(at(none!, '-0.1')).toMatchObject({ change: '0', own: [] });
  });
  it('at nothing all of it is gone, to the last cent', () => {
    expect(at(xrp('9993', []), '-1').change).toBe('-7994.4');
    expect(at(xrp('9993', []), '-1', '0').change).toBe('-7994.4');
  });
  it('an order at exactly the price that was named is met, also where the coin stands a little beside its future', () => {
    const own = xrp('10', [{ what: 'stop', price: '0.5', size: '10' }], '0.8004');
    expect(at(own, '-0.375', '0.5').own[0]?.ends).toBe('stop');
  });
  it('coins that are lent out keep falling, and what is owed of a coin falls with it', () => {
    const with_ = (amount: Dec, lent: Dec) =>
      withWaits(
        [
          {
            asset: 'XRP',
            where: 'trading',
            amount,
            price: '0.8',
            value: mul(amount, '0.8', 'half-up'),
            loan: { amount: lent, value: null },
          },
        ],
        [],
        [{ market: 'XRP-USDC', price: '0.7', size: '100' }],
        () => 'XRP',
        () => null,
      )[0]!;
    // 100 at hand are sold at 0.70, the 50 beside them stand at 0.60: 100 × −0.10 and 50 × −0.20
    expect(at(with_('150', '50'), '-0.25')).toMatchObject({ change: '-20', own: [{ left: '50', cash: '70' }] });
    // 100 are sold at 0.70 and 60 of them are owed: at 0.60 those cost less to give back
    expect(at(with_('40', '-60'), '-0.25')).toMatchObject({ change: '2', own: [{ left: '-60', cash: '70' }] });
  });
  it('coins that lie outside the trading account keep falling: nothing there can sell them', () => {
    const all = withWaits(
      [
        { asset: 'XRP', where: 'wallet', amount: '100', price: '0.8', value: '80' },
        { asset: 'XRP', where: 'trading', amount: '100', price: '0.8', value: '80' },
      ],
      [],
      [{ market: 'XRP-USDC', price: '0.7', size: '100' }],
      () => 'XRP',
      () => null,
    );
    expect(ifMoved(NOTHING, [], all, '-0.5').change).toBe('-50');
  });
});

// The invariant: coins and dollars on the way are neither made nor lost. What is left there, with what was got and paid, is the change; and never is more sold than there is.
it('adds up for any stops, sales and buys', () => {
  let seed = 7;
  const next = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
  for (let round = 0; round < 400; round++) {
    const amount = String(next(50)),
      waits = Array.from({ length: next(6) }, (): Waits => ({
        what: (['buy', 'sell', 'stop'] as const)[next(3)]!,
        price: `${1 + next(20)}.${next(10)}`,
        size: `${next(30)}.${1 + next(9)}`,
      }));
    const coin = xrp(amount, waits, '10'),
      to = String(1 + next(20)),
      move = sub(mul(to, '0.1', 'half-up'), '1'),
      x = at(coin, move, to),
      one = x.own[0];
    if (!one) {
      expect(x.change).toBe(mul(amount, sub(to, '10'), 'half-up'));
      continue;
    }
    expect(cmp(one.left, '0')).not.toBe(-1);
    let [left, dollars]: Dec[] = [amount, '0'];
    for (const met of one.met) {
      left = met.what === 'buy' ? add(left!, met.size) : sub(left!, met.size);
      dollars =
        met.what === 'buy' ? sub(dollars!, mul(met.size, met.price, 'half-up')) : add(dollars!, mul(met.size, met.price, 'half-up'));
      expect(cmp(left, '0')).not.toBe(-1);
    }
    expect(one.left).toBe(left);
    expect(one.cash).toBe(dollars);
    expect(x.change).toBe(sub(add(mul(left!, to, 'half-up'), dollars!), mul(amount, '10', 'half-up')));
  }
});

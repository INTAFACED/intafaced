import { parseAmount as $, type Amount } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { fillDelta, orderSameMsFills } from './in-order.js';
import type { RealFill } from './types.js';

let id = 0;
const fill = (size: string, before: Amount, atMs = 1, coin = 'BTC'): RealFill => ({
  id: String((id += 1)),
  orderId: '1',
  coin,
  side: size.startsWith('-') ? 'sell' : 'buy',
  price: $('100'),
  size: $(size.replace('-', '')),
  before,
  made: null,
  taker: true,
  fee: $('0'),
  feeCoin: 'USDC',
  liquidates: false,
  atMs,
});
/** Trades one after the other, and the same ones mixed up. */
const made = (sizes: readonly string[], held = '0', atMs = 1): RealFill[] => {
  let now = $(held);
  return sizes.map((size) => {
    const one = fill(size, now, atMs);
    now += fillDelta(one);
    return one;
  });
};
const mixed = (fills: readonly RealFill[]): RealFill[] =>
  [...fills].sort((a, b) => ((Number(a.id) * 7919) % 1009) - ((Number(b.id) * 7919) % 1009));
const isWhole = (fills: readonly RealFill[]): boolean =>
  fills.every((one, i) => i === 0 || fills[i - 1]!.before + fillDelta(fills[i - 1]!) === one.before);

// Catches: one big order that eats through the book, told as hundreds of trades of one millisecond, read as if some of them were missing.
it('puts five thousand trades of one millisecond in order, and quickly', () => {
  const all = made(Array.from({ length: 5_000 }, (_, n) => (n % 3 ? '0.5' : '-0.25')));
  const began = performance.now();
  const got = orderSameMsFills(mixed(all));
  expect(performance.now() - began).toBeLessThan(1_000);
  expect(got).toHaveLength(5_000);
  expect(isWhole(got)).toBe(true);
  expect(new Set(got.map((one) => one.id)).size).toBe(5_000);
});

it('goes in and out through the same sizes, and ends where they ended', () => {
  for (const sizes of [
    ['1', '-1', '1', '-1', '2'],
    ['1', '1', '-1', '-1', '-1', '1'],
    ['-3', '1', '1', '1', '1', '-1'],
  ]) {
    const all = made(sizes, '5');
    const got = orderSameMsFills(mixed(all));
    expect(isWhole(got)).toBe(true);
    expect(got).toHaveLength(sizes.length);
  }
});

// Catches: a round trip within one millisecond begun in its middle, which then fits nothing that came before.
it('begins a round trip where the trade before it ended', () => {
  const [first, ...round] = [...made(['2'], '0', 1), ...made(['1', '-3', '2'], '2', 2)];
  const got = orderSameMsFills([round[1]!, round[2]!, first!, round[0]!]);
  expect(got.map((one) => one.id)).toEqual([first, ...round].map((one) => one!.id));
});

it('leaves two markets and two moments apart, and hides no trade when one is missing', () => {
  const [btc, eth] = [made(['1', '1', '1']), made(['5', '-4'], '1').map((one) => ({ ...one, coin: 'ETH' }))];
  const got = orderSameMsFills([eth[1]!, btc[2]!, eth[0]!, btc[0]!, btc[1]!, fill('9', $('3'), 0)]);
  expect(got[0]!.atMs).toBe(0);
  expect(got.filter(({ coin, atMs }) => coin === 'BTC' && atMs === 1)).toEqual(btc);
  expect(got.filter(({ coin }) => coin === 'ETH')).toEqual(eth);
  expect(orderSameMsFills([btc[2]!, btc[0]!])).toHaveLength(2);
});

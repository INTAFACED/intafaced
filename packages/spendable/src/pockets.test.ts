import { parseAmount } from '@intafaced/money-math';
import { expect, test } from 'vitest';
import { payFrom, spendable, type Pockets } from './index.js';
import { luckOf } from './testing/replay.testkit.js';

const $ = parseAmount;
const spending = (balance: string, held = '0', bills = '0') => ({ balance: $(balance), held: $(held), bills: $(bills) });

test('what a shop holds, what is put aside for a bill and what is signed away can’t be spent twice', () => {
  const answer = spendable({ spending: spending('100', '20', '30'), savings: $('5'), wallet: { balance: $('40'), promised: $('15') } });
  expect(answer).toMatchObject({ now: $('80'), card: $('55'), unread: [] });
});

test('a pocket that can’t be read is named, and never counted as nothing', () => {
  expect(spendable({ spending: null })).toMatchObject({ now: null, card: null, unread: ['spending'] });
  const half: Pockets = { spending: spending('10'), savings: null, wallet: null };
  expect(spendable(half)).toMatchObject({ now: $('10'), card: $('10'), unread: ['savings', 'wallet'] });
  expect(payFrom(half, $('11'), 'own')).toEqual({ is: 'unread', pockets: ['savings', 'wallet'] });
  expect(payFrom(half, $('10'), 'own').is).toBe('pays');
  // A card has nowhere to take it from.
  expect(spendable({ spending: null, savings: $('9') }).card).toBeNull();
  expect(payFrom({ spending: null, savings: $('9') }, $('1'), 'card')).toEqual({ is: 'unread', pockets: ['spending'] });
});

test('a shop that collected more than it held is paid back before anything else', () => {
  const owes: Pockets = { spending: spending('-3'), savings: $('10') };
  expect(spendable(owes)).toMatchObject({ now: $('7'), card: $('7') });
  expect(payFrom(owes, $('7'), 'card')).toEqual({ is: 'pays', from: [{ pocket: 'savings', amount: $('7') }] });
  expect(payFrom(owes, $('7.01'), 'card')).toEqual({ is: 'short', short: $('0.01') });
  expect(spendable({ spending: spending('-3') })).toMatchObject({ now: 0n, card: 0n });
});

// Catches: a number on the screen that a payment then refuses, or a payment above it that passes.
test('the number is paid to the cent from any pockets, and one cent more is refused', () => {
  const luck = luckOf(7);
  const cents = (most: number, from = 0): bigint => $((Math.floor(from + luck() * (most - from)) / 100).toFixed(2));
  for (let i = 0; i < 1_000; i += 1) {
    const balance = cents(200_000, -20_000);
    const pockets: Pockets = {
      spending: { balance, held: balance > 0n ? cents(5_000) : 0n, bills: cents(5_000) },
      ...(luck() < 0.7 ? { savings: cents(90_000) } : {}),
      ...(luck() < 0.7 ? { wallet: { balance: cents(90_000), promised: cents(30_000) } } : {}),
    };
    const { now, card } = spendable(pockets);
    for (const [by, all] of [
      ['own', now],
      ['card', card],
    ] as const) {
      // prettier-ignore
      if (all! > 0n) {
        const paid = payFrom(pockets, all!, by);
        if (paid.is !== 'pays') throw new Error(`refused ${all}`);
        expect(paid.from.reduce((sum, { amount }) => sum + amount, 0n)).toBe(all);
        expect(paid.from.every(({ amount }) => amount > 0n)).toBe(true);
      }
      expect(payFrom(pockets, all! + $('0.01'), by).is).toBe('short');
    }
  }
});

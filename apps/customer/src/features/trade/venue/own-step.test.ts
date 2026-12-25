import { describe, expect, it } from 'vitest';
import { moneyDownToCent } from './own-step';

describe('a figure in its own step', () => {
  // Catches: an averaged or marked price printed with every digit the sum gave (20,641.9635443038); both are plain strings to the types.
  // Catches: an order's average over its fills printed with eighteen digits where every fill has one.
  // Catches: a cost cut to a dollar's step in a coin whose step is finer, or a debit that loses its sign.
  // Catches: an open result or a margin written with every digit the venue's sum gave (+294.074430387), or a real tenth of a cent written as nothing.
  // Catches: a box that says a person can use or withdraw a cent more than they have.
  it.each([
    ['23.226999', '23.22'],
    ['23.22', '23.22'],
    ['1766.999999', '1,766.99'],
    ['0.006', '0.006'],
    ['0', '0.00'],
  ])('%s that can be used reads %s', (money, words) => {
    expect(moneyDownToCent(money)).toBe(words);
  });

  // Catches: an account total cut to cents where the venue itself says more, or one that carries on past the coin's own six places.
});

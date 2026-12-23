import { describe, expect, it } from 'vitest';
import { amountAtStep, averageAtStep, moneyAtCent, moneyAtStep, moneyDownToCent, priceAtTick } from './own-step';

describe('a figure in its own step', () => {
  // Catches: an averaged or marked price printed with every digit the sum gave (20,641.9635443038); both are plain strings to the types.
  it.each([
    ['20641.9635443038', '0.1', '20,642'],
    ['20641.9635443038', '0.5', '20,642'],
    ['59000', '0.1', '59,000'],
    ['58814.5', '0.1', '58,814.5'],
    ['0.0000004', '0.01', '0.0000004'],
    ['58814.52', null, '58,814.52'],
  ])('%s on a tick of %s reads %s', (price, tick, words) => {
    expect(priceAtTick(price, tick)).toBe(words);
  });

  // Catches: an order's average over its fills printed with eighteen digits where every fill has one.
  it('an average is as fine as the finest price in it', () => {
    expect(averageAtStep('61500.333333333333333333', ['61500', '61501.5'])).toBe('61,500.3');
    expect(averageAtStep('61500.333333333333333333', ['61500', '61501'])).toBe('61,500');
    expect(averageAtStep('61500.5', [])).toBe('61,501');
  });

  // Catches: a cost cut to a dollar's step in a coin whose step is finer, or a debit that loses its sign.
  it.each([
    ['58.843000123456789', 'USDC', '58.843'],
    ['0.000003512345678901', 'BTC', '0.00000351'],
    ['-12.3456789', 'USDC', '-12.345679'],
    ['0.0000000004', 'USDC', '0.0000000004'],
    ['58.8430000000', 'USDC', '58.843'],
    ['114.0000000000', 'USDC', '114'],
  ])('%s %s reads %s', (amount, asset, words) => {
    expect(amountAtStep(amount, asset)).toBe(words);
  });

  // Catches: an open result or a margin written with every digit the venue's sum gave (+294.074430387), or a real tenth of a cent written as nothing.
  it.each([
    ['294.074430387', '294.07'],
    ['-6.768973076923076923', '-6.77'],
    ['5', '5.00'],
    ['0.0012', '0.0012'],
    ['0.001234567891', '0.001235'],
    ['0', '0.00'],
  ])('%s of money reads %s', (money, words) => {
    expect(moneyAtCent(money)).toBe(words);
  });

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
  it.each([
    ['1769.417', '1,769.417'],
    ['-0.017', '-0.017'],
    ['5', '5.00'],
    ['294.0744303876', '294.07443'],
  ])('an account total of %s reads %s', (money, words) => {
    expect(moneyAtStep(money)).toBe(words);
  });
});

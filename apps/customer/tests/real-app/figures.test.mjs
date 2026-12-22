import { expect, it } from 'vitest';
import { differs, figureOf, sumOf } from './figures.mjs';

// Catches: the judge of every money figure on a screen turning lenient (a wrong last digit, a lost minus, an unknown read as
// zero, a cut "60K"), which would let each walk that uses it pass on a wrong amount. No type or walk would show that.
it('a shown figure passes only when it is the exact one, rounded at most at its last digit', () => {
  const said = (text, exact, atLeast) => differs(figureOf(text), exact, atLeast);
  for (const [text, exact, atLeast] of [
    ['60,010.50 USDC', '60010.5'],
    ['−$12.35', '-12.3456'],
    ['12.34', '12.3456'],
    ['10x, Isolated', '10', 'all'],
    ['0.10 BTC', '0.1', 'all'],
    ['0', '0'],
  ])
    expect(said(text, exact, atLeast), text).toBeNull();
  for (const [text, exact, atLeast] of [
    ['60,010.52', '60010.5'],
    ['12.35', '-12.3456'],
    ['12', '12.3456'],
    ['0.1', '0.1001', 'all'],
    ['not known', '0'],
    ['none', '12.3'],
  ])
    expect(said(text, exact, atLeast), text).not.toBeNull();
});

it('two figures in one place, or one cut short, are refused, and an unknown part makes a sum unknown', () => {
  expect(() => figureOf('60,010.5 (1.2%)')).toThrow(/mark each one/);
  expect(() => figureOf('60.1K')).toThrow(/cut short/);
  expect(sumOf([figureOf('3.0005 USDC'), figureOf('0.3 USDC')]).value).toBe('3.3005');
  expect(sumOf([figureOf('3'), figureOf('not known')]).value).toBe(null);
});

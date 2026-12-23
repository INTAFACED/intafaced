import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '../../venue-api';
import { accountLeverage, closesNow, partClosed, readKeep } from './keep-size';

const position = (symbol: string, size: string, markPrice: string) => ({ symbol, side: 'long', size, markPrice }) as VenuePosition;

describe('what a typed size keeps', () => {
  // Catches: "50" or a percentage read as the wrong size, or a rounding that keeps more than was typed: the close would be the wrong
  // amount of somebody's coin, and every string here is a valid one to types and schemas.
  it.each([
    ['0.1', '0.1'],
    ['.1', '0.1'],
    ['0.', '0'],
    ['0', '0'],
    ['50%', '0.125'],
    ['33 %', '0.082'],
    ['33.5%', '0.083'],
    ['0%', '0'],
    ['100%', '0.25'],
    ['0.2499', '0.249'],
    ['0.25', '0.25'],
  ])('%s of 0.25 keeps %s', (typed, keep) => {
    expect(readKeep({ typed, of: '0.25' }, '0.001')).toEqual({ ok: true, keep });
  });

  // Catches: a size above what is held, or a typo, taken for a size: a position can only shrink here.
  it.each([
    ['0.2501', 'more'],
    ['25', 'more'],
    ['101%', 'more'],
    ['-0.1', 'unreadable'],
    ['1e-1', 'unreadable'],
    ['0,1', 'unreadable'],
    ['', 'unreadable'],
    ['%', 'unreadable'],
  ])('refuses "%s"', (typed, why) => {
    expect(readKeep({ typed, of: '0.25' }, '0.001')).toEqual({ ok: false, why });
  });
});

// Catches: a fill in between making the close larger than what is over, or selling again what is already gone.
it('closes only what is over the size kept, as the position stands now', () => {
  expect([closesNow({ size: '0.25' }, '0.1'), closesNow({ size: '0.18' }, '0.1')]).toEqual(['0.15', '0.08']);
  expect([closesNow({ size: '0.1' }, '0.1'), closesNow({ size: '0.05' }, '0.1')]).toEqual([null, null]);
  expect(closesNow({ size: '0.25' }, '0')).toBe('0.25');
  expect([partClosed({ size: '0.25' }, '0.25'), partClosed({ size: '0.25' }, '0.2499'), partClosed({ size: '1000' }, '0.1')]).toEqual([
    100, 99, 1,
  ]);
});

// Catches: a leverage that reads lower than it is, or one drawn from a price or an account value that isn't known.
it('gives the account’s leverage before and after, rounded up, or no figure', () => {
  const held = [position('BTC', '0.25', '60000'), position('ETH', '3', '3000')];
  expect(accountLeverage(held, '7000')).toBe('3.5');
  expect(accountLeverage(held, '7000', ({ symbol, size }) => (symbol === 'BTC' ? '0' : size))).toBe('1.3');
  expect([accountLeverage(held, null), accountLeverage(held, '0'), accountLeverage([position('BTC', '1', '0')], '10')]).toEqual([
    null,
    null,
    null,
  ]);
});

import { expect, it } from 'vitest';
import type { Known } from '../../plug.ts';
import type { Line, Soon } from '../../plug/lines.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import { cell } from '../cell.ts';
import { createSaid } from './said.ts';

const is = <T>(value: T): Known<T> => ({ is: 'known', value, at: 0 }),
  safe = (some: Partial<SafeMoneyStatus>): Known<SafeMoneyStatus> =>
    is({ target: '4000', outsideSafe: '0', inTransitToSafe: '0', shortfall: null, ...some } as SafeMoneyStatus),
  told = (money: Known<SafeMoneyStatus>, soon: Soon = 'no', line: Line | null = null) => {
    const said = createSaid({ now: cell(is(line)), soon: cell(is(soon)) }, cell(money)).read();
    return said.is === 'known' ? said.value : said.is;
  };

// Catches: a next visit without the place for the card, so that everything under it moves when the shortfall comes (#19820).
it('remembers for the next visit that safe money was short, though no sentence stood there', () => {
  expect(told(safe({ shortfall: '4000' }))).toBe(true);
  expect(told(safe({ shortfall: '4000' }), 'maybe')).toBe(true);
  expect(told(safe({ outsideSafe: '4000', shortfall: '0' }))).toBe(false);
  expect(told(safe({ target: null }))).toBe(false);
});
it('says nothing new while nobody can tell', () => {
  expect(told({ is: 'loading' })).toBe('loading');
  expect(told(safe({ shortfall: '4000', coming: true }))).toBe('loading');
  expect(told(safe({ outsideSafe: null }))).toBe('loading');
  expect(told({ is: 'unknown', why: 'TEST' })).toBe('loading');
  expect(told(safe({ target: null }), 'maybe')).toBe('loading');
  expect(told({ is: 'loading' }, 'no', { id: 'leave:BTC-PERP' } as Line)).toBe(true);
});

import { expect, it } from 'vitest';
import type { Holding, Known } from '../../plug.ts';
import type { Gap } from '../../plug/money.ts';
import { saleBalance } from './pieces.tsx';

const read = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 0 });
const sale = (holdings: Known<readonly Holding[]>, gaps: Known<readonly Gap[]> = read([])) => saleBalance(holdings, gaps, 'BTC').free;

// Catches: both sell forms claiming “You have 0 BTC” before trading was read and offering fractions of that zero.
it('only offers a balance from a fresh trading read, including a genuine zero', () => {
  const btc = { asset: 'BTC', where: 'trading', amount: '0.25', free: '0.25' } as Holding;
  expect(sale({ is: 'loading' })).toBeNull();
  expect(sale({ is: 'unknown', why: 'offline' })).toBeNull();
  expect(sale({ is: 'old', value: [btc], at: 0 })).toBeNull();
  expect(sale(read([]), { is: 'loading' })).toBeNull();
  expect(sale(read([]), read([{ id: 'trading' } as Gap]))).toBeNull();
  expect(sale(read([]))).toBe('0');
  const rows: Holding[] = [
    { ...btc, where: 'wallet' },
    { ...btc, onItsWay: true },
    { ...btc, amount: '1.5', free: '1.5' },
  ];
  expect(sale(read(rows))).toBe('1.5');
});

// Catches: "All of it" filling in what a loan or a waiting order holds, so that Review stays off (#22738).
it('offers shares of what is free to sell, and says both where that is less', () => {
  const btc = { asset: 'BTC', where: 'trading', amount: '1.5' } as Holding;
  const of = (one: Holding) => saleBalance(read([one]), read([]), 'BTC');
  expect(of({ ...btc, free: '0.4' })).toEqual({ free: '0.4', all: '1.5', words: 'You have 1.5 BTC, 0.4 free to sell' });
  expect(of({ ...btc, free: '0' })).toEqual({ free: '0', all: '1.5', words: 'You have 1.5 BTC, 0 free to sell' });
  expect(of({ ...btc, free: '1.50' })).toEqual({ free: '1.50', all: '1.5', words: 'You have 1.5 BTC' });
  expect(of(btc)).toEqual({ free: null, all: '1.5', words: 'You have 1.5 BTC' });
});

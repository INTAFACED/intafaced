import { expect, it } from 'vitest';
import type { Draft, Market, Quote } from '../plug.ts';
import { aboutSize } from './about-size.ts';

const some = <T>(one: Partial<T>): T => one as T;
const eth = some<Market>({ id: 'ETH-PERP', base: 'ETH', sizeStep: '0.0001' }),
  now = some<Quote>({ mark: '1538.4' });
const trade = (more: object = {}): Draft =>
  some<Draft>({
    do: 'open',
    market: 'ETH-PERP',
    side: 'long',
    size: { in: 'risk', amount: '100' },
    kind: 'market',
    stop: '1516',
    target: '1590',
    ...more,
  } as Partial<Draft>);

// Catches: a visitor told a size that would lose more than they said.
it('is the size that loses no more than was said, from the price of now or of the limit', () => {
  expect(aboutSize(trade(), eth, now)).toEqual({ size: '4.4642', stop: '1516', risk: '100' });
  expect(aboutSize(trade({ side: 'short', stop: '1563.4' }), eth, now)?.size).toBe('4');
  expect(aboutSize(trade({ kind: 'limit', price: '1526' }), eth, now)?.size).toBe('10');
});
it('says nothing where it can’t be known', () => {
  expect(aboutSize(trade(), eth, null)).toBeNull();
  expect(aboutSize(trade(), undefined, now)).toBeNull();
  expect(aboutSize(trade({ stop: 'none' }), eth, now)).toBeNull();
  expect(aboutSize(trade({ stop: '1540' }), eth, now)).toBeNull();
  expect(aboutSize(trade({ size: { in: 'quote', amount: '100' } }), eth, now)).toBeNull();
  expect(aboutSize(trade({ size: { in: 'risk', amount: '0.0001' } }), eth, now)).toBeNull();
});

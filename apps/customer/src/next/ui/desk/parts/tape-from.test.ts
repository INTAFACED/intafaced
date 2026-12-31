import { expect, test } from 'vitest';
import type { Print } from '../../../plug';
import { fromOf, gathered } from './tape-from';

const print = (id: string, at: number, size: string, price = '50000'): Print => ({ id, at, size, price, side: 'buy' });

// Catches: a trade of exactly the size asked for is left out, one that left the short tape is lost, or one read twice stands there twice.
test('trades from a size on are kept, each once, the newest first', () => {
  const first = gathered([], [print('b', 2, '0.2'), print('a', 1, '0.19999')], '10000');
  expect(first.map((t) => t.id)).toEqual(['b']);
  const next = gathered(first, [print('d', 4, '3'), print('c', 3, '0.01'), print('b', 2, '0.2')], '10000');
  expect(next.map((t) => t.id)).toEqual(['d', 'b']);
  expect(gathered(next, [print('d', 4, '3')], '10000')).toBe(next);
  expect(fromOf('10000')).toBe('10000');
  expect(fromOf('12')).toBe('');
});

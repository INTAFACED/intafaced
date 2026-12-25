import { expect, it } from 'vitest';
import type { Place } from '../plug/money.ts';
import { placeShares } from './total.ts';

const at = (where: Place['where'], value: string, more: Partial<Place> = {}): Place => ({ where, value, read: 'known', ...more }) as Place;

// Catches: three equal places showing 99% on desktop and 100% on a phone, or an unread balance filling out the whole.
it('allocates the last percentage point once and only when every counted place is known', () => {
  const a = at('trading', '1'),
    b = at('wallet', '1'),
    c = at('spending', '1');
  const shares = (...p: Place[]) => Array.from(placeShares(p).values());
  expect(shares(a, b, c)).toEqual(['34%', '33%', '33%']);
  expect(shares(a, b, { ...c, value: '1.000000000000000001' })).toEqual(['33%', '33%', '34%']);
  for (const read of ['old', 'unknown'] as const) {
    expect(shares(a, b, { ...c, read })).toEqual([]);
    expect(shares(a, b, { ...c, read, aside: true })).toEqual(['50%', '50%']);
  }
  expect(shares(a, { ...b, value: '0' })).toEqual(['100%', '0%']);
  expect(shares({ ...a, value: '0' })).toEqual([]);
  expect(shares(a, { ...b, value: '-0.1' })).toEqual([]);
});

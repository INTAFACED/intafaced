import { expect, it } from 'vitest';
import { share } from './same-answer';

const order = (id: string, price: string) => ({ id, price, trigger: { price, state: 'waiting' } });

// Catches: a part that stayed the same given as a new object, so every screen that shows it draws again; or an old part given for a new one.
it('gives back what stayed the same as the same object, and only that', () => {
  const was = { orders: [order('1', '10'), order('2', '20')], left: undefined, asOf: 1 };
  expect(share(was, structuredClone(was))).toBe(was);
  expect(share(was, { ...structuredClone(was), asOf: 2 }, { stampAt: 'asOf' })).toBe(was);

  const moved = { orders: [order('1', '10'), order('2', '21')], left: undefined, asOf: 2 };
  const now = share(was, moved) as typeof was;
  expect(now).toEqual(moved);
  expect(now.orders[0]).toBe(was.orders[0]);
  expect(now.orders[1]).not.toBe(was.orders[1]);
  // the answer itself stays as it came
  expect(moved.orders[0]).not.toBe(was.orders[0]);
});

it.each([
  [[1, 2], [1]],
  [[1], [1, 2]],
  [{ a: 1, b: 2 }, { a: 1 }],
  [{ a: 1 }, { a: 1, b: undefined }],
  [
    { a: 1, b: 2 },
    { a: 1, asOf: 5 },
  ],
  [{ a: [] }, { a: {} }],
  [{ a: null }, { a: { b: 1 } }],
])('%j is not %j', (was, now) => {
  const is = share(was, now, { stampAt: 'asOf' });
  expect(is).not.toBe(was);
  expect(is).toStrictEqual(now);
});

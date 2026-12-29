import { describe, expect, it } from 'vitest';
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

describe('a list of 10,000 fills', () => {
  const fill = (n: number, price = `${n}.5`) => ({
    fillId: `fill-${n}`,
    market: 'BTC-PERP',
    price,
    fee: { asset: 'USDC', amount: '0.01' },
  });
  const was = Array.from({ length: 10_000 }, (_, at) => fill(10_000 - at));
  type Fills = typeof was;
  const read = (rows: Fills) => {
    const now = structuredClone(rows);
    const is = share(was, now) as Fills;
    expect(is).toStrictEqual(rows);
    return is;
  };
  const kept = (is: Fills) => {
    const old = new Set(was);
    return is.filter((row) => old.has(row)).length;
  };

  it('is the same list when nothing changed', () => {
    expect(read(was)).toBe(was);
  });

  // Catches: one new fill on top giving every older one as a new object, so all of the list is worked out again.
  it('keeps every older fill when one comes on top, also when the oldest leaves for it', () => {
    const more = read([fill(10_001), ...was]);
    expect(more.slice(1).every((row, at) => row === was[at])).toBe(true);
    const capped = read([fill(10_001), ...was.slice(0, -1)]);
    expect(capped).not.toBe(was);
    expect(capped.slice(1).every((row, at) => row === was[at])).toBe(true);
  });

  it('keeps the others when rows come, go and change in several places', () => {
    const is = read([fill(10_002), fill(10_001), ...was.slice(0, 40), ...was.slice(43, 5_000), fill(-1), ...was.slice(5_000)]);
    expect(kept(is)).toBe(9_997);
  });

  it('gives only the changed fill as a new one, and keeps the part of it that stayed', () => {
    const is = read(was.with(5_000, fill(5_000, '7')));
    expect(kept(is)).toBe(9_999);
    expect(is[5_000]).not.toBe(was[5_000]);
    expect(is[5_000]!.fee).toBe(was[5_000]!.fee);
  });

  it('keeps the order it came in when that is another one', () => {
    read(was.toReversed());
    expect(kept(read([was[1]!, was[0]!, ...was.slice(2)]))).toBeGreaterThanOrEqual(9_999);
    read([...was.slice(5_000), ...was.slice(0, 5_000)]);
  });
});

// Every small list against every other one: the answer always reads as the new list, and is the old one exactly when the two read the same.
it('never gives another list than the one that came', () => {
  const lists: { id: number }[][] = [[]];
  for (let from = 0, length = 1; length <= 4; length += 1) {
    const until = lists.length;
    for (; from < until; from += 1) for (let id = 0; id < 4; id += 1) lists.push([...lists[from]!, { id }]);
  }
  for (const was of lists) {
    for (const now of lists) {
      const is = share(was, structuredClone(now));
      const [said, came] = [JSON.stringify(is), JSON.stringify(now)];
      if (said !== came || (is === was) !== (JSON.stringify(was) === came)) expect.fail(`${JSON.stringify(was)} then ${came} gave ${said}`);
    }
  }
});

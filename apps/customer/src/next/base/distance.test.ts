import { expect, it } from 'vitest';
import { dearestFirst, farTold, highestFirst, namesOf } from './distance.ts';

it('tells orders close by apart, which all read 0.0% before', () => {
  expect(['49152', '49151', '49149'].map((at) => farTold('49170', at, '1'))).toEqual(['$18', '$19', '$21']);
  expect(farTold('0.82741', '0.82700', '0.00001')).toBe('$0.00041');
  expect(farTold('49170', '49170', '1')).toBe('$0');
  expect(farTold('49170.4', '49170', '1')).toBe('<$1');
});
it('says a share from a tenth of a percent on', () => {
  expect(farTold('49170', '49120.83', '1')).toBe('0.1%');
  expect(farTold('100', '104.25', '0.01')).toBe('4.3%');
  expect(farTold('100', '99.91', '0.01')).toBe('$0.09');
  expect(farTold('100', '250', '0.01')).toBe('>99%');
  expect(farTold('0', '250', '0.01')).toBeNull();
});
it('keeps labels in the order of their prices when they share a pixel', () => {
  const as = (v: number): { v: number; at: number } => ({ v, at: 244 });
  expect(highestFirst([as(49149), as(49152), as(49151), as(49170)]).map((x) => x.v)).toEqual([49170, 49152, 49151, 49149]);
});
it('lists waiting orders from the highest price to the lowest, and one without a price last', () => {
  const at = (price: string | null, trigger: string | null = null): { price: string | null; trigger: string | null } => ({
    price,
    trigger,
  });
  expect(
    dearestFirst([at('49512'), at('49515'), at('49518'), at(null), at('49379'), at(null, '49382'), at('9999')]).map(
      (o) => o.price ?? o.trigger,
    ),
  ).toEqual(['49518', '49515', '49512', '49382', '49379', '9999', null]);
});
it('gives orders of one side that lie close together one name, and every other line its own', () => {
  const line = (kind: string, at: number, word = `${kind} 1`): { kind: string; at: number; word: string } => ({ kind, at, word });
  const said = (all: ReturnType<typeof line>[]): [number, string][] => [...namesOf(all, 19)];
  expect(said([line('sell', 50), line('sell', 52), line('sell', 54), line('last', 60, ''), line('sell', 150)])).toEqual([
    [1, '3 sells'],
    [4, 'sell 1'],
  ]);
  expect(said([line('sell', 50), line('last', 52, ''), line('buy', 54), line('buy', 73)])).toEqual([
    [0, 'sell 1'],
    [2, 'buy 1'],
    [3, 'buy 1'],
  ]);
  expect(said([line('stop', 50), line('entry', 52), line('target', 54)])).toHaveLength(3);
  const four = [line('sell', 50), line('sell', 52), line('sell', 54), line('sell', 56)];
  expect([...namesOf(four, 19, 4)]).toEqual([[1, '4 sells']]);
  expect([...namesOf(four.slice(1), 19, 4)].map(([, word]) => word)).toEqual(['sell 1', 'sell 1', 'sell 1']);
});

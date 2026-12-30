import { expect, test } from 'vitest';
import { add } from '../../base/dec.ts';
import { inWholeCents, sameFor, sharesOf, type Shares } from './shares.ts';

const all = (of: Shares): string => add(of.mine ?? '0', of.left, ...of.each.values()),
  each = (of: Shares): string[] => [...of.each.values()];

test('a dinner is shared evenly with whoever asks', () => {
  const of = sharesOf('120', ['ana', 'ben', 'leo'], true);
  expect([of.mine, each(of), of.left]).toEqual(['30', ['30', '30', '30'], '0']);
  expect(sameFor(of)).toBe('30');
});
// Catches: 100 shared by three asks for 33.33 three times, and a cent belongs to nobody.
test('no cent is lost or made up, whoever is in it', () => {
  const withMe = sharesOf('100', ['a', 'b'], true);
  expect([withMe.mine, each(withMe)]).toEqual(['33.34', ['33.33', '33.33']]);
  const without = sharesOf('100', ['a', 'b', 'c'], false);
  expect([without.mine, each(without)]).toEqual([null, ['33.34', '33.33', '33.33']]);
  expect(sameFor(without)).toBeNull();
  for (const total of ['0.01', '0.05', '7', '19.99', '120.07', '99999.99'])
    for (const heads of [1, 2, 3, 6, 7])
      for (const me of [true, false]) {
        const of = sharesOf(
          total,
          Array.from({ length: heads }, (_, i) => String(i)),
          me,
        );
        expect(all(of)).toBe(total);
        expect(each(of).every(inWholeCents)).toBe(true);
      }
});
test('a share that was typed stands, and the others share the rest', () => {
  const of = sharesOf('120', ['ana', 'ben', 'leo'], true, new Map([['leo', '45']]));
  expect([of.mine, each(of), of.left]).toEqual(['25', ['25', '25', '45'], '0']);
});
test('shares that miss the bill say by how much', () => {
  expect(
    sharesOf(
      '50',
      ['a', 'b'],
      false,
      new Map([
        ['a', '20'],
        ['b', '20'],
      ]),
    ).left,
  ).toBe('10');
  expect(sharesOf('50', ['a', 'b'], true, new Map([['a', '60']])).left).toBe('-10');
});

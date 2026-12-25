import { expect, it } from 'vitest';
import { add } from './dec.ts';
import { cutTo, largestFirst } from './all-of-it.ts';

/** Six trades, −$24.26 together. The best four of them were shown and read like a gain of $102. */
const six = ['96.41', '35.02', '12.30', '-41.17', '-52.70', '-74.12'],
  made = (x: string): string => x;

it('adds up to the figure above it, however few of them fit', () => {
  for (let room = 0; room < 9; room++) {
    const cut = cutTo(largestFirst(six, made), room, made);
    expect(cut.shown.length + (cut.others.length ? 1 : 0)).toBeLessThanOrEqual(Math.max(1, room));
    expect(cut.shown.length + cut.others.length).toBe(6);
    expect(add('0', ...cut.shown, cut.made!)).toBe('-24.26');
  }
});
it('shows the largest losses among the first', () => {
  expect(cutTo(largestFirst(six, made), 4, made)).toEqual({
    shown: ['96.41', '-74.12', '-52.70'],
    others: ['-41.17', '35.02', '12.30'],
    made: '6.15',
  });
});
it('leaves nothing out when everything fits, and never adds up around an unknown one', () => {
  expect(cutTo(six, 6, made).others).toEqual([]);
  expect(cutTo<string | null>(['1', '2', null, '4'], 2, (x) => x).made).toBeNull();
});

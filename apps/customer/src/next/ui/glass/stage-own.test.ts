import { expect, it } from 'vitest';
import { carried } from './stage-own.tsx';

const past = (days: number) => [1, 7, 30].map((each) => ({ days: each, count: days - each, low: '-0.32', high: '-0.17' }));

// Catches: "In a month −$160.45 to −$84.50, 8 of 10 times" of $500, counted from the three months in which that coin fell.
it('says what a month could do only from a past that holds many of them, and how long that past is', () => {
  const told = (days: number) => carried(past(days)) && [carried(past(days))!.rows.map((u) => u.days), carried(past(days))!.days];
  expect(told(90)).toEqual([[1, 7], 90]);
  expect(told(400)).toEqual([[1, 7, 30], 400]);
  expect(carried([])).toBeNull();
});

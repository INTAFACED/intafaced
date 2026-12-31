/** Trades that a list has no room for are told, and their sum with them. */
import { expect, it, vi } from 'vitest';
import { outOf } from './below.tsx';

// Only sums are asked here. The reading and the "what if" beside them bring half of the search along; one that is drawn after all fails the test.
vi.mock('../first/reading.tsx', () => ({}));
vi.mock('../first/scenario.tsx', () => ({}));

const rows = Array.from({ length: 10 }, (_, i) => ({ top: i * 47, foot: i * 47 + 47 }));

// Catches: "Open trades −$764,231.39" over seven of ten trades, with nothing that said there were three more (seen on the beta).
it('names the rows below what is seen, then those above it once somebody is at the end', () => {
  expect(outOf(rows, { from: 0, to: 334 }, 0)).toEqual({ below: true, hidden: [7, 8, 9] });
  expect(outOf(rows, { from: 47, to: 381 }, 27)).toEqual({ below: true, hidden: [8, 9] });
  expect(outOf(rows, { from: 141, to: 475 }, 27)).toEqual({ below: false, hidden: [0, 1, 2] });
});
it('says nothing where all of them fit once the line itself is gone, so it never comes and goes', () => {
  expect(outOf(rows, { from: 0, to: 480 }, 0)).toBeNull();
  expect(outOf(rows, { from: 0, to: 445 }, 27)).toBeNull();
  expect(outOf([], { from: 0, to: 10 }, 0)).toBeNull();
});
// Catches: "Long 20×, $7,816" faded away under "2 more below SUI, ADA", which didn't name that trade, and a fifth trade cut with no line at all (seen on the beta at 1536×697 and 1512×868).
it('names a row as soon as its second line is no longer whole', () => {
  const low = rows.slice(0, 5);
  expect(outOf(low, { from: 0, to: 132 }, 27)).toEqual({ below: true, hidden: [2, 3, 4] });
  expect(outOf(low, { from: 0, to: 225 }, 0)).toEqual({ below: true, hidden: [4] });
  expect(outOf(low, { from: 0, to: 232 }, 0)).toBeNull();
});

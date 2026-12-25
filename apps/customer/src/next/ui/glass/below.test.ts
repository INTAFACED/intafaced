/** Trades that a list has no room for are told, and their sum with them. */
import { expect, it } from 'vitest';
import { outOf } from './below.tsx';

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

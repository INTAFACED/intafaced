import { describe, expect, it } from 'vitest';
import { bankNavigationRows, bankPath, bankRoomAt } from './money';

// The Bank's rooms were written out by hand in five files (the navigation rows, the registry rows, the screen switch, the
// overview's links and the menus), each a copy of the others that a new room had to edit in step. They are one table now
// (./money.ts); every other list is made from it or links through `bankPath`, and garden/no-bank-list
// (tooling/lint/oxlint-plugin-garden/bank-list-rule.js) refuses a new hand-kept one.
describe("the Bank's rooms, one table", () => {
  it('gives each room its own address, found again by bankRoomAt', () => {
    const paths = bankNavigationRows.map((room) => room.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      const room = bankRoomAt(path);
      expect(room === undefined ? undefined : bankPath(room)).toBe(path);
    }
    expect(bankRoomAt('/bank/nowhere')).toBeUndefined();
  });
});

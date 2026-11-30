import { describe, expect, it } from 'vitest';
import { bankFeatures, bankNavigationRows, bankPath, bankRoomAt } from './bank-table';
import { features } from './feature-registry';
import { moneyRooms } from './rooms/money';

// The Bank's rooms were written out by hand in five files (the navigation rows, the registry rows, the screen switch, the
// overview's links and the menus), each a copy of the others that a new room had to edit in step. They are one table now
// (./bank-table.ts); every other list is made from it or links through `bankPath`, and garden/no-bank-list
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

  it('is what the money area and the registry hold, row for row', () => {
    for (const row of bankNavigationRows) expect(moneyRooms).toContain(row);
    for (const row of bankFeatures) expect(features).toContain(row);
    const registered = new Set(bankFeatures.flatMap((feature) => feature.paths));
    expect(bankFeatures.every((feature) => feature.paths.length > 0)).toBe(true);
    expect([...registered].every((path) => bankRoomAt(path))).toBe(true);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bankFeatures, bankNavigationRows, bankPath, bankRoomAt } from './bank-table';
import { features } from './feature-registry';
import { moneyRooms } from './rooms/money';

// The Bank's rooms were written out by hand in five files (the navigation rows, the registry rows, the screen switch, the
// overview's links and the menus), each a copy of the others that a new room had to edit in step. They are one table now
// (./bank-table.ts); every other list is made from it or links through `bankPath`.
const src = fileURLToPath(new URL('..', import.meta.url));
const TABLE = 'app/bank-table.ts';
const SOURCE = /\.([cm]?[jt]sx?|json)$/;
const TEST = /(\.(test|spec|testkit)\.[cm]?[jt]sx?$)|(\.pw\.[cm]?[jt]s$)|(\/(test|tests|__tests__|e2e|testing|__fixtures__)\/)/;
/** A file naming this many of the Bank's rooms by address is a hand-kept list of them. */
const BANK_LIST = 5;

/** Each customer source file, other than the table, that names `BANK_LIST` or more Bank rooms ('/bank/<room>'), with how many. */
function handKeptBankLists(root: string): string[] {
  return (readdirSync(root, { recursive: true }) as string[])
    .map((file) => file.split('\\').join('/'))
    .filter((file) => SOURCE.test(file) && !TEST.test(`/${file}`) && file !== TABLE)
    .flatMap((file) => {
      const rooms = new Set([...readFileSync(`${root}/${file}`, 'utf8').matchAll(/['"`]\/bank\/([a-z0-9-]+)/g)].map((m) => m[1]));
      return rooms.size >= BANK_LIST ? [`${file} (${rooms.size})`] : [];
    });
}

describe("the Bank's rooms, one table", () => {
  it('is the only list of them: every other file links through bankPath', () => {
    expect(
      handKeptBankLists(src),
      `these files write out the Bank's room addresses: add a room to ${TABLE} and link to it with bankPath('<key>')`,
    ).toEqual([]);
  });

  it('gives each room its own address, found again by bankRoomAt', () => {
    const paths = bankNavigationRows.map((room) => room.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) expect(bankPath(bankRoomAt(path)!)).toBe(path);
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

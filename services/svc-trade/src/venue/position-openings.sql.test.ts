import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AsOf, UserVenuePosition } from '@intafaced/venue-contracts';
import { partial } from '@intafaced/service-kit/testing';
import { SqlPositionOpenings } from './position-openings.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

let db: TestDatabase;
beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is unset. This test does not start Docker.');
  db = await createTestDatabase({ service: 'trade', url, migrations });
});
afterAll(() => db?.drop());

const START = Date.parse('2026-12-13T00:00:00.000Z');
const account = { venueId: 'test-venue-sim', owner: '0x00000000000000000000000000000000000000A1', subAccount: null };
const position = partial<UserVenuePosition>({ symbol: 'ETH-PERP', side: 'long', size: parseAmount('1') });
const read = (ms: number, held: readonly UserVenuePosition[] = [position]): AsOf<readonly UserVenuePosition[]> => ({
  venueId: account.venueId,
  value: held,
  asOf: new Date(START + ms),
});

function heldAfterItsFirstRead() {
  let go: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (go = resolve));
  let first = true;
  const sql = new Proxy(db.sql, {
    apply(target, self, args) {
      const answer = Reflect.apply(target, self, args);
      if (!first) return answer;
      first = false;
      return answer.then(async (rows: unknown) => {
        await released;
        return rows;
      });
    },
  });
  return { openings: new SqlPositionOpenings(sql), go };
}

// Catches: two first reads racing, each keeping its own time, so one position has two addresses; or a late read that removes a position opened after it. Only real rows show either.
it('keeps the time a position was first seen, the same for every reader, until a later read no longer sees it', async () => {
  const openings = new SqlPositionOpenings(db.sql);
  const openedIn = async (seen: AsOf<readonly UserVenuePosition[]>, of = account, by = openings) => (await by.openedBy(of, seen))(position);
  const first = new Date(START + 1);

  const slow = heldAfterItsFirstRead();
  const late = openedIn(read(2), account, slow.openings);
  expect(await openedIn(read(1))).toEqual(first);
  slow.go();
  expect(await late).toEqual(first);
  expect(await openedIn(read(60_000), { ...account, owner: account.owner.toLowerCase() })).toEqual(first);

  expect(await openedIn(read(0, []))).toEqual(first);
  expect(await openedIn(read(70_000, []))).toBeNull();
  expect(await openedIn(read(80_000))).toEqual(new Date(START + 80_000));
  expect(await openedIn(read(90_000), { ...account, owner: '0x00000000000000000000000000000000000000b2' })).toEqual(
    new Date(START + 90_000),
  );
});

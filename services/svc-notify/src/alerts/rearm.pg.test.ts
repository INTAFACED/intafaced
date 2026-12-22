import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PostgresAlertStore } from './store.js';

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const url = process.env.TEST_DATABASE_URL?.trim();
const at = (seconds: number) => new Date(Date.parse('2026-12-13T00:00:00.000Z') + seconds * 1_000);
const USER = 'rearm-pg';

let db: TestDatabase;
beforeAll(async () => {
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  const migrations = readdirSync(folder)
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8'));
  db = await createTestDatabase({ service: 'notify', url, migrations });
});
afterAll(() => db?.drop());

// Catches: the SQL losing the count, passing the limit, or turning on somebody else's alert; the store kept in memory does none of these.
it('Postgres turns a fired alert back on with its count kept, holds the limit, and keeps the span nobody watched', async () => {
  const store = new PostgresAlertStore(db.sql);
  const made = await store.create({ userId: USER, marketId: 'BTC-PERP', marketKind: 'venue', direction: 'above', targetPrice: '100' });
  await store.markChecked([made.id], at(0));
  await store.markChecked([made.id], at(30));
  expect(await store.get(USER, made.id)).toMatchObject({ checkedAt: at(30), unwatched: null });
  await store.markChecked([made.id], at(400));
  await store.markChecked([made.id], at(390));
  expect(await store.get(USER, made.id)).toMatchObject({ checkedAt: at(400), unwatched: { from: at(30), to: at(400) } });

  const fired = await store.markFired(USER, made.id, at(410));
  expect(fired).toMatchObject({ status: 'fired', fireCount: 1, lastFiredAt: at(410) });
  await store.create({ userId: USER, marketId: 'ETH-PERP', marketKind: 'venue', direction: 'above', targetPrice: '5' });
  const next = { ...fired!, condition: 'crossing_up' as const, targetPrice: '120' };
  await expect(store.rearm(made, next, { at: at(420), maxOpen: 1 })).rejects.toMatchObject({ limit: 1 });
  expect(await store.rearm({ ...made, userId: 'someone-else' }, next, { at: at(420), maxOpen: 9 })).toBeNull();
  expect(await store.rearm(made, next, { at: at(420), maxOpen: 9 })).toMatchObject({
    status: 'active',
    condition: 'crossing_up',
    targetPrice: '120',
    firedAt: null,
    lastFiredAt: at(410),
    fireCount: 1,
    checkedAt: null,
    unwatched: null,
  });
  expect(await store.rearm(made, next, { at: at(430), maxOpen: 9 })).toBeNull();
});

// Catches: an alert that still watches but is pushed off the list by newer ones that fired, in the SQL's order alone.
it('Postgres keeps an alert that is still on in the list however many newer ones have fired', async () => {
  const store = new PostgresAlertStore(db.sql);
  const user = 'list-pg';
  const make = () => store.create({ userId: user, marketId: 'BTC-PERP', marketKind: 'venue', direction: 'above', targetPrice: '100' });
  const [on, older, newest] = [await make(), await make(), await make()];
  for (const [index, one] of [on, older, newest].entries())
    await db.sql`UPDATE notify.price_alerts SET created_at = ${at(index)} WHERE id = ${one.id}`;
  for (const one of [older, newest]) await store.markFired(user, one.id, at(9));
  expect((await store.list(user, 2)).map((one) => one.id)).toEqual([newest.id, on.id]);
});

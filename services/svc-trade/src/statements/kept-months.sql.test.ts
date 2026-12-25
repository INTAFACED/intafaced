import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { goesOn, SqlKeptMonthsStore } from './kept-months.js';
import { month, OCTOBER, OPENING } from './kept-months.testkit.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The kept months store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

describe('SqlKeptMonthsStore on Postgres (trade.kept_months)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: two devices that tell the same month at the same time with a cent between them and both stay, and one person reading another's months.
  it('keeps what the first of two devices told, for both of them and nobody else', async () => {
    const store = new SqlKeptMonthsStore(db!.sql);
    const mine = { userId: 'one', account: 'a' };
    const now = new Date('2026-12-05T00:00:00Z');
    const other = month(['2026-10', '100', '5.26'], { from: OPENING.at });
    const keep = (october: typeof OCTOBER, november: ReturnType<typeof month>) =>
      store.add(mine, OPENING, (stands) => goesOn(stands, [october, november], now));
    const told = await Promise.all([keep(OCTOBER, month(['2026-11', '105.25', '1'])), keep(other, month(['2026-11', '105.26', '1']))]);
    expect(told[0]).toEqual(told[1]);
    expect(told[0]!.months.map((m) => m.id)).toEqual(['2026-10', '2026-11']);
    expect(told[0]!.months[1]!.start).toBe(told[0]!.months[0]!.end);
    expect(await store.list(mine)).toEqual(told[0]);
    await store.add(mine, { ...OPENING, value: '7' }, () => []);
    expect(await store.list(mine)).toEqual(told[0]);
    const none = { opening: null, months: [] };
    expect([await store.list({ userId: 'two', account: 'a' }), await store.list({ userId: 'one', account: 'b' })]).toEqual([none, none]);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ScanAsk } from '@intafaced/contracts/scan-rules';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { FRESH, PostgresScanStore } from './store.js';

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const url = process.env.TEST_DATABASE_URL?.trim();
const ASK: ScanAsk = { span: 4, which: 'crypto', floor: 1e7, when: [{ of: 'rsi', way: 'below', than: 30 }] };
const NOW = new Date('2026-12-31T12:00:00.000Z');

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

// Catches: one scan watched twice, somebody else pausing or removing it, and a look that writes over a pause made while it was looking.
it('Postgres keeps one watch for each scan of a person, and a look never undoes what they changed meanwhile', async () => {
  const store = new PostgresScanStore(db.sql);
  const put = (userId: string, scanId: string, name = 'Oversold', most = 2) => store.put({ userId, scanId, name, ask: ASK }, most);
  const one = (await put('u', 'a'))!;
  expect(one).toMatchObject({ userId: 'u', scanId: 'a', name: 'Oversold', ask: ASK, active: true, state: FRESH, checkedAt: null });

  const seen = { ...FRESH, outside: ['ETH-PERP'], told: { 'SOL-PERP': NOW.getTime() }, rings: [NOW.getTime()] };
  expect(await store.looked(one, seen, NOW)).toBe(true);
  // A second look at the same row came too late.
  expect(await store.looked(one, FRESH, NOW)).toBe(false);
  const looked = (await store.active())[0]!;
  expect(looked).toMatchObject({ state: seen, checkedAt: NOW });

  expect(await store.setActive('v', one.id, false)).toBeNull();
  expect(await store.remove('v', one.id)).toBe(false);
  expect(await store.setActive('u', one.id, false)).toMatchObject({ active: false, state: seen });
  expect(await store.looked(looked, FRESH, NOW)).toBe(false);
  expect(await store.active()).toEqual([]);
  await db.sql`UPDATE notify.watched_scans SET created_at = '2026-01-01' WHERE id = ${one.id}`;
  // What happened during the pause rings nothing, and how often it rang today still counts.
  const on = await store.setActive('u', one.id, true);
  // It begins now. Counted from its first day, the list would say that nobody has looked for months.
  expect(on!.createdAt.getTime()).toBeGreaterThanOrEqual(one.createdAt.getTime());
  expect(on).toMatchObject({
    active: true,
    checkedAt: null,
    state: { outside: [], told: {}, rings: seen.rings, unsent: null },
  });

  expect(await put('u', 'a', 'Renamed')).toMatchObject({ id: one.id, name: 'Renamed', state: FRESH });
  expect(await Promise.all([put('u', 'b'), put('u', 'c')])).toContain(null);
  expect(await store.list('u')).toHaveLength(2);
  expect(await store.list('v')).toEqual([]);
  expect(await store.remove('u', one.id)).toBe(true);
});

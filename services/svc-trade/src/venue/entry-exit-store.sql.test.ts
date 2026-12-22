import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { SqlEntryExitStore, type EntryExit } from './entry-exit-store.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The entry exit store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const a = parseAmount;
const at = new Date('2026-12-03T12:00:00Z');
const scope = { userId: '11111111-1111-4111-8111-1111111127f9', venueId: 'test-venue-sim', owner: `0x${'0'.repeat(38)}f9` };
const exit = (clientKey: string): EntryExit => ({
  ...scope,
  id: randomUUID(),
  clientKey,
  entryKey: `order:${scope.owner}:entry`,
  symbol: 'ETH-PERP',
  kind: 'stop_loss',
  side: 'sell',
  triggerPrice: a('2850.5'),
  triggerSource: 'mark',
  region: 'DE',
  status: 'waiting',
  unprotected: ZERO,
  failure: null,
  createdAt: at,
});

describe('SqlEntryExitStore on Postgres (trade.user_venue_entry_exits)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('keeps one exit per client key, ends it once, and lists a failure only for its time', async () => {
    const store = new SqlEntryExitStore(db!.sql);
    const first = exit('p-1');
    expect(await store.createOnce(first)).toEqual(first);
    expect(await store.createOnce(exit('p-1'))).toEqual(first);
    const second = await store.createOnce(exit('p-2'));

    await store.setUnprotected(first.id, a('0.5'), at);
    expect((await store.waiting()).map((r) => [r.clientKey, r.unprotected]).sort()).toEqual([
      ['p-1', a('0.5')],
      ['p-2', ZERO],
    ]);
    await store.end(first.id, at, { status: 'failed', failure: 'TEST refusal' });
    await store.end(first.id, at, { status: 'set' });
    await store.setUnprotected(first.id, ZERO, at);
    await store.end(second.id, at, { status: 'set' });

    expect((await store.untoldFailures()).map((r) => r.clientKey)).toEqual(['p-1']);
    await store.markTold(first.id, at);
    expect(await store.untoldFailures()).toEqual([]);

    expect(await store.waiting()).toEqual([]);
    expect(await store.listForOwner(scope, at)).toEqual([{ ...first, status: 'failed', unprotected: a('0.5'), failure: 'TEST refusal' }]);
    expect(await store.listForOwner(scope, new Date(at.getTime() + 1))).toEqual([]);
  });
});

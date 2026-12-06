import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlMarginUseStore } from './margin-use-store.js';

// trade.user_venue_margin_use_marks: a mark reads back as written, a later write replaces it, the main account and a
// sub-account are apart, and Home's read lists only the person's levels past their mark.

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The margin-use store test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const a = parseAmount;
const PERSON = '11111111-1111-4111-8111-1111111111e1';
const MAIN = { userId: PERSON, venueId: 'test-venue-sim', owner: '0x00000000000000000000000000000000000000E1', subAccount: null };
const SUB = { ...MAIN, subAccount: '0x00000000000000000000000000000000000000e2' };
const at = new Date('2026-12-02T06:00:00.000Z');

describe('SqlMarginUseStore on Postgres (trade.user_venue_margin_use_marks)', () => {
  let db: TestDatabase | undefined;
  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('reads back what it wrote, replaces it, keeps each account apart, and lists only marks past their level', async () => {
    const store = new SqlMarginUseStore(db!.sql);
    expect(await store.mark(MAIN, a('80'))).toBeNull();
    await store.setMark(MAIN, a('80'), { crossing: 0, armed: false, marginUse: a('83.96'), readAt: at });
    await store.setMark(MAIN, a('90'), { crossing: 0, armed: true, marginUse: a('83.96'), readAt: at });
    await store.setMark(SUB, a('80'), { crossing: 2, armed: true, marginUse: a('12.5'), readAt: at });
    expect(await store.mark(MAIN, a('80'))).toEqual({ crossing: 0, armed: false, marginUse: a('83.96'), readAt: at });
    expect(await store.mark(SUB, a('80'))).toMatchObject({ crossing: 2, armed: true });

    expect(await store.past(PERSON)).toEqual([
      { ...MAIN, owner: MAIN.owner.toLowerCase(), level: a('80'), marginUse: a('83.96'), readAt: at },
    ]);
    expect(await store.past('11111111-1111-4111-8111-1111111111e9')).toEqual([]);

    await store.setMark(MAIN, a('80'), { crossing: 1, armed: true, marginUse: a('70'), readAt: at });
    expect(await store.past(PERSON)).toEqual([]);
  });
});

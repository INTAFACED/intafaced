import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import { SqlStaffBook } from './desk-staff.js';
import { createSupportDatabase, emptySupportTables } from './support-database.testkit.js';

async function harnessUrl(): Promise<string | null> {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw || !(await postgresAvailable(raw))) return null;
  const name = new URL(raw).pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (name.endsWith('_test')) return raw;
  const admin = postgres(raw, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await admin.unsafe('CREATE DATABASE adminops_harness_test');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/already exists/i.test(message)) throw err;
  } finally {
    await admin.end({ timeout: 5 });
  }
  const url = new URL(raw);
  url.pathname = '/adminops_harness_test';
  return url.toString();
}

const url = await harnessUrl();

if (!url) {
  describe.skip('support desk staff (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDatabase = await createSupportDatabase(url);

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    await emptySupportTables(db.sql);
  });

  describe('SqlStaffBook and ticket assignment', () => {
    it('releases a begun key that holds no answer, so a refused command is judged afresh (#10357)', async () => {
      const staff = new SqlStaffBook(db.sql);
      expect(await staff.begin('assign:k1', 'fp')).toBe('new');
      await staff.release('assign:k1', 'fp');
      expect(await staff.begin('assign:k1', 'other')).toBe('new');
      await staff.save('assign:k1', { ok: true });
      await staff.release('assign:k1', 'other');
      expect(await staff.begin('assign:k1', 'other')).toBe('replay');
      expect(await staff.read('assign:k1')).toEqual({ ok: true });
    });
  });
}

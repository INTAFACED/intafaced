import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { KycDocumentStore } from './document-store.js';
import { bindProviderRefToDocument } from './provider-ref-bind.js';

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('Binding a document to a KYC record (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  // Every connection the service has: as many binds at once as this would hang sign-in too, if one bind needed two.
  const only = postgres(db.url, { infer: true, max: 1, connection: { search_path: `${db.schema},public` }, onnotice: () => undefined });
  afterAll(async () => {
    await only.end({ timeout: 0 });
    await db.drop();
  });

  const vault = new KycDocumentStore(only, randomBytes(32).toString('base64'));
  let n = 0;
  async function pending() {
    const handle = `bind${process.pid}x${++n}`;
    const [user] = await db.sql<Array<{ id: string }>>`
      INSERT INTO users (handle, email, password_hash) VALUES (${handle}, ${`${handle}@example.com`}, 'x') RETURNING id`;
    const [record] = await db.sql<Array<{ id: string }>>`
      INSERT INTO kyc_records (user_id, tier, jurisdiction) VALUES (${user!.id}, 'basic', 'DE') RETURNING id`;
    const document = await vault.put({ userId: user!.id, contentType: 'application/pdf', bytes: Buffer.from('%PDF-1.4 TEST') });
    return { userId: user!.id, recordId: record!.id, documentId: document.id };
  }

  describe('Binding a document to a KYC record', () => {
    it('needs one connection, so identity still answers when every connection is binding', { timeout: 10_000 }, async () => {
      const mine = await pending();
      const other = await pending();
      const bound = await Promise.all([mine, other].map((p) => bindProviderRefToDocument(only, vault, { ...p, operatorId: 'founder' })));
      expect(bound.map((b) => [b.userId, b.providerRef])).toEqual([
        [mine.userId, mine.documentId],
        [other.userId, other.documentId],
      ]);
      await expect(
        bindProviderRefToDocument(only, vault, {
          recordId: (await pending()).recordId,
          documentId: other.documentId,
          operatorId: 'founder',
        }),
      ).rejects.toMatchObject({ code: 'kyc_bind.doc_mismatch' });
    });
  });
}

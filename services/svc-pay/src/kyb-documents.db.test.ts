import { truncatePayForTest } from './payment-events-test-reset.js';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { beforeEach, afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { KybApplicationService } from './kyb-application.js';
import { KybDocumentService } from './kyb-documents.js';
import { KybEntityTypeService } from './kyb-entity-types.js';
import { createKybPspRouter } from './kyb-router.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { KybService } from './kyb-service.js';
import { PspModeService } from './psp-mode.js';

/**
 * KYB documents: checklist and upload (I-kyc-compliance-22).
 * Postgres required, like the other KYB suites: TEST_DATABASE_URL, or a Testcontainers postgres:16-alpine. No skip.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const IMAGE = 'postgres:16-alpine';
const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const OWNER = '66666666-6666-4666-8666-666666666666';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  try {
    const container = await testPostgres(IMAGE)
      .withDatabase('intafaced_kyb_docs_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `KYB documents are PG-hard (no skip-green). TEST_DATABASE_URL unset and Testcontainers could not start ${IMAGE}: ${msg}`,
    );
  }
}

async function ctx(userId: string, scopes: string[] = ['pay:onboard'], mfa = true): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: '77777777-7777-4777-8777-777777777777', scopes, tier: 'full', mfa },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'kyb-documents' };
}

const KEY = randomBytes(32);
const PDF = 'application/pdf';

describe('kyb documents', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let merchantId: string;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.kyb_document_reads, pay.kyb_document_reviews, pay.kyb_documents, pay.kyb_upload_rules, pay.kyb_application_events, pay.kyb_application_sections, pay.kyb_applications, pay.kyb_entity_types, pay.merchant_kyb_events, pay.merchant_status_events, pay.merchants RESTART IDENTITY CASCADE`,
    );
    const [row] = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchants (user_id, mode, status, pricing) VALUES (${OWNER}, 'psp', 'active', ${sql.json({ feeBps: 250 } as never)}) RETURNING id
    `;
    if (!row) throw new Error('no merchant');
    merchantId = row.id;
    await sql`
      INSERT INTO pay.kyb_entity_types (entity_type, document_keys, people_roles, questionnaire_keys, countries)
      VALUES ('trust', ${['trust_deed', 'proof_of_address']}, ${[]}, ${[]}, ${['DE']})
    `;
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const publishRules = (maxBytes = 1024) =>
    sql`INSERT INTO pay.kyb_upload_rules (max_bytes, content_types) VALUES (${maxBytes}, ${[PDF, 'image/png']})`;

  const api = async (opts: { userId?: string; key?: Buffer | null; scopes?: string[]; mfa?: boolean } = {}) => {
    const kyb = new KybService(sql);
    const types = new KybEntityTypeService(sql);
    return createKybPspRouter(
      kyb,
      new PspModeService(sql),
      stubApprovalConsumer('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
      {
        getMerchant: async (id) =>
          (await sql<Array<{ user_id: string }>>`SELECT user_id FROM pay.merchants WHERE id = ${id}`).map((r) => ({
            userId: r.user_id,
          }))[0] ?? Promise.reject(new Error('missing')),
      },
      types,
      new KybApplicationService(sql, kyb, types),
      new KybDocumentService(sql, types, opts.key === undefined ? KEY : opts.key),
    ).createCaller(await ctx(opts.userId ?? OWNER, opts.scopes, opts.mfa));
  };

  const startApplication = async () => {
    const owner = await api();
    return (await owner.kyb.application.start({ merchantId, entityType: 'trust', country: 'DE' })).applicationId;
  };

  const b64 = (text: string) => Buffer.from(text).toString('base64');

  it('refuses to publish a size cap that cannot fit through the 1 MiB body limits as base64', async () => {
    await expect(publishRules(700 * 1024 + 1)).rejects.toThrow(/kyb_upload_rules_max_bytes_fits_transport/);
    await publishRules(700 * 1024);
    // The largest file the cap allows still fits, with its request envelope, under the 1 MiB limits.
    const body = JSON.stringify({
      json: { applicationId: randomUUID(), key: 'trust_deed', contentType: PDF, bytesBase64: Buffer.alloc(700 * 1024).toString('base64') },
    });
    expect(Buffer.byteLength(body)).toBeLessThan(1024 * 1024);
  });
});

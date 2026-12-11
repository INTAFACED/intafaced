import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from '../auth/auth-service.js';
import { KycDocumentStore } from './document-store.js';
import { parseKycUploadCaps } from './profile.js';
import { KycPoaDesk, parseKycPoaMaxAgeDays, parseKycPoaTypes } from './proof-of-address.js';

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const tokenConfig = {
  secret: 'an-identity-kyc-cases-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const KEY = randomBytes(32);
const TYPES = parseKycPoaTypes(
  JSON.stringify({
    DE: {
      accepted: [{ type: 'utility_bill', label: 'TEST: Utility bill' }],
      rejected: [{ type: 'screenshot', label: 'TEST: Screenshots' }],
    },
    FR: { accepted: [{ type: 'utility_bill', label: 'TEST: Utility bill' }] },
  }),
);
const CAPS = parseKycUploadCaps({ IDENTITY_KYC_UPLOAD_MAX_BYTES: '1024', IDENTITY_KYC_UPLOAD_TYPES: 'image/png,application/pdf' });

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(
    db.sql,
    bus,
    new RankService(db.sql, bus),
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const vault = new KycDocumentStore(db.sql, KEY.toString('base64'));
  const desk = new KycPoaDesk(db.sql, { maxAgeDays: parseKycPoaMaxAgeDays('90'), types: TYPES, uploadCaps: CAPS, vault });
  let n = 0;
  async function person(approved = true) {
    const handle = `pa${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    if (approved) {
      const record = await auth.submitKyc({ userId: session.userId, tier: 'basic', jurisdiction: 'DE' });
      const reviewer = await auth.register({
        handle: `${handle}r`,
        email: `${handle}r@example.com`,
        password: 'correct horse battery staple',
        region: 'DE',
      });
      await auth.approveKycRecord({ recordId: record.id, reviewerId: reviewer.userId, approvalParties: [] });
    }
    return session.userId;
  }
  const PDF = Buffer.from('%PDF-1.4 TEST');
  const NOW = new Date('2026-10-27T12:00:00Z');
  const docs = async (userId: string) =>
    (await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM kyc_documents WHERE user_id = ${userId}`)[0]!.n;
  const send = (userId: string, over: Partial<{ type: string; country: string; issuedOn: string }> = {}) =>
    desk.submit(
      userId,
      { type: 'utility_bill', country: 'DE', issuedOn: '2026-09-01', contentType: 'application/pdf', bytes: PDF, ...over },
      NOW,
    );

  describe('Proof of address', () => {






    it('an identical send that lands between the first two reads is still the answer, never a pending refusal (#6848)', async () => {
      const userId = await person();
      const first = await send(userId, { issuedOn: '2026-09-03' });
      const real = (desk as unknown as { waiting: (...args: unknown[]) => Promise<unknown> }).waiting.bind(desk);
      const spy = vi
        .spyOn(desk as unknown as { waiting: (...args: unknown[]) => Promise<unknown> }, 'waiting')
        .mockImplementationOnce(async () => undefined)
        .mockImplementation(real);
      try {
        await expect(send(userId, { issuedOn: '2026-09-03' })).resolves.toEqual(first);
      } finally {
        spy.mockRestore();
      }
      expect(await docs(userId)).toBe(1);
      expect(await desk.listFor(userId, 10)).toHaveLength(1);
      await expect(send(userId, { issuedOn: '2026-09-04' })).rejects.toMatchObject({ code: 'kyc.poa_pending' });
    });


  });
}

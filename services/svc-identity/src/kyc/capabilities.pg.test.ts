import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { kycCapabilitiesOutputSchema } from '@intafaced/contracts/identity-kyc-capabilities';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from '../auth/auth-service.js';
import { parseKycCapabilitiesByLevel } from './capabilities.js';
import { parseKycRejectReasons } from './cases.js';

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

const MAP = parseKycCapabilitiesByLevel(
  JSON.stringify({ basic: ['custody_crypto', 'transfer_crypto', 'trade_crypto'], full: ['custody_fiat', 'transfer_fiat'] }),
);

const REASONS = parseKycRejectReasons(
  JSON.stringify([{ code: 'compliance_hold', reason: 'TEST: switched off after review.', guidance: 'TEST: ask Support.' }]),
  'IDENTITY_KYC_CAPABILITY_REASONS',
);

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
  auth.useKycCapabilities(MAP);
  const unmapped = new AuthService(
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
  unmapped.useLogger({ warn: () => undefined });
  let n = 0;
  async function person() {
    const handle = `kp${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return session.userId;
  }
  const states = async (userId: string, service = auth) =>
    Object.fromEntries(
      kycCapabilitiesOutputSchema
        .parse(await service.listKycCapabilities(userId, REASONS))
        .capabilities.map((c) => [c.capability, c.state]),
    );
  const events = async (userId: string) => {
    const [row] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM kyc_capability_events WHERE user_id = ${userId}`;
    return row!.n;
  };
  const approve = (recordId: string, reviewerId: string, service = auth) =>
    service.approveKycRecord({ recordId, reviewerId, approvalParties: [] });
  const reject = (recordId: string, reviewerId: string) =>
    auth.rejectKycRecord({ recordId, reviewerId, reasonCode: 'document_unreadable', approvalParties: [] });
  const off = (userId: string, reviewerId: string, capability = 'trade_crypto' as const, reasonCode = 'compliance_hold') =>
    auth.deactivateKycCapability({ userId, capability, reasonCode, reviewerId, approvalParties: [], reasons: REASONS });

  describe('KYC capabilities', () => {






    it('marks a renewed capability pending after its recorded approval expires', async () => {
      const userId = await person();
      const first = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await approve(first.id, await person());
      expect(await states(userId)).toMatchObject({ custody_crypto: 'active' });

      await db.sql`UPDATE kyc_records SET expires_at = now() - interval '1 minute' WHERE id = ${first.id}`;
      const renewal = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      expect(renewal.status).toBe('pending');
      expect(await states(userId)).toMatchObject({ custody_crypto: 'pending' });
    });



  });
}

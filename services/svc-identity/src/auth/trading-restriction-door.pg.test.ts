import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { IDENTITY_TRADING_RESTRICTION } from '@intafaced/contracts/identity-trading-restriction-procedures';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { parseKycCapabilitiesByLevel } from '../kyc/capabilities.js';
import { parseKycRejectReasons } from '../kyc/cases.js';
import { AuthService } from './auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { SelfFreezeLift } from './self-freeze-lift.js';
import { SecurityLock, assertNotSecurityLocked } from './security-lock.js';
import { freezeAccountForSupport } from './support-account-freeze.js';
import { freezeWithdrawalsForSupport, supportWithdrawalFreezeRecords } from './support-withdrawal-freeze.js';
import { readTradingRestriction, registerTradingRestrictionRoute } from './trading-restriction-door.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-trading-restriction-pg-test-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const SECRET = 'a-trading-restriction-read-internal-secret-32x';
const OPERATOR = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0e';

if (!(await postgresAvailable(TEST_URL))) {
  describe.skip('trading restriction read (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_trading_restriction',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  await rank.seedTiers();
  afterAll(async () => {
    await db.drop();
  });
  let n = 0;
  const person = async () => {
    const handle = `trr${process.pid}${++n}`;
    return (await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' })).userId;
  };
  const app = Fastify();
  retainRawBody(app);
  registerTradingRestrictionRoute(app, { sql: db.sql, internalSecret: SECRET, bodyBind: 'require', rank });
  afterAll(async () => {
    await app.close();
  });
  const read = (userId: string, service = 'svc-trade') =>
    app.inject({
      method: 'GET',
      url: IDENTITY_TRADING_RESTRICTION.path.replace(':userId', userId),
      headers: serviceAuthHeadersForBody(service, SECRET, ''),
    });

  // Catches: support believing that a taken-over account is frozen while withdrawals stay open; every other test of this door runs on a stand-in for the lock.
  it("support's withdrawal freeze locks that account and no other, once per request, and leaves one record", async () => {
    const [userId, other] = [await person(), await person()];
    const lock = new SecurityLock(db.sql, undefined);
    lock.useLogger({ warn: () => undefined });
    const ticketId = randomUUID();
    const ask = () => freezeWithdrawalsForSupport(lock, { userId, ticketId, operatorId: OPERATOR, reason: 'TEST taken over' });
    await expect(assertNotSecurityLocked(db.sql, userId)).resolves.toBeUndefined();

    const first = await ask();
    expect(first).toMatchObject({
      recordedBy: 'svc-identity',
      changed: true,
      lock: { userId, locked: true, setBy: 'support', unlocksAt: null },
    });
    expect(await ask()).toMatchObject({ changed: false, auditId: first.auditId });
    await expect(assertNotSecurityLocked(db.sql, userId)).rejects.toMatchObject({ code: 'identity.security_locked' });
    await expect(assertNotSecurityLocked(db.sql, other)).resolves.toBeUndefined();
    expect((await supportWithdrawalFreezeRecords(db.sql, { userId, ticketId })).records).toEqual([
      { id: first.auditId, ticketId, operatorId: OPERATOR, reason: 'TEST taken over', lockSet: true, recordedAt: first.recordedAt },
    ]);
  });

  describe('trading restriction read', () => {
    it('answers unrestricted, then restricted after a support agent freezes the account, then unrestricted once staff lift it', async () => {
      const userId = await person();
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
      await freezeAccountForSupport(db.sql, { userId, ticketId: randomUUID(), operatorId: OPERATOR, reason: 'TEST account taken over' });
      const frozen = await read(userId);
      expect(frozen.statusCode).toBe(200);
      expect(IDENTITY_TRADING_RESTRICTION.output.parse(frozen.json())).toEqual({
        userId,
        restricted: true,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
      await db.sql`UPDATE trading_restrictions SET restricted = false, version = version + 1 WHERE user_id = ${userId}`;
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
    });

    it('a staff close with a grace date restricts trading, as the operation decision does', async () => {
      const userId = await person();
      await db.sql`UPDATE users SET close_grace_until = now() + interval '30 days', closed_reason = 'customer_request' WHERE id = ${userId}`;
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: true,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
    });

    it('an active user with an open self-freeze and no trading_restrictions row reads as self-frozen, and reads clear once lifted (#12644)', async () => {
      const userId = await person();
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
      await auth.selfFreeze({
        userId,
        actor: { delegated: false, privileged: false, mfa: false },
        reason: 'temporary',
        password: 'correct horse battery staple',
      });
      expect(await db.sql`SELECT 1 FROM trading_restrictions WHERE user_id = ${userId}`).toHaveLength(0);
      const frozen = await read(userId);
      expect(frozen.statusCode).toBe(200);
      expect(IDENTITY_TRADING_RESTRICTION.output.parse(frozen.json())).toEqual({
        userId,
        restricted: false,
        selfFrozen: true,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
      expect(await readTradingRestriction(db.sql, userId)).toEqual({
        userId,
        restricted: false,
        selfFrozen: true,
        emailProof: 'missing',
      });
      await new SelfFreezeLift(db.sql, 0).lift(userId);
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'missing',
        rankFeeDiscountBps: 0,
      });
      expect(await readTradingRestriction(db.sql, userId)).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'missing',
      });
    });

    it("carries the email proof and live rank fee discount exactly as identity's own reads answer them", async () => {
      const userId = await person();
      expect((await read(userId)).json().emailProof).toBe('missing');
      expect((await auth.emailProof(userId))?.emailProof).toBe('missing');
      expect((await read(userId)).json().rankFeeDiscountBps).toBe((await rank.perks(userId)).feeDiscountBps);
      await rank.awardXp({
        userId,
        sourceModule: 'trade',
        action: 'fill',
        xpDelta: 1500,
        idempotencyKey: `trr-xp:${userId}`,
      });
      const rankedPerks = await rank.perks(userId);
      expect(rankedPerks.feeDiscountBps).toBeGreaterThan(0);
      expect((await read(userId)).json().rankFeeDiscountBps).toBe(rankedPerks.feeDiscountBps);
      await db.sql`UPDATE users SET email_verified_at = now() WHERE id = ${userId}`;
      expect((await read(userId)).json()).toEqual({
        userId,
        restricted: false,
        selfFrozen: false,
        emailProof: 'accepted',
        rankFeeDiscountBps: rankedPerks.feeDiscountBps,
      });
      expect((await auth.emailProof(userId))?.emailProof).toBe('accepted');
      await db.sql`UPDATE users SET email_verified_at = NULL WHERE id = ${userId}`;
      expect((await read(userId)).json().emailProof).toBe('missing');
    });

    it('only svc-trade may read it; an unknown or malformed person is 404, never unrestricted', async () => {
      const userId = await person();
      expect((await app.inject({ method: 'GET', url: `/internal/trading-restriction/${userId}` })).statusCode).toBe(401);
      const other = await read(userId, 'svc-pay');
      expect(other.statusCode).toBe(403);
      expect(other.json().code).toBe('identity.forbidden');
      const ghost = await read(randomUUID());
      expect(ghost.statusCode).toBe(404);
      expect(ghost.json().code).toBe('identity.account_not_found');
      expect((await read('not-a-uuid')).statusCode).toBe(404);
    });

    it('folds live trade_crypto KYC capability state side-by-side without weakening 404 or fail-closed 503 handling', async () => {
      const capabilityMap = parseKycCapabilitiesByLevel(
        JSON.stringify({ basic: ['custody_crypto', 'transfer_crypto', 'trade_crypto'], full: ['custody_fiat', 'transfer_fiat'] }),
      );
      const capabilityReasons = parseKycRejectReasons(
        JSON.stringify([{ code: 'compliance_hold', reason: 'TEST: switched off after review.', guidance: 'TEST: ask Support.' }]),
        'IDENTITY_KYC_CAPABILITY_REASONS',
      );
      const kycAuth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
      kycAuth.useLogger({ warn: () => undefined });
      kycAuth.useKycCapabilities(capabilityMap);

      const kycApp = Fastify();
      retainRawBody(kycApp);
      registerTradingRestrictionRoute(kycApp, {
        sql: db.sql,
        internalSecret: SECRET,
        bodyBind: 'require',
        rank,
        listKycCapabilities: (userId) => kycAuth.listKycCapabilities(userId, capabilityReasons),
      });
      const readWithKyc = (userId: string) =>
        kycApp.inject({
          method: 'GET',
          url: IDENTITY_TRADING_RESTRICTION.path.replace(':userId', userId),
          headers: serviceAuthHeadersForBody('svc-trade', SECRET, ''),
        });

      try {
        const userId = await person();
        const reviewerId = await person();
        expect(IDENTITY_TRADING_RESTRICTION.output.parse((await readWithKyc(userId)).json())).toEqual({
          userId,
          restricted: false,
          selfFrozen: false,
          emailProof: 'missing',
          rankFeeDiscountBps: 0,
          tradeCrypto: 'unrequested',
        });

        const submission = await kycAuth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
        expect((await readWithKyc(userId)).json().tradeCrypto).toBe('pending');

        await kycAuth.approveKycRecord({ recordId: submission.id, reviewerId, approvalParties: [] });
        expect((await readWithKyc(userId)).json().tradeCrypto).toBe('active');

        await kycAuth.deactivateKycCapability({
          userId,
          capability: 'trade_crypto',
          reasonCode: 'compliance_hold',
          reviewerId,
          approvalParties: [],
          reasons: capabilityReasons,
        });
        expect((await readWithKyc(userId)).json().tradeCrypto).toBe('inactive');

        const unknown = await readWithKyc(randomUUID());
        expect(unknown.statusCode).toBe(404);
        expect(unknown.json().code).toBe('identity.account_not_found');
        expect((await readWithKyc('not-a-uuid')).statusCode).toBe(404);

        const brokenApp = Fastify();
        retainRawBody(brokenApp);
        registerTradingRestrictionRoute(brokenApp, {
          sql: db.sql,
          internalSecret: SECRET,
          bodyBind: 'require',
          rank,
          listKycCapabilities: async () => {
            throw new Error('TEST: kyc capabilities query failed');
          },
        });
        try {
          const broken = await brokenApp.inject({
            method: 'GET',
            url: IDENTITY_TRADING_RESTRICTION.path.replace(':userId', userId),
            headers: serviceAuthHeadersForBody('svc-trade', SECRET, ''),
          });
          expect(broken.statusCode).toBe(503);
          expect(broken.json().code).toBe('identity.trading_restriction_unavailable');
        } finally {
          await brokenApp.close();
        }
      } finally {
        await kycApp.close();
      }
    });
  });
}

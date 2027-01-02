import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { AuthService } from './auth-service.js';
import { mergeRouters } from '@intafaced/contracts/trpc';
import { createIdentityRouter } from '../router.js';
import { createDeveloperKeysRouter } from '../developer-keys-router.js';
import { parseRatePolicy } from './api-rate-limits.js';
import { parseApiKeyCapByTier } from './developer-keys.js';
import { totp } from './totp.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (name.length > 0 && !name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const DATABASE_URL = testDatabaseUrl();
const PASSWORD_SESSION = { mfa: false, privileged: false } as const;
const MERCHANT = '55555555-5555-4555-8555-555555555555';

const tokenConfig = {
  secret: 'an-identity-pay-step-up-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

/**
 * External: A synced passkey. The signature counter stays 0, so the same assertion
 * verifies again unless the server consumes the challenge it issued.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('api key step-up (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, randomBytes(32).toString('base64'), undefined, undefined, 25);
  await rank.seedTiers();

  let n = 0;
  const unique = () => `ps${process.pid}${++n}`;
  const grants = new Map<string, { refundsCreate: boolean; payoutSend: boolean }>();

  beforeEach(async () => {
    grants.clear();
    await db.truncateAll();
    await rank.seedTiers();
    auth.usePayStepUpRoleSource(async ({ userId, merchantId }) => {
      return grants.get(`${userId}:${merchantId}`) ?? { refundsCreate: false, payoutSend: false };
    });
  });

  afterAll(async () => {
    await db.drop();
  });

  async function register() {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  }

  async function enrolTotp(userId: string) {
    const started = await auth.startTotpEnrolment(userId, PASSWORD_SESSION);
    await auth.confirmTotpEnrolment(userId, PASSWORD_SESSION, started.secret, totp(started.secret));
    return started;
  }

  const rates = [
    { id: 'base', burst: 60, refillPerMinute: 1200 },
    { id: 'user', burst: 75, refillPerMinute: 1200 },
  ];
  const appRouter = mergeRouters(
    createIdentityRouter(auth, rank, { registrationOpen: true }),
    createDeveloperKeysRouter({
      sql: db.sql,
      gate: auth,
      kycTier: (userId, executor) => auth.kycTier(userId, executor),
      capByTier: parseApiKeyCapByTier('none=20'),
      ratePolicy: parseRatePolicy(JSON.stringify({ tiers: rates })),
      portfolioKeyCap: 5,
    }),
  );

  const ask = (name: string, scopes = ['trade:read']) => ({ requestId: randomUUID(), name, scopes });

  async function caller(session: { accessToken: string }) {
    const principal = await verifyAccessToken(session.accessToken, tokenConfig);
    return appRouter.createCaller({ principal, service: null, region: 'DE', requestId: 'r' });
  }

  async function freshProof(
    session: { userId: string; sessionId: string },
    action: string | null = 'create',
    opts: { ageMs?: number; keyId?: string | null; userId?: string } = {},
  ) {
    const proofId = randomUUID();
    const ageMs = opts.ageMs ?? 0;
    await db.sql`
      INSERT INTO pay_step_up_proofs (proof_id, user_id, session_id, method, verified_at, expires_at, bound_action, bound_key_id)
      VALUES (${proofId}, ${opts.userId ?? session.userId}, ${session.sessionId}, 'totp', now() - (${ageMs} * interval '1 millisecond'), now() - (${ageMs} * interval '1 millisecond') + interval '5 minutes', ${action}, ${opts.keyId ?? null})
    `;
    return { proofId };
  }
  const auditCount = async (userId: string) =>
    (await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM api_key_action_audit WHERE user_id = ${userId}`)[0]!.n;

  const keyCount = async (userId: string) =>
    (await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM api_keys WHERE user_id = ${userId}`)[0]!.n;

  describe('API-key actions need a fresh second factor', () => {
    it('refuses a proof older than five minutes and mints nothing', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const stale = await freshProof(session, 'create', { ageMs: 6 * 60 * 1000 });
      await expect(c.developerKeys.create({ ...ask('bot'), factorProof: stale })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.step_up_expired]'),
      });
      expect(await keyCount(session.userId)).toBe('0');
    });

    // Catches: a key that lives longer than its owner agreed to, made so without a second confirmation.
    it('a later end date needs a factor; an earlier one and revoke do not', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const { record } = await c.developerKeys.create({ ...ask('bot'), factorProof: await freshProof(session) });
      const [soon, later] = ['2098-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z'];
      const end = async () => (await db.sql<Array<{ at: Date }>>`SELECT expires_at AS at FROM api_keys WHERE id = ${record.id}`)[0]!.at;
      await c.developerKeys.setExpiry({ keyId: record.id, expiresAt: soon });
      await expect(c.developerKeys.setExpiry({ keyId: record.id, expiresAt: later })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });
      expect((await end()).toISOString()).toBe(soon);
      const factorProof = await freshProof(session, 'expiry_widen', { keyId: record.id });
      await c.developerKeys.setExpiry({ keyId: record.id, expiresAt: later, factorProof });
      expect((await end()).toISOString()).toBe(later);
      await expect(c.developerKeys.revoke({ keyId: record.id })).resolves.toMatchObject({ changed: true });
    });

    it('two earlier end dates sent at once cannot add up to a later one without a factor', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const [soon, later] = ['2098-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z'];
      for (let i = 0; i < 15; i++) {
        const { record } = await c.developerKeys.create({ ...ask(`bot-${i}`), factorProof: await freshProof(session) });
        const auditBefore = await auditCount(session.userId);
        await Promise.allSettled([
          c.developerKeys.setExpiry({ keyId: record.id, expiresAt: soon }),
          c.developerKeys.setExpiry({ keyId: record.id, expiresAt: later }),
        ]);
        const rows = await db.sql<Array<{ at: Date }>>`SELECT expires_at AS at FROM api_keys WHERE id = ${record.id}`;
        expect(rows[0]!.at.toISOString()).toBe(soon);
        expect(await auditCount(session.userId)).toBe(auditBefore);
      }
    });

    it('a proof is single-use: the second create with the same proof is refused and mints nothing', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const proof = await freshProof(session, 'create');
      await c.developerKeys.create({ ...ask('one'), factorProof: proof });
      await expect(c.developerKeys.create({ ...ask('two'), factorProof: proof })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('[auth.step_up_required]'),
      });
      expect(await keyCount(session.userId)).toBe('1');
      expect(await auditCount(session.userId)).toBe('1');
    });

    it('a proof cannot be used by another user', async () => {
      const owner = await register();
      const other = await register();
      await enrolTotp(owner.userId);
      await enrolTotp(other.userId);
      const proof = await freshProof(owner, 'create');
      const c = await caller(other);
      await expect(c.developerKeys.create({ ...ask('x'), factorProof: proof })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });
      const wrongSession = await freshProof({ userId: other.userId, sessionId: owner.sessionId }, 'create', { userId: other.userId });
      await expect(c.developerKeys.create({ ...ask('x'), factorProof: wrongSession })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
      });
      expect(await keyCount(other.userId)).toBe('0');
    });

    it('a proof for one action or key does not authorise another, and pay proofs are not accepted at all', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const make = async (name: string) =>
        (await c.developerKeys.create({ ...ask(name), factorProof: await freshProof(session, 'create') })).record.id;
      const [first, second] = [await make('a'), await make('b')];
      const refused = { code: 'PRECONDITION_FAILED' };
      const forCreate = await freshProof(session, 'create');
      await expect(c.developerKeys.rotate({ keyId: first, overlapSeconds: 0, factorProof: forCreate })).rejects.toMatchObject(refused);
      await c.developerKeys.setExpiry({ keyId: second, expiresAt: '2098-01-01T00:00:00.000Z' });
      const forFirst = await freshProof(session, 'expiry_widen', { keyId: first });
      await expect(
        c.developerKeys.setExpiry({ keyId: second, expiresAt: '2099-01-01T00:00:00.000Z', factorProof: forFirst }),
      ).rejects.toMatchObject(refused);
      const payProof = await freshProof(session, null);
      await expect(c.developerKeys.create({ ...ask('c'), factorProof: payProof })).rejects.toMatchObject(refused);
      expect(await keyCount(session.userId)).toBe('2');
      const keyProof = await freshProof(session, 'create');
      await expect(
        auth.stepUpPay({
          userId: session.userId,
          sessionId: session.sessionId,
          merchantId: MERCHANT,
          scopes: ['pay:refund'],
          factorProof: keyProof,
        }),
      ).rejects.toMatchObject({ code: 'auth.step_up_required' });
    });

    it('one confirmation gives the rights over one business once, also when both are asked for at the same moment', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      grants.set(`${session.userId}:${MERCHANT}`, { refundsCreate: true, payoutSend: false });
      const factorProof = await freshProof(session, null);
      const asked = { userId: session.userId, sessionId: session.sessionId, merchantId: MERCHANT, factorProof };
      const answers = await Promise.allSettled([
        auth.stepUpPay({ ...asked, scopes: ['pay:refund'] }),
        auth.stepUpPay({ ...asked, scopes: ['pay:refund'] }),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
      await expect(auth.stepUpPay({ ...asked, scopes: ['pay:refund'] })).rejects.toMatchObject({ code: 'auth.step_up_required' });
    });

    it('is atomic: a failed action leaves no audit row and does not spend the proof', async () => {
      const session = await register();
      await enrolTotp(session.userId);
      const c = await caller(session);
      const { record } = await c.developerKeys.create({ ...ask('bot'), factorProof: await freshProof(session) });
      const rotate = { keyId: record.id, overlapSeconds: 0, factorProof: await freshProof(session, 'rotate', { keyId: record.id }) };
      await expect(c.developerKeys.rotate(rotate)).rejects.toMatchObject({
        message: expect.stringContaining('[auth.passkey_missing]'),
      });
      expect(await auditCount(session.userId)).toBe('1');
      expect(await keyCount(session.userId)).toBe('1');
      const passkey = [{ credentialId: 'cred-1', publicKey: 'pk', counter: 0, lastVerifiedAt: '2099-01-01T00:00:00.000Z' }];
      await db.sql`UPDATE users SET webauthn_creds = ${db.sql.json(passkey)} WHERE id = ${session.userId}`;
      await c.developerKeys.rotate(rotate);
      expect(await auditCount(session.userId)).toBe('2');
      expect(await keyCount(session.userId)).toBe('2');
    });

    // Catches: two keys made for one sub-account at the same moment, each counted before the other, so it holds one over its cap; types pass.
    it('keys made at once cannot take a sub-account past its key cap', async () => {
      const session = await register();
      const sub = await auth.createSubAccount(session.userId, 'desk-sub');
      const c = await caller(session);
      const proofs = await Promise.all(Array.from({ length: 8 }, () => freshProof(session, 'create')));
      const made = await Promise.allSettled(
        proofs.map((factorProof, i) => c.developerKeys.create({ ...ask(`key-${i}`), accountId: sub.id, factorProof })),
      );
      expect(made.filter((m) => m.status === 'fulfilled')).toHaveLength(5);
      for (const m of made) if (m.status === 'rejected') expect(String(m.reason)).toContain('[identity.portfolio_key_cap_reached]');
    });
  });
}

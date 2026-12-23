import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, issueMerchantOnboardingScope, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { selectOnboardingUser } from './onboarding-user.js';
import { hashToken } from './passwords.js';
import { totp } from './totp.js';
import { stubActionApprovals } from './privileged-dual-control.js';
import { createIdentityRouter } from '../router.js';
import { RankService } from '../rank/rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const TTL = 900;
const RESEND = 30;
const WIRED = {
  sourceRateMax: 100,
  resendSeconds: RESEND,
  codeMaxAttempts: 3,
  subjectKey: 'a-test-flow-subject-key-for-email-confirm-codes',
};
const T0 = Date.parse('2026-10-17T03:00:00.000Z');
const NO_FACTOR = { mfa: false, privileged: false } as const;

function totpNext(secret: string): string {
  const step = 30;
  const counter = Math.floor(Math.floor(Date.now() / 1000) / step);
  return totp(secret, { at: new Date((counter + 1) * step * 1000) });
}

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('auth email confirmation (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const keyMaterial = randomBytes(32).toString('base64');
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, keyMaterial, undefined, undefined, 25);
  const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
  auth.useLogger({ warn: (obj, msg) => void warnings.push({ obj, msg }) });
  const router = createIdentityRouter(auth, rank, { registrationOpen: true, actionApprovals: stubActionApprovals() });

  const sent: Array<{ email: string; code: string; pin?: string; expiresAt: Date; purpose?: string }> = [];
  let failSend = false;
  let nowMs = T0;
  const mail = {
    async send(message: { email: string; code: string; pin?: string; expiresAt: Date; purpose?: string }) {
      sent.push(message);
      if (failSend) throw new Error('mail transport lost the reply');
    },
  };

  let counter = 0;
  const unique = () => `ec${process.pid}x${++counter}`;
  const register = async () => {
    const handle = unique();
    const email = `${handle}@example.com`;
    const session = await auth.register({ handle, email, password: PASSWORD });
    return { handle, email, ...session };
  };
  const asUser = async (accessToken: string) => {
    const principal = await verifyAccessToken(accessToken, tokenConfig);
    const ctx: Context = { principal, service: null, region: 'DE', requestId: 'req-confirm' };
    return router.createCaller(ctx);
  };
  const verifiedAt = async (userId: string) =>
    (await db.sql<Array<{ email_verified_at: Date | null }>>`SELECT email_verified_at FROM users WHERE id = ${userId}`)[0]
      ?.email_verified_at ?? null;
  const refusal = async (promise: Promise<unknown>) => {
    const err = (await promise.then(
      () => undefined,
      (e: unknown) => e,
    )) as { code?: string; message?: string; cause?: { code?: string; details?: { retryAfterSeconds?: number } } } | undefined;
    expect(err).toBeDefined();
    return { trpc: err!.code, code: err!.cause?.code, message: err!.message, retryAfterSeconds: err!.cause?.details?.retryAfterSeconds };
  };

  beforeEach(async () => {
    bus.reset();
    warnings.length = 0;
    sent.length = 0;
    failSend = false;
    nowMs = T0;
    auth.useEmailConfirmation({ ...WIRED, mail, ttlSeconds: TTL, rateMax: 5, rateWindowSeconds: 3600 });
    auth.useEmailConfirmationClock(() => new Date(nowMs));
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('auth email confirmation', () => {
    it('names an expired or used link, and refuses a rebound or unknown token the same way', async () => {
      const user = await register();
      const other = await register();
      const api = await asUser(user.accessToken);
      await api.auth.requestEmailConfirmation();
      const token = sent[0]!.code;

      nowMs = T0 + (TTL + 1) * 1000;
      const expired = await refusal(api.auth.confirmEmail({ token }));
      expect(expired).toMatchObject({ trpc: 'BAD_REQUEST', code: 'auth.email_confirm_expired' });
      expect(await verifiedAt(user.userId)).toBeNull();
      expect(JSON.stringify(expired)).not.toContain(token);
      const reader = router.createCaller({ principal: null, service: null, region: 'DE', requestId: 'req-dead-link' });
      const masked = `${user.email.slice(0, 1)}***@example.com`;
      const facts = { sentAt: new Date(T0).toISOString(), worksSeconds: TTL, newGoesTo: masked, verified: false };
      await expect(reader.auth.deadLink({ kind: 'email', token })).resolves.toEqual(facts);
      await expect(reader.auth.deadLink({ kind: 'email', token: 'not-a-real-token' })).resolves.toEqual({
        ...facts,
        sentAt: null,
        newGoesTo: null,
      });

      sent.length = 0;
      await api.auth.requestEmailConfirmation();
      const live = sent[0]!.code;
      await api.auth.confirmEmail({ token: live });
      const again = await refusal(api.auth.confirmEmail({ token: live }));
      expect(again).toMatchObject({ trpc: 'BAD_REQUEST', code: 'auth.email_confirm_used' });
      expect(JSON.stringify(again)).not.toContain(live);
      expect(await verifiedAt(other.userId)).toBeNull();
      const unknown = await refusal(api.auth.confirmEmail({ token: 'not-a-real-token' }));
      expect(unknown.code).toBe('auth.email_confirm_invalid');

      sent.length = 0;
      const fresh = await register();
      const freshApi = await asUser(fresh.accessToken);
      await freshApi.auth.requestEmailConfirmation();
      const rebound = sent[0]!.code;
      await db.sql`
        UPDATE email_confirmation_proofs
        SET email_hash = ${hashToken('other@example.com')}
        WHERE user_id = ${fresh.userId} AND consumed_at IS NULL
      `;
      const mismatch = await refusal(freshApi.auth.confirmEmail({ token: rebound }));
      expect(mismatch.code).toBe('auth.email_confirm_invalid');
      expect(await verifiedAt(fresh.userId)).toBeNull();
      const reasons = await db.sql<Array<{ reason: string }>>`
        SELECT reason FROM email_confirmation_audit WHERE user_id = ${fresh.userId} AND event = 'refused'
      `;
      expect(reasons.map((r) => r.reason)).toContain('mismatch');
      await expect(reader.auth.deadLink({ kind: 'email', token: rebound })).resolves.toMatchObject({ newGoesTo: null, verified: false });
      expect(JSON.stringify(reasons)).not.toContain(rebound);
    });

    it('clears email_verified_at when the email changes and the old link cannot confirm the new address', async () => {
      const user = await register();
      const api = await asUser(user.accessToken);
      await api.auth.requestEmailConfirmation();
      await api.auth.confirmEmail({ token: sent[0]!.code });
      expect(await verifiedAt(user.userId)).not.toBeNull();

      await db.sql`UPDATE users SET email = ${'moved-' + user.email} WHERE id = ${user.userId}`;
      expect(await verifiedAt(user.userId)).toBeNull();

      sent.length = 0;
      nowMs = T0 + RESEND * 1000;
      await api.auth.requestEmailConfirmation();
      const rebound = sent[0]!.code;
      await db.sql`UPDATE users SET email = ${'again-' + user.email} WHERE id = ${user.userId}`;
      const open = await db.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM email_confirmation_proofs
        WHERE user_id = ${user.userId} AND consumed_at IS NULL
      `;
      expect(open[0]!.n).toBe(0);
      const reused = await refusal(api.auth.confirmEmail({ token: rebound }));
      expect(reused.code).toBe('auth.email_confirm_invalid');
      expect(await verifiedAt(user.userId)).toBeNull();
      expect((await api.me()).emailVerified).toBe(false);
      expect(JSON.stringify(reused)).not.toContain(rebound);
    });

    it('rate-limits a signed-in caller and does not mail past the budget', async () => {
      const user = await register();
      auth.useEmailConfirmation({ ...WIRED, mail, ttlSeconds: TTL, rateMax: 2, rateWindowSeconds: 3600 });
      const api = await asUser(user.accessToken);
      await api.auth.requestEmailConfirmation();
      nowMs = T0 + 60_000;
      await api.auth.requestEmailConfirmation();
      nowMs = T0 + 120_000;
      const limited = await refusal(api.auth.requestEmailConfirmation());
      expect(limited).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.email_confirm_rate_limited' });
      expect(limited.retryAfterSeconds).toBe(3480);
      expect(sent).toHaveLength(2);
      const proofs = await db.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM email_confirmation_proofs WHERE user_id = ${user.userId}
      `;
      expect(proofs[0]!.n).toBe(2);
    });

    it('withholds pay:onboard until the real confirmation, then drops it when the email changes', async () => {
      const user = await register();
      const { secret } = await auth.startTotpEnrolment(user.userId, NO_FACTOR);
      await auth.confirmTotpEnrolment(user.userId, NO_FACTOR, secret, totp(secret));
      auth.useOwnerPayScopeSource(async (userId) => {
        const row = await selectOnboardingUser(db.sql, userId);
        if (!row) return [];
        return issueMerchantOnboardingScope({ user: row, merchant: null });
      });
      const scopesOf = async (accessToken: string) => (await verifyAccessToken(accessToken, tokenConfig)).scopes;
      try {
        expect(await selectOnboardingUser(db.sql, user.userId)).toMatchObject({
          accountStatus: 'active',
          emailVerified: false,
          secondFactorEnrolled: true,
        });
        const logged = await auth.login({ identifier: user.email, password: PASSWORD, totpCode: totpNext(secret) });
        expect(await scopesOf(logged.accessToken)).not.toContain('pay:onboard');

        const api = await asUser(logged.accessToken);
        await api.auth.requestEmailConfirmation();
        await api.auth.confirmEmail({ token: sent[0]!.code });
        expect(await selectOnboardingUser(db.sql, user.userId)).toMatchObject({ emailVerified: true });

        const refreshed = await auth.refresh(logged.refreshToken);
        const granted = await scopesOf(refreshed.accessToken);
        expect(granted).toContain('pay:onboard');
        expect(granted).not.toContain('pay:read');
        expect(granted).not.toContain('pay:write');
        expect(granted).not.toContain('pay:refund');
        expect(granted).not.toContain('pay:payout');

        await db.sql`UPDATE users SET email = ${'moved-' + user.email} WHERE id = ${user.userId}`;
        expect(await selectOnboardingUser(db.sql, user.userId)).toMatchObject({ emailVerified: false });
        const afterMove = await auth.refresh(refreshed.refreshToken);
        expect(await scopesOf(afterMove.accessToken)).not.toContain('pay:onboard');
        expect((await api.me()).emailVerified).toBe(false);
      } finally {
        auth.useOwnerPayScopeSource(null);
      }
    });

    it('holds codes at the limit with the seconds to wait, spends no mail, and names a code that ran out', async () => {
      const user = await register();
      const api = await asUser(user.accessToken);
      await api.auth.requestEmailConfirmation();
      const pin = sent[0]!.pin!;
      const wrong = pin === '000000' ? '111111' : '000000';
      const first = await refusal(api.auth.confirmEmailCode({ code: wrong }));
      expect(first).toMatchObject({ trpc: 'BAD_REQUEST', code: 'auth.email_confirm_code_invalid' });
      await refusal(api.auth.confirmEmailCode({ code: wrong }));
      const third = await refusal(api.auth.confirmEmailCode({ code: wrong }));
      expect(third).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.email_confirm_code_locked', retryAfterSeconds: 3600 });
      expect((await refusal(api.auth.confirmEmailCode({ code: pin }))).code).toBe('auth.email_confirm_code_locked');
      expect(await verifiedAt(user.userId)).toBeNull();
      const open = await db.sql<Array<{ consumed_at: Date | null; pin_attempts: number }>>`
        SELECT consumed_at, pin_attempts FROM email_confirmation_proofs WHERE user_id = ${user.userId}
      `;
      expect(open).toEqual([{ consumed_at: null, pin_attempts: 3 }]);

      nowMs = T0 + RESEND * 1000;
      await api.auth.requestEmailConfirmation();
      const next = sent[1]!.pin!;
      nowMs = T0 + (RESEND + TTL + 1) * 1000;
      expect((await refusal(api.auth.confirmEmailCode({ code: next }))).code).toBe('auth.email_confirm_expired');
      expect(await verifiedAt(user.userId)).toBeNull();
      const reasons = await db.sql<Array<{ reason: string }>>`
        SELECT reason FROM email_confirmation_audit WHERE user_id = ${user.userId} AND event = 'refused' ORDER BY created_at
      `;
      expect(reasons.map((r) => r.reason)).toEqual(['wrong_code', 'wrong_code', 'wrong_code', 'expired']);
    });

    it('takes only the newest mail code, and holds every code once the account used its guesses, whatever mail', async () => {
      const early = await register();
      const earlyApi = await asUser(early.accessToken);
      await earlyApi.auth.requestEmailConfirmation();
      nowMs = T0 + RESEND * 1000;
      await earlyApi.auth.requestEmailConfirmation();
      if (sent[0]!.pin !== sent[1]!.pin) {
        expect((await refusal(earlyApi.auth.confirmEmailCode({ code: sent[0]!.pin! }))).code).toBe('auth.email_confirm_code_invalid');
        expect(await verifiedAt(early.userId)).toBeNull();
      }
      await expect(earlyApi.auth.confirmEmailCode({ code: sent[1]!.pin! })).resolves.toEqual({ confirmed: true });
      expect(await verifiedAt(early.userId)).not.toBeNull();

      nowMs = T0;
      sent.length = 0;
      const guesser = await register();
      const api = await asUser(guesser.accessToken);
      await api.auth.requestEmailConfirmation();
      const wrong = (pin: string) => (pin === '000000' ? '111111' : '000000');
      await refusal(api.auth.confirmEmailCode({ code: wrong(sent[0]!.pin!) }));
      await refusal(api.auth.confirmEmailCode({ code: wrong(sent[0]!.pin!) }));
      nowMs = T0 + RESEND * 1000;
      await api.auth.requestEmailConfirmation();
      const pin = sent[1]!.pin!;
      await refusal(api.auth.confirmEmailCode({ code: wrong(pin) }));
      const held = await refusal(api.auth.confirmEmailCode({ code: pin }));
      expect(held).toMatchObject({ trpc: 'TOO_MANY_REQUESTS', code: 'auth.email_confirm_code_locked', retryAfterSeconds: 3600 - RESEND });
      expect(await verifiedAt(guesser.userId)).toBeNull();
      await api.auth.confirmEmail({ token: sent[1]!.code });
      expect(await verifiedAt(guesser.userId)).not.toBeNull();
    });

    it('refuses an API key', async () => {
      const user = await register();
      const { token } = await issueAccessToken(
        {
          userId: user.userId,
          sessionId: '44444444-4444-4444-8444-444444444444',
          scopes: ['identity:read'],
          tier: 'none',
          mfa: false,
          apiKeyId: '55555555-5555-4555-8555-555555555555',
        },
        tokenConfig,
      );
      const principal = await verifyAccessToken(token, tokenConfig);
      const api = router.createCaller({ principal, service: null, region: 'DE', requestId: 'req-key' });
      await expect(api.auth.requestEmailConfirmation()).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(sent).toHaveLength(0);
    });
  });
}

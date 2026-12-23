import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';
import { PgHandleLookupLimiter } from './handle-lookup.js';
import { HandleSettingsService } from './profile/handle-settings.js';
import { PayQrService } from './profile/pay-qr.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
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

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('handle lookup (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_handle',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);
  const router = createIdentityRouter(auth, rank, { registrationOpen: true });

  afterAll(async () => {
    await db.drop();
  });

  async function signUp(handle: string) {
    const s = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return s.userId;
  }

  async function as(userId: string) {
    const { token } = await issueAccessToken(
      { userId, sessionId: '44444444-4444-4444-8444-444444444444', scopes: [...SESSION_SCOPES], tier: 'none', mfa: true },
      tokenConfig,
    );
    const ctx: Context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'r' };
    return router.createCaller(ctx);
  }

  describe('identity.users.resolveHandle (real Postgres)', () => {
    it('answers a frozen and a closed account exactly like an unknown handle', async () => {
      const sender = await signUp('Sender_Three');
      const frozen = await signUp('Frozen_Pal');
      const closed = await signUp('Closed_Pal');
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${frozen}`;
      await db.sql`UPDATE users SET status = 'closed' WHERE id = ${closed}`;
      const api = await as(sender);
      const unknown = await api.users.resolveHandle({ handle: 'never_registered' });
      expect(unknown).toEqual({ found: false });
      expect(await api.users.resolveHandle({ handle: 'frozen_pal' })).toEqual(unknown);
      expect(await api.users.resolveHandle({ handle: 'closed_pal' })).toEqual(unknown);
    });
  });
  // Catches: money sent by a pay code or an old handle reaching somebody else, and a handle changed past the owner's cap or by a key; only a browser walk that no longer runs checked it.
  describe('a handle and a pay code always lead to the same person (real Postgres)', () => {
    const TEST_CAP = 2;
    const handles = new HandleSettingsService(db.sql, TEST_CAP);
    const codes = new PayQrService(db.sql, 'a-pay-code-test-key-that-is-long-enough');
    async function person(handle: string) {
      const s = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
      return { userId: s.userId, sessionId: s.sessionId, apiKey: false, subAccount: false };
    }

    it('a pay code pays the account it was made for; a changed code and a code for an earlier handle are refused', async () => {
      const [payee, payer] = [await person('Code_Payee'), await person('Code_Payer')];
      const { payload } = await codes.mine(payee);
      expect(await codes.resolve(payer, payload)).toEqual({ userId: payee.userId, handle: 'Code_Payee', self: false });

      const [version, , tag, signature] = payload.split('.') as [string, string, string, string];
      const forged = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
      for (const changed of [`${version}.${payer.userId}.${tag}.${signature}`, `${version}.${payee.userId}.${tag}.${forged}`])
        await expect(codes.resolve(payer, changed)).rejects.toMatchObject({ code: 'identity.qr_invalid' });
      await expect(new PayQrService(db.sql, null).resolve(payer, payload)).rejects.toMatchObject({ code: 'identity.qr_key_unset' });

      await handles.change(payee, { handle: 'Code_Payee_2', fromHandle: 'Code_Payee' });
      await expect(codes.resolve(payer, payload)).rejects.toMatchObject({ code: 'identity.qr_invalid' });
    });

    it('a handle changes only by its rules and up to the cap, never by a key, and the old one never goes to somebody else', async () => {
      const [me, other] = [await person('First_Name'), await person('Somebody_Else')];
      const change = (handle: string, fromHandle: string, actor = me) => handles.change(actor, { handle, fromHandle });
      await expect(change('no spaces-allowed!', 'First_Name')).rejects.toMatchObject({ code: 'identity.handle_characters' });
      await expect(change('ab', 'First_Name')).rejects.toMatchObject({ code: 'identity.handle_length' });
      for (const delegated of [{ apiKey: true }, { subAccount: true }])
        await expect(change('Second_Name', 'First_Name', { ...me, ...delegated })).rejects.toMatchObject({
          code: 'identity.delegated_refused',
        });
      await expect(
        new HandleSettingsService(db.sql, null).change(me, { handle: 'Second_Name', fromHandle: 'First_Name' }),
      ).rejects.toMatchObject({ code: 'identity.handle_change_cap_unset' });
      expect(await handles.get(me)).toMatchObject({ handle: 'First_Name', changesUsed: 0 });

      await change('Second_Name', 'First_Name');
      await expect(change('first_NAME', 'Somebody_Else', other)).rejects.toMatchObject({ code: 'identity.handle_taken' });
      await expect(person('first_name')).rejects.toMatchObject({ code: 'auth.handle_taken' });
      await change('Third_Name', 'Second_Name');
      await expect(change('Fourth_Name', 'Third_Name')).rejects.toMatchObject({ code: 'identity.handle_change_cap_reached' });
      expect(await handles.get(me)).toMatchObject({ handle: 'Third_Name', changesUsed: TEST_CAP, changesLeft: 0 });
    });
  });

  describe('the shared people-lookup budget (real Postgres, #4689)', () => {
    const limit = { max: 3, windowMs: 60_000 };

    async function replicaAs(userId: string, now: () => Date) {
      const replica = createIdentityRouter(auth, rank, {
        registrationOpen: true,
        handleLookupLimiter: new PgHandleLookupLimiter(db.sql, limit, now),
      });
      const { token } = await issueAccessToken(
        { userId, sessionId: '55555555-5555-4555-8555-555555555555', scopes: [...SESSION_SCOPES], tier: 'none', mfa: true },
        tokenConfig,
      );
      const ctx: Context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'r' };
      return replica.createCaller(ctx);
    }

    it('gives one person one budget across two replicas, and a new window refills it', async () => {
      const me = await signUp('Budget_Owner');
      await signUp('Budget_Target');
      let t = new Date('2026-11-13T10:00:00Z').getTime();
      const now = () => new Date(t);
      const a = await replicaAs(me, now);
      const b = await replicaAs(me, now);
      await a.users.resolveHandle({ handle: 'budget_target' });
      await b.users.resolveHandle({ handle: 'budget_target' });
      await a.users.resolveHandle({ handle: 'budget_target' });
      for (const api of [a, b]) {
        await expect(api.users.resolveHandle({ handle: 'budget_target' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      }
      const [row] = await db.sql<{ hits: number }[]>`SELECT hits FROM handle_lookup_budget WHERE user_id = ${me}`;
      expect(row?.hits).toBe(3);
      t += 60_000;
      await expect(b.users.resolveHandle({ handle: 'budget_target' })).resolves.toMatchObject({ found: true });
      const [after] = await db.sql<{ hits: number }[]>`SELECT hits FROM handle_lookup_budget WHERE user_id = ${me}`;
      expect(after?.hits).toBe(1);
    });

    it('lets at most the budget through when lookups arrive at once from several replicas', async () => {
      const me = await signUp('Burst_Caller');
      const now = () => new Date('2026-11-13T11:00:00Z');
      const limiters = [0, 1, 2].map(() => new PgHandleLookupLimiter(db.sql, limit, now));
      const taken = await Promise.all(Array.from({ length: 12 }, (_, i) => limiters[i % 3]!.tryTake(me)));
      expect(taken.filter(Boolean)).toHaveLength(3);
    });
  });
}

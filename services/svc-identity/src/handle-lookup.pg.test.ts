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
import { ProfileService } from './profile/profile-service.js';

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
  // Catches: money sent by an old handle reaching somebody else, and a handle changed past the owner's cap or by a key; only a browser walk that no longer runs checked it.
  describe('a handle always leads to the same person (real Postgres)', () => {
    const TEST_CAP = 2;
    const handles = new HandleSettingsService(db.sql, TEST_CAP);
    async function person(handle: string) {
      const s = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
      return { userId: s.userId, sessionId: s.sessionId, apiKey: false, subAccount: false };
    }

    // Catches: somebody found by a name they never agreed to be found by, and the one who did agree switched off behind their back.
    it('nobody is found before they say so, and the change to that took it from nobody who had said so', async () => {
      const [asker, quiet, open, before] = [
        await person('Finds_Others'),
        await person('Stays_Quiet'),
        await person('Said_So'),
        await person('Never_Asked'),
      ];
      const find = async (handle: string) => (await (await as(asker.userId)).users.resolveHandle({ handle })).found;
      expect(await handles.get(quiet)).toMatchObject({ discoverable: false });
      expect(await find('stays_quiet')).toBe(false);
      await handles.setDiscoverable(open, true);
      expect(await find('said_so')).toBe(true);
      // As everybody stood before it: on, without a press of theirs.
      await db.sql`UPDATE users SET handle_discoverable = true WHERE id = ${before.userId}`;
      expect(await find('never_asked')).toBe(true);
      const change = migrations.find((sql) => sql.includes('ALTER COLUMN handle_discoverable SET DEFAULT false'))!;
      await db.sql.unsafe(rewriteSchemaSql(change, 'identity', db.schema));
      expect([await find('never_asked'), await find('said_so'), await find('stays_quiet')]).toEqual([false, true, false]);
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

    it('nobody gets a name that reads as ours, at the start, later, or as the name they show', async () => {
      await expect(person('Support_Team')).rejects.toMatchObject({ code: 'auth.handle_taken' });
      const me = await person('Just_Me');
      await expect(handles.change(me, { handle: '1ntafaced', fromHandle: 'Just_Me' })).rejects.toMatchObject({
        code: 'identity.handle_taken',
      });
      const shown = new ProfileService(db.sql);
      const show = async (displayName: string) =>
        shown.update({ userId: me.userId, sessionId: me.sessionId, displayName, ifVersion: (await shown.get(me.userId)).version });
      await expect(show('INTAFACED Support')).rejects.toMatchObject({ code: 'identity.handle_impersonation' });
      expect(await show('Mary Support')).toMatchObject({ displayName: 'Mary Support' });
    });

    /*
     * Payments between people (svc-personal-pay) rest on this: whoever was asked, paid or sent a link under a name is still the one who has it. Should a name
     * ever be allowed to pass to somebody else, they need two things first (#20382): whoever answers a request, and whoever knows a person only from a link,
     * is told that the name is somebody else's now; and the form asks for a name anew also when it knows it, before it says when they were last paid.
     */
    it('no name that somebody ever had can be taken by anybody else, whatever became of its owner', async () => {
      const free = new HandleSettingsService(db.sql, 10);
      const [me, other] = [await person('Kept_One'), await person('Kept_Other')];
      const names = ['Kept_One', 'Kept_Two', 'Kept_One', 'Kept_Three', 'Kept_Two', 'Kept_Four'];
      let tries = 0;
      const nobodyElseGets = async (all: readonly string[]) => {
        for (const name of new Set(all))
          for (const handle of [name, name.toLowerCase(), name.toUpperCase()]) {
            await expect(free.change(other, { handle, fromHandle: 'Kept_Other' })).rejects.toMatchObject({ code: 'identity.handle_taken' });
            const mail = `kept-${++tries}@example.com`;
            await expect(
              auth.register({ handle, email: mail, password: 'correct horse battery staple', region: 'DE' }),
            ).rejects.toMatchObject({ code: 'auth.handle_taken' });
          }
      };
      // There, back to an old one, and on from it.
      for (const [i, handle] of names.entries()) {
        if (i > 0) await free.change(me, { handle, fromHandle: names[i - 1]! });
        await nobodyElseGets(names.slice(0, i + 1));
      }
      for (const status of ['frozen', 'closed']) {
        await db.sql`UPDATE users SET status = ${status} WHERE id = ${me.userId}`;
        await nobodyElseGets(names);
      }
      // The control: a name that nobody ever had is free.
      expect(await free.change(other, { handle: 'Kept_New', fromHandle: 'Kept_Other' })).toMatchObject({ handle: 'Kept_New' });
      // An account can't be taken out with its names left behind for whoever comes next.
      await expect(db.sql`DELETE FROM users WHERE id = ${me.userId}`).rejects.toMatchObject({ code: '23503' });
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
      await db.sql`UPDATE users SET handle_discoverable = true WHERE id = ${await signUp('Budget_Target')}`;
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

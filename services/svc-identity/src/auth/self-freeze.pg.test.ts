import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { SESSION_SCOPES } from '@intafaced/auth';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { accountPause, bankFreezes } from './bank-freezes.js';
import { AuthService } from './auth-service.js';
import type { FactorActor } from './factor-gate.js';
import { RankService } from '../rank/rank-service.js';
import { FREEZE_LINK_INVALID, mintFreezeLink, withFreezeLink } from './freeze-link.js';
import { relaySelfFreezeEvents } from './self-freeze-events.js';
import type { PasswordResetMail } from './password-reset.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-s22-pg-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(TEST_URL);

if (!available) {
  describe.skip('trade identity auth (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  await rank.seedTiers();
  let n = 0;
  const unique = () => `sf${process.pid}${++n}`;
  const person = async () => {
    const handle = unique();
    const tokens = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return { ...tokens, handle };
  };

  afterAll(async () => {
    await db.drop();
  });

  const PASSWORD = 'correct horse battery staple';
  const me: FactorActor = { delegated: false, privileged: false, mfa: false };
  it('keeps separate completed and active pauses, even a pause shorter than a millisecond', async () => {
    const u = await person(),
      other = await person();
    expect((await bankFreezes(db.sql, u.userId))?.intervals).toEqual([]);
    const freeze = () => auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
    await freeze();
    await db.sql`UPDATE account_self_freezes SET state='lifted', since=timestamp with time zone '2026-01-01 00:00:00.0001Z',
      lifted_at=timestamp with time zone '2026-01-01 00:00:00.0004Z' WHERE user_id=${u.userId}`;
    await freeze();
    const result = await bankFreezes(db.sql, u.userId);
    expect(result?.intervals).toEqual([
      { sinceMs: '1767225600000', untilMs: '1767225600001' },
      { sinceMs: expect.any(String), untilMs: null },
    ]);
    expect(Number(result?.observedMs)).toBeGreaterThanOrEqual(Number(result?.intervals[1]?.sinceMs));
    expect((await bankFreezes(db.sql, other.userId))?.intervals).toEqual([]);
    // Exactly this: svc-bank turns every payment away when there is anything more in it.
    expect(await auth.selfFreezeState(other.userId)).toEqual({ userId: other.userId, frozen: false, since: null });
    expect(await accountPause(db.sql, other.userId)).toEqual({ userId: other.userId, now: false, changedAt: null });
    const now = await accountPause(db.sql, u.userId);
    expect(now?.now).toBe(true);
    expect(Date.parse(now?.changedAt ?? '')).toBe(Number(result?.intervals[1]?.sinceMs));
  });
  it('keeps a lock until its actual unlock and merges overlapping intervals for the bank', async () => {
    const { userId } = await person();
    await db.sql`INSERT INTO account_security_locks (user_id,set_by,set_by_user_id,locked_at)
        VALUES (${userId},'self',${userId},'2026-01-01 00:00:00Z')`;
    const history = async () => (await bankFreezes(db.sql, userId))?.intervals;
    expect(await history()).toEqual([{ sinceMs: '1767225600000', untilMs: null }]);
    // Not their own freeze, and paused all the same.
    const paused = async () => accountPause(db.sql, userId);
    expect(await paused()).toEqual({ userId, now: true, changedAt: '2026-01-01T00:00:00.000Z' });
    await db.sql`UPDATE account_security_locks SET unlock_requested_at=locked_at,unlocks_at=locked_at+interval '10 minutes' WHERE user_id=${userId}`;
    expect(await history()).toEqual([{ sinceMs: '1767225600000', untilMs: '1767226200000' }]);
    expect(await paused()).toEqual({ userId, now: false, changedAt: '2026-01-01T00:10:00.000Z' });
    await db.sql`UPDATE account_security_locks SET state='ended',ended_at=unlocks_at WHERE user_id=${userId}`;
    await db.sql`INSERT INTO account_self_freezes (user_id,reason,since,state,lifted_at)
      VALUES (${userId},'personal','2026-01-01 00:05:00Z','lifted','2026-01-01 00:15:00Z')`;
    expect(await history()).toEqual([{ sinceMs: '1767225600000', untilMs: '1767226500000' }]);
  });
  it('keeps a status pause even when the bank first asks after the owner is active again', async () => {
    const { userId } = await person();
    const history = async () => (await bankFreezes(db.sql, userId))?.intervals;
    await db.sql`UPDATE users SET status='frozen' WHERE id=${userId}`;
    const open = await history();
    expect(open).toEqual([{ sinceMs: expect.any(String), untilMs: null }]);
    await db.sql`UPDATE users SET status='active' WHERE id=${userId}`;
    expect(await history()).toEqual([{ sinceMs: open?.[0]?.sinceMs, untilMs: expect.any(String) }]);
    expect(await bankFreezes(db.sql, randomUUID())).toBeNull();
    expect(await accountPause(db.sql, randomUUID())).toBeNull();
  });
  it.each([false, true])('closes the same interval the bank saw while paused, with earlier history %s', async (earlier) => {
    const { userId } = await person();
    await db.sql`UPDATE users SET status='frozen', created_at='2025-01-01 00:00:00Z' WHERE id=${userId}`;
    await db.sql`UPDATE users SET status_pauses=CASE WHEN ${earlier}
      THEN tstzmultirange(tstzrange('2025-02-01 00:00:00Z','2025-02-02 00:00:00Z')) ELSE '{}'::tstzmultirange END
      WHERE id=${userId}`;
    const open = await bankFreezes(db.sql, userId);
    const sinceMs = String(Date.parse('2025-01-01T00:00:00Z'));
    expect(open?.intervals).toEqual([{ sinceMs, untilMs: null }]);
    await auth.unfreezeIdentity(userId);
    const closed = await bankFreezes(db.sql, userId);
    expect(closed?.intervals).toEqual([{ sinceMs, untilMs: expect.any(String) }]);
    const until = Number(closed?.intervals[0]?.untilMs);
    expect(until).toBeGreaterThanOrEqual(Number(open?.observedMs));
    expect(await accountPause(db.sql, userId)).toEqual({ userId, now: false, changedAt: new Date(until).toISOString() });
  });
  const countLive = async (userId: string) => {
    const s = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM sessions WHERE user_id = ${userId} AND revoked = false`;
    const k = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM api_keys WHERE user_id = ${userId} AND revoked = false`;
    return { sessions: Number(s[0]!.n), keys: Number(k[0]!.n) };
  };

  describe('self-service account freeze', () => {
    it('revokes every session and key, records one open freeze, and a repeat changes nothing', async () => {
      const u = await person();
      await auth.createApiKey({ userId: u.userId, name: 'k', scopes: ['identity:read'], grantorScopes: SESSION_SCOPES });
      expect((await countLive(u.userId)).keys).toBe(1);
      const first = await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
      expect(first).toMatchObject({ frozen: true, reason: 'compromise', changed: true });
      expect(await countLive(u.userId)).toEqual({ sessions: 0, keys: 0 });
      const again = await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'personal', password: PASSWORD });
      expect(again).toMatchObject({ reason: 'compromise', changed: false });
      expect(await auth.selfFreezeStatus(u.userId)).toMatchObject({ frozen: true, reason: 'compromise' });
      const rows = await db.sql`SELECT id FROM account_self_freezes WHERE user_id = ${u.userId}`;
      expect(rows).toHaveLength(1);
    });

    // Catches: a device that a freeze signed out and that only says "not known", so its owner looks for the fault in the wrong place.
    it('tells a device that the freeze signed it out, and one that was out before it no more than that', async () => {
      for (const freeze of [
        (userId: string) => auth.selfFreeze({ userId, actor: me, reason: 'personal', password: PASSWORD }),
        (userId: string) => auth.startCompromise({ userId, actor: me, password: PASSWORD }),
      ]) {
        const u = await person();
        const signIn = () => auth.login({ identifier: u.handle, password: PASSWORD, device: 'Phone' });
        const [out, open] = [await signIn(), await signIn()];
        await auth.logout(out.refreshToken);
        await freeze(u.userId);
        for (let asked = 0; asked < 2; asked += 1)
          await expect(auth.refresh(open.refreshToken)).rejects.toMatchObject({ code: 'auth.session_ended_by_freeze' });
        await expect(auth.refresh(out.refreshToken)).rejects.toMatchObject({ code: 'auth.session_invalid' });
      }
    });

    // Catches: somebody whose account is broken into a second time, and who reads that every step is done already: those were the steps after the first.
    it('gives a second break-in a list of its own, and the same one to a repeat', async () => {
      const u = await person();
      const start = () => auth.startCompromise({ userId: u.userId, actor: me, password: PASSWORD });
      const mine = async () => (await auth.compromiseCase(u.userId, me))!;
      const doneOf = async (item: string) => (await mine()).checklist.find((one) => one.item === item)!.doneAt;
      const first = await start();
      await auth.markCompromiseReviewed({ userId: u.userId, actor: me, item: 'devices' });
      expect(await doneOf('devices')).not.toBeNull();
      expect((await start()).caseId).toBe(first.caseId);
      expect(await doneOf('devices')).not.toBeNull();

      await db.sql`UPDATE account_self_freezes SET state = 'lifted', lifted_at = now() WHERE user_id = ${u.userId}`;
      const second = await start();
      expect(second.caseId).not.toBe(first.caseId);
      expect(await doneOf('devices')).toBeNull();
      expect((await mine()).id).toBe(second.caseId);
      const rows = await db.sql<Array<{ id: string; state: string }>>`
        SELECT id, state FROM compromise_cases WHERE user_id = ${u.userId} ORDER BY opened_at`;
      expect(rows).toEqual([
        { id: first.caseId, state: 'closed' },
        { id: second.caseId, state: 'open' },
      ]);
    });

    it('refuses a wrong password and changes nothing', async () => {
      const u = await person();
      await expect(
        auth.selfFreeze({ userId: u.userId, actor: me, reason: 'temporary', password: 'wrong password here' }),
      ).rejects.toMatchObject({
        code: 'auth.invalid_credentials',
      });
      expect(await auth.selfFreezeStatus(u.userId)).toEqual({ frozen: false, reason: null, since: null });
    });

    it('refuses an API key or sub-account caller', async () => {
      const u = await person();
      await expect(
        auth.selfFreeze({ userId: u.userId, actor: { ...me, delegated: true }, reason: 'temporary', password: PASSWORD }),
      ).rejects.toMatchObject({ code: 'auth.mfa_required' });
    });

    it('stops a new API key while the freeze is open', async () => {
      const u = await person();
      await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
      await expect(
        auth.createApiKey({ userId: u.userId, name: 'k', scopes: ['identity:read'], grantorScopes: SESSION_SCOPES }),
      ).rejects.toMatchObject({ code: 'identity.account_frozen_self' });
    });

    it("ends every OAuth app token the person granted, and no one else's (J-wallet-13 #1)", async () => {
      const u = await person();
      const other = await person();
      const dev = await person();
      const [app] = await db.sql<Array<{ id: string }>>`
        INSERT INTO oauth_apps (client_id, developer_user_id, name, name_key, redirect_urls, scopes, confidential, request_id, fingerprint)
        VALUES (${`client-${unique()}`}, ${dev.userId}, 'TEST app', ${`test-app-${unique()}`}, ${['https://example.com/cb']},
          ${['identity:read']}, false, ${unique()}, ${'a'.repeat(64)})
        RETURNING id`;
      const token = async (userId: string) => {
        const code = (unique() + 'c'.repeat(64)).slice(0, 64);
        await db.sql`INSERT INTO oauth_codes (code_hash, app_id, user_id, redirect_url, scopes, expires_at, used_at)
          VALUES (${code}, ${app!.id}, ${userId}, 'https://example.com/cb', ${['identity:read']}, now() + interval '1 hour', now())`;
        await db.sql`INSERT INTO oauth_tokens (token_hash, app_id, user_id, code_hash, scopes, expires_at)
          VALUES (${(unique() + 't'.repeat(64)).slice(0, 64)}, ${app!.id}, ${userId}, ${code}, ${['identity:read']}, now() + interval '1 hour')`;
      };
      await token(u.userId);
      await token(other.userId);
      const live = async (userId: string) =>
        Number(
          (
            await db.sql<
              Array<{ n: string }>
            >`SELECT count(*)::text AS n FROM oauth_tokens WHERE user_id = ${userId} AND revoked_at IS NULL`
          )[0]!.n,
        );
      await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
      expect(await live(u.userId)).toBe(0);
      expect(await live(other.userId)).toBe(1);
    });

    it('is announced once on the bus with its business key; a failed publish is sent again by the next run (J-wallet-13 #1)', async () => {
      await db.sql`UPDATE account_self_freezes SET published_at = now() WHERE published_at IS NULL`;
      const u = await person();
      const done = await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
      const [row] = await db.sql<
        Array<{ id: string }>
      >`SELECT id FROM account_self_freezes WHERE user_id = ${u.userId} AND state = 'frozen'`;
      const failing: Parameters<typeof relaySelfFreezeEvents>[0]['bus'] = {
        publish: async () => Promise.reject(new Error('bus down')),
      };
      await expect(relaySelfFreezeEvents({ sql: db.sql, bus: failing, now: () => new Date('2026-06-01T00:00:00.000Z') })).rejects.toThrow(
        'bus down',
      );
      bus.reset();
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date('2026-06-01T00:00:00.000Z') })).toBe(1);
      const sent = bus.emitted('selfFreezeApplied');
      expect(sent.map((e) => e.payload)).toEqual([{ userId: u.userId, freezeId: row!.id, since: done.since.toISOString() }]);
      expect(sent[0]!.idempotencyKey).toBe(`identity.self_freeze.frozen:${row!.id}`);
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date('2026-06-01T00:00:00.000Z') })).toBe(0);
      await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'personal', password: PASSWORD });
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date('2026-06-01T00:00:00.000Z') })).toBe(0);
    });
  });
  describe('the freeze link a security notice carries', () => {
    const sent: Array<Parameters<PasswordResetMail['send']>[0]> = [];
    const warned: string[] = [];
    const outbox = withFreezeLink({ send: async (m) => void sent.push(m) }, db.sql, { warn: (_o, msg) => void warned.push(msg) });
    const notice = async (userId: string, email: string, purpose: 'password-changed' | 'password-reset') => {
      sent.length = 0;
      await outbox.send({ email, userId, code: '', expiresAt: new Date('2099-01-01T00:00:00Z'), purpose });
      return sent[0]!;
    };

    it('used once freezes with no session and no key left; used twice shows the stored result and changes nothing', async () => {
      const u = await person();
      await auth.createApiKey({ userId: u.userId, name: 'k', scopes: ['identity:read'], grantorScopes: SESSION_SCOPES });
      const token = (await notice(u.userId, `${u.handle}@example.com`, 'password-changed')).freezeToken!;
      const first = await auth.redeemFreezeLink({ token });
      expect(first).toMatchObject({ userId: u.userId, firstUse: true, changed: true });
      expect(await countLive(u.userId)).toEqual({ sessions: 0, keys: 0 });
      expect(await auth.selfFreezeStatus(u.userId)).toMatchObject({ frozen: true, reason: 'compromise', since: first.since });
      const second = await auth.redeemFreezeLink({ token });
      expect(second).toEqual({ userId: u.userId, since: first.since, firstUse: false, changed: false, frozenNow: true });
      const rows = await db.sql`SELECT id FROM account_self_freezes WHERE user_id = ${u.userId}`;
      expect(rows).toHaveLength(1);
    });

    it('a link used while a freeze is open keeps that freeze, now for a compromise, and still ends a session that outlived it', async () => {
      const u = await person();
      const done = await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'temporary', password: PASSWORD });
      await db.sql`UPDATE sessions SET revoked = false WHERE user_id = ${u.userId}`;
      expect((await countLive(u.userId)).sessions).toBeGreaterThan(0);
      const token = await mintFreezeLink(db.sql, { userId: u.userId, email: `${u.handle}@example.com`, purpose: 'factor-changed' });
      const used = await auth.redeemFreezeLink({ token: token! });
      expect(used).toMatchObject({ since: done.since, firstUse: true, changed: true, frozenNow: true });
      expect(await countLive(u.userId)).toEqual({ sessions: 0, keys: 0 });
      expect(await auth.selfFreezeStatus(u.userId)).toMatchObject({ reason: 'compromise', since: done.since });
      const rows = await db.sql`SELECT id FROM account_self_freezes WHERE user_id = ${u.userId}`;
      expect(rows).toHaveLength(1);
    });

    it('a link dies when the address moves, never comes back, and the change notice to the old address works until the next move', async () => {
      const u = await person();
      const first = `${u.handle}@example.com`;
      const moved = `moved-${u.handle}@example.com`;
      const plain = await mintFreezeLink(db.sql, { userId: u.userId, email: first, purpose: 'password-changed' });
      await db.sql`UPDATE users SET email = ${moved} WHERE id = ${u.userId}`;
      await expect(auth.redeemFreezeLink({ token: plain! })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      const change = await mintFreezeLink(db.sql, { userId: u.userId, email: first, purpose: 'email-change-notice' });
      await db.sql`UPDATE users SET email = ${first} WHERE id = ${u.userId}`;
      await expect(auth.redeemFreezeLink({ token: plain! })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      await expect(auth.redeemFreezeLink({ token: change! })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      await db.sql`UPDATE users SET email = ${moved} WHERE id = ${u.userId}`;
      expect(await auth.selfFreezeStatus(u.userId)).toMatchObject({ frozen: false });
      await expect(auth.redeemFreezeLink({ token: change! })).resolves.toMatchObject({ firstUse: true, changed: true });
    });

    it('an unknown token, an empty one, and a closed account all get the one refusal and change nothing', async () => {
      await expect(auth.redeemFreezeLink({ token: 'not-a-real-token-at-all' })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      await expect(auth.redeemFreezeLink({ token: '  ' })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      const u = await person();
      const token = await mintFreezeLink(db.sql, { userId: u.userId, email: `${u.handle}@example.com`, purpose: 'password-changed' });
      const used = await mintFreezeLink(db.sql, { userId: u.userId, email: `${u.handle}@example.com`, purpose: 'password-changed' });
      await auth.redeemFreezeLink({ token: used! });
      await db.sql`UPDATE account_self_freezes SET state = 'lifted' WHERE user_id = ${u.userId}`;
      await db.sql`UPDATE users SET status = 'closed' WHERE id = ${u.userId}`;
      await expect(auth.redeemFreezeLink({ token: token! })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      await expect(auth.redeemFreezeLink({ token: used! })).rejects.toMatchObject({ code: FREEZE_LINK_INVALID });
      expect(await auth.selfFreezeStatus(u.userId)).toMatchObject({ frozen: false });
      expect(await mintFreezeLink(db.sql, { userId: u.userId, email: 'x@example.com', purpose: 'password-changed' })).toBeNull();
    });
  });
}

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import type { FactorActor } from './factor-gate.js';
import { RankService } from '../rank/rank-service.js';
import { relaySelfFreezeEvents } from './self-freeze-events.js';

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
  const countLive = async (userId: string) => {
    const s = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM sessions WHERE user_id = ${userId} AND revoked = false`;
    const k = await db.sql<Array<{ n: string }>>`SELECT count(*)::text AS n FROM api_keys WHERE user_id = ${userId} AND revoked = false`;
    return { sessions: Number(s[0]!.n), keys: Number(k[0]!.n) };
  };

  describe('self-service account freeze', () => {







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
      await expect(relaySelfFreezeEvents({ sql: db.sql, bus: failing, now: () => new Date() })).rejects.toThrow('bus down');
      bus.reset();
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(1);
      const sent = bus.emitted('selfFreezeApplied');
      expect(sent.map((e) => e.payload)).toEqual([{ userId: u.userId, freezeId: row!.id, since: done.since.toISOString() }]);
      expect(sent[0]!.idempotencyKey).toBe(`identity.self_freeze.frozen:${row!.id}`);
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(0);
      await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'personal', password: PASSWORD });
      expect(await relaySelfFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(0);
    });

  });
}

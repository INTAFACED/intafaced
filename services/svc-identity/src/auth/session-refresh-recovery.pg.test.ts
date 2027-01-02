import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import postgres from 'postgres';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService, AuthError, type SessionTokens } from './auth-service.js';
import { SecurityLock } from './security-lock.js';
import { RankService } from '../rank/rank-service.js';
import { hashToken } from './passwords.js';

const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', '..', 'drizzle', f), 'utf8'));

async function harnessUrl(): Promise<string | null> {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw || !(await postgresAvailable(raw))) return null;
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (!name.endsWith('_test')) {
    const admin = postgres(raw, { infer: true, max: 1, onnotice: () => undefined });
    try {
      await admin.unsafe('CREATE DATABASE intafaced_test');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/already exists/i.test(message)) throw err;
    } finally {
      await admin.end({ timeout: 5 });
    }
    url.pathname = '/intafaced_test';
  }
  const target = url.toString();
  const sql = postgres(target, { infer: true, max: 1, onnotice: () => undefined });
  try {
    await sql.unsafe('CREATE EXTENSION IF NOT EXISTS citext');
    await sql.unsafe('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  } finally {
    await sql.end({ timeout: 5 });
  }
  return target;
}

const databaseUrl = await harnessUrl();

if (!databaseUrl) {
  describe.skip('session refresh recovery (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: databaseUrl,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const totpKey = randomBytes(32).toString('base64');
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKey, undefined, undefined, 25, 10, 120);
  const blank = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, totpKey, undefined, undefined, 25, 10);
  await rank.seedTiers();
  let n = 0;
  const unique = () => `rr${process.pid}${++n}`;

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  async function sessionCount(userId: string): Promise<number> {
    const rows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${userId}`;
    return Number(rows[0]?.n ?? 0);
  }

  async function sessionsText(userId: string): Promise<string> {
    const rows = await db.sql<Array<{ row: string }>>`SELECT s::text AS row FROM sessions s WHERE user_id = ${userId}`;
    return rows.map((row) => row.row).join('\n');
  }

  function expectNoRawToken(text: string, ...tokens: string[]): void {
    for (const token of tokens) {
      expect(token.length).toBeGreaterThan(20);
      expect(text.includes(token)).toBe(false);
    }
  }

  async function backdate(refreshToken: string, seconds: number): Promise<void> {
    await db.sql`UPDATE sessions SET rotated_at = now() - (${seconds} * interval '1 second') WHERE refresh_hash = ${hashToken(refreshToken)}`;
  }

  async function twoDevices(service: AuthService): Promise<{ phone: SessionTokens; laptop: SessionTokens }> {
    const handle = unique();
    await service.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    const phone = await service.login({ identifier: handle, password: PASSWORD, device: 'phone' });
    const laptop = await service.login({ identifier: handle, password: PASSWORD, device: 'laptop' });
    return { phone, laptop };
  }

  async function lostReply(
    service: AuthService,
    seconds: number,
  ): Promise<{ phone: SessionTokens; laptop: SessionTokens; rotated: SessionTokens }> {
    const { phone, laptop } = await twoDevices(service);
    const rotated = await service.refresh(phone.refreshToken, { deviceKey: phone.deviceKey });
    await backdate(phone.refreshToken, seconds);
    return { phone, laptop, rotated };
  }

  async function openAssistant(user: string) {
    const pairing = randomBytes(32).toString('base64url');
    await db.sql`INSERT INTO assistant_jobs(user_id,pairing,control_version,ends_at)
      SELECT id,${pairing},identity_control_version,clock_timestamp()+interval '1 hour' FROM users WHERE id=${user}`;
    await db.sql`INSERT INTO assistant_invites(user_id,control_version) SELECT id,identity_control_version FROM users WHERE id=${user}`;
    expect(await db.sql`SELECT id FROM assistant_jobs WHERE user_id=${user} AND ended_at IS NULL`).toHaveLength(1);
    expect(await db.sql`SELECT id FROM assistant_invites WHERE user_id=${user}`).toHaveLength(1);
  }

  async function stillEnded(user: string) {
    const [owner] = await db.sql<{ handle: string }[]>`SELECT handle FROM users WHERE id=${user}`;
    if (!owner) throw new Error('missing owner');
    await auth.login({ identifier: owner.handle, password: PASSWORD, device: 'phone' });
    expect(await db.sql`SELECT id FROM assistant_jobs WHERE user_id=${user} AND ended_at IS NOT NULL`).toHaveLength(1);
    expect(await db.sql`SELECT id FROM assistant_jobs WHERE user_id=${user} AND ended_at IS NULL`).toHaveLength(0);
    expect(await db.sql`SELECT id FROM assistant_invites WHERE user_id=${user}`).toHaveLength(0);
  }

  it.each(['freeze', 'lock'])('leaves the old assistant and invitation ended after lifting a %s', async (action) => {
    const {
      phone: { userId },
    } = await twoDevices(auth);
    await openAssistant(userId);
    if (action === 'freeze') {
      await auth.freezeIdentity(userId);
      await auth.unfreezeIdentity(userId);
    } else {
      const lock = new SecurityLock(db.sql, 0);
      await lock.lock(userId, { kind: 'self', userId });
      await lock.requestUnlock(userId);
      expect((await lock.read(userId))?.locked).toBe(false);
    }
    await stillEnded(userId);
  });

  it('burns every session at 121s, and ignores a sealed copy that is still on the row', async () => {
    const { phone, laptop, rotated } = await lostReply(auth, 121);
    await openAssistant(phone.userId);
    const seal = await db.sql<Array<{ successor_refresh: string | null }>>`
      SELECT successor_refresh FROM sessions WHERE id = ${phone.sessionId}
    `;
    expect(seal[0]?.successor_refresh?.startsWith('enc:v1:')).toBe(true);
    expect(seal[0]?.successor_refresh).not.toContain(rotated.refreshToken);
    await expect(auth.refresh(phone.refreshToken, { deviceKey: phone.deviceKey })).rejects.toMatchObject({ code: 'auth.session_reused' });
    const live = await db.sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM sessions WHERE user_id = ${phone.userId} AND revoked = false
    `;
    expect(Number(live[0]?.n ?? 0)).toBe(0);
    await expect(auth.refresh(rotated.refreshToken)).rejects.toThrow(AuthError);
    await expect(auth.refresh(laptop.refreshToken)).rejects.toThrow(AuthError);
    await stillEnded(phone.userId);
    expectNoRawToken(await sessionsText(phone.userId), phone.refreshToken, rotated.refreshToken);
  });

  it('burns at 12s when the recovery window is unset, the same as today', async () => {
    const { phone, laptop, rotated } = await lostReply(blank, 12);
    await expect(blank.refresh(phone.refreshToken, { deviceKey: phone.deviceKey })).rejects.toMatchObject({ code: 'auth.session_reused' });
    const live = await db.sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM sessions WHERE user_id = ${phone.userId} AND revoked = false
    `;
    expect(Number(live[0]?.n ?? 0)).toBe(0);
    await expect(blank.refresh(rotated.refreshToken)).rejects.toThrow(AuthError);
    await expect(blank.refresh(laptop.refreshToken)).rejects.toThrow(AuthError);
  });

  it('does not recover a successor that logout already revoked', async () => {
    const { phone, rotated } = await lostReply(auth, 12);
    await auth.logout(rotated.refreshToken);
    const before = await sessionCount(phone.userId);
    await expect(auth.refresh(phone.refreshToken, { deviceKey: phone.deviceKey })).rejects.toMatchObject({ code: 'auth.session_reused' });
    expect(await sessionCount(phone.userId)).toBe(before);
    await expect(auth.refresh(rotated.refreshToken)).rejects.toThrow(AuthError);
  });

  it.each([
    ['another device of the same person', (laptop: SessionTokens) => laptop.deviceKey],
    ['a device this account has never seen', () => randomBytes(32).toString('base64url')],
    ['no device at all', () => undefined],
  ])('burns when the old token comes from %s', async (_from, keyOf) => {
    const { phone, laptop, rotated } = await lostReply(auth, 12);
    expect(phone.deviceKey).toBeTruthy();
    expect(laptop.deviceKey).not.toBe(phone.deviceKey);
    await expect(auth.refresh(phone.refreshToken, { deviceKey: keyOf(laptop) })).rejects.toMatchObject({ code: 'auth.session_reused' });
    const live = await db.sql<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM sessions WHERE user_id = ${phone.userId} AND revoked = false
    `;
    expect(Number(live[0]?.n ?? 0)).toBe(0);
    await expect(auth.refresh(rotated.refreshToken)).rejects.toThrow(AuthError);
    await expect(auth.refresh(laptop.refreshToken)).rejects.toThrow(AuthError);
  });
}

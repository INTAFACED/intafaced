import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { RankService } from './rank/rank-service.js';
import { createWorkItemsRouter } from './work-items.js';
import { recordFactorChange } from './auth/factor-changed-notice.js';
import { trustDevice } from './auth/trusted-devices.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-work-items-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('identity work items (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_work_items',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);
  const router = createWorkItemsRouter(db.sql);
  let n = 0;

  afterAll(async () => {
    await db.drop();
  });

  async function signUp() {
    n += 1;
    const handle = `wi${process.pid}x${n}`;
    return (await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' })).userId;
  }
  async function as(userId: string, extra: Record<string, unknown> = {}) {
    const { token } = await issueAccessToken(
      { userId, sessionId: '44444444-4444-4444-8444-444444444444', scopes: [...SESSION_SCOPES], tier: 'none', mfa: true },
      tokenConfig,
    );
    const ctx: Context = {
      principal: { ...(await verifyAccessToken(token, tokenConfig)), ...extra },
      service: null,
      region: 'DE',
      requestId: 'r',
    };
    return router.createCaller(ctx);
  }

  async function newDeviceSignIn(userId: string, label: string) {
    return db.sql.begin(async (tx) => {
      const now = new Date('2026-06-01T00:00:00.000Z');
      const device = await trustDevice(tx, { check: true }, { userId, label, now, trustedBy: 'approval' });
      const { noticeKey } = await recordFactorChange(tx, {
        userId,
        change: 'new_device',
        signIns: { endNone: 'no_way_in_changed' },
        now,
        trustedDeviceId: device.id,
      });
      return { deviceId: device.id, noticeKey };
    });
  }
  async function sessionOn(userId: string, deviceId: string | null) {
    const [row] = await db.sql<Array<{ id: string }>>`
      INSERT INTO sessions (user_id, refresh_hash, mfa, expires_at, trusted_device_id)
      VALUES (${userId}, ${randomBytes(32).toString('hex')}, true, now() + interval '1 day', ${deviceId})
      RETURNING id
    `;
    return row!.id;
  }

  it('lists each still-trusted device with an unanswered new-device sign-in, newest first, until "This was me" or removal', async () => {
    const me = await signUp();
    const other = await signUp();
    const api = await as(me);
    const kinds = async () => (await api.workItems.list()).items.filter((item) => item.kind === 'new_device');
    expect(await kinds()).toEqual([]);

    const desk = (
      await db.sql.begin((tx) =>
        trustDevice(
          tx,
          { check: true },
          { userId: me, label: 'TEST desk', now: new Date('2026-06-01T00:00:00.000Z'), trustedBy: 'sign-up' },
        ),
      )
    ).id;
    const fromDesk = await sessionOn(me, desk);
    const laptop = await newDeviceSignIn(me, 'TEST laptop');
    const phone = await newDeviceSignIn(me, 'TEST phone');
    await db.sql.begin((tx) =>
      recordFactorChange(tx, { userId: me, change: 'totp_added', signIns: { endAllBut: null }, now: new Date('2026-06-01T00:00:00.000Z') }),
    );
    expect(await kinds()).toEqual([
      {
        id: `new_device:${phone.noticeKey}`,
        kind: 'new_device',
        source: 'identity',
        severity: 'action',
        titleKey: 'identity.new_device.review',
        link: '/uc/safe',
      },
      expect.objectContaining({ id: `new_device:${laptop.noticeKey}` }),
    ]);
    const devices = await auth.trustedDevices(me, null);
    expect(devices.find((d) => d.id === phone.deviceId)?.newSignIn).toBe(true);
    expect(devices.find((d) => d.id === desk)?.newSignIn).toBe(false);

    const fromPhone = await sessionOn(me, phone.deviceId);
    for (const sessionId of [fromPhone, null, await sessionOn(other, null)]) {
      await expect(auth.confirmTrustedDeviceSignIn(me, phone.deviceId, sessionId)).rejects.toMatchObject({
        code: 'identity.confirm_from_another_device',
      });
    }
    expect(await auth.confirmTrustedDeviceSignIn(me, phone.deviceId, fromDesk)).toEqual({ confirmed: 1 });
    expect(await auth.confirmTrustedDeviceSignIn(me, phone.deviceId, fromDesk)).toEqual({ confirmed: 0 });
    expect((await auth.trustedDevices(me, null)).find((d) => d.id === phone.deviceId)?.newSignIn).toBe(false);
    expect((await kinds()).map((item) => item.id)).toEqual([`new_device:${laptop.noticeKey}`]);

    const { noticeKey: again } = await db.sql.begin((tx) =>
      recordFactorChange(tx, {
        userId: me,
        change: 'new_device',
        signIns: { endNone: 'no_way_in_changed' },
        now: new Date('2026-06-01T00:00:00.000Z'),
        trustedDeviceId: laptop.deviceId,
      }),
    );
    expect((await kinds()).map((item) => item.id)).toEqual([`new_device:${again}`]);

    expect(await auth.removeTrustedDevice(me, laptop.deviceId)).toMatchObject({ removed: true });
    expect(await kinds()).toEqual([]);

    await newDeviceSignIn(other, 'TEST tablet');
    expect(await kinds()).toEqual([]);
    expect((await (await as(other)).workItems.list()).items.filter((item) => item.kind === 'new_device')).toHaveLength(1);
  });

  it('names a lapsed approval, and refuses an API key or a sub-account', async () => {
    const me = await signUp();
    const record = await auth.submitKyc({ userId: me, tier: 'basic', jurisdiction: 'DE' });
    await db.sql`UPDATE kyc_records SET status = 'approved', reviewed_at = now(), reviewed_by = 'op-work-items', expires_at = now() - interval '1 day' WHERE id = ${record.id}`;
    const [item] = (await (await as(me)).workItems.list()).items;
    expect(item).toMatchObject({ titleKey: 'identity.verification.expired', severity: 'action', dueAt: expect.any(String) });

    for (const extra of [{ kid: 'key-1' }, { sub_account: '55555555-5555-4555-8555-555555555555' }]) {
      await expect((await as(me, extra)).workItems.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });
}

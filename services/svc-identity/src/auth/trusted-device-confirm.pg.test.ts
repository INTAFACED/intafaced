import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { recordFactorChange } from './factor-changed-notice.js';
import { trustDevice } from './trusted-devices.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-device-confirm-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('confirming a new device (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_device_confirm',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig);
  let n = 0;

  afterAll(async () => {
    await db.drop();
  });

  async function signUp() {
    n += 1;
    const handle = `dc${process.pid}x${n}`;
    return (await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' })).userId;
  }

  async function newDeviceSignIn(userId: string, label: string) {
    return db.sql.begin(async (tx) => {
      const now = new Date('2026-06-01T00:00:00.000Z');
      const device = await trustDevice(tx, { check: true }, { userId, label, now, trustedBy: 'approval' });
      await recordFactorChange(tx, {
        userId,
        change: 'new_device',
        signIns: { endNone: 'no_way_in_changed' },
        now,
        trustedDeviceId: device.id,
      });
      return { deviceId: device.id };
    });
  }
  async function sessionOn(userId: string, deviceId: string | null) {
    const [row] = await db.sql<Array<{ id: string }>>`
      INSERT INTO sessions (user_id, refresh_hash, mfa, expires_at, trusted_device_id)
      VALUES (${userId}, ${randomBytes(32).toString('hex')}, true, now() + interval '1 day', ${deviceId})
      RETURNING id
    `;
    if (!row) throw new Error('the session was not written');
    return row.id;
  }

  // Catches: a stranger's new device answering "This was me" for itself, so its sign-in is never questioned.
  it('a new device stays marked until another of the person’s devices confirms it, and a later new sign-in marks it again', async () => {
    const me = await signUp();
    const other = await signUp();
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
    const marked = async () =>
      (await auth.trustedDevices(me, null))
        .filter((device) => device.newSignIn)
        .map((device) => device.id)
        .sort();
    expect(await marked()).toEqual([laptop.deviceId, phone.deviceId].sort());

    const fromPhone = await sessionOn(me, phone.deviceId);
    for (const sessionId of [fromPhone, null, await sessionOn(other, null)]) {
      await expect(auth.confirmTrustedDeviceSignIn(me, phone.deviceId, sessionId)).rejects.toMatchObject({
        code: 'identity.confirm_from_another_device',
      });
    }
    expect(await marked()).toEqual([laptop.deviceId, phone.deviceId].sort());
    expect(await auth.confirmTrustedDeviceSignIn(me, phone.deviceId, fromDesk)).toEqual({ confirmed: 1 });
    expect(await auth.confirmTrustedDeviceSignIn(me, phone.deviceId, fromDesk)).toEqual({ confirmed: 0 });
    expect(await marked()).toEqual([laptop.deviceId]);

    await db.sql.begin((tx) =>
      recordFactorChange(tx, {
        userId: me,
        change: 'new_device',
        signIns: { endNone: 'no_way_in_changed' },
        now: new Date('2026-06-01T00:00:00.000Z'),
        trustedDeviceId: phone.deviceId,
      }),
    );
    expect(await marked()).toEqual([laptop.deviceId, phone.deviceId].sort());

    expect(await auth.removeTrustedDevice(me, laptop.deviceId)).toMatchObject({ removed: true });
    expect(await marked()).toEqual([phone.deviceId]);
  });
}

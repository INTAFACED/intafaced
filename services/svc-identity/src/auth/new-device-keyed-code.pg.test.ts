import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { approveWithCode, completeAuthorisation, gateDevice, type TrustedDeviceDeps } from './trusted-devices.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const tokenConfig = {
  secret: 'an-identity-keyed-new-device-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

if (!(await postgresAvailable(URL))) {
  describe.skip('new device by emailed code on a keyed account (Postgres unavailable)', () => {
    // Catches: this file reporting green on a box with no test database while none of its cases ran; the skip says so by name.
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_keyed_new_device',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  const deps: TrustedDeviceDeps = {
    sql: db.sql,
    policy: { check: true, flowTtlSeconds: 600, maxAttempts: 3 },
    mail: { send: async () => undefined },
    subjectKey: 'test-only-flow-subject-key-0123456789abcdef',
    now: () => new Date('2026-06-01T00:00:00.000Z'),
  };

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  let n = 0;
  async function account(opts: { keyed: boolean }) {
    const handle = `kd${process.pid}x${++n}`;
    const { userId } = await auth.register({
      handle,
      email: `${handle}@example.com`,
      password: 'correct horse battery staple',
      region: 'DE',
    });
    await db.sql`UPDATE users SET email_verified_at = now() WHERE id = ${userId}`;
    const [device] = await db.sql<Array<{ id: string }>>`
      INSERT INTO trusted_devices (user_id, device_key_hash, label, first_seen_at, last_seen_at, trusted_by)
      VALUES (${userId}, ${randomBytes(32).toString('hex')}, 'Phone', now(), now(), 'sign-up') RETURNING id`;
    if (opts.keyed) {
      await db.sql`
        INSERT INTO device_signing_keys (user_id, trusted_device_id, alg, public_key, fingerprint, client_request_id)
        VALUES (${userId}, ${device!.id}, 'mldsa65+p256.v1', ${db.sql.json({ test: true })}, ${randomBytes(32).toString('hex')}, 'r-1')`;
    }
    return { userId, deviceId: device!.id };
  }

  async function newDevice(userId: string, recoveryCode: boolean) {
    const refused = await gateDevice(deps, { userId, mfa: true, deviceKey: null, label: 'Laptop', recoveryCode }).then(
      () => null,
      (err: { code?: string; details?: { deviceAuthorisation?: { flowId: string; secret: string; mailed: boolean } } }) => err,
    );
    expect(refused?.code).toBe('auth.device_authorisation_required');
    const flow = refused!.details!.deviceAuthorisation!;
    const [mail] = await db.sql<
      Array<{ code: string }>
    >`SELECT code FROM mail_outbox WHERE flow_id = ${flow.flowId} AND purpose = 'new-device-code'`;
    return { flow, code: mail?.code };
  }

  describe('a new device approved by emailed code (#13274)', () => {
    // Catches: the keyed-device gate over-reaching and locking every account out of emailed codes; a type cannot see which accounts the SQL counts.
    it('an account with no keyed device approves by emailed code alone, as before', async () => {
      const { userId } = await account({ keyed: false });
      const { flow, code } = await newDevice(userId, false);
      expect(flow.mailed).toBe(true);
      await approveWithCode(deps, { flowId: flow.flowId, secret: flow.secret, code: code! });
      await expect(completeAuthorisation(deps, flow)).resolves.toMatchObject({ userId });
    });

    // Catches: an emailed code alone approving a new device past a keyed one; only a real database shows the join that finds the key.
    it('an account with a live keyed device mails no code and refuses an emailed code alone', async () => {
      const { userId } = await account({ keyed: true });
      const { flow, code } = await newDevice(userId, false);
      expect(flow.mailed).toBe(false);
      expect(code).toBeUndefined();
      await expect(approveWithCode(deps, { flowId: flow.flowId, secret: flow.secret, code: '000000' })).rejects.toMatchObject({
        code: 'auth.device_signature_required',
      });
      await expect(completeAuthorisation(deps, flow)).rejects.toMatchObject({ code: 'auth.device_authorisation_pending' });
    });

    // Catches: the gate checked only when the code is mailed, so a key added in the meantime is bypassed by the code already in the inbox.
    it('a key added after the code was mailed still stops the emailed code', async () => {
      const { userId, deviceId } = await account({ keyed: false });
      const { flow, code } = await newDevice(userId, false);
      expect(flow.mailed).toBe(true);
      await db.sql`
        INSERT INTO device_signing_keys (user_id, trusted_device_id, alg, public_key, fingerprint, client_request_id)
        VALUES (${userId}, ${deviceId}, 'mldsa65+p256.v1', ${db.sql.json({ test: true })}, ${randomBytes(32).toString('hex')}, 'r-2')`;
      await expect(approveWithCode(deps, { flowId: flow.flowId, secret: flow.secret, code: code! })).rejects.toMatchObject({
        code: 'auth.device_signature_required',
      });
      await expect(completeAuthorisation(deps, flow)).rejects.toMatchObject({ code: 'auth.device_authorisation_pending' });
    });

    // Catches: a person who lost the keyed device locked out for good, the recovery-code flag not reaching the stored request.
    it('a person who lost the keyed device gets back in: a sign-in that spent a recovery code, then the emailed code', async () => {
      const { userId } = await account({ keyed: true });
      const { flow, code } = await newDevice(userId, true);
      expect(flow.mailed).toBe(true);
      await approveWithCode(deps, { flowId: flow.flowId, secret: flow.secret, code: code! });
      await expect(completeAuthorisation(deps, flow)).resolves.toMatchObject({ userId });
    });

    // Catches: a removed device's key still counting, locking the account out of emailed codes after the person removed a lost device.
    it('a removed keyed device no longer stops the emailed code', async () => {
      const { userId, deviceId } = await account({ keyed: true });
      await db.sql`UPDATE trusted_devices SET removed_at = now() WHERE id = ${deviceId}`;
      await db.sql`
        INSERT INTO trusted_devices (user_id, device_key_hash, label, first_seen_at, last_seen_at, trusted_by)
        VALUES (${userId}, ${randomBytes(32).toString('hex')}, 'Tablet', now(), now(), 'sign-up')`;
      const { flow, code } = await newDevice(userId, false);
      expect(flow.mailed).toBe(true);
      await approveWithCode(deps, { flowId: flow.flowId, secret: flow.secret, code: code! });
    });
  });
}

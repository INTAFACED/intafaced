import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { createIdentityLiveSignInsRead, createIdentityTakenBackRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { verifyAccessToken } from '@intafaced/auth';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { revokeOtherSessions } from '../account/contact-common.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { createPanicRevokeRouter } from '../panic-revoke-router.js';
import { RankService } from '../rank/rank-service.js';
import { createSessionFamiliesRouter } from '../session-families-router.js';
import { createSessionRevokeAllRouter } from '../session-revoke-all-router.js';
import { createSessionRevokeRouter } from '../session-revoke-router.js';
import { AuthService, type SessionTokens } from './auth-service.js';
import type { FactorActor } from './factor-gate.js';
import { registerLiveSignInsRoute } from './live-sign-ins-door.js';
import { trustDevice } from './trusted-devices.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-sign-in-ends-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const SECRET = 'a-sign-in-ends-read-internal-secret-32x';
const PASSWORD = 'correct horse battery staple';
const NEXT = 'a brand new passphrase 2026';
const me: FactorActor = { delegated: false, privileged: false, mfa: false };

const available = await postgresAvailable(URL);

describe.skipIf(!available)('svc-notify is told that a sign-in ended, however it ended', async () => {
  if (!available) return;
  const db: TestDb = await createTestDb({
    service: 'identity_sign_in_ends',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  await rank.seedTiers();
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 25);
  const mailed: string[] = [];
  auth.usePasswordResetMail({ send: async (message: { code: string }) => void mailed.push(message.code) });
  auth.usePasswordResetTtl(900);
  auth.usePasswordResetPolicy({
    maxAttempts: 3,
    requestMax: 2,
    requestWindowSeconds: 3600,
    sourceRequestMax: 100,
    subjectKey: 'test-only-flow-subject-key-0123456789abcdef',
    notifyUnknown: false,
  });
  auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));

  const app = Fastify();
  retainRawBody(app);
  registerLiveSignInsRoute(app, { sql: db.sql, internalSecret: SECRET, bodyBind: 'require' });
  const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  const read = { service: 'svc-notify', baseUrl, internalSecret: SECRET, s2s: undefined } as const;
  const live = createIdentityLiveSignInsRead(read);
  const takenBackAt = createIdentityTakenBackRead(read);

  afterAll(async () => {
    await app.close();
    await db.drop();
  });

  interface On {
    readonly userId: string;
    readonly email: string;
    readonly here: SessionTokens;
    readonly other: SessionTokens;
    readonly otherFamily: string;
    readonly ctx: Context;
  }
  const families = (on: On) => createSessionFamiliesRouter(db.sql).createCaller(on.ctx);
  const freeze = (on: On) => ({ userId: on.userId, actor: me, password: PASSWORD });

  /** What ends it, and whether the device the person is on goes on. */
  const ways: ReadonlyArray<readonly [name: string, staysHere: boolean, end: (on: On) => Promise<unknown>]> = [
    ['sign out that one, from here', true, (on) => families(on).revokeSessionFamily({ familyId: on.otherFamily })],
    [
      'end that session by its name',
      true,
      (on) => createSessionRevokeRouter(db.sql).createCaller(on.ctx).revokeSession({ userId: on.userId, sessionId: on.other.sessionId }),
    ],
    ['sign out the others', true, (on) => families(on).revokeOtherSessions({})],
    ['sign out there', true, (on) => auth.logout(on.other.refreshToken)],
    ['sign out there, without its cookie', true, (on) => auth.logoutSession(on.userId, on.other.sessionId)],
    [
      'forget the device',
      true,
      async (on) => {
        const now = new Date();
        const { id } = await db.sql.begin((tx) =>
          trustDevice(tx, { check: true }, { userId: on.userId, label: 'TEST phone', now, trustedBy: 'approval' }),
        );
        await db.sql`UPDATE sessions SET trusted_device_id = ${id} WHERE id = ${on.other.sessionId}`;
        await auth.removeTrustedDevice(on.userId, id);
      },
    ],
    [
      'change the password',
      true,
      (on) =>
        auth.changePassword({ userId: on.userId, sessionId: on.here.sessionId, actor: me, currentPassword: PASSWORD, newPassword: NEXT }),
    ],
    ['change the email', true, (on) => db.sql.begin((tx) => revokeOtherSessions(tx, on.userId, on.here.sessionId))],
    ['its time runs out', true, (on) => db.sql`UPDATE sessions SET expires_at = now() WHERE id = ${on.other.sessionId}`],
    ['freeze', false, (on) => auth.selfFreeze({ ...freeze(on), reason: 'personal' })],
    ['somebody got in', false, (on) => auth.startCompromise(freeze(on))],
    [
      'a new password from the mail, signed out',
      false,
      async (on) => {
        await auth.requestPasswordReset({ email: on.email });
        await auth.completePasswordReset({ code: mailed.at(-1)!, newPassword: NEXT });
      },
    ],
    ['end everything', false, (on) => createPanicRevokeRouter(db.sql).createCaller(on.ctx).panicRevoke({ userId: on.userId })],
    ['sign out everywhere', false, (on) => auth.logoutAll(on.userId)],
    [
      'end every session',
      false,
      (on) => createSessionRevokeAllRouter(db.sql).createCaller(on.ctx).revokeAllSessions({ userId: on.userId }),
    ],
    ['support freezes the account', false, (on) => auth.freezeIdentity(on.userId)],
  ];

  /** With these the person takes their account back, so a chat or an address set up before hears nothing more either. */
  const takesBack = new Set(['change the password', 'somebody got in', 'a new password from the mail, signed out']);

  let n = 0;
  // Catches: a way to end a sign-in that leaves its device hearing, and one that silences the device the person is on.
  it.each(ways)('%s', async (name, staysHere, end) => {
    const handle = `se${process.pid}x${++n}`;
    const email = `${handle}@example.com`;
    const here = await auth.register({ handle, email, password: PASSWORD, region: 'DE' });
    const other = await auth.login({ identifier: handle, password: PASSWORD, device: 'Phone' });
    const principal = await verifyAccessToken(here.accessToken, tokenConfig);
    const otherFamily = (await verifyAccessToken(other.accessToken, tokenConfig)).fam!;
    const ctx: Context = { principal, service: null, region: 'DE', requestId: 'req-sign-in-ends' };
    const hears = async () => {
      const now = await live(here.userId);
      return now === 'unknown' ? now : { here: now.has(principal.fam!), other: now.has(otherFamily) };
    };
    expect(await hears()).toEqual({ here: true, other: true });
    await end({ userId: here.userId, email, here, other, otherFamily, ctx });
    expect(await hears()).toEqual({ here: staysHere, other: false });
    // What we freeze ourselves isn't taken back by the person: its trades go on, and they still hear of a danger.
    const frozen = { frozen: true, at: null };
    expect(await takenBackAt(here.userId)).toEqual(
      takesBack.has(name) ? expect.any(Date) : name === 'support freezes the account' ? frozen : null,
    );
  });
});

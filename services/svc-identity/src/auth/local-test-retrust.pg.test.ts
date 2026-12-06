import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { TrustedDeviceError } from './trusted-devices.js';
import { RankService } from '../rank/rank-service.js';

/**
 * An existing LOCAL TEST state folder after an update (intafaced#6419). Accounts made before the new-device check
 * (I-signin-sessions-07) have no trusted device at all, so with the stack's check on every sign-in from the stack's one
 * TEST browser was refused. The stack's start re-trusts that browser for exactly those accounts, as the check being off
 * would have trusted it ("sign-in"), and for no other account. Every value here is a TEST fixture.
 */

/** The stack's one TEST browser key stands in here as a key of the same shape (TEST fixture). */
const LOCAL_TEST_DEVICE_KEY = 'LOCAL-TEST-retrust-fixture-browser-device-key';
const DB_URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const PASSWORD = 'a long enough sign-in passphrase';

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

const available = await postgresAvailable(DB_URL);

/**
 * The stack's re-trust step, loaded at run time so that on the code before the fix this file still loads and fails by
 * its own `expect` (the step is missing), not by an import.
 */
const RETRUST_MODULE = new URL('../../../../tooling/scripts/local-test-retrust.mjs', import.meta.url).href;
const stackStep = (await import(RETRUST_MODULE).catch(() => ({}))) as {
  retrustOldTestAccountsSql?: (deviceKey: string, schema: string) => string;
};

if (!available) {
  describe.skip('local test re-trust (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DB_URL,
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
  auth.useLogger({ warn: () => undefined });

  let counter = 0;
  /** An account made on the stack's TEST browser, as every scripted TEST account is. */
  const account = async () => {
    const email = `rt${process.pid}x${++counter}@example.com`;
    const session = await auth.register({
      handle: `rt${process.pid}x${counter}`,
      email,
      password: PASSWORD,
      deviceKey: LOCAL_TEST_DEVICE_KEY,
    });
    return { email, userId: session.userId };
  };
  /** The same account as a state folder from before the check holds it: no trusted device, ever. */
  const fromBeforeTheCheck = async () => {
    const who = await account();
    await db.sql`DELETE FROM trusted_devices WHERE user_id = ${who.userId}`;
    return who;
  };
  const signIn = (who: { email: string }) => auth.login({ identifier: who.email, password: PASSWORD, deviceKey: LOCAL_TEST_DEVICE_KEY });
  const refusal = async (who: { email: string }) => {
    const err = await signIn(who).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(TrustedDeviceError);
    return (err as TrustedDeviceError).code;
  };
  const retrust = async () => {
    expect(typeof stackStep.retrustOldTestAccountsSql, 'the stack has a step that re-trusts its TEST browser').toBe('function');
    return (await db.sql.unsafe<Array<{ user_id: string }>>(stackStep.retrustOldTestAccountsSql!(LOCAL_TEST_DEVICE_KEY, db.schema))).map(
      (r) => r.user_id,
    );
  };

  beforeEach(async () => {
    bus.reset();
    auth.usePasswordResetPolicy({ subjectKey: 'test-only-flow-subject-key-0123456789abcdef' });
    // As the stack runs: the check on and the LOCAL-TEST mail sender in place.
    auth.usePasswordResetMail({ async send() {} });
    auth.useNewDevicePolicy({ check: true, flowTtlSeconds: 600, maxAttempts: 3 });
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('an existing TEST state folder after an update (#6419)', () => {
    it('an account from before the check is refused on the TEST browser, then signs in once the stack re-trusts it', async () => {
      const old = await fromBeforeTheCheck();
      // No trusted device and no confirmed address: nothing can approve this browser, so the folder had to be wiped.
      expect(await refusal(old)).toBe('auth.device_approval_unavailable');

      expect(await retrust()).toEqual([old.userId]);

      const session = await signIn(old);
      expect(session.userId).toBe(old.userId);
      const rows = await db.sql<Array<{ trusted_by: string; label: string }>>`
        SELECT trusted_by, label FROM trusted_devices WHERE user_id = ${old.userId} AND removed_at IS NULL
      `;
      expect(rows).toEqual([{ trusted_by: 'sign-in', label: 'LOCAL TEST browser (account from before the new-device check)' }]);
    });

    it('leaves every account that ever had a trusted device alone, and a second run adds nothing', async () => {
      const current = await account();
      const removedAll = await account();
      await db.sql`UPDATE trusted_devices SET removed_at = now() WHERE user_id = ${removedAll.userId}`;
      const old = await fromBeforeTheCheck();

      expect(await retrust()).toEqual([old.userId]);
      expect(await retrust()).toEqual([]);

      // A person who removed every device is still asked, as the check means; the current account is untouched.
      expect(await refusal(removedAll)).toBe('auth.device_approval_unavailable');
      expect((await signIn(current)).userId).toBe(current.userId);
      const [n] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM trusted_devices WHERE user_id = ${current.userId}`;
      expect(n!.n).toBe(1);
    });
  });
}

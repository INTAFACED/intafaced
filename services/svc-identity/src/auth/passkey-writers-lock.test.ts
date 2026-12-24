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
import type { FactorActor } from './factor-gate.js';
import { softMlDsaPasskey } from './soft-passkey.testkit.js';
import type { StoredWebAuthnCredential } from './webauthn.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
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

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('passkey writers row lock (Postgres unavailable — start docker compose)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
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

  const actor: FactorActor = { mfa: true, privileged: false, stepUpVerified: true };
  type SoftKey = ReturnType<typeof softMlDsaPasskey>;

  let n = 0;
  async function person() {
    const handle = `lock${process.pid}x${++n}`;
    const email = `${handle}@example.com`;
    const { userId } = await auth.register({ handle, email, password: PASSWORD });
    return { userId, email };
  }
  async function readyToEnrol(userId: string, key: SoftKey) {
    const { challenge } = await auth.startWebauthnRegistration(userId, actor);
    const response = key.register(challenge);
    return () => auth.confirmWebauthnRegistration(userId, actor, response);
  }
  async function enrol(userId: string, key: SoftKey) {
    await (
      await readyToEnrol(userId, key)
    )();
  }
  async function readyToSignIn(email: string, key: SoftKey) {
    const { challenge } = await auth.startWebauthnAuthentication(email);
    const response = key.assert(challenge);
    return () => auth.confirmWebauthnAuthentication(email, response);
  }
  async function credsOf(userId: string): Promise<StoredWebAuthnCredential[]> {
    const rows = await db.sql<Array<{ webauthn_creds: StoredWebAuthnCredential[] }>>`SELECT webauthn_creds FROM users WHERE id = ${userId}`;
    return rows[0]!.webauthn_creds;
  }

  async function bothWaitBehind(holder: number): Promise<void> {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const [row] = await db.sql<Array<{ n: number }>>`
        WITH waiting AS (
          SELECT pid, pg_blocking_pids(pid) AS behind FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'
        ), first AS (SELECT pid FROM waiting WHERE ${holder} = ANY(behind))
        SELECT count(*)::int AS n FROM waiting
         WHERE pid IN (SELECT pid FROM first) OR behind && ARRAY(SELECT pid FROM first)`;
      if ((row?.n ?? 0) >= 2) return;
    }
    throw new Error('both writers must be waiting for the row before it is let go');
  }

  /** Both writers are held at the user row until both are there, so one that writes back the list it read first loses the other's change. */
  async function atOnce(userId: string, writers: readonly [() => Promise<unknown>, () => Promise<unknown>]): Promise<void> {
    let running: Array<Promise<unknown>> = [];
    await db.sql.begin(async (tx) => {
      const [holder] = await tx<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM users WHERE id = ${userId} FOR UPDATE`;
      running = writers.map((write) => write());
      await bothWaitBehind(holder!.pid);
    });
    await Promise.all(running);
  }

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('passkey writers take the user row lock (#4618)', () => {
    it('two parallel enrolments both land (no lost update)', async () => {
      const { userId } = await person();
      const [a, b] = [softMlDsaPasskey(), softMlDsaPasskey()];
      await atOnce(userId, [await readyToEnrol(userId, a), await readyToEnrol(userId, b)]);
      expect((await credsOf(userId)).map((c) => c.credentialId).sort()).toEqual([a.id, b.id].sort());
    });

    it('an enrolment racing a removal cannot bring the removed passkey back', async () => {
      const { userId } = await person();
      const [old, added] = [softMlDsaPasskey(), softMlDsaPasskey()];
      await enrol(userId, old);
      await atOnce(userId, [await readyToEnrol(userId, added), () => auth.removeWebauthnCredential(userId, actor, old.id)]);
      expect((await credsOf(userId)).map((c) => c.credentialId)).toEqual([added.id]);
    });

    it('two parallel assertions on different passkeys both advance their counters', async () => {
      const { userId, email } = await person();
      const [k1, k2] = [softMlDsaPasskey(), softMlDsaPasskey()];
      await enrol(userId, k1);
      await enrol(userId, k2);
      await atOnce(userId, [await readyToSignIn(email, k1), await readyToSignIn(email, k2)]);
      const stored = await credsOf(userId);
      expect(stored.find((c) => c.credentialId === k1.id)?.counter).toBe(1);
      expect(stored.find((c) => c.credentialId === k2.id)?.counter).toBe(1);
    });

    it('an assertion racing a removal cannot bring the removed passkey back', async () => {
      const { userId, email } = await person();
      const [k1, k2] = [softMlDsaPasskey(), softMlDsaPasskey()];
      await enrol(userId, k1);
      await enrol(userId, k2);
      await atOnce(userId, [await readyToSignIn(email, k1), () => auth.removeWebauthnCredential(userId, actor, k2.id)]);
      const stored = await credsOf(userId);
      expect(stored.map((c) => c.credentialId)).toEqual([k1.id]);
      expect(stored[0]!.counter).toBe(1);
    });
  });
}

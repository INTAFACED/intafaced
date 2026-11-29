import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import type { IdentityOperationIntent } from '@intafaced/contracts';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { OperationIdentityDecisions } from './operation-identity-decisions.js';

/**
 * A grant stored on a sign-in (a copy follow's place grant, a grid's or TWAP's start) names the session id it was
 * taken on. Every refresh rotates that sign-in to a new session row and marks the old one revoked, so the stored id
 * is stale once the person uses the app again. The sign-in is the credential: rotation keeps it, signing out ends it.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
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
const PASSWORD = 'correct horse battery staple';

if (!(await postgresAvailable(URL))) {
  describe.skip('operation decisions on a rotated sign-in (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_rotated_grant',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(db.sql, bus, new RankService(db.sql, bus), tokenConfig);
  const decisions = new OperationIdentityDecisions(db.sql);
  afterAll(async () => {
    await db.drop();
  });

  let counter = 0;
  const signIn = async () => {
    const handle = `rotgrant${++counter}`;
    await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    const tokens = await auth.login({ identifier: handle, password: PASSWORD, device: 'Laptop' });
    return { userId: tokens.userId, sessionId: tokens.sessionId, refreshToken: tokens.refreshToken };
  };
  const copyMirror = (userId: string, sessionId: string): IdentityOperationIntent => ({
    operation: { service: 'svc-trade', kind: 'copy.mirror', userId },
    businessId: `copy.follow:${randomUUID()}`,
    payloadHash: 'sha256:' + 'c'.repeat(64),
    authority: { kind: 'credential', subject: { userId, credential: { kind: 'session', sessionId } } },
  });
  const decide = (intent: IdentityOperationIntent) => decisions.decide({ mode: 'grant', intent }, 'svc-trade');

  describe('operation decisions on a rotated sign-in', () => {
    it('grants on the session id a grant was taken on after that sign-in refreshes, again and again', async () => {
      const person = await signIn();
      expect(await decide(copyMirror(person.userId, person.sessionId))).toMatchObject({ status: 'granted' });
      let refreshToken = person.refreshToken;
      for (let i = 0; i < 3; i += 1) {
        const next = await auth.refresh(refreshToken);
        expect(next.sessionId).not.toBe(person.sessionId);
        refreshToken = next.refreshToken;
        expect(await decide(copyMirror(person.userId, person.sessionId))).toMatchObject({ status: 'granted' });
      }
    });

    it('denies that grant once the person signs that sign-in out, and a stored id of another person never passes', async () => {
      const person = await signIn();
      const other = await signIn();
      const rotated = await auth.refresh(person.refreshToken);
      await auth.logout(rotated.refreshToken);
      expect(await decide(copyMirror(person.userId, person.sessionId))).toMatchObject({
        status: 'cancelled',
        code: 'auth.credential_denied',
      });
      await auth.refresh(other.refreshToken);
      expect(await decide(copyMirror(person.userId, other.sessionId))).toMatchObject({
        status: 'cancelled',
        code: 'auth.credential_denied',
      });
    });

    it('denies a grant on a sign-in revoked before it ever rotated, and one past the sign-in expiry', async () => {
      const ended = await signIn();
      await auth.logout(ended.refreshToken);
      expect(await decide(copyMirror(ended.userId, ended.sessionId))).toMatchObject({
        status: 'cancelled',
        code: 'auth.credential_denied',
      });
      const lapsed = await signIn();
      const tip = await auth.refresh(lapsed.refreshToken);
      await db.sql`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE id = ${tip.sessionId}`;
      expect(await decide(copyMirror(lapsed.userId, lapsed.sessionId))).toMatchObject({
        status: 'cancelled',
        code: 'auth.credential_denied',
      });
    });
  });
}

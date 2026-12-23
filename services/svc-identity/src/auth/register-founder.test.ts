import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { canonicalInvite, founderEnrolmentConfig, generateFounderInvites, type FounderEnrolmentConfig } from './founder-enrolment.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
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

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('founder enrolment (Postgres unavailable)', () => {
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
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, randomBytes(32).toString('base64'));
  const logged: string[] = [];
  auth.useLogger({ warn: (obj, msg) => void logged.push(JSON.stringify({ ...obj, msg })) });
  await rank.seedTiers();

  let clock = new Date('2026-10-14T00:00:00.000Z');
  let invites = generateFounderInvites(clock);
  let config: FounderEnrolmentConfig | undefined;
  let counter = 0;
  const unique = () => `f${process.pid}x${++counter}`;

  const api = (opts: { registrationOpen?: boolean; invites?: FounderEnrolmentConfig | undefined } = {}) =>
    createIdentityRouter(auth, rank, {
      ...(opts.registrationOpen === undefined ? {} : { registrationOpen: opts.registrationOpen }),
      founderEnrolment: { invites: 'invites' in opts ? opts.invites : config, now: () => clock },
    }).createCaller({ principal: null, service: null, region: 'DE', requestId: 'req-founder' });

  const enrol = (invite: string, over: Partial<{ handle: string; email: string; password: string }> = {}, caller = api()) => {
    const handle = over.handle ?? unique();
    return caller.auth.registerFounder({
      invite,
      handle,
      email: over.email ?? `${handle}@example.com`,
      password: over.password ?? PASSWORD,
    });
  };

  const pinFounders = async () => {
    const [a, b] = await Promise.all([enrol(invites.codes[0]!), enrol(invites.codes[1]!)]);
    await db.sql`INSERT INTO founder_control_configuration (founder_ids) VALUES (${db.sql.array([a.userId, b.userId])}::uuid[])`;
    return [a.userId, b.userId] as const;
  };

  beforeEach(async () => {
    await db.truncateAll();
    logged.length = 0;
    clock = new Date('2026-10-14T00:00:00.000Z');
    invites = generateFounderInvites(clock);
    config = founderEnrolmentConfig(invites.hashes.join(','), invites.expiresAt);
  });

  afterAll(async () => {
    await db.drop();
  });

  describe('auth.registerFounder', () => {
    it('auth.invite_invalid: a wrong, malformed or recycled-hash code creates nothing', async () => {
      const other = generateFounderInvites(clock);
      for (const bad of [other.codes[0]!, 'not-a-code', invites.hashes[0]!, 'A'.repeat(32)]) {
        await expect(enrol(bad)).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.invite_invalid' } });
      }
      expect(await db.sql`SELECT count(*)::int AS n FROM users`).toEqual([{ n: 0 }]);
      expect(await db.sql`SELECT count(*)::int AS n FROM founder_invites_used`).toEqual([{ n: 0 }]);
    });

    it('auth.invite_expired: refused at and after the expiry, still fine just before it', async () => {
      clock = new Date(new Date(invites.expiresAt).getTime() - 1);
      await expect(enrol(invites.codes[0]!)).resolves.toBeTruthy();
      clock = new Date(invites.expiresAt);
      await expect(enrol(invites.codes[1]!)).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'auth.invite_expired' } });
      clock = new Date('2030-01-01T00:00:00Z');
      await expect(enrol(invites.codes[1]!)).rejects.toMatchObject({ cause: { code: 'auth.invite_expired' } });
      await expect(enrol(generateFounderInvites().codes[0]!)).rejects.toMatchObject({ cause: { code: 'auth.invite_invalid' } });
    });

    it('auth.founder_enrolment_closed: not configured (nothing, or only half) is closed', async () => {
      for (const unset of [
        undefined,
        founderEnrolmentConfig(invites.hashes.join(','), undefined),
        founderEnrolmentConfig(undefined, invites.expiresAt),
      ]) {
        await expect(enrol(invites.codes[0]!, {}, api({ invites: unset }))).rejects.toMatchObject({
          code: 'FORBIDDEN',
          cause: { code: 'auth.founder_enrolment_closed' },
        });
      }
      expect(await db.sql`SELECT count(*)::int AS n FROM users`).toEqual([{ n: 0 }]);
    });

    it('auth.founder_enrolment_closed: refuses forever once the founder pair is pinned', async () => {
      await pinFounders();
      const fresh = generateFounderInvites(clock);
      const freshConfig = founderEnrolmentConfig(fresh.hashes.join(','), fresh.expiresAt);
      await expect(enrol(fresh.codes[0]!, {}, api({ invites: freshConfig }))).rejects.toMatchObject({
        cause: { code: 'auth.founder_enrolment_closed' },
      });
      await expect(enrol(invites.codes[0]!)).rejects.toMatchObject({ cause: { code: 'auth.founder_enrolment_closed' } });
      clock = new Date('2031-01-01T00:00:00Z');
      await expect(enrol(fresh.codes[1]!, {}, api({ invites: freshConfig }))).rejects.toMatchObject({
        cause: { code: 'auth.founder_enrolment_closed' },
      });
      expect(await db.sql`SELECT count(*)::int AS n FROM users`).toEqual([{ n: 2 }]);
    });

    it('RACE: parallel enrolments with the same invite give exactly one winner and one account', async () => {
      for (let round = 0; round < 3; round += 1) {
        await db.truncateAll();
        const fresh = generateFounderInvites(clock);
        const cfg = founderEnrolmentConfig(fresh.hashes.join(','), fresh.expiresAt);
        const caller = api({ invites: cfg });
        const outcomes = await Promise.allSettled(Array.from({ length: 6 }, () => enrol(fresh.codes[0]!, {}, caller)));
        const won = outcomes.filter((o) => o.status === 'fulfilled');
        const lost = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected');
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(5);
        for (const l of lost) expect(l.reason).toMatchObject({ code: 'CONFLICT', cause: { code: 'auth.invite_used' } });
        expect(await db.sql`SELECT count(*)::int AS n FROM users`).toEqual([{ n: 1 }]);
        expect(await db.sql`SELECT count(*)::int AS n FROM founder_invites_used`).toEqual([{ n: 1 }]);
        expect(await db.sql`SELECT count(*)::int AS n FROM profiles`).toEqual([{ n: 1 }]);
      }
    });

    it('the spent-invite history cannot be edited or deleted (a spent invite cannot be revived)', async () => {
      await enrol(invites.codes[0]!);
      await expect(db.sql`DELETE FROM founder_invites_used`).rejects.toThrow(/immutable/);
      await expect(db.sql`UPDATE founder_invites_used SET used_at = now()`).rejects.toThrow(/immutable/);
    });

    it('writes the audit event founder.enrolled {userId} and logs no invite, password or hash', async () => {
      const handle = unique();
      const email = `${handle}@example.com`;
      const secretPassword = 'a-very-unlikely-password-value-91823';
      const session = await enrol(invites.codes[0]!, { handle, email, password: secretPassword });
      await expect(enrol(invites.codes[0]!)).rejects.toBeTruthy();
      await expect(enrol('WRONG-CODE-WRONG-CODE-WRONG-CODE-12')).rejects.toBeTruthy();
      expect(logged).toContainEqual(JSON.stringify({ audit: 'founder.enrolled', userId: session.userId, msg: 'founder.enrolled' }));
      const everything = logged.join('\n');
      for (const secret of [
        canonicalInvite(invites.codes[0]!),
        invites.codes[0]!,
        invites.hashes[0]!,
        invites.hashes[1]!,
        secretPassword,
        email,
      ]) {
        expect(everything).not.toContain(secret);
      }
    });
  });
}

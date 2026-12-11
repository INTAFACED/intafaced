import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { MemoryEventBus } from '@intafaced/events';
import type { Context, IdentityAccountControlInput } from '@intafaced/contracts';
import { FounderControls, parseFounderPair } from './founder-controls.js';
import { approvedUnfreeze } from './unfreeze-approval.testkit.js';
import { lockFounderControls } from './founder-control-lock.js';
import { relayStaffAccountFreezeEvents } from './staff-account-freeze.js';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const migrationDirectory = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(migrationDirectory)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(migrationDirectory, file), 'utf8'));
const tokens = {
  secret: 'a-founder-controls-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const available = await postgresAvailable(url);

if (!available) {
} else {
  const db: TestDatabase = await createTestDatabase({ service: 'identity', url, migrations });
  let controls: FounderControls;
  let first: Context;
  let second: Context;
  let ordinary: Context;
  let target: string;

  const seed = async (mfa = true): Promise<Context> => {
    const userId = randomUUID();
    const sessionId = randomUUID();
    const handle = `f${userId.replaceAll('-', '').slice(0, 16)}`;
    await db.sql`INSERT INTO users (id, handle, email, password_hash, totp_secret, totp_enrolled_at) VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, ${'test-password-hash'}, ${mfa ? 'verified-test-factor' : null}, ${mfa ? new Date() : null})`;
    await db.sql`INSERT INTO sessions (id, user_id, refresh_hash, mfa, expires_at) VALUES (${sessionId}, ${userId}, ${`refresh:${sessionId}`}, ${mfa}, ${new Date(Date.now() + 3600000)})`;
    const { token } = await issueAccessToken(
      { userId, sessionId, scopes: ['identity:read', 'identity:write', 'ops:read', 'ops:write'], mfa },
      tokens,
    );
    return { principal: await verifyAccessToken(token, tokens), service: null, region: 'DE', requestId: randomUUID() };
  };
  const command = (action: 'restrict' | 'restore' = 'restrict', expectedVersion = '0'): IdentityAccountControlInput => ({
    requestId: randomUUID(),
    target: { area: 'identity', userId: target },
    action,
    reason: 'Incident review',
    expectedVersion,
  });
  const approvedRestore = async (by: Context, approver: string, expectedVersion: string): Promise<IdentityAccountControlInput> => ({
    ...command('restore', expectedVersion),
    approvalId: await approvedUnfreeze(db.sql, {
      requesterId: by.principal!.userId,
      approverId: approver,
      userId: target,
      reason: 'Incident review',
      expectedVersion,
    }),
  });
  const state = async (userId = target) =>
    (
      await db.sql<
        Array<{ status: string; version: string }>
      >`SELECT status, identity_control_version::text AS version FROM users WHERE id = ${userId}`
    )[0];

  beforeEach(async () => {
    await db.truncateAll();
    first = await seed();
    second = await seed();
    ordinary = await seed();
    target = ordinary.principal!.userId;
    controls = new FounderControls(db.sql, parseFounderPair(first.principal!.userId, second.principal!.userId));
    expect(await controls.bootstrap()).toBe(true);
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('atomic founder identity controls against Postgres', () => {















    it('a freeze records one staff freeze row under its audit id; the relay announces it once; a repeat or a restore records none (J-ops-console-04 #1)', async () => {
      const freezes = async () =>
        db.sql<
          Array<{ id: string; user_id: string; published: boolean }>
        >`SELECT id, user_id, published_at IS NOT NULL AS published FROM staff_account_freezes ORDER BY recorded_at`;
      const frozen = await controls.change(first, command());
      expect(frozen).toMatchObject({ outcome: 'changed' });
      expect(await freezes()).toEqual([{ id: frozen.auditId, user_id: target, published: false }]);
      expect(await controls.change(second, command('restrict', '1'))).toMatchObject({ outcome: 'noop' });
      expect(await freezes()).toHaveLength(1);
      const bus = new MemoryEventBus('svc-identity');
      const publish = vi.spyOn(bus, 'publish');
      expect(await relayStaffAccountFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(1);
      expect(await relayStaffAccountFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(0);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith(
        'staffAccountFrozen',
        { userId: target, freezeId: frozen.auditId, since: expect.any(String) },
        { idempotencyKey: `identity.staff_account_freeze.frozen:${frozen.auditId}` },
      );
      expect(await freezes()).toEqual([{ id: frozen.auditId, user_id: target, published: true }]);
      await expect(db.sql`UPDATE staff_account_freezes SET published_at = now() WHERE id = ${frozen.auditId}`).rejects.toThrow(
        /append-only/,
      );
      await expect(db.sql`DELETE FROM staff_account_freezes WHERE id = ${frozen.auditId}`).rejects.toThrow(/append-only/);
      await controls.change(second, await approvedRestore(second, first.principal!.userId, '1'));
      expect(await freezes()).toHaveLength(1);
    });

    it('a publish that fails leaves the staff freeze for the next relay run', async () => {
      await controls.change(first, command());
      const bus = new MemoryEventBus('svc-identity');
      vi.spyOn(bus, 'publish').mockRejectedValueOnce(new Error('TEST bus down'));
      await expect(relayStaffAccountFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).rejects.toThrow('TEST bus down');
      expect(await relayStaffAccountFreezeEvents({ sql: db.sql, bus, now: () => new Date() })).toBe(1);
    });

    it('rolls back all status, version and credential changes if durable audit fails', async () => {
      await db.sql.unsafe(
        `CREATE FUNCTION identity.test_reject_control_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = 'identity' THEN RAISE EXCEPTION 'injected audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER test_control_audit_failure BEFORE INSERT ON identity.founder_control_audit FOR EACH ROW EXECUTE FUNCTION identity.test_reject_control_audit()`,
      );
      try {
        await expect(controls.change(first, command())).rejects.toMatchObject({ code: 'identity.controls_unavailable' });
        expect(await state()).toEqual({ status: 'active', version: '0' });
        expect((await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM sessions WHERE user_id = ${target}`)[0]!.revoked).toBe(false);
        expect(await db.sql`SELECT id FROM staff_account_freezes`).toHaveLength(0);
      } finally {
        await db.sql.unsafe(
          'DROP TRIGGER test_control_audit_failure ON identity.founder_control_audit; DROP FUNCTION identity.test_reject_control_audit()',
        );
      }
    });






    it("the founder's own status answers while a command holds the founder-controls lock and the founder's rows (#8299)", async () => {
      const founder = first.principal!.userId;
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      const holder = db.sql.begin(async (tx) => {
        await lockFounderControls(tx as unknown as typeof db.sql);
        await tx`SELECT id FROM sessions WHERE user_id = ${founder} FOR UPDATE`;
        await tx`SELECT id FROM users WHERE id = ${founder} FOR UPDATE`;
        await tx`SELECT user_id FROM founder_operator_entitlements WHERE user_id = ${founder} FOR UPDATE`;
        held();
        await released;
      });
      await holding;
      try {
        const answer = await Promise.race([
          controls.operatorStatus(first),
          new Promise<'waited'>((resolve) => setTimeout(() => resolve('waited'), 2000)),
        ]);
        expect(answer).toMatchObject({ status: 'enabled', userId: founder });
      } finally {
        release();
        await holder;
      }
      await db.sql`UPDATE founder_operator_entitlements SET enabled = false WHERE user_id = ${founder}`;
      expect(await controls.operatorStatus(first)).toMatchObject({ status: 'revoked' });
    });





  });
}

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { issueAccessToken, verifyAccessToken, type Principal } from '@intafaced/auth';
import type { Context, IdentityOperationIntent } from '@intafaced/contracts';
import { subMerchantSummaryView, subMerchantView } from '@intafaced/contracts/pay-call-schemas';
import { SubMerchantService } from './submerchants.js';
import { createSubMerchantRouter } from './submerchant-router.js';
import { createPayfacAuthorityGuard, drainPayfacPermissionIntents } from './payfac-authority.js';
import { PayoutAdmissionError } from './payout-admission.js';
import { truncatePayForTest } from './payment-events-test-reset.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const allMigrationNames = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort();
const allMigrations = allMigrationNames.map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const authConfig = {
  secret: 'payfac-child-disclosure-commit-order-test-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_payfac_order_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

async function runMigrate(url: string, down = false): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts', ...(down ? ['--down'] : [])], {
      cwd: join(here, '..'),
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

async function ctxOf(userId: string, scopes: Principal['scopes'] = ['pay:read', 'pay:write']): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: randomUUID(), scopes, tier: 'full', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: randomUUID() };
}

async function waitForBlock(adminSql: postgres.Sql, blockedPid: number, maxChecks = 300): Promise<boolean> {
  for (let i = 0; i < maxChecks; i++) {
    const [row] = await adminSql<Array<{ count: number }>>`
      SELECT cardinality(pg_blocking_pids(${blockedPid}))::int AS count
    `;
    if (Number(row?.count ?? 0) > 0) return true;
    await adminSql`SELECT pg_sleep(0.01)`;
  }
  return false;
}

const norm = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>');

async function expectRefusal(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await fn();
  } catch (err) {
    const e = err as { code?: string; message?: string };
    return { code: String(e.code ?? ''), message: String(e.message ?? '') };
  }
  throw new Error('expected refusal');
}

describe('PayFac child disclosure field scope and committed permission ordering (#4537)', { timeout: 60_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let adminUrl = '';
  let db: TestDatabase;
  let sql!: TestDatabase['sql'];
  let trees!: SubMerchantService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminUrl = admin.url;
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: adminUrl, migrations: allMigrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', 'TRUNCATE pay.merchant_permission_events, pay.merchants RESTART IDENTITY CASCADE');
    trees = new SubMerchantService(sql);
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function seedMerchant(
    opts: { parentId?: string | null; mode?: 'gateway' | 'psp' | 'payfac'; kybStatus?: string; feeBps?: number } = {},
  ) {
    const id = randomUUID();
    const userId = randomUUID();
    await sql`
      INSERT INTO pay.merchants (id, user_id, parent_merchant_id, mode, status, kyb_status, settling_party, pricing, display_name, legal_name)
      VALUES (
        ${id}, ${userId}, ${opts.parentId ?? null},
        ${opts.mode ?? 'payfac'}::pay.merchant_mode,
        'active'::pay.merchant_status,
        ${opts.kybStatus ?? 'pending'}::pay.kyb_status,
        'self',
        ${sql.json({ feeBps: opts.feeBps ?? 150 } as never)},
        'Merchant Display', 'Merchant Legal Ltd'
      )
    `;
    return { id, userId };
  }

  function subMerchantRouter() {
    const lookup = {
      async getMerchantByUserId(uid: string) {
        const rows = await sql<Array<{ id: string }>>`SELECT id FROM pay.merchants WHERE user_id = ${uid} LIMIT 1`;
        return rows[0] ?? null;
      },
    };
    return createSubMerchantRouter(trees, lookup, sql);
  }

  describe('child-merchant profile disclosure and field scope', () => {
    it('returns full fields to the tree root, redacts denied kyb/profile fields to null for intermediate nodes, and hides foreign trees', async () => {
      const root = await seedMerchant({ kybStatus: 'approved', feeBps: 250 });
      const mid = await trees.createSubMerchant({
        actorMerchantId: root.id,
        parentMerchantId: root.id,
        userId: randomUUID(),
        pricing: { feeBps: 200 },
        actorId: root.userId,
        actorScope: 'pay:write',
      });
      const sibling = await trees.createSubMerchant({
        actorMerchantId: root.id,
        parentMerchantId: root.id,
        userId: randomUUID(),
        pricing: { feeBps: 180 },
        actorId: root.userId,
        actorScope: 'pay:write',
      });
      const leaf = await trees.createSubMerchant({
        actorMerchantId: mid.id,
        parentMerchantId: mid.id,
        userId: randomUUID(),
        pricing: { feeBps: 150 },
        actorId: mid.userId!,
        actorScope: 'pay:write',
      });
      await sql`UPDATE pay.merchants SET kyb_status = 'approved'::pay.kyb_status, status = 'active'::pay.merchant_status WHERE id = ${leaf.id}`;

      const otherRoot = await seedMerchant({ kybStatus: 'approved' });
      await trees.createSubMerchant({
        actorMerchantId: otherRoot.id,
        parentMerchantId: otherRoot.id,
        userId: randomUUID(),
        pricing: { feeBps: 120 },
        actorId: otherRoot.userId,
        actorScope: 'pay:write',
      });

      const rootCaller = subMerchantRouter().createCaller(await ctxOf(root.userId));
      const midCaller = subMerchantRouter().createCaller(await ctxOf(mid.userId!));
      const siblingCaller = subMerchantRouter().createCaller(await ctxOf(sibling.userId!));
      const foreignCaller = subMerchantRouter().createCaller(await ctxOf(otherRoot.userId));

      // Root holds every area implicitly: full child profile & KYB visible.
      const rootGet = await rootCaller.submerchant.get({ merchantId: leaf.id });
      expect(subMerchantView.parse(rootGet)).toMatchObject({
        id: leaf.id,
        userId: leaf.userId,
        status: 'active',
        kybStatus: 'approved',
        settlingParty: 'self',
        feeBps: 150,
      });

      // Intermediate holds default `merchant.profile` + `submerchant`, NOT `kyb`:
      // kybStatus must be redacted to null on get, list and summary.
      const midGetDefault = await midCaller.submerchant.get({ merchantId: leaf.id });
      expect(subMerchantView.parse(midGetDefault)).toMatchObject({
        id: leaf.id,
        userId: leaf.userId,
        status: 'active',
        kybStatus: null,
        settlingParty: 'self',
        feeBps: 150,
      });

      const midListDefault = await midCaller.submerchant.list({ merchantId: mid.id, limit: 50 });
      expect(midListDefault).toHaveLength(1);
      expect(subMerchantView.parse(midListDefault[0])).toMatchObject({
        id: leaf.id,
        userId: leaf.userId,
        status: 'active',
        kybStatus: null,
        settlingParty: 'self',
        feeBps: 150,
      });

      const midSummaryDefault = await midCaller.submerchant.summary({
        merchantId: leaf.id,
        recentPaymentsLimit: 5,
        grantsLimit: 10,
      });
      expect(subMerchantSummaryView.parse(midSummaryDefault)).toMatchObject({
        id: leaf.id,
        kybStatus: null,
        volume: null,
        recentPayments: null,
        grants: null,
      });

      // Revoke `merchant.profile` from intermediate over leaf:
      // - get and summary refuse FORBIDDEN (pay.submerchant_permission_denied)
      // - list still shows the structural child node, with ALL denied profile & kyb fields null.
      await trees.revokePermission({
        actorMerchantId: root.id,
        granteeMerchantId: mid.id,
        subjectMerchantId: leaf.id,
        area: 'merchant.profile',
        reason: 'Restrict child profile visibility',
        actorId: root.userId,
        actorScope: 'pay:write',
      });

      await expect(midCaller.submerchant.get({ merchantId: leaf.id })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('pay.submerchant_permission_denied'),
      });
      await expect(midCaller.submerchant.summary({ merchantId: leaf.id, recentPaymentsLimit: 5, grantsLimit: 10 })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('pay.submerchant_permission_denied'),
      });

      const midListProfileDenied = await midCaller.submerchant.list({ merchantId: mid.id, limit: 50 });
      expect(midListProfileDenied).toHaveLength(1);
      expect(subMerchantView.parse(midListProfileDenied[0])).toMatchObject({
        id: leaf.id,
        parentMerchantId: mid.id,
        mode: 'payfac',
        depth: 2,
        userId: null,
        status: null,
        kybStatus: null,
        settlingParty: null,
        feeBps: null,
      });

      // Grant `kyb` alone while `merchant.profile` stays revoked:
      // list discloses kybStatus while keeping profile fields null.
      await trees.grantPermission({
        actorMerchantId: root.id,
        granteeMerchantId: mid.id,
        subjectMerchantId: leaf.id,
        area: 'kyb',
        reason: 'Allow KYB status check only',
        actorId: root.userId,
        actorScope: 'pay:write',
      });
      const midListKybOnly = await midCaller.submerchant.list({ merchantId: mid.id, limit: 50 });
      expect(subMerchantView.parse(midListKybOnly[0])).toMatchObject({
        id: leaf.id,
        userId: null,
        status: null,
        kybStatus: 'approved',
        settlingParty: null,
        feeBps: null,
      });

      // Foreign tree and sibling requests match nonexistent ghost refusal (no existence oracle).
      const ghost = randomUUID();
      const foreignGet = await expectRefusal(() => foreignCaller.submerchant.get({ merchantId: leaf.id }));
      const ghostGet = await expectRefusal(() => foreignCaller.submerchant.get({ merchantId: ghost }));
      expect(foreignGet.code).toBe('NOT_FOUND');
      expect(norm(foreignGet.message)).toBe(norm(ghostGet.message));

      const siblingList = await expectRefusal(() => siblingCaller.submerchant.list({ merchantId: mid.id, limit: 50 }));
      const ghostList = await expectRefusal(() => siblingCaller.submerchant.list({ merchantId: ghost, limit: 50 }));
      expect(siblingList.code).toBe('NOT_FOUND');
      expect(norm(siblingList.message)).toBe(norm(ghostList.message));

      // Smuggled actorMerchantId / parentMerchantId in request body never overrides authenticated principal.
      await expect(
        midCaller.submerchant.get({
          merchantId: leaf.id,
          ...({ actorMerchantId: root.id, parentMerchantId: root.id } as Record<string, unknown>),
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        foreignCaller.submerchant.list({
          merchantId: mid.id,
          limit: 50,
          ...({ actorMerchantId: root.id, parentMerchantId: root.id } as Record<string, unknown>),
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
  });

  describe('committed permission ordering and cutoff serialization', () => {
    it('serializes native concurrent grant and revoke so committed seq matches commit order in both directions', async () => {
      const root = await seedMerchant({ kybStatus: 'approved' });
      const mid = await seedMerchant({ parentId: root.id });
      const leaf = await seedMerchant({ parentId: mid.id });

      const conn1 = postgres(db.url, { max: 1, onnotice: () => undefined });
      const conn2 = postgres(db.url, { max: 1, onnotice: () => undefined });
      try {
        const pidRows = await conn2<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        const pid2 = pidRows[0]!.pid;

        // Direction 1: conn1 starts grant, conn2 starts revoke while conn1 is open.
        // conn2 must block on the subject FOR UPDATE guard and commit with a strictly higher seq.
        await conn1`BEGIN`;
        const [grantRow] = await conn1<Array<{ id: string; seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'grant', 'native concurrent grant', ${root.userId}, ${root.id}, 'pay:write')
          RETURNING id, seq::text AS seq
        `;

        const revokePromise = conn2<Array<{ id: string; seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'revoke', 'native concurrent revoke', ${root.userId}, ${root.id}, 'pay:write')
          RETURNING id, seq::text AS seq
        `.execute();

        expect(await waitForBlock(sql, pid2)).toBe(true);
        await conn1`COMMIT`;
        const [revokeRow] = await revokePromise;

        expect(BigInt(revokeRow!.seq)).toBeGreaterThan(BigInt(grantRow!.seq));
        expect(await trees.holds(mid.id, leaf.id, 'payment')).toBe(false);
        const history1 = await trees.permissionHistory(root.id, leaf.id, 10);
        expect(history1[0]).toMatchObject({ id: revokeRow!.id, seq: revokeRow!.seq, action: 'revoke' });
        await expect(trees.permissionAuthorityEvidence(mid.userId, leaf.id, 'payment', sql)).rejects.toMatchObject({
          code: 'pay.submerchant_permission_denied',
        });

        // Direction 2: conn1 starts revoke, conn2 starts re-grant while conn1 is open.
        await conn1`BEGIN`;
        const [revoke2] = await conn1<Array<{ id: string; seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'revoke', 'native concurrent revoke 2', ${root.userId}, ${root.id}, 'pay:write')
          RETURNING id, seq::text AS seq
        `;
        const grant2Promise = conn2<Array<{ id: string; seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'grant', 'native concurrent re-grant', ${root.userId}, ${root.id}, 'pay:write')
          RETURNING id, seq::text AS seq
        `.execute();
        expect(await waitForBlock(sql, pid2)).toBe(true);
        await conn1`COMMIT`;
        const [grant2] = await grant2Promise;

        expect(BigInt(grant2!.seq)).toBeGreaterThan(BigInt(revoke2!.seq));
        expect(await trees.holds(mid.id, leaf.id, 'payment')).toBe(true);
        const evidence = await trees.permissionAuthorityEvidence(mid.userId, leaf.id, 'payment', sql);
        expect(evidence.proof).toEqual({
          kind: 'permission_event',
          grantEventId: grant2!.id,
          grantSequence: grant2!.seq,
        });
      } finally {
        await conn1`ROLLBACK`.catch(() => undefined);
        await conn2`ROLLBACK`.catch(() => undefined);
        await conn1.end();
        await conn2.end();
      }
    });

    it('never returns an uncommitted sequence proof and serializes native revokes with SHARE cutoff guards', async () => {
      const root = await seedMerchant({ kybStatus: 'approved' });
      const mid = await seedMerchant({ parentId: root.id });
      const leaf = await seedMerchant({ parentId: mid.id });

      // Uncommitted grant inside the same transaction must never be returned as sequence proof.
      const txConn = postgres(db.url, { max: 1, onnotice: () => undefined });
      const readerConn = postgres(db.url, { max: 1, onnotice: () => undefined });
      try {
        await txConn`BEGIN`;
        await txConn`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'grant', 'uncommitted grant', ${root.userId}, ${root.id}, 'pay:write')
        `;
        await expect(trees.permissionAuthorityEvidence(mid.userId, leaf.id, 'payment', txConn)).rejects.toMatchObject({
          code: 'pay.submerchant_permission_denied',
        });
        await txConn`ROLLBACK`;

        // Commit a real grant first, then verify SHARE cutoff guard blocks a native SQL revoke.
        const committedGrant = await trees.grantPermission({
          actorMerchantId: root.id,
          granteeMerchantId: mid.id,
          subjectMerchantId: leaf.id,
          area: 'payment',
          reason: 'committed payment grant',
          actorId: root.userId,
          actorScope: 'pay:write',
        });

        const revokePidRows = await txConn<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
        const revokePid = revokePidRows[0]!.pid;
        await readerConn`BEGIN`;
        await readerConn`SELECT id FROM pay.merchants WHERE id = ${leaf.id} FOR SHARE`;
        const evidenceDuringShare = await trees.permissionAuthorityEvidence(mid.userId, leaf.id, 'payment', readerConn);
        expect(evidenceDuringShare.proof).toEqual({
          kind: 'permission_event',
          grantEventId: committedGrant.id,
          grantSequence: committedGrant.seq,
        });

        const nativeRevoke = txConn<Array<{ seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${mid.id}, ${leaf.id}, 'payment', 'revoke', 'native cutoff revoke', ${root.userId}, ${root.id}, 'pay:write')
          RETURNING seq::text AS seq
        `.execute();
        expect(await waitForBlock(sql, revokePid)).toBe(true);
        await readerConn`COMMIT`;
        const [revoked] = await nativeRevoke;
        expect(BigInt(revoked!.seq)).toBeGreaterThan(BigInt(committedGrant.seq));
        await expect(trees.permissionAuthorityEvidence(mid.userId, leaf.id, 'payment', sql)).rejects.toMatchObject({
          code: 'pay.submerchant_permission_denied',
        });
      } finally {
        await txConn`ROLLBACK`.catch(() => undefined);
        await readerConn`ROLLBACK`.catch(() => undefined);
        await txConn.end();
        await readerConn.end();
      }
    });

    it('populated forward upgrade preserves original historical grant sequences, prepared identity intents, and unknown legacy proof', async () => {
      const commitOrderMigration = allMigrationNames.find((name) => name.includes('merchant_permission_commit_order'));
      const priorNames = commitOrderMigration ? allMigrationNames.filter((name) => name < commitOrderMigration) : allMigrationNames;

      const upgradeDb = await createTestDatabase({
        service: 'pay',
        url: adminUrl,
        migrations: priorNames.map((name) => readFileSync(join(drizzleDir, name), 'utf8')),
      });
      try {
        await upgradeDb.sql`CREATE TABLE pay.__migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
        for (const name of priorNames) {
          await upgradeDb.sql`INSERT INTO pay.__migrations (name) VALUES (${name})`;
        }

        const rootId = randomUUID();
        const rootUser = randomUUID();
        const midId = randomUUID();
        const midUser = randomUUID();
        const childId = randomUUID();
        const childUser = randomUUID();
        await upgradeDb.sql`
          INSERT INTO pay.merchants (id, user_id, parent_merchant_id, mode, status, kyb_status, pricing)
          VALUES
            (${rootId}, ${rootUser}, NULL, 'payfac', 'active', 'approved', '{"feeBps":250}'),
            (${midId}, ${midUser}, ${rootId}, 'payfac', 'active', 'approved', '{"feeBps":200}'),
            (${childId}, ${childUser}, ${midId}, 'payfac', 'active', 'approved', '{"feeBps":150}')
        `;

        const [legacyGrant] = await upgradeDb.sql<Array<{ id: string; seq: string }>>`
          INSERT INTO pay.merchant_permission_events
            (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
          VALUES (${midId}, ${childId}, 'payment', 'grant', 'pre-upgrade grant', ${rootUser}, ${rootId}, 'pay:write')
          RETURNING id, seq::text AS seq
        `;

        const validBusinessId = `payment.create:${randomUUID()}`;
        const unknownBusinessId = `payment.create:${randomUUID()}`;
        const sessionId = randomUUID();
        const validIntent: IdentityOperationIntent = {
          operation: { service: 'svc-pay', kind: 'payment.create', userId: childUser, merchantId: childId },
          businessId: validBusinessId,
          payloadHash: `sha256:${'a'.repeat(64)}`,
          authority: {
            kind: 'payfac_credential',
            subject: { userId: midUser, credential: { kind: 'session', sessionId } },
            area: 'payment',
            proof: {
              kind: 'explicit_grant',
              actorMerchantId: midId,
              subjectMerchantId: childId,
              grantEventId: legacyGrant!.id,
              grantSequence: legacyGrant!.seq,
            },
          },
        };
        const unknownLegacyProof = {
          kind: 'explicit_grant' as const,
          actorMerchantId: midId,
          subjectMerchantId: childId,
          grantEventId: randomUUID(),
          grantSequence: '999999',
        };
        const unknownIntent: IdentityOperationIntent = {
          operation: { service: 'svc-pay', kind: 'payment.create', userId: childUser, merchantId: childId },
          businessId: unknownBusinessId,
          payloadHash: `sha256:${'b'.repeat(64)}`,
          authority: {
            kind: 'payfac_credential',
            subject: { userId: midUser, credential: { kind: 'session', sessionId } },
            area: 'payment',
            proof: unknownLegacyProof,
          },
        };

        await upgradeDb.sql`
          INSERT INTO pay.payment_admissions (business_id, payment_id, merchant_id, merchant_control_version, intent, payload)
          VALUES
            (${validBusinessId}, ${randomUUID()}, ${childId}, 0, ${upgradeDb.sql.json(validIntent as never)}, '{"amount":"10"}'),
            (${unknownBusinessId}, ${randomUUID()}, ${childId}, 0, ${upgradeDb.sql.json(unknownIntent as never)}, '{"amount":"11"}')
        `;

        const up = await runMigrate(upgradeDb.url);
        expect(up.code, up.output).toBe(0);
        expect(commitOrderMigration).toBeDefined();

        // Historical grant row preserved verbatim with original seq.
        const [afterRow] = await upgradeDb.sql<Array<{ id: string; seq: string }>>`
          SELECT id, seq::text AS seq FROM pay.merchant_permission_events WHERE id = ${legacyGrant!.id}
        `;
        expect(afterRow).toEqual(legacyGrant);

        const upgradedTrees = new SubMerchantService(upgradeDb.sql);
        const guard = createPayfacAuthorityGuard(upgradedTrees);

        // Prepared intent matching original historical grant sequence validates cleanly.
        await expect(guard.validate(upgradeDb.sql, validIntent.authority)).resolves.toBeUndefined();

        // Unknown legacy proof stays preserved unmodified in storage and is still denied by validation.
        const [storedUnknown] = await upgradeDb.sql<Array<{ intent: IdentityOperationIntent }>>`
          SELECT intent FROM pay.payment_admissions WHERE business_id = ${unknownBusinessId}
        `;
        expect(storedUnknown?.intent.authority).toEqual(unknownIntent.authority);
        await expect(guard.validate(upgradeDb.sql, unknownIntent.authority)).rejects.toBeInstanceOf(PayoutAdmissionError);

        // Pending prepared PayFac intents still block revoke when no drain is wired.
        await expect(
          upgradedTrees.revokePermission({
            actorMerchantId: rootId,
            granteeMerchantId: midId,
            subjectMerchantId: childId,
            area: 'payment',
            reason: 'cutoff without drain',
            actorId: rootUser,
            actorScope: 'pay:write',
          }),
        ).rejects.toMatchObject({ code: 'pay.identity_admission_unavailable' });

        // With drain wired, pending intents cancel before revoke commits with seq > historical seq.
        const drainTrees = new SubMerchantService(upgradeDb.sql, (tx, current) =>
          drainPayfacPermissionIntents(tx, current, {
            decide: async ({ intent }) => ({
              status: 'cancelled',
              intent,
              code: 'admission.cancelled',
              decidedAt: new Date().toISOString(),
            }),
          }),
        );
        const postUpgradeRevoke = await drainTrees.revokePermission({
          actorMerchantId: rootId,
          granteeMerchantId: midId,
          subjectMerchantId: childId,
          area: 'payment',
          reason: 'post-upgrade cutoff',
          actorId: rootUser,
          actorScope: 'pay:write',
        });
        expect(BigInt(postUpgradeRevoke.seq)).toBeGreaterThan(BigInt(legacyGrant!.seq));
        expect(await upgradedTrees.holds(midId, childId, 'payment')).toBe(false);
      } finally {
        await upgradeDb.drop();
      }
    });
  });
});

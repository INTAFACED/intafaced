import { generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { HYBRID_ALG, hybridSignedText, type HybridPublicKey, type HybridSignature } from '@intafaced/contracts/device-signature';
import { recoveryClaimMessage, type RecoveryPublicJwk } from '@intafaced/contracts/identity-recovery';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from './auth-service.js';
import { confirmDeathNotice, deathNoticePayloadHash, recordDeathNotice, verifyRecoveryClaim, type DeathNoticeDeps } from './death-notices.js';
import { fingerprintOf } from './recovery-keys.js';

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const tokenConfig = {
  secret: 'an-identity-death-notice-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(
    db.sql,
    bus,
    new RankService(db.sql, bus),
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const deps: DeathNoticeDeps = { sql: db.sql, now: () => new Date() };

  let n = 0;
  async function customer() {
    const handle = `dn${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    await db.sql`INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes)
      VALUES (${session.userId}, 'TEST bot', ${randomBytes(32).toString('hex')}, ${`k${n}`}, ${['identity:read']})`;
    return { userId: session.userId, handle };
  }
  async function operator(scopes: string[] = ['admin:compliance'], mfa = true) {
    const handle = `dop${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    await db.sql`UPDATE sessions SET mfa = ${mfa} WHERE id = ${session.sessionId}`;
    const { token } = await issueAccessToken(
      { userId: session.userId, sessionId: session.sessionId, scopes, tier: 'none', mfa },
      tokenConfig,
    );
    const context = { principal: await verifyAccessToken(token, tokenConfig), service: null, region: 'DE', requestId: 'dn' } as Context;
    return { userId: session.userId, sessionId: session.sessionId, context };
  }
  async function approval(opts: { userId: string; noticeId: string; requester: string; approver: string | null; hash?: string }) {
    const approvalId = `apr-${randomUUID()}`;
    await db.sql`
      INSERT INTO action_approvals (
        approval_id, action_type, target_service, target_id, expected_version, payload_hash,
        requester_id, approver_id, policy_version, operation_id, status, created_at, expires_at, approved_at
      ) VALUES (
        ${approvalId}, 'identity.death_notice_confirm', 'svc-identity', ${opts.userId}, '1',
        ${opts.hash ?? deathNoticePayloadHash(opts.userId, opts.noticeId)}, ${opts.requester}, ${opts.approver}, '1', ${randomUUID()},
        ${opts.approver ? 'APPROVED' : 'PENDING'}, now(), now() + interval '1 hour', ${opts.approver ? new Date() : null}
      )`;
    return approvalId;
  }
  const approvalStatus = async (approvalId: string) =>
    (await db.sql<Array<{ status: string }>>`SELECT status FROM action_approvals WHERE approval_id = ${approvalId}`)[0]!.status;
  const account = async (userId: string) =>
    (
      await db.sql<Array<{ status: string; live: number; keys: number }>>`
        SELECT u.status,
          (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked = false) AS live,
          (SELECT count(*)::int FROM api_keys k WHERE k.user_id = u.id AND k.revoked = false) AS keys
        FROM users u WHERE u.id = ${userId}`
    )[0]!;
  const record = (context: Context, userId: string, caseRef = 'CASE-1', over: { reporterKind?: 'executor' | 'family' } = {}) =>
    recordDeathNotice(deps, context, {
      userId,
      caseRef,
      reporterKind: over.reporterKind ?? 'executor',
      evidenceDocumentIds: [],
      receivedAt: new Date().toISOString(),
    });
  async function confirmed() {
    const who = await customer();
    const agent = await operator();
    const second = await operator();
    const notice = await record(agent.context, who.userId);
    const approvalId = await approval({ userId: who.userId, noticeId: notice.noticeId, requester: agent.userId, approver: second.userId });
    const view = await confirmDeathNotice(deps, agent.context, { noticeId: notice.noticeId, approvalId });
    return { who, agent, second, notice: view, approvalId };
  }


  describe('recovery claim check (RC-identity-08)', () => {
    type Key = { privateKey: KeyObject; publicKey: RecoveryPublicJwk; id: string };
    async function addKey(userId: string, label: string): Promise<Key> {
      const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const jwk = pair.publicKey.export({ format: 'jwk' });
      const publicKey = { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! } as const;
      const [row] = await db.sql<Array<{ id: string }>>`
        INSERT INTO recovery_keys (user_id, kind, public_material_hash, label)
        VALUES (${userId}, 'key', ${await fingerprintOf(publicKey)}, ${label}) RETURNING id`;
      return { privateKey: pair.privateKey, publicKey, id: row!.id };
    }
    const signWith = (key: Key, claim: { userId: string; heirUserId: string; claimId: string }) => ({
      publicKey: key.publicKey,
      signature: sign('sha256', Buffer.from(recoveryClaimMessage(claim)), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString(
        'base64url',
      ),
    });
    async function estate(opts: { confirm?: boolean } = {}) {
      const owner = await customer();
      const heir = await customer();
      const sister = await addKey(owner.userId, 'Sister');
      const friend = await addKey(owner.userId, 'Friend');
      await db.sql`INSERT INTO recovery_plans (user_id, heir_user_id, threshold) VALUES (${owner.userId}, ${heir.userId}, 2)`;
      let noticeId: string | null = null;
      if (opts.confirm !== false) {
        const agent = await operator();
        const second = await operator();
        const notice = await record(agent.context, owner.userId);
        const approvalId = await approval({
          userId: owner.userId,
          noticeId: notice.noticeId,
          requester: agent.userId,
          approver: second.userId,
        });
        noticeId = (await confirmDeathNotice(deps, agent.context, { noticeId: notice.noticeId, approvalId })).noticeId;
      }
      const claim = { userId: owner.userId, heirUserId: heir.userId, claimId: randomUUID() };
      return { owner, heir, sister, friend, noticeId, claim };
    }








    it('a hybrid recovery key counts only when both halves verify, beside a P-256 key that counts as before', async () => {
      const { owner, sister, noticeId, claim } = await estate();
      const seed = new Uint8Array(randomBytes(32));
      const pq = ml_dsa65.keygen(seed);
      const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const jwk = ec.publicKey.export({ format: 'jwk' });
      const hybrid: HybridPublicKey = {
        alg: HYBRID_ALG,
        mldsa: Buffer.from(pq.publicKey).toString('base64url'),
        p256: { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! },
      };
      const [row] = await db.sql<Array<{ id: string }>>`
        INSERT INTO recovery_keys (user_id, kind, public_material_hash, label, alg, created_at)
        VALUES (${owner.userId}, 'key', ${await fingerprintOf(hybrid)}, 'Friend (hybrid)', ${HYBRID_ALG}, now() - interval '1 day') RETURNING id`;
      await db.sql`UPDATE recovery_keys SET revoked_at = now() - interval '1 day' WHERE user_id = ${owner.userId} AND label = 'Friend'`;
      const signHybrid = (message: string): HybridSignature => {
        const text = Buffer.from(hybridSignedText(HYBRID_ALG, message), 'utf8');
        return {
          alg: HYBRID_ALG,
          mldsa: Buffer.from(ml_dsa65.sign(new Uint8Array(text), pq.secretKey)).toString('base64url'),
          p256: sign('sha256', text, { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
        };
      };
      const good = signHybrid(recoveryClaimMessage(claim));
      const flip = (half: 'mldsa' | 'p256'): HybridSignature => {
        const bytes = Buffer.from(good[half], 'base64url');
        bytes[0] = bytes[0]! ^ 0x01;
        return { ...good, [half]: bytes.toString('base64url') };
      };
      const refused = { ok: false, code: 'identity.recovery_signature_invalid' };
      for (const signature of [
        flip('mldsa'),
        flip('p256'),
        { alg: good.alg, p256: good.p256 },
        { alg: good.alg, mldsa: good.mldsa },
        signHybrid(recoveryClaimMessage({ ...claim, claimId: randomUUID() })),
      ]) {
        expect(
          await verifyRecoveryClaim(db.sql, { ...claim, signatures: [signWith(sister, claim), { publicKey: hybrid, signature } as never] }),
        ).toEqual(refused);
      }
      const bare = sign('sha256', Buffer.from(recoveryClaimMessage(claim)), { key: ec.privateKey, dsaEncoding: 'ieee-p1363' }).toString(
        'base64url',
      );
      const asLegacy = await verifyRecoveryClaim(db.sql, {
        ...claim,
        signatures: [signWith(sister, claim), { publicKey: hybrid.p256, signature: bare }],
      });
      expect(asLegacy.ok).toBe(false);
      expect(
        await verifyRecoveryClaim(db.sql, { ...claim, signatures: [signWith(sister, claim), { publicKey: hybrid, signature: good }] }),
      ).toEqual({
        ok: true,
        noticeId,
        threshold: 2,
        signerKeyIds: [sister.id, row!.id].sort(),
      });
    });
  });
}

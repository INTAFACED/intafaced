import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { issueAccessToken as _unused, verifyAccessToken } from '@intafaced/auth';
import { mergeRouters, type Context, type TRPCError } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { createStepUpRouter } from '../step-up-router.js';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { AuthService, type SessionTokens } from '../auth/auth-service.js';
import { CustomerStepUpService } from '../auth/customer-step-up.js';
import { SqlCustomerStepUpStore } from '../auth/customer-step-up-store.js';
import { totp } from '../auth/totp.js';
import type { ClosureCheckResult } from '../closure/closure-client.js';
import { SubAccountDeleteService } from './sub-account-delete.js';

void _unused;

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const PASSWORD = 'correct horse battery staple';
const SCOPE = 'identity.step_up.sub_account_delete' as const;
const tokenConfig = {
  secret: 'an-identity-sub-account-delete-test-secret-long-enough',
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
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), { ttlSeconds: 60 });
  const stepUps = new CustomerStepUpService(db.sql, new SqlCustomerStepUpStore(db.sql), auth);
  let bankResult: ClosureCheckResult = { ok: true, blockers: [], balances: [] };
  let tradeResult: ClosureCheckResult = { ok: true, blockers: [], balances: [] };
  const asked: Array<{ userId: string; subAccountIds: readonly string[]; scope?: string }> = [];
  const subAccountDelete = new SubAccountDeleteService({
    sql: db.sql,
    approvals,
    bank: {
      check: async (input) => {
        asked.push(input);
        return bankResult;
      },
    },
    trade: { check: async () => tradeResult },
  });
  const api = mergeRouters(createIdentityRouter(auth, rank, { registrationOpen: true, subAccountDelete }), createStepUpRouter(stepUps));

  let n = 0;
  const unique = () => `sd${process.pid}x${++n}`;

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
    bankResult = { ok: true, blockers: [], balances: [] };
    tradeResult = { ok: true, blockers: [], balances: [] };
    asked.length = 0;
  });
  afterAll(async () => {
    await db.drop();
  });

  async function ctxOf(tokens: SessionTokens, extra: Record<string, unknown> = {}): Promise<Context> {
    const principal = await verifyAccessToken(tokens.accessToken, tokenConfig);
    return { principal: { ...principal, ...extra }, service: null, region: 'DE', requestId: 'req-subdelete' };
  }
  const callerOf = async (tokens: SessionTokens, extra?: Record<string, unknown>) => api.createCaller(await ctxOf(tokens, extra));

  async function register() {
    const handle = unique();
    return auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
  }
  async function enrolTotp(userId: string) {
    const started = await auth.startTotpEnrolment(userId, { mfa: false, privileged: false });
    await auth.confirmTotpEnrolment(userId, { mfa: false, privileged: false }, started.secret, totp(started.secret));
    return started.secret;
  }
  async function mint(tokens: SessionTokens, subAccountId: string, clientRequestId: string, secret: string) {
    await db.sql`UPDATE users SET totp_last_step = NULL WHERE id = ${tokens.userId}`;
    const caller = await callerOf(tokens);
    const begun = await caller.stepUp.begin({
      scope: SCOPE,
      purpose: 'account.subAccount.delete',
      target: subAccountId,
      fields: { subAccountId, clientRequestId },
    });
    const done = await caller.stepUp.complete({ challengeId: begun.challengeId, totpCode: totp(secret) });
    return done.stepUpApprovalId;
  }
  async function refusal(run: Promise<unknown>) {
    try {
      await run;
    } catch (err) {
      const wrapped = err as TRPCError & { cause?: { code?: string; blockers?: unknown } };
      return { trpc: wrapped.code, code: wrapped.cause?.code, blockers: wrapped.cause?.blockers };
    }
    throw new Error('expected a refusal');
  }
  const revokedOf = async (id: string) =>
    (await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM sub_accounts WHERE id = ${id}`)[0]?.revoked;




  it('subAccounts.revoke is removed from the router', () => {
    expect('subAccounts.revoke' in api._def.procedures).toBe(false);
  });

  it('subAccounts.create refuses API-key and sub-account principals with FORBIDDEN', async () => {
    const user = await register();
    const ownerCaller = await callerOf(user);
    const { id: subA } = await ownerCaller.subAccounts.create({ label: 'desk-a' });
    const { id: subB } = await ownerCaller.subAccounts.create({ label: 'desk-b' });

    const ownerPrincipal = await verifyAccessToken(user.accessToken, tokenConfig);
    const subToken = await auth.subAccountSession({ userId: user.userId, sessionId: ownerPrincipal.sid, subAccountId: subA });
    const subPrincipal = await verifyAccessToken(subToken.accessToken, tokenConfig);
    expect(subPrincipal.sub_account).toBe(subA);
    const subCaller = api.createCaller({ principal: subPrincipal, service: null, region: 'DE', requestId: 'req-sub-create' });
    expect(await refusal(subCaller.subAccounts.create({ label: 'from-sub' }))).toMatchObject({
      trpc: 'FORBIDDEN',
      code: 'auth.person_session_required',
    });

    const keyCaller = await callerOf(user, { kid: 'key-1' });
    expect(await refusal(keyCaller.subAccounts.create({ label: 'from-key' }))).toMatchObject({
      trpc: 'FORBIDDEN',
      code: 'auth.person_session_required',
    });

    const readOnlyCaller = await callerOf(user, { scopes: ['identity:read'] });
    expect(await refusal(readOnlyCaller.subAccounts.create({ label: 'from-ro' }))).toMatchObject({
      trpc: 'FORBIDDEN',
      code: 'scope.denied',
    });

    const rows = await db.sql<Array<{ id: string; revoked: boolean }>>`
      SELECT id, revoked FROM sub_accounts WHERE parent_user_id = ${user.userId}
    `;
    expect(rows.map((r) => r.id).sort()).toEqual([subA, subB].sort());
    expect(rows.every((r) => r.revoked === false)).toBe(true);
  });

}

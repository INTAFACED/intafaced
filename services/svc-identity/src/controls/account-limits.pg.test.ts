import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { AccountLimitOverrideSetInput, Context } from '@intafaced/contracts';
import type { TestDatabase } from '@intafaced/db';
import { IDENTITY_LIMIT_CHANGE_ACTION_TYPE } from '../auth/action-approval-audience.js';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { identityActionPayloadHash } from '../auth/privileged-dual-control.js';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { AccountLimitsDesk, parseLimitPolicy } from './account-limits.js';
import { FounderControls, parseFounderPair } from './founder-controls.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const tokens = {
  secret: 'an-account-limits-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const db: TestDatabase = await createTestDatabase({ service: 'identity', migrations });
afterAll(() => db.drop());

const person = async (): Promise<Context & { id: string }> => {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const handle = `l${userId.replaceAll('-', '').slice(0, 16)}`;
  await db.sql`INSERT INTO users (id, handle, email, password_hash, totp_secret, totp_enrolled_at)
    VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash', 'verified-test-factor', ${new Date('2026-06-01T00:00:00Z')})`;
  await db.sql`INSERT INTO sessions (id, user_id, refresh_hash, mfa, expires_at)
    VALUES (${sessionId}, ${userId}, ${`refresh:${sessionId}`}, true, ${new Date('2099-01-01T00:00:00Z')})`;
  const { token } = await issueAccessToken({ userId, sessionId, scopes: ['ops:read', 'ops:write'], mfa: true }, tokens);
  return { id: userId, principal: await verifyAccessToken(token, tokens), service: null, region: 'DE', requestId: randomUUID() };
};

// Catches: one founder lifting a customer's withdrawal limit above the owner's ceiling alone, or spending an approval given for another amount; the comparison is plain code, and only a browser walk checked it.
it('a withdrawal limit above the ceiling needs the second founder’s approval of exactly that change', async () => {
  const [first, second, customer] = [await person(), await person(), await person()];
  const controls = new FounderControls(db.sql, parseFounderPair(first.id, second.id));
  expect(await controls.bootstrap()).toBe(true);
  const desk = new AccountLimitsDesk(
    db.sql,
    controls,
    parseLimitPolicy(JSON.stringify({ maxLifetimeHours: '24', ceilings: { withdrawal: { USDC: '1000' } } })),
  );
  const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
  const change = (perTx: string, approvalId?: string): AccountLimitOverrideSetInput => ({
    requestId: randomUUID(),
    userId: customer.id,
    rail: 'withdrawal',
    assetId: 'USDC',
    perTx,
    rolling24h: null,
    expiresAt,
    reason: 'TEST limit change',
    expectedVersion: '0',
    ...(approvalId ? { approvalId } : {}),
  });
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), {
    ttlSeconds: 600,
    founders: { isFounder: async (userId) => userId === first.id || userId === second.id },
  });
  const approved = async (perTx: string): Promise<string> => {
    const payloadHash = identityActionPayloadHash(customer.id, {
      action: 'limit_override',
      rail: 'withdrawal',
      assetId: 'USDC',
      perTx,
      rolling24h: '',
      expiresAt,
      reason: 'TEST limit change',
    });
    const pending = await approvals.propose(first.id, {
      actionType: IDENTITY_LIMIT_CHANGE_ACTION_TYPE,
      targetService: 'svc-identity',
      targetId: customer.id,
      expectedVersion: '0',
      payloadHash,
      policyVersion: 'v1',
    });
    return (await approvals.approve(second.id, pending.approvalId, payloadHash)).approvalId;
  };
  const overrides = async () => (await db.sql`SELECT per_tx FROM account_limit_overrides`).map((row) => row.per_tx);

  expect(await desk.set(first, change('5000'))).toMatchObject({ outcome: 'refused', code: 'identity.limit_requires_approver' });
  expect(await desk.set(first, { ...change('500'), rolling24h: '5000' })).toMatchObject({
    outcome: 'refused',
    code: 'identity.limit_requires_approver',
  });
  expect(await desk.set(first, change('9000', await approved('5000')))).toMatchObject({
    outcome: 'refused',
    code: 'identity.limit_approval_mismatch',
  });
  expect(await desk.set(first, { ...change('500'), expiresAt: new Date(Date.now() + 25 * 3_600_000).toISOString() })).toMatchObject({
    outcome: 'refused',
    code: 'identity.limit_lifetime_exceeded',
  });
  const approvalId = await approved('5000');
  expect(await desk.set(second, change('5000', approvalId))).toMatchObject({
    outcome: 'refused',
    code: 'identity.limit_approval_mismatch',
  });
  expect(await overrides()).toEqual([]);

  expect(await desk.set(first, change('5000', approvalId))).toMatchObject({ outcome: 'changed', approverUserId: second.id });
  expect(await overrides()).toEqual(['5000']);
});

import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { AccountTierMoveInput, Context } from '@intafaced/contracts';
import type { TestDatabase } from '@intafaced/db';
import { IDENTITY_TIER_MOVE_ACTION_TYPE } from '../auth/action-approval-audience.js';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { identityActionPayloadHash } from '../auth/privileged-dual-control.js';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { parseAccountTiers } from './account-tiers.js';
import { FounderControls, parseFounderPair } from './founder-controls.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const tokens = {
  secret: 'an-account-tiers-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const db: TestDatabase = await createTestDatabase({ service: 'identity', migrations });
afterAll(() => db.drop());

const person = async (): Promise<Context & { id: string }> => {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const handle = `t${userId.replaceAll('-', '').slice(0, 16)}`;
  await db.sql`INSERT INTO users (id, handle, email, password_hash, totp_secret, totp_enrolled_at)
    VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash', 'verified-test-factor', ${new Date('2026-06-01T00:00:00Z')})`;
  await db.sql`INSERT INTO sessions (id, user_id, refresh_hash, mfa, expires_at)
    VALUES (${sessionId}, ${userId}, ${`refresh:${sessionId}`}, true, ${new Date('2099-01-01T00:00:00Z')})`;
  const { token } = await issueAccessToken({ userId, sessionId, scopes: ['ops:read', 'ops:write'], mfa: true }, tokens);
  return { id: userId, principal: await verifyAccessToken(token, tokens), service: null, region: 'DE', requestId: randomUUID() };
};

// Catches: one founder moving a customer to other fees and limits alone, with an approval for another tier or by somebody who is no founder, or to a tier whose fee nobody has set; only a browser walk moved a customer.
it('a customer moves to another tier only with the second founder’s approval of exactly that tier, and never to one with a blank fee', async () => {
  const [first, second, clerk, customer] = [await person(), await person(), await person(), await person()];
  const controls = new FounderControls(db.sql, parseFounderPair(first.id, second.id));
  expect(await controls.bootstrap()).toBe(true);
  const terms = { ratePercent: '1', monthlyFee: '5', feeAssetId: 'USDC', dailyLimit: '1000', clearingDays: '1' };
  controls.useAccountTiers(
    parseAccountTiers(
      JSON.stringify([
        { id: 'plus', name: 'TEST plus', terms },
        { id: 'pro', name: 'TEST pro', terms },
        { id: 'blank', name: 'TEST blank', terms: { ...terms, monthlyFee: null } },
      ]),
    ),
  );
  const move = (tierId: string, approvalId?: string): AccountTierMoveInput => ({
    requestId: randomUUID(),
    userId: customer.id,
    tierId,
    reason: 'TEST tier change',
    expectedVersion: '0',
    ...(approvalId ? { approvalId } : {}),
  });
  const approved = async (tierId: string, approver: string, founders = [first.id, second.id]) => {
    const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), {
      ttlSeconds: 600,
      founders: { isFounder: async (userId) => founders.includes(userId) },
    });
    const payloadHash = identityActionPayloadHash(customer.id, { action: 'tier_move', tierId, reason: 'TEST tier change' });
    const pending = await approvals.propose(first.id, {
      actionType: IDENTITY_TIER_MOVE_ACTION_TYPE,
      targetService: 'svc-identity',
      targetId: customer.id,
      expectedVersion: '0',
      payloadHash,
      policyVersion: 'v1',
    });
    return (await approvals.approve(approver, pending.approvalId, payloadHash)).approvalId;
  };
  const tierNow = async () =>
    (await db.sql`SELECT tier_id FROM account_tier_assignments WHERE user_id = ${customer.id}`)[0]?.tier_id ?? null;

  expect(await controls.tierMove(first, move('plus'))).toMatchObject({ outcome: 'refused', code: 'identity.tier_requires_approver' });
  expect(await controls.tierMove(first, move('blank', await approved('blank', second.id)))).toMatchObject({
    code: 'identity.tier_terms_unset',
  });
  const mismatch = { outcome: 'refused', code: 'identity.tier_approval_mismatch' };
  const approvalId = await approved('plus', second.id);
  expect(await controls.tierMove(first, move('pro', approvalId))).toMatchObject(mismatch);
  expect(await controls.tierMove(second, move('plus', approvalId))).toMatchObject(mismatch);
  expect(await controls.tierMove(first, move('plus', await approved('plus', clerk.id, [first.id, clerk.id])))).toMatchObject(mismatch);
  expect(await tierNow()).toBeNull();

  expect(await controls.tierMove(first, move('plus', approvalId))).toMatchObject({ outcome: 'changed', approverUserId: second.id });
  expect(await tierNow()).toBe('plus');
});

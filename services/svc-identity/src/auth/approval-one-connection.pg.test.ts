import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, expect, it } from 'vitest';
import { customerStepUpPayloadHash } from '@intafaced/contracts/customer-step-up';
import { ANTI_PHISHING_STEP_UP_SCOPE } from '@intafaced/contracts/identity';
import type { TestDatabase } from '@intafaced/db';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { AntiPhishingService } from '../profile/anti-phishing.js';
import { SubAccountEditService } from '../sub-accounts/sub-account-edit.js';
import { ActionApprovalService } from './action-approval-service.js';
import { SqlActionApprovalStore } from './action-approval-store.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const db: TestDatabase = await createTestDatabase({ service: 'identity', migrations });
// One connection only: a save that waits for a second one never answers, and the test runs out of time.
const one = postgres(db.url, { infer: true, max: 1, connection: { search_path: 'identity,public' }, onnotice: () => undefined });
afterAll(async () => {
  await one.end({ timeout: 0 });
  await db.drop();
});

// Catches: a save that holds its database connection while it waits for another one. Two at once took every connection, and nobody could sign in any more (#17329).
it('saving an anti-phishing code or a sub-account name needs one database connection, and its confirmation works once', async () => {
  const userId = randomUUID();
  const sessionId = randomUUID();
  const subAccountId = randomUUID();
  const handle = `o${userId.replaceAll('-', '').slice(0, 16)}`;
  await db.sql`INSERT INTO users (id, handle, email, password_hash) VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash')`;
  await db.sql`INSERT INTO sessions (id, user_id, refresh_hash, expires_at) VALUES (${sessionId}, ${userId}, ${randomUUID()}, now() + interval '1 hour')`;
  await db.sql`INSERT INTO sub_accounts (id, parent_user_id, label) VALUES (${subAccountId}, ${userId}, 'TEST first')`;

  const store = new SqlActionApprovalStore(one);
  const approvals = new ActionApprovalService(store, { ttlSeconds: 600 });
  const confirmed = async (scope: string, fields: Record<string, string>): Promise<string> => {
    const approvalId = randomUUID();
    const now = new Date();
    await store.insert({
      approvalId,
      actionType: scope,
      targetService: 'svc-identity',
      targetId: scope,
      expectedVersion: '1',
      payloadHash: customerStepUpPayloadHash(scope as typeof ANTI_PHISHING_STEP_UP_SCOPE, { actor: userId, ...fields }),
      requesterId: userId,
      approverId: userId,
      policyVersion: 'v1',
      operationId: approvalId,
      status: 'APPROVED',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 300_000),
      approvedAt: now,
      consumedAt: null,
      kind: 'same_person',
      sessionId,
    });
    return approvalId;
  };
  const me = { userId, sessionId, apiKey: false, subAccount: false };

  const antiPhishing = new AntiPhishingService({ sql: one, approvals, key: Buffer.alloc(32, 7) });
  const setCode = (code: string, clientRequestId: string, stepUpApprovalId: string) =>
    antiPhishing.set({ ...me, code, clientRequestId, stepUpApprovalId });
  const first = { code: 'Owl4711x', clientRequestId: randomUUID() };
  const firstApproval = await confirmed(ANTI_PHISHING_STEP_UP_SCOPE, first);
  await expect(setCode(first.code, first.clientRequestId, firstApproval)).resolves.toMatchObject({ code: first.code, changed: true });
  await expect(setCode(first.code, first.clientRequestId, firstApproval)).resolves.toMatchObject({ code: first.code, changed: false });
  const second = { code: 'Fox0815y', clientRequestId: randomUUID() };
  await setCode(second.code, second.clientRequestId, await confirmed(ANTI_PHISHING_STEP_UP_SCOPE, second));
  await expect(setCode(first.code, first.clientRequestId, firstApproval)).rejects.toMatchObject({ code: 'identity.step_up_used' });
  await expect(antiPhishing.read(me)).resolves.toMatchObject({ code: second.code });

  const edit = { subAccountId, label: 'TEST second', purpose: '', clientRequestId: randomUUID() };
  const subAccounts = new SubAccountEditService({ sql: one, approvals });
  const rename = (stepUpApprovalId: string) => subAccounts.update({ ...me, ...edit, stepUpApprovalId });
  await expect(rename(randomUUID())).rejects.toMatchObject({ code: 'identity.step_up_required' });
  await expect(rename(await confirmed('identity.step_up.sub_account_edit', edit))).resolves.toMatchObject({ changed: true });
});

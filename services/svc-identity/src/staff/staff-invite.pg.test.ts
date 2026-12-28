import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { APPROVAL_POLICY_SET_ACTION_TYPE, approvalPolicySetPayloadFields } from '@intafaced/contracts/action-approval-policy';
import { staffChangeApprovalSubject, staffChangePayloadText } from '@intafaced/contracts/identity-staff';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { identityActionPayloadHash } from '../auth/privileged-dual-control.js';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { ConsolePolicyRows } from './policy-rows.js';
import { StaffDirectory } from './staff-directory.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const db: TestDatabase = await createTestDatabase({ service: 'identity', migrations });
// One connection only: an invite or a policy change that waits for a second one while it holds the first never answers (#17329).
const one = postgres(db.url, { infer: true, max: 1, connection: { search_path: 'identity,public' }, onnotice: () => undefined });
afterAll(async () => {
  await one.end({ timeout: 0 });
  await db.drop();
});

const person = async (): Promise<string> => {
  const id = randomUUID();
  const handle = `s${id.replaceAll('-', '').slice(0, 16)}`;
  await db.sql`INSERT INTO users (id, handle, email, password_hash)
    VALUES (${id}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash')`;
  return id;
};

// Catches: one founder changing alone who has to approve a staff invite, or inviting staff alone, or an invite link that opens twice. A staff account opens the staff tool, and only a browser walk went through these.
it('a staff account needs a policy set by two founders, an invite approved by the second one, and a link that works once', async () => {
  const [first, second] = [await person(), await person()];
  const rows = new ConsolePolicyRows(one, () => undefined);
  await rows.refresh();
  const approvals = new ActionApprovalService(new SqlActionApprovalStore(one), {
    ttlSeconds: 600,
    founders: { isFounder: async (userId) => userId === first || userId === second },
    policies: rows.source,
  });
  const propose = (actionType: string, targetId: string, payloadHash: string) =>
    approvals.propose(first, {
      actionType,
      targetService: 'svc-identity',
      targetId,
      expectedVersion: '1',
      payloadHash,
      policyVersion: 'v1',
    });
  const secondOnly = async (pending: { approvalId: string; payloadHash: string }) => {
    await expect(approvals.approve(first, pending.approvalId, pending.payloadHash)).rejects.toMatchObject({
      code: 'action_approval.same_person',
    });
    await approvals.approve(second, pending.approvalId, pending.payloadHash);
  };

  const mails: string[] = [];
  let now = new Date();
  const staff = new StaffDirectory({
    sql: one,
    approvals,
    mail: { send: async (message) => void mails.push(message.code) },
    inviteTtlSeconds: 3600,
    registerAccount: async (_input, claim) => {
      const userId = await person();
      await db.sql.begin((tx) => claim(tx, userId));
      return userId;
    },
    clock: () => now,
  });
  const ask = { requestId: 'invite-1', email: 'new.staff@example.com', displayName: 'TEST Staff', roleIds: [] as string[] };
  const subject = staffChangeApprovalSubject('identity.staff.invite', ask);
  const payloadHash = `sha256:${createHash('sha256').update(staffChangePayloadText(subject)).digest('hex')}`;
  const askInvite = () => propose('identity.staff.invite', subject.targetId, payloadHash);
  await expect(askInvite()).rejects.toMatchObject({ code: 'action_approval.policy_unset' });

  const policy = {
    actionType: 'identity.staff.invite' as const,
    requiredApprovals: '1',
    approverAudience: 'founder',
    applier: 'svc-identity',
    maxAgeSeconds: '600',
    expectedVersion: '0',
  };
  const change = await propose(
    APPROVAL_POLICY_SET_ACTION_TYPE,
    APPROVAL_POLICY_SET_ACTION_TYPE,
    identityActionPayloadHash(APPROVAL_POLICY_SET_ACTION_TYPE, approvalPolicySetPayloadFields(policy)),
  );
  const set = (over: Partial<typeof policy> = {}) =>
    rows.set(approvals, first, { ...policy, ...over, approvalId: change.approvalId, operationId: change.operationId });
  await expect(set()).rejects.toMatchObject({ code: 'action_approval.not_approved' });
  await secondOnly(change);
  await expect(set({ maxAgeSeconds: '86400' })).rejects.toMatchObject({ code: 'action_approval.payload_mismatch' });
  expect(rows.entryOf('identity.staff.invite').state).toBe('unset');
  await expect(set()).resolves.toMatchObject({ state: 'set', rowVersion: '1' });

  const pending = await askInvite();
  const invite = (over: Partial<typeof ask> = {}) =>
    staff.invite(first, { ...ask, ...over, approval: { approvalId: pending.approvalId, operationId: pending.operationId, payloadHash } });
  await expect(invite()).rejects.toMatchObject({ code: 'action_approval.not_approved' });
  await secondOnly(pending);
  await expect(invite({ email: 'somebody.else@example.com' })).rejects.toMatchObject({ code: 'action_approval.payload_mismatch' });
  expect((await staff.list()).staff).toEqual([]);
  await expect(invite()).resolves.toMatchObject({ staff: { status: 'invited' }, approverId: second, mailed: true });

  const token = mails[0]!;
  const refused = { code: 'identity.staff_invite_invalid' };
  await expect(staff.accept('A'.repeat(43), 'a password of their own')).rejects.toMatchObject(refused);
  now = new Date(now.getTime() + 3_600_000);
  await expect(staff.accept(token, 'a password of their own')).rejects.toMatchObject(refused);
  now = new Date(now.getTime() - 3_600_000);
  await expect(staff.accept(token, 'a password of their own')).resolves.toMatchObject({ status: 'active' });
  await expect(staff.accept(token, 'a password of their own')).rejects.toMatchObject(refused);
});

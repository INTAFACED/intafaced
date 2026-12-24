import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore, type StoredApproval } from './auth/action-approval-store.js';

const authConfig = {
  secret: 'an-identity-same-person-router-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SESSION = '44444444-4444-4444-8444-444444444444';
const HASH = `sha256:${'c'.repeat(64)}`;
const TYPE = 'bank.step_up.transfers.toUser';

async function sessionCtx(userId: string): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: ['identity:write'], tier: 'none', mfa: false },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-sp' };
}

function serviceCtx(service: string | null): Context {
  return { principal: null, service, region: 'DE', requestId: 'req-sp' };
}

function approvedStepUp(payloadHash: string): StoredApproval {
  const approvalId = randomUUID();
  const now = new Date();
  return {
    approvalId,
    operationId: approvalId,
    actionType: TYPE,
    targetService: 'svc-bank',
    targetId: TYPE,
    expectedVersion: '1',
    payloadHash,
    requesterId: A,
    approverId: A,
    policyVersion: 'step-up-v1',
    status: 'APPROVED',
    createdAt: now,
    expiresAt: new Date(now.getTime() + 300_000),
    approvedAt: now,
    consumedAt: null,
    kind: 'same_person',
    sessionId: SESSION,
  };
}

describe('actionApproval.consume of a same-person approval', () => {
  it('lets only the paying service spend it, for the person who confirmed, once', async () => {
    const store = new MemoryActionApprovalStore();
    const a = await store.insert(approvedStepUp(HASH));
    const r = createActionApprovalRouter(new ActionApprovalService(store, { ttlSeconds: 60 }));
    const caller = r.createCaller(await sessionCtx(A));
    const consumeInput = {
      approvalId: a.approvalId,
      operationId: a.operationId,
      payloadHash: HASH,
      targetService: 'svc-bank',
      targetId: a.targetId,
      expectedVersion: a.expectedVersion,
      principalUserId: A,
      principalSessionId: SESSION,
    };
    const bank = r.createCaller(serviceCtx('svc-bank'));
    await expect(bank.actionApproval.consume({ ...consumeInput, principalUserId: B })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.actionApproval.consume(consumeInput)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(bank.actionApproval.consume(consumeInput)).resolves.toMatchObject({ status: 'CONSUMED', kind: 'same_person' });
    await expect(bank.actionApproval.consume(consumeInput)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});

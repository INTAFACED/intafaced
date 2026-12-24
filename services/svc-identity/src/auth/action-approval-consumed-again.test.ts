import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { staticFounderDirectory } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { MemoryActionApprovalStore, type StoredApproval } from './action-approval-store.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-10-01T12:00:00.000Z');

function refusal(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => null,
    (err: unknown) => err,
  );
}

function approvedStepUp(payloadHash: string): StoredApproval {
  const approvalId = randomUUID();
  return {
    approvalId,
    operationId: approvalId,
    actionType: 'bank.step_up.ownMoves.toWallet',
    targetService: 'svc-bank',
    targetId: 'bank.step_up.ownMoves.toWallet',
    expectedVersion: '1',
    payloadHash,
    requesterId: A,
    approverId: A,
    policyVersion: 'step-up-v1',
    status: 'APPROVED',
    createdAt: NOW,
    expiresAt: new Date(NOW.getTime() + 300_000),
    approvedAt: NOW,
    consumedAt: null,
    kind: 'same_person',
    sessionId: S1,
  };
}

async function consumedOnce() {
  const store = new MemoryActionApprovalStore();
  const service = new ActionApprovalService(store, { ttlSeconds: 300, founders: staticFounderDirectory([A, B]) }, () => NOW);
  const stepUp = await store.insert(approvedStepUp('sha256:withdraw-1'));
  const base = {
    approvalId: stepUp.approvalId,
    operationId: stepUp.operationId,
    payloadHash: stepUp.payloadHash,
    targetService: stepUp.targetService,
    targetId: stepUp.targetId,
    expectedVersion: stepUp.expectedVersion,
    requestId: 'req-stepup-1',
  };
  const first = await service.consume(stepUp.targetService, { ...base, principalUserId: A, principalSessionId: S1 });
  expect(first.status).toBe('CONSUMED');
  return { service, base, target: stepUp.targetService };
}

describe('ActionApprovalService.consume replay of a same-person approval', () => {
  it('replays for the same user and session', async () => {
    const { service, base, target } = await consumedOnce();
    const replay = await service.consume(target, { ...base, principalUserId: A, principalSessionId: S1 });
    expect(replay.consumption).toBe('already_consumed_by_this_request');
  });

  it('refuses the same user in another session', async () => {
    const { service, base, target } = await consumedOnce();
    expect(await refusal(service.consume(target, { ...base, principalUserId: A, principalSessionId: S2 }))).toMatchObject({
      code: 'action_approval.not_requester',
    });
  });

  it('refuses another user and session', async () => {
    const { service, base, target } = await consumedOnce();
    expect(await refusal(service.consume(target, { ...base, principalUserId: B, principalSessionId: S2 }))).toMatchObject({
      code: 'action_approval.not_requester',
    });
  });

  it('refuses a replay with no principal, as the first consume would', async () => {
    const { service, base, target } = await consumedOnce();
    expect(await refusal(service.consume(target, base))).toMatchObject({ code: 'action_approval.target_mismatch' });
  });
});

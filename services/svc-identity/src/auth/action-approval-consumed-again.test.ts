/**
 * A replayed consume of a same-person approval. The first consume is bound to the user and session
 * that proved the factor; a replay with the same request id must be bound to them too, or another session that
 * learns the request id gets the spent approval back as its own.
 */
import { describe, expect, it } from 'vitest';
import { staticFounderDirectory } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { MemoryActionApprovalStore } from './action-approval-store.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-10-01T12:00:00.000Z');

/** The refusal a call ends in, or null when it resolves, so a resolve fails this file's own expect. */
function refusal(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => null,
    (err: unknown) => err,
  );
}

async function consumedOnce() {
  const service = new ActionApprovalService(
    new MemoryActionApprovalStore(),
    { ttlSeconds: 300, founders: staticFounderDirectory([A, B]) },
    () => NOW,
  );
  const stepUp = await service.createSamePerson(
    { userId: A, sessionId: S1 },
    { actionType: 'bank.step_up.ramps.offramp', payloadHash: 'sha256:withdraw-1' },
  );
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

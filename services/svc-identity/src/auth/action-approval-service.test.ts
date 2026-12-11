import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from '../action-approval-router.js';
import { staticFounderDirectory } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { MemoryActionApprovalStore } from './action-approval-store.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const routerAuth = {
  secret: 'action-approval-service-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

async function founder(userId: string, mfa: boolean): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: '44444444-4444-4444-8444-444444444444', scopes: ['identity:write', 'admin:write'], tier: 'none', mfa },
    routerAuth,
  );
  return { principal: await verifyAccessToken(token, routerAuth), service: null, region: 'DE', requestId: 'req-aa' };
}

const propose = {
  actionType: 'ledger.freeze',
  targetService: 'svc-ledger',
  targetId: 'posting_freeze',
  expectedVersion: '1',
  payloadHash: 'sha256:abc',
  policyVersion: 'v1',
};

function svc(ttlSeconds: number | 'unset' = 60, now = new Date('2026-09-09T12:00:00.000Z')) {
  let clock = now;
  const service = new ActionApprovalService(
    new MemoryActionApprovalStore(),
    { ttlSeconds: ttlSeconds === 'unset' ? undefined : ttlSeconds, founders: staticFounderDirectory([A, B]) },
    () => clock,
  );
  return {
    service,
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('ActionApprovalService', () => {


  it('names the two people on an approval without consuming it, and null for none', async () => {
    const { service } = svc();
    const pending = await service.propose(A, propose);
    expect(await service.partiesOf(pending.approvalId)).toEqual({ requesterId: A, approverId: null });
    await service.approve(B, pending.approvalId, propose.payloadHash);
    expect(await service.partiesOf(pending.approvalId)).toEqual({ requesterId: A, approverId: B });
    expect((await service.getForCaller(A, pending.approvalId, { operator: false, founder: false })).status).toBe('APPROVED');
    expect(await service.partiesOf('missing')).toBeNull();
  });





});

describe('S10 matching.open is two people (TRD-0003)', () => {
  const openBook = {
    actionType: 'matching.open',
    targetService: 'svc-matching',
    targetId: 'open:BTC-USDT',
    expectedVersion: '1',
    payloadHash: 'sha256:matching-open',
    policyVersion: 'v1',
  };

  it('refuses when the proposer then approves their own matching.open', async () => {
    const { service } = svc();
    const pending = await service.propose(A, openBook);
    await expect(service.approve(A, pending.approvalId, openBook.payloadHash)).rejects.toMatchObject({
      code: 'action_approval.same_person',
    });
    expect(pending.status).toBe('PENDING');
  });

  it('lets a different founder approve, and refuses a second approval of that proposal', async () => {
    const { service } = svc();
    const pending = await service.propose(A, openBook);
    const approved = await service.approve(B, pending.approvalId, openBook.payloadHash);
    expect(approved.status).toBe('APPROVED');
    expect(approved.approverId).toBe(B);
    await expect(service.approve(B, pending.approvalId, openBook.payloadHash)).rejects.toMatchObject({
      code: 'action_approval.not_pending',
    });
  });
});

describe('action-approval source pins', () => {
  it('router does not accept confirmActorId on approve and is mounted', async () => {
    const r = createActionApprovalRouter(
      new ActionApprovalService(new MemoryActionApprovalStore(), { ttlSeconds: 60, founders: staticFounderDirectory([A, B]) }),
    );
    const maker = r.createCaller(await founder(A, true));
    const pending = await maker.actionApproval.propose(propose);
    const decision = { approvalId: pending.approvalId, expectedPayloadHash: pending.payloadHash };
    const noFactor = r.createCaller(await founder(B, false));
    for (const call of [
      () => noFactor.actionApproval.approve(decision),
      () => noFactor.actionApproval.reject({ approvalId: pending.approvalId }),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect((err as { code?: string }).code).toBe('UNAUTHORIZED');
      expect(((err as { cause?: { code?: string } }).cause ?? {}).code).toBe('mfa.required');
    }
    const checker = r.createCaller(await founder(B, true));
    for (const extra of [{ confirmActorId: A }, { confirmOperatorId: A }]) {
      const err = await checker.actionApproval.approve({ ...decision, ...extra } as never).catch((e: unknown) => e);
      expect((err as { code?: string }).code, JSON.stringify(extra)).toBe('BAD_REQUEST');
    }
    await expect(checker.actionApproval.approve(decision)).resolves.toMatchObject({ status: 'APPROVED', approverId: B });
    const consume = {
      approvalId: pending.approvalId,
      actionType: propose.actionType,
      targetService: propose.targetService,
      targetId: propose.targetId,
      expectedVersion: propose.expectedVersion,
      payloadHash: propose.payloadHash,
      policyVersion: propose.policyVersion,
    };
    const bySession = await maker.actionApproval.consume(consume as never).catch((e: unknown) => e);
    expect(['UNAUTHORIZED', 'FORBIDDEN']).toContain((bySession as { code?: string }).code);
  });
});

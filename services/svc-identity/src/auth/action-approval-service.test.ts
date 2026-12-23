import { describe, expect, it } from 'vitest';
import { staticFounderDirectory } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { MemoryActionApprovalStore } from './action-approval-store.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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

describe('S10 ledger.unfreeze is two people (TRD-0003)', () => {
  const openBook = {
    actionType: 'ledger.unfreeze',
    targetService: 'svc-ledger',
    targetId: 'posting_unfreeze',
    expectedVersion: '1',
    payloadHash: 'sha256:ledger-unfreeze',
    policyVersion: 'v1',
  };

  it('refuses when the proposer then approves their own ledger.unfreeze', async () => {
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

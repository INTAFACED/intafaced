import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { PROTECTIVE_OPERATOR_APPROVALS, type Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore, newApprovalIds } from './auth/action-approval-store.js';
import { audienceOfApproval, staticFounderDirectory, type FounderDirectory } from './auth/action-approval-audience.js';

const authConfig = {
  secret: 'an-identity-founder-audience-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const F1 = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const F2 = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ADMIN = '33333333-cccc-4ccc-8ccc-cccccccccccc';
const ADMIN2 = '44444444-dddd-4ddd-8ddd-dddddddddddd';
const SUPPORT = '55555555-eeee-4eee-8eee-eeeeeeeeeeee';
const SESSION = '66666666-6666-4666-8666-666666666666';
const HASH_A = `sha256:${'a'.repeat(64)}`;

async function ctxFor(userId: string, scopes: string[], extra: { apiKeyId?: string; mfa?: boolean } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    {
      userId,
      sessionId: SESSION,
      scopes: scopes as never,
      tier: 'none',
      mfa: extra.mfa ?? true,
      ...(extra.apiKeyId ? { apiKeyId: extra.apiKeyId } : {}),
    },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-w17' };
}

const founder = (id: string) => ctxFor(id, ['identity:write']);
const admin = (id: string) => ctxFor(id, ['identity:write', 'admin:write']);
const support = (id: string) => ctxFor(id, ['identity:write', 'support:ops']);

function build(founders: FounderDirectory | null = staticFounderDirectory([F1, F2])) {
  const store = new MemoryActionApprovalStore();
  const service = new ActionApprovalService(store, { ttlSeconds: 60, founders: founders ?? undefined });
  return { store, service, r: createActionApprovalRouter(service, { privilegedUserIds: [F1, F2] }) };
}

const payDeposit = {
  actionType: 'pay.deposit_credit',
  targetService: 'svc-pay',
  targetId: 'pay.deposit_credit',
  expectedVersion: '1',
  payloadHash: HASH_A,
  policyVersion: 'v1',
};
const edgeKill = { ...payDeposit, actionType: 'edge.kill', targetService: 'svc-edge', targetId: 'kill:trade' };
const edgeReenable = { ...edgeKill, targetId: 'kill:pay' };
const marketHalt = { ...payDeposit, actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'halt:market-1' };

const consumeOf = (
  a: { approvalId: string; operationId: string; payloadHash: string; targetId: string; expectedVersion: string },
  svc: string,
) => ({
  approvalId: a.approvalId,
  operationId: a.operationId,
  payloadHash: a.payloadHash,
  targetService: svc,
  targetId: a.targetId,
  expectedVersion: a.expectedVersion,
});


describe('protective verbs, unknown services and the self kind', () => {
  const sub = (actionType: string, targetService: string, targetId: string, kind?: 'four_eyes' | 'same_person') => ({
    actionType,
    targetService,
    targetId,
    kind,
  });

  it('is operator for exactly the shared protective list, and founder for a verb that list does not name on the same services', () => {
    for (const row of PROTECTIVE_OPERATOR_APPROVALS) {
      const targetId = row.targetService === 'svc-ledger' || row.targetVerb === 'halt_all' ? row.targetVerb : `${row.targetVerb}:market-1`;
      expect(audienceOfApproval(sub(row.actionType, row.targetService, targetId))).toBe(
        row.actionType === 'ledger.freeze' ? 'founder' : 'operator',
      );
    }
    expect(audienceOfApproval(sub('matching.resume', 'svc-matching', 'resume:market-1'))).toBe('founder');
    expect(audienceOfApproval(sub('ledger.unfreeze', 'svc-ledger', 'posting_unfreeze'))).toBe('founder');
  });

  it('a protective verb is operator only when type, service and target verb all agree', () => {
    expect(audienceOfApproval(sub('matching.halt', 'svc-matching', 'halt:market-1'))).toBe('operator');
    expect(audienceOfApproval(sub('ledger.freeze', 'svc-ledger', 'posting_freeze'))).toBe('founder');
    expect(audienceOfApproval(sub('matching.halt', 'svc-matching', 'open:market-1'))).toBe('founder');
    expect(audienceOfApproval(sub('matching.halt', 'svc-pay', 'halt:market-1'))).toBe('founder');
    expect(audienceOfApproval(sub('ledger.freeze', 'svc-ledger', 'posting_unfreeze'))).toBe('founder');
    expect(audienceOfApproval(sub('harmless.note', 'svc-matching', 'halt:market-1'))).toBe('founder');
    for (const [t, id] of [
      ['matching.resume', 'resume:market-1'],
      ['matching.reduce_only_resume', 'reduce_only_resume:market-1'],
      ['ledger.unfreeze', 'posting_unfreeze'],
    ] as const) {
      expect(audienceOfApproval(sub(t, t.startsWith('ledger') ? 'svc-ledger' : 'svc-matching', id))).toBe('founder');
    }
  });





});

describe('founder-only types at the door (propose, approve, reject)', () => {









  it('a market halt still completes with two admin operators', async () => {
    const { r } = build();
    const a1 = r.createCaller(await admin(ADMIN));
    const a2 = r.createCaller(await admin(ADMIN2));
    const pending = await a1.actionApproval.propose(marketHalt);
    const approved = await a2.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A });
    expect(approved.status).toBe('APPROVED');
    const consumed = await r
      .createCaller({ principal: null, service: 'svc-matching', region: 'DE', requestId: 'x' })
      .actionApproval.consume(consumeOf(approved, 'svc-matching'));
    expect(consumed).toMatchObject({ status: 'CONSUMED' });
    expect(consumed.approverIsFounder).toBeUndefined();
  });
});



describe('consume re-checks the approver and the proposer (no grandfathering)', () => {










  it('operator-only types still consume with no founder directory at all', async () => {
    const { service } = build(null);
    const pending = await service.propose(ADMIN, marketHalt);
    const approved = await service.approve(ADMIN2, pending.approvalId, HASH_A);
    await expect(service.consume('svc-matching', consumeOf(approved, 'svc-matching'))).resolves.toMatchObject({ status: 'CONSUMED' });
  });
});


describe('founder-level kill, freeze and unfreeze', () => {
  const freeze = { ...payDeposit, actionType: 'ledger.freeze', targetService: 'svc-ledger', targetId: 'posting_freeze' };
  const unfreeze = { ...freeze, actionType: 'ledger.unfreeze', targetId: 'posting_unfreeze' };

  it('refuses an admin:* operator on edge.kill (kill and re-enable); a different founder approves; the requester cannot', async () => {
    const { r } = build();
    const maker = r.createCaller(await founder(F1));
    const checker = r.createCaller(await founder(F2));
    const operator = r.createCaller(await admin(ADMIN));
    for (const input of [edgeKill, edgeReenable]) {
      await expect(operator.actionApproval.propose(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const pending = await maker.actionApproval.propose(input);
      await expect(operator.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A })).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('action_approval.founder_only'),
      });
      await expect(maker.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: expect.stringContaining('action_approval.same_person'),
      });
      await expect(checker.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A })).resolves.toMatchObject({
        status: 'APPROVED',
        approverId: F2,
      });
    }
  });

  it('refuses an admin:* operator on ledger.freeze and ledger.unfreeze', async () => {
    const { r } = build();
    const maker = r.createCaller(await founder(F1));
    const operator = r.createCaller(await admin(ADMIN));
    for (const input of [freeze, unfreeze]) {
      await expect(operator.actionApproval.propose(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      const pending = await maker.actionApproval.propose(input);
      await expect(operator.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A })).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
      await expect(
        r.createCaller(await founder(F2)).actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A }),
      ).resolves.toMatchObject({ status: 'APPROVED' });
    }
  });

  it('re-checks a pending edge.kill that was stored before this audience, at approve time', async () => {
    const { r, store } = build();
    const ids = newApprovalIds();
    const now = new Date();
    await store.insert({
      approvalId: ids.approvalId,
      actionType: 'edge.kill',
      targetService: 'svc-edge',
      targetId: 'kill:trade',
      expectedVersion: '1',
      payloadHash: HASH_A,
      requesterId: F1,
      approverId: null,
      policyVersion: 'v1',
      operationId: ids.operationId,
      status: 'PENDING',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      approvedAt: null,
      consumedAt: null,
    });
    await expect(
      r.createCaller(await admin(ADMIN)).actionApproval.approve({ approvalId: ids.approvalId, expectedPayloadHash: HASH_A }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      r.createCaller(await founder(F2)).actionApproval.approve({ approvalId: ids.approvalId, expectedPayloadHash: HASH_A }),
    ).resolves.toMatchObject({ status: 'APPROVED', approverId: F2 });
  });

  it('a market halt still accepts its operator audience', async () => {
    const { r } = build();
    const pending = await r.createCaller(await admin(ADMIN)).actionApproval.propose(marketHalt);
    await expect(
      r.createCaller(await admin(ADMIN2)).actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A }),
    ).resolves.toMatchObject({ status: 'APPROVED', approverId: ADMIN2 });
  });

  it('trading.restrict needs the trade-ops permission and a different principal', async () => {
    const { r } = build();
    const restrict = { ...payDeposit, actionType: 'trading.restrict', targetService: 'svc-identity', targetId: F1 };
    await expect(r.createCaller(await support(SUPPORT)).actionApproval.propose(restrict)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('action_approval.trade_ops_only'),
    });
    await expect(r.createCaller(await ctxFor(ADMIN, ['market:ops'])).actionApproval.propose(restrict)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const pending = await r.createCaller(await admin(ADMIN)).actionApproval.propose(restrict);
    await expect(
      r.createCaller(await admin(ADMIN)).actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('action_approval.same_person') });
    await expect(
      r.createCaller(await admin(ADMIN2)).actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A }),
    ).resolves.toMatchObject({ status: 'APPROVED', approverId: ADMIN2 });
  });
});

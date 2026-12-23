import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore, newApprovalIds, type StoredApproval } from './auth/action-approval-store.js';
import { audienceOfApproval, staticFounderDirectory, type FounderDirectory } from './auth/action-approval-audience.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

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
const HASH_B = `sha256:${'b'.repeat(64)}`;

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

describe('audience table: what each registered approval type needs', () => {
  it('is decided from the whole request: a founder target filed under a harmless type, or a different case, is still founder', () => {
    expect(audienceOfApproval({ actionType: 'harmless.note', targetService: 'svc-pay', targetId: 'whatever' })).toBe('founder');
    expect(
      audienceOfApproval({ actionType: 'identity.change_fee_tier', targetService: 'svc-identity', targetId: 'identity.change_fee_tier' }),
    ).toBe('founder');
    expect(
      audienceOfApproval({ actionType: 'identity.change_limit', targetService: 'svc-identity', targetId: 'identity.change_limit' }),
    ).toBe('founder');
    expect(audienceOfApproval({ actionType: 'harmless.note', targetService: 'svc-x', targetId: 'pay.deposit_credit' })).toBe('founder');
    expect(audienceOfApproval({ actionType: 'harmless.note', targetService: 'svc-edge', targetId: 'open:market-1' })).toBe('operator');
    expect(audienceOfApproval({ actionType: 'harmless.note', targetService: 'svc-x', targetId: 'matching.open' })).toBe('founder');
    expect(audienceOfApproval({ actionType: ' Pay.Deposit_Credit ', targetService: 'svc-x', targetId: 'x' })).toBe('founder');
    expect(audienceOfApproval({ actionType: 'harmless.note', targetService: ' SVC-LEDGER ', targetId: 'x' })).toBe('founder');
  });
});

describe('protective verbs, unknown services and the self kind', () => {
  const sub = (actionType: string, targetService: string, targetId: string, kind?: 'four_eyes' | 'same_person') => ({
    actionType,
    targetService,
    targetId,
    kind,
  });

  it('a target service that is not on the operator list is founder-only, including one that does not exist yet', () => {
    expect(audienceOfApproval(sub('newthing.do_it', 'svc-newmoney', 'newthing.do_it'))).toBe('founder');
    expect(audienceOfApproval(sub('harmless.note', 'svc-treasury', 'x'))).toBe('founder');
    expect(audienceOfApproval(sub('harmless.note', 'svc-trade', 'x'))).toBe('founder');
    for (const svc of ['svc-edge', 'svc-market', 'svc-academy', 'svc-p2p', 'svc-identity']) {
      expect(audienceOfApproval(sub('harmless.note', svc, 'x'))).toBe('operator');
    }
  });

  it('a four-eyes row that carries a step-up type gets the founder check at approve and consume, not a skip', async () => {
    const { r, service, store } = build();
    const stepUp = 'bank.step_up.transfers.toUser';
    const row = await seedApproved(
      store,
      { requesterId: ADMIN, approverId: ADMIN2 },
      { actionType: stepUp, targetService: 'svc-bank', targetId: stepUp },
    );
    await expect(service.consume('svc-bank', consumeOf(row, 'svc-bank'))).rejects.toMatchObject({ code: 'action_approval.founder_only' });
    const pendingRow = await seedApproved(
      store,
      { requesterId: F1, approverId: F2 },
      {
        actionType: stepUp,
        targetService: 'svc-bank',
        targetId: stepUp,
        status: 'PENDING',
        approverId: null,
        approvedAt: null,
      },
    );
    await expect(
      r.createCaller(await admin(ADMIN)).actionApproval.approve({ approvalId: pendingRow.approvalId, expectedPayloadHash: HASH_A }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('founder-only types at the door (propose, approve, reject)', () => {
  it('a founder id on an API key, a sub-account or a session without MFA is not a founder at the door', async () => {
    const { r } = build();
    const viaKey = r.createCaller(await ctxFor(F1, ['identity:write'], { apiKeyId: 'key-1' }));
    await expect(viaKey.actionApproval.propose(payDeposit)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const noMfa = r.createCaller(await ctxFor(F1, ['identity:write'], { mfa: false }));
    await expect(noMfa.actionApproval.propose(payDeposit)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('an unwired founder directory refuses every founder type (fail closed), including for the founder ids', async () => {
    const { r } = build(null);
    await expect(r.createCaller(await founder(F1)).actionApproval.propose(payDeposit)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('payload hash binding on approve', () => {
  it('refuses a mismatched expectedPayloadHash with a typed code and accepts the matching one', async () => {
    const { r } = build();
    const f1 = r.createCaller(await founder(F1));
    const f2 = r.createCaller(await founder(F2));
    const pending = await f1.actionApproval.propose(payDeposit);
    await expect(f2.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_B })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('action_approval.payload_mismatch'),
    });
    await expect(f2.actionApproval.approve({ approvalId: pending.approvalId, expectedPayloadHash: HASH_A })).resolves.toMatchObject({
      status: 'APPROVED',
    });
  });
});

async function seedApproved(
  store: MemoryActionApprovalStore,
  who: { requesterId: string; approverId: string },
  over: Partial<StoredApproval> = {},
): Promise<StoredApproval> {
  const ids = newApprovalIds();
  const now = new Date(TEST_NOW_MS);
  return store.insert({
    approvalId: ids.approvalId,
    actionType: 'pay.deposit_credit',
    targetService: 'svc-pay',
    targetId: 'pay.deposit_credit',
    expectedVersion: '1',
    payloadHash: HASH_A,
    requesterId: who.requesterId,
    approverId: who.approverId,
    policyVersion: 'v1',
    operationId: ids.operationId,
    status: 'APPROVED',
    createdAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    approvedAt: now,
    consumedAt: null,
    ...over,
  });
}

describe('consume re-checks the approver and the proposer (no grandfathering)', () => {
  it('refuses a pre-existing APPROVED founder-type row approved by a non-founder', async () => {
    const { service, store } = build();
    const row = await seedApproved(store, { requesterId: F1, approverId: ADMIN });
    await expect(service.consume('svc-pay', consumeOf(row, 'svc-pay'))).rejects.toMatchObject({ code: 'action_approval.founder_only' });
    expect((await store.get(row.approvalId))?.status).toBe('APPROVED');
  });

  it('refuses a pre-existing APPROVED row proposed by a non-founder, even when a founder approved it', async () => {
    const { service, store } = build();
    const row = await seedApproved(store, { requesterId: ADMIN, approverId: F2 });
    await expect(service.consume('svc-pay', consumeOf(row, 'svc-pay'))).rejects.toMatchObject({ code: 'action_approval.founder_only' });
  });

  it('refuses when a founder lost the entitlement between approve and consume', async () => {
    const live = new Set([F1, F2]);
    const { service } = build({ isFounder: async (id) => live.has(id) });
    const pending = await service.propose(F1, payDeposit);
    const approved = await service.approve(F2, pending.approvalId, HASH_A);
    live.delete(F2);
    await expect(service.consume('svc-pay', consumeOf(approved, 'svc-pay'))).rejects.toMatchObject({
      code: 'action_approval.founder_only',
    });
  });
});

describe('consume compares the payload hash in constant time and still refuses a mismatch', () => {
  it('refuses a different, shorter or empty payload hash at consume with the typed code', async () => {
    const { service } = build();
    const pending = await service.propose(F1, payDeposit);
    const approved = await service.approve(F2, pending.approvalId, HASH_A);
    for (const wrong of [HASH_B, HASH_A.slice(0, -1), '']) {
      await expect(service.consume('svc-pay', { ...consumeOf(approved, 'svc-pay'), payloadHash: wrong })).rejects.toMatchObject({
        code: 'action_approval.payload_mismatch',
      });
    }
    await expect(service.consume('svc-pay', consumeOf(approved, 'svc-pay'))).resolves.toMatchObject({ status: 'CONSUMED' });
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

  it('a founder directory outage refuses propose and consume with SERVICE_UNAVAILABLE and never burns the row', async () => {
    const { r, store, service } = build({
      isFounder: async () => {
        throw new Error('db down');
      },
    });
    await expect(r.createCaller(await founder(F1)).actionApproval.propose(payDeposit)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: expect.stringContaining('action_approval.founders_unavailable'),
    });
    const row = await seedApproved(store, { requesterId: F1, approverId: F2 });
    await expect(service.consume('svc-pay', consumeOf(row, 'svc-pay'))).rejects.toMatchObject({
      code: 'action_approval.founders_unavailable',
    });
    await expect(
      r
        .createCaller({ principal: null, service: 'svc-pay', region: 'DE', requestId: 'x' })
        .actionApproval.consume(consumeOf(row, 'svc-pay')),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect((await store.get(row.approvalId))?.status).toBe('APPROVED');
  });
});

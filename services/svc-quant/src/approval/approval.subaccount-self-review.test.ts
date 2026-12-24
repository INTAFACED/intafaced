import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
} from '@intafaced/contracts/edge';
import { createMemoryQuota } from '../quota/memory.js';
import { createQuantRouter } from '../router.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import { createMemoryTeamRepository } from '../team/memory-repository.js';
import { createMemoryApprovalRepository } from './repository.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-quant-approval-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUB_A = '11111111-1111-4111-8111-111111111111';
const SUB_B = '22222222-2222-4222-8222-222222222222';

function signedSubAccount(userId: string, subAccount: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sub_account: subAccount,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['trade:read'],
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  });
  return edgeContext({
    headers: {
      'x-intafaced-region': 'DE',
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE'),
    },
    id: `req-${subAccount}`,
  });
}

describe('approval.decide sub-account self-review', () => {
  it('refuses when the same user tries to approve their own request from a second sub-account', async () => {
    const app = createQuantRouter({
      wired: true,
      venueVaultSet: false,
      limits: { maxOps: 5_000, maxSource: 8_000 },
      strategies: createMemoryStrategyRepository(),
      runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
      team: createMemoryTeamRepository(),
      quota: createMemoryQuota({ defaultProfile: null }).repository,
      approvals: createMemoryApprovalRepository(),
      editLockSeconds: 30,
      releaseNoteMax: 500,
    });
    const subA = app.createCaller(signedSubAccount(USER, SUB_A));
    const subB = app.createCaller(signedSubAccount(USER, SUB_B));

    const s = await subA.studio.save({
      name: 'TEST reviewed',
      blocks: [{ side: 'buy', symbol: 'BTC/USDT', qty: '0.001' }],
      risk: { maxDrawdown: '100', maxNotional: '500', kill: '50' },
      cash: '1000',
      environment: 'paper',
      clientStrategyId: 'client-sub-self',
      idempotencyKey: 'save-1',
    });
    await subA.approval.policy.set({ required: true, idempotencyKey: 'p1' });
    await subA.team.set({ strategyId: s.id, memberId: SUB_B, role: 'view', liveControl: false });
    const requested = await subA.approval.request({ strategyId: s.id, strategyVersion: 1 });
    const approvalId = requested.approvals[0]!.approvalId;

    const refused = await subB.approval.decide({ strategyId: s.id, approvalId, decision: 'approved', reason: '' }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(refused).toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringMatching(/^quant\.approval_self_review — /),
    });
  });
});

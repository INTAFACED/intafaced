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
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function signed(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  });
  return edgeContext({
    headers: { 'x-intafaced-region': 'DE', [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE') },
    id: `req-${userId}`,
  });
}

function setup() {
  const quota = createMemoryQuota({ defaultProfile: null });
  const app = createQuantRouter({
    wired: true,
    venueVaultSet: false,
    limits: { maxOps: 5_000, maxSource: 8_000 },
    strategies: createMemoryStrategyRepository(),
    runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
    team: createMemoryTeamRepository(),
    quota: quota.repository,
    approvals: createMemoryApprovalRepository(),
    editLockSeconds: 30,
    releaseNoteMax: 500,
  });
  return { owner: app.createCaller(signed(OWNER)), mate: app.createCaller(signed(MATE)), other: app.createCaller(signed(OTHER)) };
}

const block = (qty: string) => ({
  name: 'TEST reviewed',
  blocks: [{ side: 'buy' as const, symbol: 'BTC/USDT', qty }],
  risk: { maxDrawdown: '100', maxNotional: '500', kill: '50' },
  cash: '1000',
  environment: 'paper' as const,
  clientStrategyId: 'client-reviewed',
});

describe('live approval policy (RC-algo-dev-01)', () => {
  it('the deploy wizard reads the rule: with it on Deploy refuses until a matching approval, any change asks again, and with it off no approval is asked (J-algo-dev-06 #3)', async () => {
    const t = setup();
    const s = await t.owner.studio.save({ ...block('0.001'), idempotencyKey: 'save-1' });
    const deploy = () => t.owner.live.deploy({ strategyId: s.id, strategyVersion: 1, amount: '25' });
    const approval = async () => (await t.owner.live.check({ strategyId: s.id, strategyVersion: 1 })).approval;
    expect(await approval()).toEqual({ required: false, allowed: true });
    await expect(deploy()).rejects.toThrow(/^quant\.live_disabled — /);

    await t.owner.approval.policy.set({ required: true, idempotencyKey: 'p1' });
    await t.owner.team.set({ strategyId: s.id, memberId: MATE, role: 'view', liveControl: false });
    expect(await approval()).toEqual({ required: true, allowed: false });
    await expect(deploy()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringMatching(/^quant\.approval_required — version 1 needs a different member's approval.*nothing was stored/),
    });

    const id = (await t.owner.approval.request({ strategyId: s.id, strategyVersion: 1 })).approvals[0]!.approvalId;
    await t.mate.approval.decide({ strategyId: s.id, approvalId: id, decision: 'approved', reason: '' });
    expect(await approval()).toEqual({ required: true, allowed: true });
    await expect(deploy()).rejects.toThrow(/^quant\.live_disabled — /);

    await t.owner.risk.set({
      strategyId: s.id,
      caps: { depositPercent: '', maxPositionNotional: '400', maxDailyLoss: '', equityFloor: '' },
      floorPolicy: 'reduce_only',
    });
    expect(await approval()).toEqual({ required: true, allowed: false });
    await expect(deploy()).rejects.toThrow(/^quant\.approval_required — /);

    await t.owner.approval.policy.set({ required: false, idempotencyKey: 'p2' });
    expect(await approval()).toEqual({ required: false, allowed: true });
    await expect(deploy()).rejects.toThrow(/^quant\.live_disabled — /);
  });
});

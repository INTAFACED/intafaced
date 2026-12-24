import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEdgeContext,
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodePrincipal,
  signPrincipalHeader,
} from '@intafaced/contracts/edge';
import { missingFees, missingHistory } from '../engine/ports.js';
import { createQuantRouter } from '../router.js';
import { RUN_RESULT_MAX_BYTES } from '../runs/limit.js';
import { createMemoryRunRepository } from '../runs/memory-repository.js';
import { createMemoryStrategyRepository } from '../studio/memory-repository.js';
import { createMemoryTeamRepository } from '../team/memory-repository.js';

const NOW = Date.parse('2026-12-13T00:00:00.000Z');
const SECRET = 'a-quant-team-view-only-test-edge-secret-long-enough';
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MATE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-quant' });
function signed(userId: string) {
  const raw = encodePrincipal({
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic' as const,
    mfa: false,
    expiresAt: new Date(NOW + 60_000),
  });
  return edgeContext({
    headers: {
      'x-intafaced-region': 'DE',
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, SECRET, 'DE'),
    },
    id: `req-${userId}`,
  });
}

describe('a strategy shared to view only', () => {
  // Catches: a person who may only look saving a new version of another person's strategy.
  it('refuses a save and keeps the owner’s version, until the owner gives the right to edit', async () => {
    const strategies = createMemoryStrategyRepository();
    const appRouter = createQuantRouter({
      wired: true,
      venueVaultSet: false,
      limits: { maxOps: 5_000, maxSource: 8_000 },
      strategies,
      runs: createMemoryRunRepository(RUN_RESULT_MAX_BYTES),
      history: missingHistory(),
      fees: missingFees(),
      team: createMemoryTeamRepository(),
      editLockSeconds: 60,
      now: () => NOW,
    });
    const [owner, mate] = [OWNER, MATE].map((id) => appRouter.createCaller(signed(id))) as [
      ReturnType<typeof appRouter.createCaller>,
      ReturnType<typeof appRouter.createCaller>,
    ];
    const { id: strategyId } = await owner.studio.save({
      name: 'TEST strategy',
      blocks: [{ side: 'buy', symbol: 'BTC-USD', qty: '0.01' }],
      risk: { maxDrawdown: '500', maxNotional: '10000', kill: '100' },
      cash: '1000',
      environment: 'paper',
      clientStrategyId: 'TEST',
      idempotencyKey: 'studio.save:TEST',
    });
    const edit = { strategyId, baseVersion: 1, name: 'TEST changed by a mate' };
    const versions = async () => (await strategies.get({ accountId: OWNER, id: strategyId }))?.versions.length;

    await owner.team.set({ strategyId, memberId: MATE, role: 'view', liveControl: false });
    await expect(mate.team.save(edit)).rejects.toThrow(/quant\.permission_denied/);
    await expect(mate.team.lock({ strategyId })).rejects.toThrow(/quant\.permission_denied/);
    expect(await versions()).toBe(1);

    await owner.team.set({ strategyId, memberId: MATE, role: 'edit', liveControl: false });
    await mate.team.save(edit);
    expect(await versions()).toBe(2);
  });
});

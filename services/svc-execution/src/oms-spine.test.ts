import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { SealedHouseTenantRegistry } from '@intafaced/execution-house-tenant';
import { createExecutionRouter } from './router.js';
import { describeExecutionSpine, EXECUTION_SPINE_DOORS } from './oms-spine.js';
import { executionSorMountVsTrackerBoardCard, executionSorTrackerBackendDoneBarMet } from './mount-vs-tracker.js';

const SECRET = 'a-execution-spine-test-edge-secret-long-x';
const OP = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-execution' });

/** An operator with `admin:read`, signed the way the edge signs. */
function operator() {
  const raw = encodePrincipal({
    sub: OP,
    userId: OP,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-spine',
  });
}

/** What the router answers on its spine doors, and the procedures it mounts. */
async function mounted() {
  const router = createExecutionRouter(new SealedHouseTenantRegistry());
  const caller = router.createCaller(operator());
  return {
    policy: await caller.execution.policy(),
    spine: await caller.execution.spine(undefined),
    procedures: Object.keys(router._def.procedures),
  };
}

describe('execution.sor spine — D80 denon complete', () => {
  it('spine catalog, router mounts, and mount-vs-tracker cert all green on tip', async () => {
    const spine = describeExecutionSpine();
    expect(spine.externalOnly).toBe(true);
    expect(spine.houseInternalRefuse).toBe(true);
    expect(spine.sorUsesVenueAdapterPlanRoute).toBe(true);
    expect(spine.doors.map((d) => d.id)).toEqual(EXECUTION_SPINE_DOORS.map((d) => d.id));
    expect(executionSorTrackerBackendDoneBarMet()).toBe(true);
    expect(executionSorMountVsTrackerBoardCard()).toMatchObject({
      tracker: 'execution.sor',
      backendDoneBarMet: true,
      mountComplete: true,
      gaps: 0,
    });
    expect((await mounted()).policy).toEqual(describeExecutionSpine());
    expect((await mounted()).procedures).toContain('execution.oms.plan');
    expect((await mounted()).procedures).toContain('execution.oms.execute');
  });
});

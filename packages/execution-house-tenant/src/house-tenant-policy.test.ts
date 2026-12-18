import { describe, expect, it } from 'vitest';
import { authorizeTenantVenue, type HouseTenant } from './house-tenant.js';
import { evaluateHouseTenantPolicyGate } from './house-tenant-policy.js';

function tenant(over: Partial<HouseTenant> = {}): HouseTenant {
  return {
    tenantId: 'house-1',
    keyNamespace: 'execution.tenant.house-1',
    killed: false,
    ...over,
  };
}

describe('evaluateHouseTenantPolicyGate — kill first (ADR rule 5)', () => {
  it('matches authorizeTenantVenue reason ordering', () => {
    const cases: Array<{ killed: boolean; target: Parameters<typeof evaluateHouseTenantPolicyGate>[1] }> = [
      { killed: false, target: { kind: 'external', venueId: 'ext-1' } },
      { killed: false, target: { kind: 'internal' } },
      { killed: false, target: { kind: 'matching-book' } },
      { killed: false, target: { kind: 'external', venueId: '' } },
      { killed: true, target: { kind: 'internal' } },
      { killed: true, target: { kind: 'external', venueId: 'ext-1' } },
    ];
    for (const { killed, target } of cases) {
      const gate = evaluateHouseTenantPolicyGate(killed, target);
      const auth = authorizeTenantVenue(tenant({ killed }), target);
      if (gate === 'clear') {
        expect(auth.ok).toBe(true);
      } else {
        expect(auth.ok).toBe(false);
        if (!auth.ok) expect(auth.reason).toBe(gate);
      }
    }
  });
});

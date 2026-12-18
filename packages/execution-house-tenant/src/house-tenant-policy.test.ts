import { describe, expect, it } from 'vitest';
import { authorizeTenantVenue, type HouseTenant } from './house-tenant.js';
import { evaluateHouseTenantPolicyGate, policyBlocksInternalHalf } from './house-tenant-policy.js';

function tenant(over: Partial<HouseTenant> = {}): HouseTenant {
  return {
    tenantId: 'house-1',
    keyNamespace: 'execution.tenant.house-1',
    killed: false,
    ...over,
  };
}

describe('policy predicates', () => {
  it('blocks internal and matching-book targets', () => {
    expect(policyBlocksInternalHalf({ kind: 'internal' })).toBe(true);
    expect(policyBlocksInternalHalf({ kind: 'matching-book' })).toBe(true);
    expect(policyBlocksInternalHalf({ kind: 'external', venueId: 'street-a' })).toBe(false);
  });
});

describe('evaluateHouseTenantPolicyGate — kill first (ADR rule 5)', () => {
  it.each([
    { killed: false, target: { kind: 'external', venueId: 'ext-1' }, expected: 'clear' },
    { killed: false, target: { kind: 'internal' }, expected: 'internal_venue' },
    { killed: false, target: { kind: 'matching-book' }, expected: 'internal_venue' },
    { killed: false, target: { kind: 'external', venueId: '' }, expected: 'invalid_venue' },
    { killed: true, target: { kind: 'internal' }, expected: 'kill_switch' },
    { killed: true, target: { kind: 'external', venueId: 'ext-1' }, expected: 'kill_switch' },
  ] as const)('killed $killed, $target → $expected, and authorizeTenantVenue answers the same', ({ killed, target, expected }) => {
    expect(evaluateHouseTenantPolicyGate(killed, target)).toBe(expected);
    const auth = authorizeTenantVenue(tenant({ killed }), target);
    expect(auth.ok ? 'clear' : auth.reason).toBe(expected);
  });
});

import { HOUSE_MAY_SEE_TENANT_PRIVATE_INTENT } from './house-intent-barrier.js';
import { HOUSE_INTERNAL_VENUE_DETAIL, type TenantVenueTarget } from './house-tenant.js';
import { HOUSE_FILL_MAY_LOOK_LIKE_TENANT, HOUSE_MAY_SPEND_TENANT_MONEY } from './house-vs-tenant.js';

export const HOUSE_TENANT_POLICY_RULING = 'D26-P0-01' as const;

export const HOUSE_TENANT_BLOCKED_TARGETS = ['internal', 'matching-book'] as const;

export type HouseTenantPolicySummary = ReturnType<typeof describeHouseTenantPolicy>;

export function describeHouseTenantPolicy() {
  return {
    ruling: HOUSE_TENANT_POLICY_RULING,
    externalOnlyV1: true as const,
    killSwitchAppliesFirst: true as const,
    internalVenueBlocked: true as const,
    matchingBookBlocked: true as const,
    blockedTargets: HOUSE_TENANT_BLOCKED_TARGETS,
    internalVenueDetail: HOUSE_INTERNAL_VENUE_DETAIL,
    mechanismMayBeBuilt: true as const,
    noMatchingPathPrivilege: true as const,
    noQueuePrivilege: true as const,
    noAlphaInRepo: true as const,
    noSecondMoneyBook: true as const,
    houseMaySpendTenantMoney: HOUSE_MAY_SPEND_TENANT_MONEY,
    houseFillMayLookLikeTenant: HOUSE_FILL_MAY_LOOK_LIKE_TENANT,
    houseMaySeeTenantPrivateIntent: HOUSE_MAY_SEE_TENANT_PRIVATE_INTENT,
    publicL2AllowedForHouse: true as const,
    missingTenantIdRefuses: true as const,
    inventsVenueList: false as const,
    inventsInternalTradingPath: false as const,
    existenceDisclosureDeferred: true as const,
    hardMarkExclusionWhenInternalQuotes: true as const,
  };
}

export function policyKillSwitchFirst(killed: boolean): boolean {
  return killed;
}

export function policyBlocksInternalHalf(target: TenantVenueTarget): boolean {
  return target.kind === 'internal' || target.kind === 'matching-book';
}

export function policyAllowsExternalOnly(target: TenantVenueTarget): boolean {
  return target.kind === 'external' && target.venueId.trim().length > 0;
}

export type HouseTenantPolicyGate = 'clear' | 'kill_switch' | 'internal_venue' | 'invalid_venue';

export function evaluateHouseTenantPolicyGate(killed: boolean, target: TenantVenueTarget): HouseTenantPolicyGate {
  if (policyKillSwitchFirst(killed)) return 'kill_switch';
  if (policyBlocksInternalHalf(target)) return 'internal_venue';
  if (target.kind === 'external' && target.venueId.trim().length === 0) return 'invalid_venue';
  return 'clear';
}

import { describe, expect, it } from 'vitest';
import { HOUSE_TENANT_HONEST_GAPS, houseTenantMountVsTrackerBoardCard, houseTenantTrackerBackendDoneBarMet } from './mount-vs-tracker.js';


describe('execution.house-tenant tracker status pin', () => {
  it('external-only mechanism shipped; internal half + disclosure gaps remain', () => {
    expect(houseTenantTrackerBackendDoneBarMet()).toBe(true);
    expect(HOUSE_TENANT_HONEST_GAPS).toEqual(['gap.internal_venue_half', 'gap.existence_disclosure_deferred']);
    expect(houseTenantMountVsTrackerBoardCard().gaps).toBe(2);
  });

});

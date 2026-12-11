import { describe, expect, it } from 'vitest';
import { OPS_ADMIN_HONEST_GAPS, opsAdminMountVsTrackerBoardCard, opsAdminTrackerBackendDoneBarMet } from './admin-mount-vs-tracker.js';


describe('ops.admin tracker status pin', () => {
  it('operator console shipped; fee writes + SSO ACL gaps remain honest', () => {
    expect(opsAdminTrackerBackendDoneBarMet()).toBe(true);
    expect(OPS_ADMIN_HONEST_GAPS).toEqual(['gap.fee_listing_write_paths', 'gap.class_x_sso_acl']);
    expect(opsAdminMountVsTrackerBoardCard().gaps).toBe(2);
  });

});

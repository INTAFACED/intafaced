import { describe, expect, it } from 'vitest';
import { ALERTS_HONEST_GAPS, alertsMountVsTrackerBoardCard, alertsTrackerBackendDoneBarMet } from './alerts-mount-vs-tracker.js';


describe('v22.alerts tracker status pin', () => {
  it('sourced-mark watches shipped; intelligence/mobile/gateway gaps remain', () => {
    expect(alertsTrackerBackendDoneBarMet()).toBe(true);
    expect(ALERTS_HONEST_GAPS).toEqual(['gap.intelligence_kind', 'gap.mobile_sync', 'gap.out_of_app_gateway_credentials']);
    expect(alertsMountVsTrackerBoardCard().gaps).toBe(3);
  });

});

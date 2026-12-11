import { describe, expect, it } from 'vitest';
import { RWA_HONEST_GAPS, launchRwaMountVsTrackerBoardCard, launchRwaTrackerBackendDoneBarMet } from './rwa-mount-vs-tracker.js';


describe('launch.rwa tracker status pin', () => {
  it('registry contract + honesty + forge done bar met; licence content Class X residual', () => {
    expect(launchRwaTrackerBackendDoneBarMet()).toBe(true);
    expect(RWA_HONEST_GAPS).toEqual(['gap.licence_content_class_x', 'gap.contract_unaudited']);
    expect(launchRwaMountVsTrackerBoardCard().gaps).toBe(2);
  });

});

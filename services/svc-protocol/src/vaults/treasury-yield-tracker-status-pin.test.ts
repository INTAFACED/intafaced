import { describe, expect, it } from 'vitest';
import {
  TREASURY_YIELD_HONEST_GAPS,
  launchTreasuryYieldMountVsTrackerBoardCard,
  launchTreasuryYieldTrackerBackendDoneBarMet,
} from './treasury-yield-mount-vs-tracker.js';

describe('launch.treasury-yield tracker status pin', () => {
  it('vault contract + honesty done bar met; licence content Class X residual', () => {
    expect(launchTreasuryYieldTrackerBackendDoneBarMet()).toBe(true);
    expect(TREASURY_YIELD_HONEST_GAPS).toEqual(['gap.licence_content_class_x', 'gap.contract_unaudited']);
    expect(launchTreasuryYieldMountVsTrackerBoardCard().gaps).toBe(2);
  });
});

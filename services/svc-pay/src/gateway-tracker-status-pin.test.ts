import { describe, expect, it } from 'vitest';
import { GATEWAY_HONEST_GAPS, payGatewayMountVsTrackerBoardCard, payGatewayTrackerBackendDoneBarMet } from './gateway-mount-vs-tracker.js';


describe('pay.gateway tracker status pin', () => {
  it('hosted checkout + merchant lifecycle shipped; card/KYB socket residuals remain', () => {
    expect(payGatewayTrackerBackendDoneBarMet()).toBe(true);
    expect(GATEWAY_HONEST_GAPS).toEqual(['gap.card_acquiring_absent_not_sandbox', 'gap.kyb_status_no_consumer', 'gap.socket_psp_partners']);
    expect(payGatewayMountVsTrackerBoardCard().gaps).toBe(3);
  });

});

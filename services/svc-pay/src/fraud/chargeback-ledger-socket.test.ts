import { describe, expect, it } from 'vitest';
import {
  CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE,
  CHARGEBACK_LEDGER_SOCKET_ID,
  CHARGEBACK_SHORTFALL_UNFUNDED_CODE,
  refuseChargebackOpeningPostedShortfallUnfunded,
  refuseChargebackPlanConflict,
  refuseChargebackShortfallUnfunded,
} from './chargeback-ledger-socket.js';

describe('chargeback ledger §13 socket (D26-P1-P5)', () => {
  it('names an unfunded shortfall without posting', () => {
    const r = refuseChargebackShortfallUnfunded({ disputeId: 'dp_4', paymentId: 'pay_4' });
    expect(r.code).toBe(CHARGEBACK_SHORTFALL_UNFUNDED_CODE);
    expect(r.code).toBe('pay.chargeback_shortfall_unfunded');
    expect(r.socket).toBe(CHARGEBACK_LEDGER_SOCKET_ID);
    expect(r.message).toMatch(/Insurance fund cannot cover/);
    expect(r.message).toMatch(/No opening and no shortfall were posted/);
  });

  it('names a booked opening whose shortfall was not posted', () => {
    const r = refuseChargebackOpeningPostedShortfallUnfunded({ disputeId: 'dp_5', paymentId: 'pay_5' });
    expect(r.code).toBe(CHARGEBACK_SHORTFALL_UNFUNDED_CODE);
    expect(r.message).toMatch(/opening was posted/i);
    expect(r.message).toMatch(/shortfall was not/i);
    expect(r.message).not.toMatch(/No opening/);
  });

  it('names a plan conflict without moving value', () => {
    const r = refuseChargebackPlanConflict({ disputeId: 'dp_3', paymentId: 'pay_3' });
    expect(r.code).toBe(CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE);
    expect(r.socket).toBe(CHARGEBACK_LEDGER_SOCKET_ID);
    expect(r.message).toMatch(/different amount/i);
    expect(r.message).toMatch(/no value moved/i);
  });
});

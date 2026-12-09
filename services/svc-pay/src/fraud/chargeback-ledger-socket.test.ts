import { describe, expect, it } from 'vitest';
import {
  CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE,
  CHARGEBACK_LEDGER_SOCKET_ID,
  refuseChargebackPlanConflict,
} from './chargeback-ledger-socket.js';

describe('chargeback ledger §13 socket (D26-P1-P5)', () => {
  it('names a plan conflict without moving value', () => {
    const r = refuseChargebackPlanConflict({ disputeId: 'dp_3', paymentId: 'pay_3' });
    expect(r.code).toBe(CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE);
    expect(r.socket).toBe(CHARGEBACK_LEDGER_SOCKET_ID);
    expect(r.message).toMatch(/different amount/i);
    expect(r.message).toMatch(/no value moved/i);
  });
});

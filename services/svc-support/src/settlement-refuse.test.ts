import { describe, expect, it } from 'vitest';
import {
  SUPPORT_FORBIDDEN_SETTLEMENT_ACTS,
  SUPPORT_SETTLE_REFUSE,
  checkSupportSettlement,
  isForbiddenSettlementAct,
  noteImpliesSettlement,
} from './settlement-refuse.js';

describe('support settlement refuse — M17 cannot settle', () => {
  it('names the three acts the desk must never perform', () => {
    expect([...SUPPORT_FORBIDDEN_SETTLEMENT_ACTS].sort()).toEqual(['complete_withdrawal', 'move_money', 'unfreeze_account'].sort());
    for (const act of SUPPORT_FORBIDDEN_SETTLEMENT_ACTS) {
      expect(isForbiddenSettlementAct(act)).toBe(true);
      expect(checkSupportSettlement({ act })).toEqual({
        status: 'refuse',
        reason: 'forbidden_act',
        code: SUPPORT_SETTLE_REFUSE,
      });
    }
  });

  it('resolving a deposit_withdraw ticket implies a payout', () => {
    expect(checkSupportSettlement({ toStatus: 'resolved', category: 'deposit_withdraw' })).toEqual({
      status: 'refuse',
      reason: 'implied_payout',
      code: SUPPORT_SETTLE_REFUSE,
    });
  });

  it('resolving after a money_request escalation implies a payout', () => {
    expect(checkSupportSettlement({ toStatus: 'resolved', category: 'account', escalationReason: 'money_request' })).toEqual({
      status: 'refuse',
      reason: 'implied_payout',
      code: SUPPORT_SETTLE_REFUSE,
    });
  });

  it('a money_request file refuses resolved and closed even when a later reason is technical', () => {
    for (const toStatus of ['resolved', 'closed'] as const) {
      expect(
        checkSupportSettlement({
          toStatus,
          category: 'account',
          escalationReason: 'technical',
          escalationReasons: ['money_request', 'technical'],
        }),
      ).toEqual({
        status: 'refuse',
        reason: 'implied_payout',
        code: SUPPORT_SETTLE_REFUSE,
      });
    }
    expect(checkSupportSettlement({ toStatus: 'closed', category: 'deposit_withdraw', escalationReason: 'money_request' })).toEqual({
      status: 'refuse',
      reason: 'implied_payout',
      code: SUPPORT_SETTLE_REFUSE,
    });
    expect(checkSupportSettlement({ toStatus: 'resolved', category: 'account', escalationReasons: ['technical'] }).status).toBe('ok');
  });

  it('a filler word between claim tokens still implies a payout', () => {
    const notes = ['withdrawal was completed', 'completed the withdrawal', 'moved the money', 'unfroze the account'];
    const statuses = ['resolved', 'closed'] as const;
    const categories = ['deposit_withdraw', 'other'] as const;
    for (const note of notes) {
      expect(noteImpliesSettlement(note)).toBe(true);
      for (const toStatus of statuses) {
        for (const category of categories) {
          expect(checkSupportSettlement({ toStatus, category, note })).toEqual({
            status: 'refuse',
            reason: 'implied_payout',
            code: SUPPORT_SETTLE_REFUSE,
          });
        }
      }
    }
  });
});

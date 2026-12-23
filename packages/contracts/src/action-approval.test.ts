import { describe, expect, it } from 'vitest';
import {
  SAME_PERSON_ACTION_TYPES,
  isSamePersonActionType,
  samePersonTargetService,
  actionApprovalConsumeInputSchema,
  founderAttestationVerdict,
  isProtectiveOperatorApproval,
  type ActionApproval,
} from './action-approval.js';

const NOW = '2026-09-09T12:00:00.000Z';
const LATER = '2026-09-09T12:15:00.000Z';

const approved: ActionApproval = {
  approvalId: 'appr-1',
  actionType: 'ledger.freeze',
  targetService: 'svc-ledger',
  targetId: 'posting_freeze',
  expectedVersion: '1',
  payloadHash: 'sha256:abc',
  requesterId: 'user-a',
  approverId: 'user-b',
  policyVersion: 'v1',
  createdAt: NOW,
  expiresAt: LATER,
  status: 'APPROVED',
  operationId: 'op-1',
};

describe('same-person approvals', () => {
  it('consume input carries the optional principal and the list is closed', () => {
    const parsed = actionApprovalConsumeInputSchema.parse({
      approvalId: 'a',
      operationId: 'a',
      payloadHash: 'sha256:abc',
      targetService: 'svc-bank',
      targetId: 'bank.step_up.transfers.toUser',
      expectedVersion: '1',
      principalUserId: 'u',
      principalSessionId: 's',
    });
    expect(parsed.principalUserId).toBe('u');
    expect(isSamePersonActionType('bank.step_up.transfers.toUser')).toBe(true);
    expect(isSamePersonActionType('identity.step_up.email_change')).toBe(true);
    expect(isSamePersonActionType('matching.open')).toBe(false);
    expect(samePersonTargetService('identity.step_up.email_change')).toBe('svc-identity');
    expect(samePersonTargetService('identity.step_up.phone_remove')).toBe('svc-identity');
    expect(samePersonTargetService('identity.step_up.close_account')).toBe('svc-identity');
    for (const action of [
      'passkey_add',
      'passkey_remove',
      'passkey_rename',
      'passkey_purposes',
      'passkey_second_step',
      'totp_add',
      'totp_replace',
      'totp_disable',
      'recovery_codes_regenerate',
      'password_change_with_second_factor',
      'fund_password_set',
      'limits_loosen',
      'self_freeze_lift',
      'trusted_device_remove',
      'trusted_device_approve',
      'link_method',
      'unlink_method',
      'sub_account_delete',
      'sub_account_edit',
      'anti_phishing_set',
      'security_lock_unlock',
      'device_key_add',
    ]) {
      expect(isSamePersonActionType(`identity.step_up.${action}`)).toBe(true);
      expect(samePersonTargetService(`identity.step_up.${action}`)).toBe('svc-identity');
    }
    expect(samePersonTargetService('pay.step_up.payoutDestination.set')).toBe('svc-pay');
    expect(samePersonTargetService('p2p.step_up.trades.take')).toBe('svc-p2p');
    expect(samePersonTargetService('p2p.step_up.trades.confirmReceived')).toBe('svc-p2p');
    expect(samePersonTargetService('p2p.step_up.instruments.change')).toBe('svc-p2p');
    expect(samePersonTargetService('trade.step_up.bots.grid.withdrawProfit')).toBe('svc-trade');
    expect(samePersonTargetService('trade.step_up.copy.flatten')).toBe('svc-trade');
    expect(samePersonTargetService('trade.step_up.venue.agentAccount')).toBe('svc-trade');
    expect(samePersonTargetService('trade.step_up.venue.agentLimits')).toBe('svc-trade');
    expect(samePersonTargetService('token.step_up.governance.setRole')).toBe('svc-token');
    expect(samePersonTargetService('bank.step_up.transfers.toUser')).toBe('svc-bank');
    expect(
      SAME_PERSON_ACTION_TYPES.every(
        (t) =>
          t.startsWith('bank.step_up.') ||
          t.startsWith('pay.step_up.') ||
          t.startsWith('identity.step_up.') ||
          t.startsWith('p2p.step_up.') ||
          t.startsWith('trade.step_up.') ||
          t.startsWith('token.step_up.'),
      ),
    ).toBe(true);
  });
});

const consumed: ActionApproval = { ...approved, status: 'CONSUMED' };

describe('founder attestation at the consumer', () => {
  const founders = { approverIsFounder: true, requesterIsFounder: true } as const;

  it('treats a brake as operator only when type, service, and verb all agree', () => {
    expect(isProtectiveOperatorApproval({ actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'halt:BTC-USDT' })).toBe(
      true,
    );
    expect(isProtectiveOperatorApproval({ actionType: ' Matching.Halt ', targetService: ' SVC-MATCHING ', targetId: 'HALT:btc' })).toBe(
      true,
    );
    expect(isProtectiveOperatorApproval({ actionType: 'matching.halt_all', targetService: 'svc-matching', targetId: 'halt_all' })).toBe(
      true,
    );
    expect(
      isProtectiveOperatorApproval({ actionType: 'matching.reduce_only', targetService: 'svc-matching', targetId: 'reduce_only:BTC-USDT' }),
    ).toBe(true);
    expect(
      isProtectiveOperatorApproval({ actionType: 'matching.post_only', targetService: 'svc-matching', targetId: 'post_only:BTC-USDT' }),
    ).toBe(true);
    expect(isProtectiveOperatorApproval({ actionType: 'ledger.freeze', targetService: 'svc-ledger', targetId: 'posting_freeze' })).toBe(
      true,
    );
    expect(isProtectiveOperatorApproval({ actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'open:BTC-USDT' })).toBe(
      false,
    );
    expect(isProtectiveOperatorApproval({ actionType: 'matching.halt', targetService: 'svc-pay', targetId: 'halt:BTC-USDT' })).toBe(false);
    expect(isProtectiveOperatorApproval({ actionType: 'ledger.freeze', targetService: 'svc-ledger', targetId: 'posting_unfreeze' })).toBe(
      false,
    );
    expect(isProtectiveOperatorApproval({ actionType: 'matching.open', targetService: 'svc-matching', targetId: 'open:BTC-USDT' })).toBe(
      false,
    );
  });

  it('accepts a protective verb with no founder attestation', () => {
    const halt = { ...consumed, actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'halt:BTC-USDT' };
    expect(
      founderAttestationVerdict(halt, { actionType: 'matching.halt', targetService: 'svc-matching', targetId: 'halt:BTC-USDT' }),
    ).toEqual({
      ok: true,
    });
    const freeze = {
      ...consumed,
      actionType: 'ledger.freeze',
      targetService: 'svc-ledger',
      targetId: 'posting_freeze',
      approverIsFounder: false,
    };
    expect(
      founderAttestationVerdict(freeze, { actionType: 'ledger.freeze', targetService: 'svc-ledger', targetId: 'posting_freeze' }),
    ).toEqual({
      ok: true,
    });
  });

  it('calls a founder row with no flags missing, and a false or swapped row forged', () => {
    const open = {
      ...consumed,
      actionType: 'matching.open',
      targetService: 'svc-matching',
      targetId: 'open:BTC-USDT',
    };
    const subject = { actionType: 'matching.open', targetService: 'svc-matching', targetId: 'open:BTC-USDT' };
    expect(founderAttestationVerdict(open, subject)).toEqual({ ok: false, reason: 'missing' });
    expect(founderAttestationVerdict({ ...open, ...founders, approverIsFounder: false }, subject)).toEqual({ ok: false, reason: 'forged' });
    expect(founderAttestationVerdict({ ...open, ...founders, approverId: ' User-A ', requesterId: 'user-a' }, subject)).toEqual({
      ok: false,
      reason: 'forged',
    });
    expect(founderAttestationVerdict({ ...open, ...founders, targetId: 'halt:BTC-USDT' }, subject)).toEqual({
      ok: false,
      reason: 'forged',
    });
    expect(founderAttestationVerdict({ ...open, ...founders, actionType: 'matching.halt' }, subject)).toEqual({
      ok: false,
      reason: 'forged',
    });
    expect(founderAttestationVerdict({ ...open, ...founders }, subject)).toEqual({ ok: true });
    expect(founderAttestationVerdict({ ...open, ...founders, actionType: 'open:BTC-USDT' }, subject)).toEqual({
      ok: false,
      reason: 'forged',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { actionApprovalSchema, type ActionApprovalConsumeInput, type ActionApprovalStatus } from '@intafaced/contracts';
import {
  ActionApprovalConsumeError,
  ACTION_APPROVAL_PAYLOAD_MISMATCH,
  PAY_APPROVAL_DIGEST_V1,
  PAY_APPROVAL_DIGEST_V2,
  consumePayApproval,
  payActionApprovalDigest,
  payActionPayloadHash,
  payActionPayloadHashV1,
  payActionPayloadHashV2,
  type ActionApprovalConsumer,
} from './action-approval-consume.js';

type Attestation = { approverIsFounder?: boolean; requesterIsFounder?: boolean };
/** What identity attests on a consume of a founder-only row: both parties are live founders. */
const FOUNDERS: Attestation = { approverIsFounder: true, requesterIsFounder: true };

function consumeResult(
  input: ActionApprovalConsumeInput,
  status: ActionApprovalStatus,
  approverId: string | null,
  attestation: Attestation = FOUNDERS,
  requesterId = 'requester',
) {
  return actionApprovalSchema.parse({
    ...input,
    actionType: input.targetId,
    requesterId,
    approverId,
    ...attestation,
    policyVersion: 'v1',
    createdAt: '2026-09-09T12:00:00.000Z',
    expiresAt: '2026-09-09T12:10:00.000Z',
    status,
    operationId: input.operationId,
  });
}

describe('pay action-approval consume', () => {
  describe('versioned canonical approval digest transition (v1 -> v2)', () => {
    function statefulConsumer(row: { readonly payloadHash: string; readonly expectedVersion: string; readonly targetId: string }) {
      let consumedCount = 0;
      const attempts: Array<{ payloadHash: string; expectedVersion: string }> = [];
      const consumer: ActionApprovalConsumer = {
        async consume(input) {
          attempts.push({ payloadHash: input.payloadHash, expectedVersion: input.expectedVersion });
          if (consumedCount > 0) {
            throw new ActionApprovalConsumeError('approval already consumed', 'action_approval.consume_failed');
          }
          if (input.payloadHash !== row.payloadHash) {
            throw new ActionApprovalConsumeError(
              'payload hash does not match the approved action [action_approval.payload_mismatch]',
              ACTION_APPROVAL_PAYLOAD_MISMATCH,
            );
          }
          if (input.expectedVersion !== row.expectedVersion || input.targetId !== row.targetId) {
            throw new ActionApprovalConsumeError('target, version, or operation id does not match', 'action_approval.consume_failed');
          }
          consumedCount += 1;
          return consumeResult(input, 'CONSUMED', 'founder-b', FOUNDERS, 'founder-a');
        },
      };
      return { consumer, attempts, consumed: () => consumedCount };
    }

    it('keeps payActionPayloadHash on exact legacy v1 bytes (no silent replacement)', () => {
      const fields = { merchantId: 'm-1', decision: 'approved' };
      expect(payActionPayloadHash('pay.merchant_decide_kyb', fields)).toBe(payActionPayloadHashV1('pay.merchant_decide_kyb', fields));
      expect(payActionPayloadHashV2('pay.merchant_decide_kyb', fields)).not.toBe(payActionPayloadHashV1('pay.merchant_decide_kyb', fields));
    });

    it('v2 canonical digest is key-order invariant, immune to actionType shadowing and __proto__ loss, and body-bound', () => {
      const a = payActionPayloadHashV2('pay.deposit_credit', { userId: 'u-1', amount: '10', assetId: 'USDT' });
      const b = payActionPayloadHashV2('pay.deposit_credit', { assetId: 'USDT', userId: 'u-1', amount: '10' });
      expect(a).toBe(b);
      expect(a).toMatch(/^sha256:[0-9a-f]{64}$/);

      // Changing any field changes the digest.
      expect(payActionPayloadHashV2('pay.deposit_credit', { userId: 'u-1', amount: '11', assetId: 'USDT' })).not.toBe(a);
      // A field literally named `actionType` cannot shadow the real actionType.
      expect(payActionPayloadHashV2('pay.real_action', { actionType: 'pay.other_action', amount: '10' })).not.toBe(
        payActionPayloadHashV2('pay.other_action', { actionType: 'pay.other_action', amount: '10' }),
      );

      // Own property `__proto__` is preserved as data rather than dropped.
      const withProto = Object.defineProperty({ amount: '10' }, '__proto__', {
        value: 'evil',
        enumerable: true,
        configurable: true,
        writable: true,
      }) as Record<string, string>;
      expect(payActionPayloadHashV2('pay.deposit_credit', withProto)).not.toBe(
        payActionPayloadHashV2('pay.deposit_credit', { amount: '10' }),
      );
    });

    it('transition consumer accepts outstanding v1 approvals when body matches and rejects tampered bodies without consuming', async () => {
      const fields = { merchantId: 'm-1', decision: 'approved' };
      const v1 = payActionApprovalDigest('pay.merchant_decide_kyb', fields, 'v1');
      expect(v1.expectedVersion).toBe(PAY_APPROVAL_DIGEST_V1);

      const store = statefulConsumer({
        payloadHash: v1.payloadHash,
        expectedVersion: v1.expectedVersion,
        targetId: 'pay.merchant_decide_kyb',
      });

      // Tampered body must fail every version and leave the outstanding v1 approval unconsumed.
      await expect(
        consumePayApproval(
          store.consumer,
          { approvalId: 'appr-v1', operationId: 'op-v1' },
          'pay.merchant_decide_kyb',
          { merchantId: 'm-1', decision: 'rejected' },
          { acceptedVersions: ['v2', 'v1'] },
        ),
      ).rejects.toMatchObject({ code: ACTION_APPROVAL_PAYLOAD_MISMATCH });
      expect(store.consumed()).toBe(0);

      // Exact original body succeeds via versioned fallback to v1.
      const approver = await consumePayApproval(
        store.consumer,
        { approvalId: 'appr-v1', operationId: 'op-v1' },
        'pay.merchant_decide_kyb',
        fields,
        { acceptedVersions: ['v2', 'v1'] },
      );
      expect(approver).toBe('founder-b');
      expect(store.consumed()).toBe(1);
    });

    it('transition consumer accepts v2 approvals regardless of key order and rejects cross-version confusion', async () => {
      const producerFields = { userId: 'u-1', assetId: 'USDT', amount: '50' };
      const consumerFieldsReordered = { amount: '50', userId: 'u-1', assetId: 'USDT' };
      const v2 = payActionApprovalDigest('pay.deposit_credit', producerFields, 'v2');
      expect(v2.expectedVersion).toBe(PAY_APPROVAL_DIGEST_V2);

      const store = statefulConsumer({
        payloadHash: v2.payloadHash,
        expectedVersion: v2.expectedVersion,
        targetId: 'pay.deposit_credit',
      });

      // Explicit v1 cannot consume a v2 approval.
      await expect(
        consumePayApproval(
          store.consumer,
          { approvalId: 'appr-v2', operationId: 'op-v2', digestVersion: 'v1' },
          'pay.deposit_credit',
          producerFields,
        ),
      ).rejects.toMatchObject({ code: ACTION_APPROVAL_PAYLOAD_MISMATCH });
      expect(store.consumed()).toBe(0);

      // Transition consumer succeeds on the first try (v2) even with reordered field keys.
      const approver = await consumePayApproval(
        store.consumer,
        { approvalId: 'appr-v2', operationId: 'op-v2' },
        'pay.deposit_credit',
        consumerFieldsReordered,
        { acceptedVersions: ['v2', 'v1'] },
      );
      expect(approver).toBe('founder-b');
      expect(store.consumed()).toBe(1);
      // Last attempt was v2 directly.
      expect(store.attempts[store.attempts.length - 1]).toEqual({
        payloadHash: v2.payloadHash,
        expectedVersion: PAY_APPROVAL_DIGEST_V2,
      });
    });

    it('never falls back on non-mismatch errors such as founder attestation refusal', async () => {
      let calls = 0;
      const nonFounder: ActionApprovalConsumer = {
        async consume(input) {
          calls += 1;
          return consumeResult(input, 'CONSUMED', 'admin-1', { approverIsFounder: false, requesterIsFounder: true });
        },
      };
      await expect(
        consumePayApproval(
          nonFounder,
          { approvalId: 'appr-nf', operationId: 'op-nf' },
          'pay.deposit_credit',
          { amount: '1' },
          { acceptedVersions: ['v2', 'v1'] },
        ),
      ).rejects.toMatchObject({ code: 'action_approval.not_founders' });
      expect(calls).toBe(1);
    });
  });
});

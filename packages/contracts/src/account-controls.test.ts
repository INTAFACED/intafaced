import { describe, expect, it } from 'vitest';
import {
  operationAdmissionInputSchema,
  operationAdmissionResultSchema,
  operationRecoveryInputSchema,
  recoveryMatchesAdmission,
} from './account-controls.js';

const USER = '11111111-1111-4111-8111-111111111111';
const KEY = '33333333-3333-4333-8333-333333333333';
const MERCHANT = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-10-10T12:00:00.000Z';
const HASH = `sha256:${'a'.repeat(64)}`;
const admissionInput = {
  operation: { service: 'svc-pay', kind: 'payout', userId: USER, merchantId: MERCHANT },
  businessId: 'payout:settlement-1:attempt-0',
  payloadHash: HASH,
};
const admission = {
  ...admissionInput,
  status: 'committed',
  admissionId: KEY,
  admittedAt: NOW,
  identityVersion: '5',
  restrictionVersion: '7',
};
const recovery = { ...admissionInput, admissionId: KEY };

describe('committed admission and immutable recovery', () => {
  it.each(['payment.create', 'payment.authorize', 'payment.capture', 'payment.refund', 'payout'])(
    'admits and binds recovery separately for %s',
    (kind) => {
      const operation = { ...admissionInput.operation, kind };
      const stored = { ...admission, operation };
      const reference = { ...recovery, operation };
      expect(operationAdmissionInputSchema.parse({ ...admissionInput, operation }).operation.kind).toBe(kind);
      expect(operationAdmissionResultSchema.parse(stored).status).toBe('committed');
      expect(recoveryMatchesAdmission(reference, stored)).toBe(true);
      for (const otherKind of ['payment.create', 'payment.authorize', 'payment.capture', 'payment.refund', 'payout'].filter(
        (entry) => entry !== kind,
      )) {
        expect(recoveryMatchesAdmission({ ...reference, operation: { ...operation, kind: otherKind } }, stored)).toBe(false);
      }
    },
  );

  it.each(['actorUserId', 'admitted', 'recoveryAllowed', 'destination', 'amount', 'identityVersion'])(
    'rejects injected recovery %s',
    (field) => {
      expect(operationRecoveryInputSchema.safeParse({ ...recovery, [field]: 'forged' }).success).toBe(false);
      expect(recoveryMatchesAdmission({ ...recovery, [field]: 'forged' }, admission)).toBe(false);
    },
  );
});

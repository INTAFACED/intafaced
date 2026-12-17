import { describe, expect, it } from 'vitest';
import {
  accountArchiveInputSchema,
  accountArchiveProposalsSchema,
  accountArchiveResultSchema,
  accountArchiveStateSchema,
  accountControlInputSchema,
  accountTierResultSchema,
  accountTierTermsSchema,
  identityAccountControlInputSchema,
  accountControlResultSchema,
  operationAdmissionInputSchema,
  operationAdmissionResultSchema,
  operationRecoveryInputSchema,
  recoveryMatchesAdmission,
  customerDetailChangesSchema,
  customerDetailReviewSchema,
  customerDetailValueSchemas,
} from './account-controls.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const KEY = '33333333-3333-4333-8333-333333333333';
const MERCHANT = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-10-10T12:00:00.000Z';
const HASH = `sha256:${'a'.repeat(64)}`;
const target = { area: 'trading', userId: USER } as const;
const command = { requestId: KEY, target, action: 'restrict', reason: 'Incident review', expectedVersion: '4' };
const changed = {
  auditId: KEY,
  requestId: KEY,
  target,
  action: 'restrict',
  reason: 'Incident review',
  occurredAt: NOW,
  actorUserId: OTHER,
  outcome: 'changed',
  changed: true,
  before: { target, version: '4', restricted: false },
  after: { target, version: '5', restricted: true },
};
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

describe('founder account-control wire boundary', () => {
  it.each(['actorUserId', 'actor', 'mfa', 'founder', 'confirmOperatorId', 'recoveryAllowed', 'approvalId'])(
    'rejects caller-supplied %s authority',
    (field) => expect(accountControlInputSchema.safeParse({ ...command, [field]: OTHER }).success).toBe(false),
  );

  it('accepts an approval id as a reference and rejects a blank one', () => {
    expect(identityAccountControlInputSchema.parse({ ...command, approvalId: KEY }).approvalId).toBe(KEY);
    expect(identityAccountControlInputSchema.safeParse({ ...command, approvalId: '  ' }).success).toBe(false);
    expect(identityAccountControlInputSchema.safeParse({ ...command, approvalId: KEY, unknownExtra: true }).success).toBe(false);
  });

  it.each(['operator.denied', 'mfa.required'])('does not disclose current target state after %s', (code) => {
    const refused = {
      auditId: KEY,
      requestId: KEY,
      target,
      action: 'restrict',
      reason: 'Incident review',
      occurredAt: NOW,
      outcome: 'refused',
      changed: false,
      actorUserId: null,
      code,
      current: null,
    };
    expect(accountControlResultSchema.parse(refused).outcome).toBe('refused');
    expect(accountControlResultSchema.safeParse({ ...refused, current: changed.after }).success).toBe(false);
  });
});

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

describe('customer archive (J-ops-console-04 #10)', () => {
  const open = { userId: USER, version: '3', status: 'closed', archivedAt: null, archiveReasonCode: null } as const;
  const archived = { ...open, version: '4', archivedAt: NOW, archiveReasonCode: 'dormant' } as const;
  const base = {
    auditId: KEY,
    requestId: KEY,
    userId: USER,
    reasonCode: 'dormant',
    reason: 'No contact since closing',
    occurredAt: NOW,
  } as const;

  it('takes a reason code from the list and a reason, and nothing else', () => {
    const input = { requestId: KEY, userId: USER, reasonCode: 'dormant', reason: 'No contact since closing', expectedVersion: '3' };
    expect(accountArchiveInputSchema.safeParse(input).success).toBe(true);
    expect(accountArchiveInputSchema.safeParse({ ...input, approvalId: 'approval-1' }).success).toBe(true);
    expect(accountArchiveInputSchema.safeParse({ ...input, reasonCode: 'fraud' }).success).toBe(false);
    expect(accountArchiveInputSchema.safeParse({ ...input, reason: 'no' }).success).toBe(false);
    expect(accountArchiveInputSchema.safeParse({ ...input, archivedAt: NOW }).success).toBe(false);
  });

  it('shows an archive only on a closed account, always with its reason code', () => {
    expect(accountArchiveStateSchema.safeParse(archived).success).toBe(true);
    expect(accountArchiveStateSchema.safeParse({ ...archived, status: 'active' }).success).toBe(false);
    expect(accountArchiveStateSchema.safeParse({ ...archived, archiveReasonCode: null }).success).toBe(false);
    expect(accountArchiveStateSchema.safeParse({ ...open, archiveReasonCode: 'dormant' }).success).toBe(false);
  });

  it('claims an archive only when the version moved by one, a different person approved and the reason code is the one asked', () => {
    const changed = {
      ...base,
      outcome: 'changed',
      changed: true,
      actorUserId: USER.replace('1111-4', '1112-4'),
      approverUserId: OTHER,
      before: open,
      after: archived,
    };
    expect(accountArchiveResultSchema.safeParse(changed).success).toBe(true);
    expect(accountArchiveResultSchema.safeParse({ ...changed, approverUserId: changed.actorUserId }).success).toBe(false);
    expect(accountArchiveResultSchema.safeParse({ ...changed, after: { ...archived, version: '5' } }).success).toBe(false);
    expect(accountArchiveResultSchema.safeParse({ ...changed, reasonCode: 'duplicate' }).success).toBe(false);
    expect(accountArchiveResultSchema.safeParse({ ...changed, before: archived }).success).toBe(false);
  });

  it('names an open account and an archived one as refusals, and never shows state to an unauthorised caller', () => {
    const refused = {
      ...base,
      outcome: 'refused',
      changed: false,
      actorUserId: OTHER,
      code: 'identity.archive_blocked_open_account',
      current: { ...open, status: 'active' },
    };
    expect(accountArchiveResultSchema.safeParse(refused).success).toBe(true);
    expect(accountArchiveResultSchema.safeParse({ ...refused, code: 'identity.account_archived', current: archived }).success).toBe(true);
    expect(accountArchiveResultSchema.safeParse({ ...refused, code: 'operator.denied' }).success).toBe(false);
    expect(accountArchiveResultSchema.safeParse({ ...refused, code: 'operator.denied', current: null, actorUserId: null }).success).toBe(
      true,
    );
  });

  it('makes no proposal without the owner dormancy period', () => {
    expect(accountArchiveProposalsSchema.safeParse({ dormancyDays: null, proposals: [], asOf: NOW }).success).toBe(true);
    expect(
      accountArchiveProposalsSchema.safeParse({ dormancyDays: null, proposals: [{ userId: USER, lastActivityAt: NOW }], asOf: NOW })
        .success,
    ).toBe(false);
    expect(
      accountArchiveProposalsSchema.safeParse({ dormancyDays: 365, proposals: [{ userId: USER, lastActivityAt: NOW }], asOf: NOW }).success,
    ).toBe(true);
    expect(accountArchiveProposalsSchema.safeParse({ dormancyDays: 0, proposals: [], asOf: NOW }).success).toBe(false);
  });
});

describe('account tier results (J-ops-console-04 #11)', () => {
  const user = '0b6f7a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
  const base = {
    auditId: '33333333-3333-4333-8333-333333333333',
    requestId: '44444444-4444-4444-8444-444444444444',
    userId: user,
    tierId: 'plus',
    reason: 'Customer qualifies for plus',
    occurredAt: '2026-10-23T03:00:00.000Z',
  };
  const changed = {
    ...base,
    outcome: 'changed',
    changed: true,
    actorUserId: '11111111-1111-4111-8111-111111111111',
    approverUserId: '22222222-2222-4222-8222-222222222222',
    before: { userId: user, version: '0', tierId: null },
    after: { userId: user, version: '1', tierId: 'plus' },
  };
  it('accepts a coherent move and refuses one whose tier, version or approver disagree', () => {
    expect(accountTierResultSchema.safeParse(changed).success).toBe(true);
    expect(accountTierResultSchema.safeParse({ ...changed, after: { ...changed.after, tierId: 'standard' } }).success).toBe(false);
    expect(accountTierResultSchema.safeParse({ ...changed, after: { ...changed.after, version: '2' } }).success).toBe(false);
    expect(accountTierResultSchema.safeParse({ ...changed, approverUserId: changed.actorUserId }).success).toBe(false);
  });
  it('carries blank terms with tier_terms_unset only', () => {
    const refused = { ...base, outcome: 'refused', changed: false, actorUserId: changed.actorUserId, current: changed.before };
    expect(accountTierResultSchema.safeParse({ ...refused, code: 'identity.tier_terms_unset', blankTerms: ['monthlyFee'] }).success).toBe(
      true,
    );
    expect(accountTierResultSchema.safeParse({ ...refused, code: 'identity.tier_terms_unset' }).success).toBe(false);
    expect(accountTierResultSchema.safeParse({ ...refused, code: 'identity.tier_unknown', blankTerms: ['monthlyFee'] }).success).toBe(
      false,
    );
    expect(accountTierResultSchema.safeParse({ ...refused, code: 'operator.denied', current: changed.before }).success).toBe(false);
  });
  it('keeps tier terms as decimal strings or null, never numbers', () => {
    const terms = { ratePercent: '1.5', monthlyFee: null, feeAssetId: 'USD', dailyLimit: '1000', clearingDays: '2' };
    expect(accountTierTermsSchema.safeParse(terms).success).toBe(true);
    expect(accountTierTermsSchema.safeParse({ ...terms, monthlyFee: 4.99 }).success).toBe(false);
    expect(accountTierTermsSchema.safeParse({ ...terms, dailyLimit: '-1' }).success).toBe(false);
  });
});

describe('customer details (J-ops-console-04 #9)', () => {
  const USER = '11111111-1111-4111-8111-111111111111';
  it('takes one or more details, null to take one off the record, and refuses an empty or unknown change', () => {
    expect(customerDetailChangesSchema.safeParse({ city: 'Leeds', phone: null }).success).toBe(true);
    expect(customerDetailChangesSchema.safeParse({}).success).toBe(false);
    expect(customerDetailChangesSchema.safeParse({ nickname: 'x' }).success).toBe(false);
  });
  it('reads a date of birth as a real calendar date and a country as two capitals', () => {
    expect(customerDetailValueSchemas.dateOfBirth.safeParse('1990-12-10').success).toBe(true);
    expect(customerDetailValueSchemas.dateOfBirth.safeParse('1990-02-30').success).toBe(false);
    expect(customerDetailValueSchemas.dateOfBirth.safeParse('1899-12-31').success).toBe(false);
    expect(customerDetailValueSchemas.dateOfBirth.safeParse('2999-01-01').success).toBe(false);
    expect(customerDetailValueSchemas.countryCode.safeParse('GB').success).toBe(true);
    expect(customerDetailValueSchemas.countryCode.safeParse('gb').success).toBe(false);
  });
  it('keeps a review open only without a decision, and names only protected fields', () => {
    const review = {
      reviewId: USER,
      userId: USER,
      status: 'open',
      fields: ['legalName'],
      proposed: { legalName: 'Ada King' },
      documentIds: [],
      reason: 'Marriage certificate seen',
      requestedBy: USER,
      requestedAt: '2026-10-24T19:00:00.000Z',
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
    };
    expect(customerDetailReviewSchema.safeParse(review).success).toBe(true);
    expect(customerDetailReviewSchema.safeParse({ ...review, status: 'passed' }).success).toBe(false);
    expect(customerDetailReviewSchema.safeParse({ ...review, fields: ['city'] }).success).toBe(false);
  });
});

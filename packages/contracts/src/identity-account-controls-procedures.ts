import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import {
  accountArchiveProposalsSchema,
  accountTierListSchema,
  customerDetailDecisionInputSchema,
  customerDetailsResultSchema,
  accountClosureLookupInputSchema,
  accountClosureStateSchema,
  customerDetailsHistoryInputSchema,
  accountTierLookupInputSchema,
  accountTierStateSchema,
  accountArchiveHistoryInputSchema,
  accountArchiveResultSchema,
  accountArchiveLookupInputSchema,
  accountArchiveStateSchema,
  accountControlLookupInputSchema,
  accountControlStateSchema,
  accountControlHistoryInputSchema,
  accountControlResultSchema,
  identityAccountControlInputSchema,
  accountArchiveInputSchema,
  accountClosureInputSchema,
  accountClosureResultSchema,
  accountTierMoveInputSchema,
  accountTierResultSchema,
  accountClosureHistoryInputSchema,
  accountTierHistoryInputSchema,
  accountOperatorEntitlementSchema,
  customerDetailsLookupInputSchema,
  customerDetailsStateSchema,
  customerDetailReviewsInputSchema,
  customerDetailReviewSchema,
  customerDetailsEditInputSchema,
} from './account-controls.js';

const PHONE_SAYS = 'trimmed, an optional + then a digit and 3 to 31 digits, spaces, brackets or dashes';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc', refusals: {} } as const;

export const IDENTITY_ACCOUNT_CONTROLS_ARCHIVE_PROPOSALS = defineProcedure({
  ...base,
  name: 'identity.accountControls.archiveProposals',
  kind: 'query',
  path: 'accountControls.archiveProposals',
  access: { caller: 'signedIn' },
  input: z.object({}).strict(),
  output: accountArchiveProposalsSchema,
  outputChecks: { account_archive_proposals_holds: { at: 'output', says: 'No proposal without a dormancy period' } },
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_DETAILS_DECIDE = defineProcedure({
  ...base,
  name: 'identity.accountControls.detailsDecide',
  kind: 'mutation',
  path: 'accountControls.detailsDecide',
  access: { caller: 'signedIn' },
  input: customerDetailDecisionInputSchema,
  output: customerDetailsResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        reviewId: '11111111-1111-4111-8111-111111111111',
        decision: 'pass',
        note: '11111111-1111-4111-8111-111111111111',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_TIERS = defineProcedure({
  ...base,
  name: 'identity.accountControls.tiers',
  kind: 'query',
  path: 'accountControls.tiers',
  access: { caller: 'signedIn' },
  input: z.object({}).strict(),
  output: accountTierListSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_CLOSURE_STATE = defineProcedure({
  ...base,
  name: 'identity.accountControls.closureState',
  kind: 'query',
  path: 'accountControls.closureState',
  access: { caller: 'signedIn' },
  input: accountClosureLookupInputSchema,
  output: accountClosureStateSchema.nullable(),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_DETAILS_HISTORY = defineProcedure({
  ...base,
  name: 'identity.accountControls.detailsHistory',
  kind: 'query',
  path: 'accountControls.detailsHistory',
  access: { caller: 'signedIn' },
  input: customerDetailsHistoryInputSchema,
  output: z.array(customerDetailsResultSchema),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_TIER_STATE = defineProcedure({
  ...base,
  name: 'identity.accountControls.tierState',
  kind: 'query',
  path: 'accountControls.tierState',
  access: { caller: 'signedIn' },
  input: accountTierLookupInputSchema,
  output: accountTierStateSchema.nullable(),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_ARCHIVE_HISTORY = defineProcedure({
  ...base,
  name: 'identity.accountControls.archiveHistory',
  kind: 'query',
  path: 'accountControls.archiveHistory',
  access: { caller: 'signedIn' },
  input: accountArchiveHistoryInputSchema,
  output: z.array(accountArchiveResultSchema),
  outputChecks: {
    account_archive_result_holds: {
      at: 'output[]',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Outcome and archive state disagree',
    },
    account_archive_state_holds: {
      at: ['output[]|0.before', 'output[]|0.after', 'output[]|1.current', 'output[]|2.current'],
      says: 'Only a closed account is archived; An archive carries its reason code',
    },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_ARCHIVE_STATE = defineProcedure({
  ...base,
  name: 'identity.accountControls.archiveState',
  kind: 'query',
  path: 'accountControls.archiveState',
  access: { caller: 'signedIn' },
  input: accountArchiveLookupInputSchema,
  output: accountArchiveStateSchema.nullable(),
  outputChecks: {
    account_archive_state_holds: { at: 'output', says: 'Only a closed account is archived; An archive carries its reason code' },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_GET_STATE = defineProcedure({
  ...base,
  name: 'identity.accountControls.getState',
  kind: 'query',
  path: 'accountControls.getState',
  access: { caller: 'signedIn' },
  input: accountControlLookupInputSchema.refine((input) => input.target.area === 'identity', 'Identity target required'),
  checks: { answer_holds: { at: 'input', says: 'Identity target required' } },
  output: accountControlStateSchema.nullable(),
  samples: [
    { verdict: 'accept', input: { target: { area: 'identity', userId: '11111111-1111-4111-8111-111111111111' } } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'answer_holds', input: { target: { area: 'trading', userId: '11111111-1111-4111-8111-111111111111' } } },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_HISTORY = defineProcedure({
  ...base,
  name: 'identity.accountControls.history',
  kind: 'query',
  path: 'accountControls.history',
  access: { caller: 'signedIn' },
  input: accountControlHistoryInputSchema.refine((input) => input.target.area === 'identity', 'Identity target required'),
  checks: { answer_holds: { at: 'input', says: 'Identity target required' } },
  output: z.array(accountControlResultSchema),
  outputChecks: {
    account_control_result_holds: {
      at: 'output[]',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different target; Outcome, action and state versions disagree',
    },
  },
  samples: [
    { verdict: 'accept', input: { target: { area: 'identity', userId: '11111111-1111-4111-8111-111111111111' }, limit: 1 } },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'answer_holds',
      input: { target: { area: 'trading', userId: '11111111-1111-4111-8111-111111111111' }, limit: 1 },
    },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_CHANGE = defineProcedure({
  ...base,
  name: 'identity.accountControls.change',
  kind: 'mutation',
  path: 'accountControls.change',
  access: { caller: 'signedIn' },
  input: identityAccountControlInputSchema,
  output: accountControlResultSchema,
  outputChecks: {
    account_control_result_holds: {
      at: 'output',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different target; Outcome, action and state versions disagree',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        target: { area: 'identity', userId: '11111111-1111-4111-8111-111111111111' },
        action: 'restrict',
        reason: 'USDC',
        expectedVersion: '1',
      },
    },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        target: { area: 'merchant', merchantId: '11111111-1111-4111-8111-111111111111' },
        action: 'restrict',
        reason: 'USDC',
        expectedVersion: '1',
      },
    },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_ARCHIVE = defineProcedure({
  ...base,
  name: 'identity.accountControls.archive',
  kind: 'mutation',
  path: 'accountControls.archive',
  access: { caller: 'signedIn' },
  input: accountArchiveInputSchema,
  output: accountArchiveResultSchema,
  outputChecks: {
    account_archive_result_holds: {
      at: 'output',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Outcome and archive state disagree',
    },
    account_archive_state_holds: {
      at: ['output|0.before', 'output|0.after', 'output|1.current', 'output|2.current'],
      says: 'Only a closed account is archived; An archive carries its reason code',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        reasonCode: 'dormant',
        reason: 'USDC',
        expectedVersion: '1',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_CLOSURE = defineProcedure({
  ...base,
  name: 'identity.accountControls.closure',
  kind: 'mutation',
  path: 'accountControls.closure',
  access: { caller: 'signedIn' },
  input: accountClosureInputSchema,
  output: accountClosureResultSchema,
  outputChecks: {
    account_closure_result_holds: {
      at: 'output',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Outcome, action and state versions disagree; A close carries a reason code and a reopen does not',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        action: 'close',
        reasonCode: 'fraud',
        reason: 'USDC',
        expectedVersion: '1',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_TIER_MOVE = defineProcedure({
  ...base,
  name: 'identity.accountControls.tierMove',
  kind: 'mutation',
  path: 'accountControls.tierMove',
  access: { caller: 'signedIn' },
  input: accountTierMoveInputSchema,
  output: accountTierResultSchema,
  outputChecks: {
    account_tier_result_holds: {
      at: 'output',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Blank terms come with tier_terms_unset only; Outcome, tier and state versions disagree',
    },
  },
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        tierId: 'x',
        reason: 'USDC',
        expectedVersion: '1',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_CLOSURE_HISTORY = defineProcedure({
  ...base,
  name: 'identity.accountControls.closureHistory',
  kind: 'query',
  path: 'accountControls.closureHistory',
  access: { caller: 'signedIn' },
  input: accountClosureHistoryInputSchema,
  output: z.array(accountClosureResultSchema),
  outputChecks: {
    account_closure_result_holds: {
      at: 'output[]',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Outcome, action and state versions disagree; A close carries a reason code and a reopen does not',
    },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_TIER_HISTORY = defineProcedure({
  ...base,
  name: 'identity.accountControls.tierHistory',
  kind: 'query',
  path: 'accountControls.tierHistory',
  access: { caller: 'signedIn' },
  input: accountTierHistoryInputSchema,
  output: z.array(accountTierResultSchema),
  outputChecks: {
    account_tier_result_holds: {
      at: 'output[]',
      says: 'Unauthorized attempts cannot disclose target state; State belongs to a different account; Blank terms come with tier_terms_unset only; Outcome, tier and state versions disagree',
    },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_OPERATOR_STATUS = defineProcedure({
  ...base,
  name: 'identity.accountControls.operatorStatus',
  kind: 'query',
  path: 'accountControls.operatorStatus',
  access: { caller: 'signedIn' },
  input: z.object({}).strict(),
  output: accountOperatorEntitlementSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_DETAILS = defineProcedure({
  ...base,
  name: 'identity.accountControls.details',
  kind: 'query',
  path: 'accountControls.details',
  access: { caller: 'signedIn' },
  input: customerDetailsLookupInputSchema,
  output: customerDetailsStateSchema.nullable(),
  outputChecks: {
    birth_date_holds: {
      at: ['output.details.dateOfBirth', 'output.openReview.proposed.dateOfBirth'],
      says: 'a real date of birth (YYYY-MM-DD, from 1900, not in the future)',
    },
    customer_detail_review_holds: { at: 'output.openReview', says: 'an open review has no decision' },
    phone_holds: { at: 'output.details.phone', says: PHONE_SAYS },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_DETAILS_REVIEWS = defineProcedure({
  ...base,
  name: 'identity.accountControls.detailsReviews',
  kind: 'query',
  path: 'accountControls.detailsReviews',
  access: { caller: 'signedIn' },
  input: customerDetailReviewsInputSchema,
  output: z.array(customerDetailReviewSchema),
  outputChecks: {
    customer_detail_review_holds: { at: 'output[]', says: 'an open review has no decision' },
    birth_date_holds: { at: 'output[].proposed.dateOfBirth', says: 'a real date of birth (YYYY-MM-DD, from 1900, not in the future)' },
  },
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const IDENTITY_ACCOUNT_CONTROLS_DETAILS_EDIT = defineProcedure({
  ...base,
  name: 'identity.accountControls.detailsEdit',
  kind: 'mutation',
  path: 'accountControls.detailsEdit',
  access: { caller: 'signedIn' },
  input: customerDetailsEditInputSchema,
  checks: {
    customer_detail_changes_holds: { at: 'input.changes', says: 'at least one detail' },
    birth_date_holds: { at: 'input.changes.dateOfBirth', says: 'a real date of birth (YYYY-MM-DD, from 1900, not in the future)' },
    phone_holds: { at: 'input.changes.phone', says: PHONE_SAYS },
  },
  output: customerDetailsResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '0',
        reason: '11111111-1111-4111-8111-111111111111',
        changes: { legalName: 'USDC' },
      },
    },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'phone_holds',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '0',
        reason: '11111111-1111-4111-8111-111111111111',
        changes: { phone: ' 12 ' },
      },
    },
    {
      verdict: 'refuse',
      by: 'customer_detail_changes_holds',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '0',
        reason: '11111111-1111-4111-8111-111111111111',
        changes: {},
      },
    },
    {
      verdict: 'refuse',
      by: 'birth_date_holds',
      input: {
        requestId: '11111111-1111-4111-8111-111111111111',
        userId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '0',
        reason: '11111111-1111-4111-8111-111111111111',
        changes: { legalName: 'USDC', dateOfBirth: '0000-00-00' },
      },
    },
  ],
});

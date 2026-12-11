import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  merchantStarterFeeSchema,
  merchantMyAccessSchema,
  merchantPortalMerchantInputSchema,
  merchantBusinessProfileSchema,
  merchantTermsAcceptInputSchema,
  merchantTermsAcceptResultSchema,
  merchantOnboardingProgressSchema,
  merchantProfileHistoryInputSchema,
  merchantProfileHistorySchema,
  merchantBusinessProfileConfirmInputSchema,
  merchantBusinessProfileDecideResultSchema,
  merchantProfileSecondApprovalInputSchema,
  merchantProfileSecondApprovalResultSchema,
  merchantBusinessProfileSubmitInputSchema,
  merchantBusinessProfileSubmitResultSchema,
} from './merchant-portal.js';
import {
  assetIdSchema,
  amountSchema,
  onboardingDraftSchema,
  onboardingDraftSaveInputSchema,
  MAX_FEE_BPS,
  merchantNameInputSchema,
} from './pay-call-schemas.js';
import {
  payLinkListInputSchema,
  payLinkListPageSchema,
  payGetLinkInputSchema,
  payLinkListItemSchema,
  payCreateLinkInputSchema,
  payCreateLinkOutputSchema,
} from './pay-payment-links.js';
import {
  payStatementListInputSchema,
  payStatementPageSchema,
  payPayoutDestinationListInputSchema,
  payPayoutDestinationItemSchema,
  payDestinationCancelHoldInputSchema,
  payDestinationCancelHoldOutputSchema,
  payDestinationRemoveOutputSchema,
  payCheckoutSettingsGetInputSchema,
  payCheckoutSettingsSchema,
  payDestinationAddOutputSchema,
} from './pay-portal-reads.js';
import { payPageSchema } from './pay-merchant-reads.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { merchantCategoryGetInputSchema, merchantCategoryViewSchema, merchantCategoryChooseInputSchema } from './business-category.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_MERCHANT_STARTER_FEE = defineProcedure({
  ...base,
  name: 'pay.merchant.starterFee',
  kind: 'query',
  path: 'merchant.starterFee',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ starterFee: merchantStarterFeeSchema.nullable() }),
  samples: [{ verdict: 'accept' }],
});

export const PAY_MERCHANT_ME = defineProcedure({
  ...base,
  name: 'pay.merchant.me',
  kind: 'query',
  path: 'merchant.me',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: z
    .object({
      id: z.string().guid(),
      userId: z.string().guid(),
      mode: z.enum(['gateway', 'psp', 'payfac']),
      status: z.enum(['pending', 'active', 'suspended', 'closed']),
      kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
      kybRef: z.string().nullable(),
      feeBps: z.number().nullable(),
      starterFee: merchantStarterFeeSchema.nullable(),
    })
    .nullable(),
  samples: [{ verdict: 'accept' }],
});

/**
 * What we owe this merchant but have not settled, and the settled proceeds
 * they can pay out. Not the owner's trading balance. Both read from the
 * LEDGER, not from svc-pay's tables —
 * the two are independent on purpose, which is what makes reconciliation
 * meaningful (Doctrine §0.6).
 */
export const PAY_MERCHANT_BALANCES = defineProcedure({
  ...base,
  name: 'pay.merchant.balances',
  kind: 'query',
  path: 'merchant.balances',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND' },
  input: z.object({ merchantId: z.string().guid(), assetId: assetIdSchema }),
  output: z.object({ clearing: amountSchema, available: amountSchema }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_LIST_LINKS = defineProcedure({
  ...base,
  name: 'pay.merchant.listLinks',
  kind: 'query',
  path: 'merchant.listLinks',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND', 'pay.payment_link_list_limit_unset': 'PRECONDITION_FAILED' },
  input: payLinkListInputSchema,
  output: payLinkListPageSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_DEACTIVATE_LINK = defineProcedure({
  ...base,
  name: 'pay.merchant.deactivateLink',
  kind: 'mutation',
  path: 'merchant.deactivateLink',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    linkId: z.string().guid(),
    message: z.string().max(500).optional(),
  }),
  output: z.object({ deactivated: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', linkId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_GET_LINK = defineProcedure({
  ...base,
  name: 'pay.merchant.getLink',
  kind: 'query',
  path: 'merchant.getLink',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.link_not_found': 'NOT_FOUND', 'pay.merchant_not_found': 'NOT_FOUND' },
  input: payGetLinkInputSchema,
  output: payLinkListItemSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', linkId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_STATEMENT_LIST = defineProcedure({
  ...base,
  name: 'pay.merchant.statement.list',
  kind: 'query',
  path: 'merchant.statement.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {
    'pay.merchant_not_found': 'NOT_FOUND',
    'pay.statement_busy': 'TOO_MANY_REQUESTS',
    'pay.statement_list_limit_unset': 'PRECONDITION_FAILED',
    'pay.statement_range_required': 'PRECONDITION_FAILED',
    'pay.statement_range_too_wide': 'PRECONDITION_FAILED',
    'pay.statement_too_large': 'PRECONDITION_FAILED',
  },
  input: payStatementListInputSchema,
  output: payStatementPageSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_PAYOUT_DESTINATIONS_LIST = defineProcedure({
  ...base,
  name: 'pay.merchant.payoutDestinations.list',
  kind: 'query',
  path: 'merchant.payoutDestinations.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.destination_list_limit_unset': 'PRECONDITION_FAILED', 'pay.merchant_not_found': 'NOT_FOUND' },
  input: payPayoutDestinationListInputSchema,
  output: payPageSchema(payPayoutDestinationItemSchema),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_PAYOUT_DESTINATIONS_CANCEL_HOLD = defineProcedure({
  ...base,
  name: 'pay.merchant.payoutDestinations.cancelHold',
  kind: 'mutation',
  path: 'merchant.payoutDestinations.cancelHold',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: payDestinationCancelHoldInputSchema,
  output: payDestinationCancelHoldOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { merchantId: '11111111-1111-4111-8111-111111111111', destinationId: '11111111-1111-4111-8111-111111111111' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_PAYOUT_DESTINATIONS_SET_DEFAULT = defineProcedure({
  ...base,
  name: 'pay.merchant.payoutDestinations.setDefault',
  kind: 'mutation',
  path: 'merchant.payoutDestinations.setDefault',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND' },
  input: z.object({ merchantId: z.string().guid(), destinationId: z.string().guid() }),
  output: payPayoutDestinationItemSchema,
  samples: [
    {
      verdict: 'accept',
      input: { merchantId: '11111111-1111-4111-8111-111111111111', destinationId: '11111111-1111-4111-8111-111111111111' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_PAYOUT_DESTINATIONS_REMOVE = defineProcedure({
  ...base,
  name: 'pay.merchant.payoutDestinations.remove',
  kind: 'mutation',
  path: 'merchant.payoutDestinations.remove',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: { 'pay.payout_destination_in_flight': 'CONFLICT', 'pay.payout_destination_not_found': 'NOT_FOUND' },
  input: z.object({ merchantId: z.string().guid(), destinationId: z.string().guid() }),
  output: payDestinationRemoveOutputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { merchantId: '11111111-1111-4111-8111-111111111111', destinationId: '11111111-1111-4111-8111-111111111111' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_PROFILE = defineProcedure({
  ...base,
  name: 'pay.merchant.profile',
  kind: 'mutation',
  path: 'merchant.profile',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    checkoutConfig: z.record(z.string(), jsonValueSchema).optional(),
    feeRouting: z.record(z.string(), jsonValueSchema).optional(),
    domains: z.array(z.string()).optional(),
  }),
  output: z.object({ id: z.string().guid(), merchantId: z.string().guid() }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CREATE_LINK = defineProcedure({
  ...base,
  name: 'pay.merchant.createLink',
  kind: 'mutation',
  path: 'merchant.createLink',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.idempotency_conflict': 'CONFLICT',
    'pay.idempotency_required': 'BAD_REQUEST',
    'pay.link_price_not_one_time': 'BAD_REQUEST',
    'pay.link_price_terms_differ': 'BAD_REQUEST',
    'pay.price_archived': 'PRECONDITION_FAILED',
    'pay.price_not_found': 'NOT_FOUND',
    'pay.product_archived': 'PRECONDITION_FAILED',
  },
  input: payCreateLinkInputSchema,
  output: payCreateLinkOutputSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', label: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_ONBOARDING_DRAFT = defineProcedure({
  ...base,
  name: 'pay.merchant.onboardingDraft',
  kind: 'query',
  path: 'merchant.onboardingDraft',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: onboardingDraftSchema,
  samples: [{ verdict: 'accept' }],
});

export const PAY_MERCHANT_SAVE_ONBOARDING_DRAFT = defineProcedure({
  ...base,
  name: 'pay.merchant.saveOnboardingDraft',
  kind: 'mutation',
  path: 'merchant.saveOnboardingDraft',
  access: { caller: 'scope', scope: 'pay:onboard', module: 'pay' },
  refusals: {},
  input: onboardingDraftSaveInputSchema,
  output: onboardingDraftSchema,
  samples: [
    { verdict: 'accept', input: { fields: {}, seq: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_SUBMIT_KYB = defineProcedure({
  ...base,
  name: 'pay.merchant.submitKyb',
  kind: 'mutation',
  path: 'merchant.submitKyb',
  access: { caller: 'scope', scope: 'pay:onboard', module: 'pay' },
  refusals: {},
  input: z.object({ merchantId: z.string().guid(), kybRef: z.string().min(1).max(128) }),
  output: z.object({
    id: z.string().guid(),
    kybStatus: z.enum(['none', 'pending', 'approved', 'rejected']),
    kybRef: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', kybRef: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_MY_ACCESS = defineProcedure({
  ...base,
  name: 'pay.merchant.myAccess',
  kind: 'query',
  path: 'merchant.myAccess',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({}).strict(),
  output: merchantMyAccessSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_BUSINESS_PROFILE_GET = defineProcedure({
  ...base,
  name: 'pay.merchant.businessProfile.get',
  kind: 'query',
  path: 'merchant.businessProfile.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND' },
  input: merchantPortalMerchantInputSchema,
  output: merchantBusinessProfileSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_TERMS_ACCEPT = defineProcedure({
  ...base,
  name: 'pay.merchant.terms.accept',
  kind: 'mutation',
  path: 'merchant.terms.accept',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND' },
  input: merchantTermsAcceptInputSchema,
  output: merchantTermsAcceptResultSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', version: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_ONBOARDING_PROGRESS = defineProcedure({
  ...base,
  name: 'pay.merchant.onboarding.progress',
  kind: 'query',
  path: 'merchant.onboarding.progress',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: merchantPortalMerchantInputSchema,
  output: merchantOnboardingProgressSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CATEGORY_GET = defineProcedure({
  ...base,
  name: 'pay.merchant.category.get',
  kind: 'query',
  path: 'merchant.category.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: merchantCategoryGetInputSchema,
  output: merchantCategoryViewSchema,
  outputChecks: {
    reserve_percent_holds: {
      at: ['output.policy.categories[].reserve.percent', 'output.chosen.category.reserve.percent'],
      says: 'above 0',
    },
  },
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CATEGORY_CHOOSE = defineProcedure({
  ...base,
  name: 'pay.merchant.category.choose',
  kind: 'mutation',
  path: 'merchant.category.choose',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: {},
  input: merchantCategoryChooseInputSchema,
  output: merchantCategoryViewSchema,
  outputChecks: {
    reserve_percent_holds: {
      at: ['output.policy.categories[].reserve.percent', 'output.chosen.category.reserve.percent'],
      says: 'above 0',
    },
  },
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', categoryKey: 'sample', expectedTableVersion: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_BUSINESS_PROFILE_HISTORY = defineProcedure({
  ...base,
  name: 'pay.merchant.businessProfile.history',
  kind: 'query',
  path: 'merchant.businessProfile.history',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: merchantProfileHistoryInputSchema,
  output: merchantProfileHistorySchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_BUSINESS_PROFILE_CONFIRM = defineProcedure({
  ...base,
  name: 'pay.merchant.businessProfile.confirm',
  kind: 'mutation',
  path: 'merchant.businessProfile.confirm',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: {},
  input: merchantBusinessProfileConfirmInputSchema,
  output: merchantBusinessProfileDecideResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        merchantId: '11111111-1111-4111-8111-111111111111',
        requestId: '11111111-1111-4111-8111-111111111111',
        decision: 'confirm',
        expectedChangeHash: 'ethereum',
        reason: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_BUSINESS_PROFILE_SET_SECOND_APPROVAL = defineProcedure({
  ...base,
  name: 'pay.merchant.businessProfile.setSecondApproval',
  kind: 'mutation',
  path: 'merchant.businessProfile.setSecondApproval',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: { 'pay.merchant_not_found': 'NOT_FOUND' },
  input: merchantProfileSecondApprovalInputSchema,
  output: merchantProfileSecondApprovalResultSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', enabled: true } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CHECKOUT_SETTINGS_GET = defineProcedure({
  ...base,
  name: 'pay.merchant.checkoutSettings.get',
  kind: 'query',
  path: 'merchant.checkoutSettings.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.checkout_settings_unreadable': 'BAD_REQUEST', 'pay.merchant_not_found': 'NOT_FOUND' },
  input: payCheckoutSettingsGetInputSchema,
  output: payCheckoutSettingsSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_CREATE = defineProcedure({
  ...base,
  name: 'pay.merchant.create',
  kind: 'mutation',
  path: 'merchant.create',
  access: { caller: 'scope', scope: 'pay:onboard', module: 'pay' },
  refusals: {},
  input: z.object({
    mode: z.enum(['gateway', 'psp', 'payfac']).default('gateway'),
    pricing: z.object({ feeBps: z.number().int().min(0).max(MAX_FEE_BPS) }),
    settlementPrefs: z.record(z.string(), jsonValueSchema).optional(),
    displayName: merchantNameInputSchema.optional(),
    legalName: merchantNameInputSchema.optional(),
  }),
  checks: {
    merchant_name_input_holds: {
      at: ['input.displayName', 'input.legalName'],
      says: 'A name must be 1 to 120 characters with no control characters',
    },
  },
  output: z.object({ id: z.string().guid(), userId: z.string().guid(), mode: z.string(), feeBps: z.number().nullable() }),
  samples: [
    { verdict: 'accept', input: { pricing: { feeBps: 0 } } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'merchant_name_input_holds', input: { pricing: { feeBps: 0 }, displayName: '' } },
  ],
});

export const PAY_MERCHANT_BUSINESS_PROFILE_SUBMIT = defineProcedure({
  ...base,
  name: 'pay.merchant.businessProfile.submit',
  kind: 'mutation',
  path: 'merchant.businessProfile.submit',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay' },
  refusals: {},
  input: merchantBusinessProfileSubmitInputSchema,
  checks: {
    statement_descriptor_holds: {
      at: 'input.statementDescriptor|1',
      says: 'merchant.descriptor_invalid: 5 to 22 characters of letters, digits, spaces and . , - &, at least one letter, no space at either end',
    },
  },
  output: merchantBusinessProfileSubmitResultSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        merchantId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '1',
        reason: 'update descriptor',
        statementDescriptor: 'TEST SHOP',
      },
    },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'statement_descriptor_holds',
      input: {
        merchantId: '11111111-1111-4111-8111-111111111111',
        expectedVersion: '1',
        reason: 'update descriptor',
        statementDescriptor: 'SH*P SHOP',
      },
    },
  ],
});

export const PAY_MERCHANT_PAYOUT_DESTINATIONS_ADD = defineProcedure({
  ...base,
  name: 'pay.merchant.payoutDestinations.add',
  kind: 'mutation',
  path: 'merchant.payoutDestinations.add',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    railId: z.string().min(1),
    kind: z.string().min(1),
    ref: z.string().min(1),
  }),
  output: payDestinationAddOutputSchema,
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', railId: 'USDC', kind: 'USDC', ref: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_SET_PAYOUT_DESTINATION = defineProcedure({
  ...base,
  name: 'pay.merchant.setPayoutDestination',
  kind: 'mutation',
  path: 'merchant.setPayoutDestination',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    railId: z.string().min(1),
    kind: z.string().min(1),
    ref: z.string().min(1),
    stepUpApprovalId: z.string().max(128).nullish(),
  }),
  output: z.object({
    kind: z.string(),
    ref: z.string(),
    railId: z.string(),
    status: z.enum(['held', 'active', 'pending']),
    activatesAt: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111', railId: 'USDC', kind: 'USDC', ref: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

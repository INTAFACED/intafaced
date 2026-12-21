import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import {
  payMerchantFailureSchema,
  payPaymentAttemptSchema,
  payPaymentConfirmationsSchema,
  payPaymentListInputSchema,
  payPageSchema,
  payPaymentListSummarySchema,
} from './pay-merchant-reads.js';
import { amountSchema, assetIdSchema, paymentView } from './pay-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import {
  paymentListPrivacySchema,
  paymentViewListSchema,
  paymentViewDeleteInputSchema,
  paymentViewDeletedSchema,
  paymentUnmaskInputSchema,
  paymentUnmaskedSchema,
  paymentViewCreateInputSchema,
  paymentViewSchema,
} from './pay-payment-views.js';
import { payRefundGetInputSchema, payRefundItemSchema, payRefundListInputSchema } from './pay-portal-reads.js';
import { limitInput, cursorInput } from './pay-founder-admin-procedures.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

const REFUND_AMOUNT_ABOVE_ZERO = 'a refund amount is above zero';
const REFUND_AMOUNT_FITS_LEDGER = 'a refund amount has at most 20 whole digits, the most the ledger carries';
const refundAmountSchema = amountSchema
  .refine((amount) => /[1-9]/.test(amount), REFUND_AMOUNT_ABOVE_ZERO)
  .refine((amount) => (amount.split('.')[0] ?? '').replace(/^0+/, '').length <= 20, REFUND_AMOUNT_FITS_LEDGER);

export const PAY_PAYMENT_GET = defineProcedure({
  ...base,
  name: 'pay.payment.get',
  kind: 'query',
  path: 'payment.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.payment_not_found': 'NOT_FOUND', 'pay.sandbox_looks_live': 'FORBIDDEN' },
  input: z.object({ paymentId: z.string().guid() }),
  output: paymentView.extend({
    attempts: z.array(payPaymentAttemptSchema),
    confirmations: payPaymentConfirmationsSchema.nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_HISTORY = defineProcedure({
  ...base,
  name: 'pay.payment.history',
  kind: 'query',
  path: 'payment.history',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {
    'pay.payment_history_limit_unset': 'PRECONDITION_FAILED',
    'pay.payment_not_found': 'NOT_FOUND',
    'pay.sandbox_looks_live': 'FORBIDDEN',
  },
  input: z.object({
    paymentId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(
    z.union([
      z.object({
        id: z.string().guid(),
        event: z.string(),
        payload: z.record(z.string(), jsonValueSchema),
        railEventId: z.string().nullable(),
        ts: z.string().datetime({ offset: true }),
      }),
      z
        .object({
          id: z.string().guid(),
          event: z.string(),
          ts: z.string().datetime({ offset: true }),
          amount: amountSchema.nullable(),
          assetId: assetIdSchema.nullable(),
          failure: payMerchantFailureSchema.nullable(),
        })
        .strict(),
    ]),
  ),
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_LIST = defineProcedure({
  ...base,
  name: 'pay.payment.list',
  kind: 'query',
  path: 'payment.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {
    'pay.list_amount_invalid': 'BAD_REQUEST',
    'pay.list_amount_range_invalid': 'BAD_REQUEST',
    'pay.list_cursor_invalid': 'BAD_REQUEST',
    'pay.merchant_not_found': 'NOT_FOUND',
    'pay.payment_list_limit_unset': 'PRECONDITION_FAILED',
  },
  input: payPaymentListInputSchema,
  output: payPageSchema(paymentView.extend(paymentListPrivacySchema.shape)).extend({ summary: payPaymentListSummarySchema }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_AUTHORIZE = defineProcedure({
  ...base,
  name: 'pay.payment.authorize',
  kind: 'mutation',
  path: 'payment.authorize',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.sandbox_looks_live': 'FORBIDDEN',
    'pay.identity_admission_conflict': 'CONFLICT',
    'pay.identity_admission_denied': 'FORBIDDEN',
    'pay.identity_admission_unavailable': 'PRECONDITION_FAILED',
    'pay.rail_declined': 'BAD_REQUEST',
  },
  input: z.object({ paymentId: z.string().guid() }),
  output: paymentView,
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_CAPTURE = defineProcedure({
  ...base,
  name: 'pay.payment.capture',
  kind: 'mutation',
  path: 'payment.capture',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.sandbox_looks_live': 'FORBIDDEN',
    'pay.capture_exceeds_authorized': 'CONFLICT',
    'pay.identity_admission_conflict': 'CONFLICT',
    'pay.identity_admission_denied': 'FORBIDDEN',
    'pay.identity_admission_unavailable': 'PRECONDITION_FAILED',
    'pay.payment_not_found': 'NOT_FOUND',
    'pay.rail_failed': 'BAD_REQUEST',
    'pay.submerchant_permission_denied': 'FORBIDDEN',
  },
  input: z.object({ paymentId: z.string().guid(), amount: amountSchema.optional() }),
  output: paymentView,
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_CREATE = defineProcedure({
  ...base,
  name: 'pay.payment.create',
  kind: 'mutation',
  path: 'payment.create',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.identity_admission_conflict': 'CONFLICT',
    'pay.identity_admission_denied': 'FORBIDDEN',
    'pay.identity_admission_unavailable': 'PRECONDITION_FAILED',
    'pay.merchant_inactive': 'FORBIDDEN',
    'pay.merchant_not_found': 'NOT_FOUND',
    'pay.sandbox_live_account_refused': 'BAD_REQUEST',
    'pay.submerchant_permission_denied': 'FORBIDDEN',
  },
  input: z.object({
    requestId: z.string().guid().optional(),
    merchantId: z.string().guid(),
    profileId: z.string().guid().nullish(),
    amount: amountSchema,
    assetId: assetIdSchema,
    method: z.string().min(1),
    railAdapter: z.string().min(1),
    instrument: z.object({ kind: z.string(), token: z.string().optional(), address: z.string().optional() }).optional(),
    customerRef: z.string().optional(),
    metadata: z.record(z.string(), z.string()).optional(),
  }),
  output: paymentView,
  samples: [
    {
      verdict: 'accept',
      input: { merchantId: '11111111-1111-4111-8111-111111111111', amount: '1', assetId: 'USDC', method: 'USDC', railAdapter: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_REFUNDS_GET = defineProcedure({
  ...base,
  name: 'pay.payment.refunds.get',
  kind: 'query',
  path: 'payment.refunds.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.invalid_amount': 'BAD_REQUEST', 'pay.refund_not_found': 'NOT_FOUND' },
  input: payRefundGetInputSchema,
  output: payRefundItemSchema,
  samples: [
    { verdict: 'accept', input: { refundEventId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_VIEWS_LIST = defineProcedure({
  ...base,
  name: 'pay.payment.views.list',
  kind: 'query',
  path: 'payment.views.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ limit: limitInput, cursor: cursorInput }).strict(),
  output: paymentViewListSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_REFUND = defineProcedure({
  ...base,
  name: 'pay.payment.refund',
  kind: 'mutation',
  path: 'payment.refund',
  access: { caller: 'scope', scope: 'pay:refund', module: 'pay' },
  refusals: {
    'pay.sandbox_looks_live': 'FORBIDDEN',
    'pay.identity_admission_conflict': 'CONFLICT',
    'pay.identity_admission_denied': 'FORBIDDEN',
    'pay.identity_admission_unavailable': 'PRECONDITION_FAILED',
    'pay.invalid_amount': 'BAD_REQUEST',
    'pay.invalid_refund_id': 'BAD_REQUEST',
    'pay.invalid_transition': 'CONFLICT',
    'pay.nothing_captured': 'CONFLICT',
    'pay.payment_not_found': 'NOT_FOUND',
    'pay.payment_not_in_our_custody': 'CONFLICT',
    'pay.rail_failed': 'BAD_REQUEST',
    'pay.rail_outcome_unknown': 'PRECONDITION_FAILED',
    'pay.refund_disputed': 'CONFLICT',
    'pay.refund_exceeds_captured': 'CONFLICT',
    'pay.refund_id_conflict': 'CONFLICT',
    'pay.refund_id_required': 'BAD_REQUEST',
    'pay.refund_id_spent': 'CONFLICT',
    'pay.refund_in_flight': 'CONFLICT',
    'pay.settlement_desynced': 'CONFLICT',
    'pay.settlement_in_flight': 'CONFLICT',
    'pay.submerchant_permission_denied': 'FORBIDDEN',
  },
  input: z.object({
    paymentId: z.string().guid(),
    amount: refundAmountSchema,
    refundId: z
      .string()
      .min(1)
      .max(200)
      .refine((id) => id.trim().length > 0, 'refundId must not be blank'),
  }),
  checks: {
    refund_id_holds: { at: 'input.refundId', says: 'refundId must not be blank' },
    refund_amount_above_zero: { at: 'input.amount', says: REFUND_AMOUNT_ABOVE_ZERO },
    refund_amount_fits_ledger: { at: 'input.amount', says: REFUND_AMOUNT_FITS_LEDGER },
  },
  output: paymentView,
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '1', refundId: 'USDC' } },
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '0.000000000000000001', refundId: 'r-1' } },
    {
      verdict: 'accept',
      input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '99999999999999999999.999999999999999999', refundId: 'r-2' },
    },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'refund_id_holds', input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '1', refundId: ' ' } },
    {
      verdict: 'refuse',
      by: 'refund_amount_above_zero',
      input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '0.000', refundId: 'r-3' },
    },
    {
      verdict: 'refuse',
      by: 'refund_amount_fits_ledger',
      input: { paymentId: '11111111-1111-4111-8111-111111111111', amount: '100000000000000000000', refundId: 'r-4' },
    },
  ],
});

export const PAY_PAYMENT_VOID = defineProcedure({
  ...base,
  name: 'pay.payment.void',
  kind: 'mutation',
  path: 'payment.void',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {
    'pay.invalid_transition': 'CONFLICT',
    'pay.invalid_void_id': 'BAD_REQUEST',
    'pay.payment_not_found': 'NOT_FOUND',
    'pay.rail_failed': 'BAD_REQUEST',
    'pay.sandbox_looks_live': 'FORBIDDEN',
    'pay.submerchant_permission_denied': 'FORBIDDEN',
    'pay.void_id_conflict': 'CONFLICT',
    'pay.void_unsupported': 'PRECONDITION_FAILED',
  },
  input: z.object({
    paymentId: z.string().guid(),
    voidId: z
      .string()
      .min(1)
      .max(200)
      .refine((id) => id.trim().length > 0, 'voidId must not be blank'),
  }),
  checks: { void_id_holds: { at: 'input.voidId', says: 'voidId must not be blank' } },
  output: paymentView,
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111', voidId: 'order-42:cancel' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', input: { paymentId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', by: 'void_id_holds', input: { paymentId: '11111111-1111-4111-8111-111111111111', voidId: '  ' } },
  ],
});

export const PAY_PAYMENT_VIEWS_DELETE = defineProcedure({
  ...base,
  name: 'pay.payment.views.delete',
  kind: 'mutation',
  path: 'payment.views.delete',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: paymentViewDeleteInputSchema,
  output: paymentViewDeletedSchema,
  samples: [
    { verdict: 'accept', input: { viewId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_UNMASK = defineProcedure({
  ...base,
  name: 'pay.payment.unmask',
  kind: 'mutation',
  path: 'payment.unmask',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: paymentUnmaskInputSchema,
  output: paymentUnmaskedSchema,
  samples: [
    { verdict: 'accept', input: { paymentId: '11111111-1111-4111-8111-111111111111', field: 'customerEmail', reason: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_PAYMENT_VIEWS_CREATE = defineProcedure({
  ...base,
  name: 'pay.payment.views.create',
  kind: 'mutation',
  path: 'payment.views.create',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: paymentViewCreateInputSchema,
  checks: { view_columns_holds: { at: 'input.columns', says: 'a column is named twice' } },
  output: paymentViewSchema,
  samples: [
    { verdict: 'accept', input: { name: 'USDC', visibility: 'private', filters: {}, columns: ['payment'] } },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'view_columns_holds',
      input: { name: 'USDC', visibility: 'private', filters: {}, columns: ['payment', 'payment'] },
    },
  ],
});

export const PAY_PAYMENT_REFUNDS_LIST = defineProcedure({
  ...base,
  name: 'pay.payment.refunds.list',
  kind: 'query',
  path: 'payment.refunds.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: { 'pay.list_cursor_invalid': 'BAD_REQUEST', 'pay.refund_list_limit_unset': 'PRECONDITION_FAILED' },
  input: payRefundListInputSchema,
  output: payPageSchema(payRefundItemSchema),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

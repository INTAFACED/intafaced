import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const subscriptionView = z.object({
  id: z.string().guid(),
  mandateId: z.string().guid(),
  merchantId: z.string().guid(),
  customerId: z.string(),
  nextRunAt: z.string().datetime({ offset: true }),
  status: z.enum(['active', 'paused', 'cancelled', 'completed']),
  cancelledAt: z.string().datetime({ offset: true }).nullable(),
  path: z.string(),
  createdAt: z.string().datetime({ offset: true }),
  anchorAt: z.string().datetime({ offset: true }).nullable(),
  anchorOccurrence: z.number().int().nonnegative(),
  pausedAt: z.string().datetime({ offset: true }).nullable(),
  resumedAt: z.string().datetime({ offset: true }).nullable(),
  stalledAt: z.string().datetime({ offset: true }).nullable(),
  stallReason: z.enum(['operator_pause', 'runner_outage', 'arrears', 'fee_unpublished', 'window_exhausted', 'due_pass_fault']).nullable(),
  priceId: z.string().guid().nullable(),
});

export const CARD_MANDATE_CHARGE_SOCKET = 'socket.psp-partners' as const;

export const PRECHARGE_NOTIFY_SOCKET = 'socket.pay-precharge-notify' as const;

export const amountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string');

export const executionView = z.object({
  id: z.string().guid(),
  subscriptionId: z.string().guid(),
  occurrence: z.number().int().nonnegative(),
  amount: amountSchema,
  status: z.enum(['pending', 'invoiced', 'settled', 'rejected', 'skipped']),
  paymentId: z.string().guid().nullable(),
  rejectionCode: z.string().nullable(),
  attemptedAt: z.string().datetime({ offset: true }),
  settledAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  notifyStatus: z.enum(['attempted', 'skipped_unwired', 'failed']).nullable(),
  notifyCode: z.string().nullable(),
});

export const PAY_SUBSCRIPTION_LIST = defineProcedure({
  ...base,
  name: 'pay.subscription.list',
  kind: 'query',
  path: 'subscription.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    merchantId: z.string().guid(),
    status: z.enum(['active', 'paused', 'cancelled', 'completed']).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().min(1).max(300).optional(),
    search: z.string().trim().min(1).max(200).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  }),
  output: z.object({ items: z.array(subscriptionView), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { merchantId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_PRODUCT_READY = defineProcedure({
  ...base,
  name: 'pay.subscription.productReady',
  kind: 'query',
  path: 'subscription.productReady',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    mountain: z.literal('pay.subscriptions'),
    boardDoneBar: z.literal('Mandates product-complete; notify gaps honest'),
    paths: z.array(
      z.object({
        path: z.enum(['crypto_invoice', 'card']),
        charge: z.enum(['open_crypto_invoice', 'refuse']),
        opensMoney: z.boolean(),
        posture: z.string(),
      }),
    ),
    crypto: z.object({
      status: z.literal('product_complete'),
      charge: z.literal('open_crypto_invoice'),
      model: z.literal('invoice-and-watch'),
    }),
    card: z.object({
      status: z.literal('refuse_closed'),
      code: z.literal('pay.mandate_rail_absent'),
      socket: z.literal(CARD_MANDATE_CHARGE_SOCKET),
    }),
    dunning: z.object({
      maxAttemptsPerCycle: z.number().int().positive(),
      afterLimit: z.literal('stall_named'),
      stallReason: z.literal('arrears'),
    }),
    preChargeNotify: z.object({
      status: z.literal('unwired'),
      notifyStatus: z.literal('skipped_unwired'),
      code: z.literal('pay.subscription_notify_unwired'),
      socket: z.literal(PRECHARGE_NOTIFY_SOCKET),
      inventForbidden: z.literal(true),
      notified: z.literal(false),
      merchantReadable: z.string(),
    }),
    cancel: z.object({
      immediacy: z.literal('immediate'),
      retentionDelayForbidden: z.literal(true),
    }),
    reconsent: z.object({
      priceOrCeilingChange: z.literal('refuse'),
      code: z.literal('pay.subscription_reconsent_required'),
    }),
  }),
  samples: [{ verdict: 'accept' }],
});

export const PAY_SUBSCRIPTION_GET = defineProcedure({
  ...base,
  name: 'pay.subscription.get',
  kind: 'query',
  path: 'subscription.get',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({ subscriptionId: z.string().guid() }),
  output: subscriptionView,
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_LIST_EXECUTIONS = defineProcedure({
  ...base,
  name: 'pay.subscription.listExecutions',
  kind: 'query',
  path: 'subscription.listExecutions',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    subscriptionId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(executionView),
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_PAUSE = defineProcedure({
  ...base,
  name: 'pay.subscription.pause',
  kind: 'mutation',
  path: 'subscription.pause',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({ subscriptionId: z.string().guid() }),
  output: subscriptionView,
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_RESUME = defineProcedure({
  ...base,
  name: 'pay.subscription.resume',
  kind: 'mutation',
  path: 'subscription.resume',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({ subscriptionId: z.string().guid() }),
  output: z.object({ subscription: subscriptionView, projectedEnd: z.string().datetime({ offset: true }).nullable() }),
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_CANCEL = defineProcedure({
  ...base,
  name: 'pay.subscription.cancel',
  kind: 'mutation',
  path: 'subscription.cancel',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({ subscriptionId: z.string().guid() }),
  output: subscriptionView,
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_SUBSCRIPTION_CREATE = defineProcedure({
  ...base,
  name: 'pay.subscription.create',
  kind: 'mutation',
  path: 'subscription.create',
  access: { caller: 'scope', scope: 'pay:write', module: 'pay' },
  refusals: {},
  input: z.object({
    mandateId: z.string().guid(),
    path: z.enum(['crypto_invoice', 'card', 'card_mandate']).optional(),
    idempotencyKey: z.string().optional(),
    priceId: z.string().guid().optional(),
  }),
  output: subscriptionView,
  samples: [
    { verdict: 'accept', input: { mandateId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const cycleView = z.object({
  occurrence: z.number().int().nonnegative(),
  amount: amountSchema,
  status: z.enum(['pending', 'invoiced', 'settled', 'rejected', 'skipped']),
  idempotencyKey: z.string().nullable(),
  attemptCount: z.number().int().positive(),
  rejectionCode: z.string().nullable(),
  paymentId: z.string().guid().nullable(),
  exhausted: z.boolean(),
  settledAt: z.string().datetime({ offset: true }).nullable(),
  notifyStatus: z.enum(['attempted', 'skipped_unwired', 'failed']).nullable(),
  notifyCode: z.string().nullable(),
});

export const PAY_SUBSCRIPTION_CYCLES = defineProcedure({
  ...base,
  name: 'pay.subscription.cycles',
  kind: 'query',
  path: 'subscription.cycles',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: z.object({
    subscriptionId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({ subscriptionId: z.string().guid(), cycles: z.array(cycleView) }),
  samples: [
    { verdict: 'accept', input: { subscriptionId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

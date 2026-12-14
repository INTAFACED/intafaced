import { z } from 'zod';
import { P2P_DELIST_REASONS } from './p2p-delist.js';
import { P2P_CANCEL_REASONS, P2P_CANCELLED_BY } from './p2p-cancel.js';
import { defineProcedure, NO_INPUT, type ProcedureRecord, type Refusals, type RefusalStatus } from './procedure.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import { unsignedAmountSchema } from './wire-amount.js';

const base = { service: 'svc-p2p', module: 'p2p', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'p2p:read', module: 'p2p' } as const;
const WRITE = { caller: 'scope', scope: 'p2p:write', module: 'p2p' } as const;

const refuse = (codes: Readonly<Record<string, RefusalStatus>> = {}): Refusals => Object.freeze({ ...codes });

const PEER = '22222222-2222-4222-8222-222222222222';

const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are unsigned decimal strings with at most 18dp');

export const P2P_MODERATION = z.discriminatedUnion('status', [
  z.object({ status: z.literal('absent'), code: z.literal('p2p.moderation_unreachable') }),
  z.object({ status: z.literal('configured'), code: z.literal('p2p.moderation_unprobed') }),
]);

export const P2P_HEALTH = defineProcedure({
  ...base,
  name: 'p2p.health',
  kind: 'query',
  path: 'health',
  access: { caller: 'public' },
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({
    ok: z.boolean(),
    service: z.literal('svc-p2p'),
    moderationConfigured: z.boolean(),
    moderation: P2P_MODERATION,
    offerLimitsConfigured: z.boolean(),
    offerLimitsPosture: z.enum(['unset', 'unlimited', 'configured']),
    instrumentKmsConfigured: z.literal(false),
    instrumentKeyProvider: z.enum(['none', 'local-test']),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_FIAT_LIST = defineProcedure({
  ...base,
  name: 'p2p.fiat.list',
  kind: 'query',
  path: 'fiat.list',
  access: { caller: 'public' },
  refusals: refuse(),
  input: NO_INPUT,
  output: z.array(z.object({ code: z.string(), name: z.string(), symbol: z.string(), minorUnits: z.number().int() })),
  samples: [{ verdict: 'accept' }],
});

export const P2P_FEES_SCHEDULE = defineProcedure({
  ...base,
  name: 'p2p.fees.schedule',
  kind: 'query',
  path: 'fees.schedule',
  access: { caller: 'public' },
  refusals: refuse({ 'p2p.fee_bps_unset': 'PRECONDITION_FAILED', 'p2p.invalid_fee_bps': 'BAD_REQUEST' }),
  input: NO_INPUT,
  output: z.object({ feeBps: z.number().int().nonnegative(), chargedOn: z.literal('release'), basis: z.literal('released_amount') }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_ELIGIBILITY_CHECK_IDS = ['verification', 'contact', 'jurisdiction', 'deposit'] as const;
export const P2P_ELIGIBILITY_STATES = ['met', 'not_met', 'unknown'] as const;

export const P2P_ACCESS_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'p2p.access.eligibility',
  kind: 'query',
  path: 'access.eligibility',
  access: { caller: 'scope', scope: 'p2p:read' },
  refusals: refuse({
    'p2p.contact_required': 'FORBIDDEN',
    'p2p.contact_unverifiable': 'PRECONDITION_FAILED',
    'p2p.take_gate_unwired': 'PRECONDITION_FAILED',
  }),
  input: NO_INPUT,
  output: z.object({
    checks: z.array(
      z.object({
        id: z.enum(P2P_ELIGIBILITY_CHECK_IDS),
        state: z.enum(P2P_ELIGIBILITY_STATES),
        reason: z.string(),
        fix: z.string().nullable(),
      }),
    ),
    canTake: z.boolean(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_ACCESS_LIMITS = defineProcedure({
  ...base,
  name: 'p2p.access.limits',
  kind: 'query',
  path: 'access.limits',
  access: READ,
  refusals: refuse({ 'p2p.config_unset': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: z.object({
    cancels: z.object({
      used: z.number().int().nonnegative(),
      cap: z.number().int().positive(),
      windowHours: z.number().int().positive(),
      nextDropAt: z.string().datetime().nullable(),
      restrictedUntil: z.string().datetime().nullable(),
    }),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_LIMITS_VERIFICATION = defineProcedure({
  ...base,
  name: 'p2p.limits.verification',
  kind: 'query',
  path: 'limits.verification',
  access: READ,
  refusals: refuse({
    'p2p.verification_limits_unset': 'PRECONDITION_FAILED',
    'p2p.verification_limits_invalid': 'PRECONDITION_FAILED',
    'p2p.verification_level_unwired': 'PRECONDITION_FAILED',
  }),
  input: NO_INPUT,
  output: z.object({
    tier: z.enum(['none', 'basic', 'full', 'institutional']),
    currency: z.string().length(3),
    orderMin: amountString,
    orderMax: amountString,
    dailyMax: amountString,
    lifetimeMax: amountString,
    dailyUsed: amountString,
    lifetimeUsed: amountString,
    dailyRemaining: amountString,
    lifetimeRemaining: amountString,
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_LIMITS_SECURITY_CHANGE = defineProcedure({
  ...base,
  name: 'p2p.limits.securityChange',
  kind: 'query',
  path: 'limits.securityChange',
  access: READ,
  refusals: refuse({
    'p2p.security_change_lock_unset': 'PRECONDITION_FAILED',
    'p2p.invalid_security_change_lock': 'PRECONDITION_FAILED',
    'p2p.security_change_lock_unwired': 'PRECONDITION_FAILED',
  }),
  input: NO_INPUT,
  output: z.object({ seconds: z.number().int().positive() }),
  samples: [{ verdict: 'accept' }],
});

const contactsOutput = z.object({ following: z.array(z.string()), blocking: z.array(z.string()) });
const contactChange = z.object({ peerId: z.string().guid(), idempotencyKey: z.string().min(8).max(128) });
const contactRefusals = refuse({
  'p2p.contact_self': 'FORBIDDEN',
  'p2p.block_open_order': 'CONFLICT',
  'p2p.idempotency_conflict': 'CONFLICT',
  'p2p.idempotency_in_progress': 'CONFLICT',
});
const contactSamples = [
  { verdict: 'accept', input: { peerId: PEER, idempotencyKey: 'contact-change-1' } },
  { verdict: 'refuse', input: { peerId: 'not-an-id', idempotencyKey: 'contact-change-1' } },
  { verdict: 'refuse', input: { peerId: PEER, idempotencyKey: 'short' } },
  { verdict: 'refuse', input: {} },
] as const;

export const P2P_CONTACTS_LIST = defineProcedure({
  ...base,
  name: 'p2p.contacts.list',
  kind: 'query',
  path: 'contacts.list',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: contactsOutput,
  samples: [{ verdict: 'accept' }],
});

export const P2P_CONTACTS_FOLLOW = defineProcedure({
  ...base,
  name: 'p2p.contacts.follow',
  kind: 'mutation',
  path: 'contacts.follow',
  access: WRITE,
  refusals: contactRefusals,
  input: contactChange,
  output: contactsOutput,
  samples: contactSamples,
});

export const P2P_CONTACTS_UNFOLLOW = defineProcedure({
  ...base,
  name: 'p2p.contacts.unfollow',
  kind: 'mutation',
  path: 'contacts.unfollow',
  access: WRITE,
  refusals: contactRefusals,
  input: contactChange,
  output: contactsOutput,
  samples: contactSamples,
});

export const P2P_CONTACTS_BLOCK = defineProcedure({
  ...base,
  name: 'p2p.contacts.block',
  kind: 'mutation',
  path: 'contacts.block',
  access: WRITE,
  refusals: contactRefusals,
  input: contactChange,
  output: contactsOutput,
  samples: contactSamples,
});

export const P2P_CONTACTS_UNBLOCK = defineProcedure({
  ...base,
  name: 'p2p.contacts.unblock',
  kind: 'mutation',
  path: 'contacts.unblock',
  access: WRITE,
  refusals: contactRefusals,
  input: contactChange,
  output: contactsOutput,
  samples: contactSamples,
});

const TRADE = '44444444-4444-4444-8444-444444444444';
const tradeId = z.object({ tradeId: z.string().guid() });
const TRADE_NOT_FOUND = { 'p2p.trade_not_found': 'NOT_FOUND' } as const;

const chatMessage = z.object({
  id: z.string().guid(),
  tradeId: z.string().guid(),
  senderId: z.string(),
  clientId: z.string(),
  text: z.string(),
  createdAt: z.string(),
});

export const P2P_CHAT_MESSAGES_LIST = defineProcedure({
  ...base,
  name: 'p2p.chat.messages.list',
  kind: 'query',
  path: 'chat.messages.list',
  access: READ,
  refusals: refuse({ ...TRADE_NOT_FOUND, 'p2p.chat_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z.object({
    tradeId: z.string().guid(),
    cursor: z.string().guid().nullable().optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({ messages: z.array(chatMessage), nextCursor: z.string().nullable(), unread: z.number().int().nonnegative() }),
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, limit: 100 } },
    { verdict: 'refuse', input: { tradeId: TRADE, limit: 0 } },
    { verdict: 'refuse', input: { tradeId: 'not-an-id' } },
  ],
});

const plain = [z.string(), z.number(), z.boolean(), z.null()] as const;
const attachmentShape = z.union([z.object({}), z.array(z.union([z.object({}), ...plain])), ...plain]);

export const P2P_CHAT_MESSAGES_SEND = defineProcedure({
  ...base,
  name: 'p2p.chat.messages.send',
  kind: 'mutation',
  path: 'chat.messages.send',
  access: READ,
  refusals: refuse({
    ...TRADE_NOT_FOUND,
    'p2p.chat_attachment_unwired': 'PRECONDITION_FAILED',
    'p2p.blocked': 'FORBIDDEN',
    'p2p.chat_text_required': 'BAD_REQUEST',
    'p2p.idempotency_conflict': 'CONFLICT',
    'p2p.idempotency_in_progress': 'CONFLICT',
  }),
  input: z.object({
    tradeId: z.string().guid(),
    text: z.string().min(1).max(2000),
    clientId: z.string().min(1).max(128),
    attachment: attachmentShape.optional(),
  }),
  output: chatMessage.extend({
    created: z.boolean(),
    notify: z.object({
      delivered: z.boolean(),
      code: z.enum(['p2p.chat_notify_delivered', 'p2p.chat_notify_unwired', 'p2p.chat_notify_failed']),
    }),
  }),
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, text: 'hello', clientId: 'client-1' } },
    { verdict: 'refuse', input: { tradeId: TRADE, text: '', clientId: 'client-1' } },
    { verdict: 'refuse', input: { tradeId: TRADE, text: 'hello' } },
  ],
});

export const P2P_CHAT_UNREAD = defineProcedure({
  ...base,
  name: 'p2p.chat.unread',
  kind: 'query',
  path: 'chat.unread',
  access: READ,
  refusals: refuse(TRADE_NOT_FOUND),
  input: tradeId,
  output: z.object({ tradeId: z.string().guid(), unread: z.number().int().nonnegative() }),
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE } },
    { verdict: 'refuse', input: { tradeId: 'not-an-id' } },
  ],
});

export const P2P_REVIEW = z.object({
  id: z.string().guid(),
  tradeId: z.string().guid().nullable(),
  authorId: z.string().nullable(),
  subjectId: z.string(),
  rating: z.enum(['good', 'bad']),
  comment: z.string(),
  explanation: z.string().nullable(),
  reply: z.string().nullable(),
  repliedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  hidden: z.boolean(),
  hiddenReason: z.string().nullable(),
});
const reviewText = z.string().max(2000);

export const P2P_REVIEWS_LEAVE = defineProcedure({
  ...base,
  name: 'p2p.reviews.leave',
  kind: 'mutation',
  path: 'reviews.leave',
  access: WRITE,
  refusals: refuse({
    ...TRADE_NOT_FOUND,
    'p2p.review_not_eligible': 'BAD_REQUEST',
    'p2p.explanation_required': 'BAD_REQUEST',
    'p2p.idempotency_in_progress': 'CONFLICT',
  }),
  input: z.object({
    tradeId: z.string().guid(),
    rating: z.enum(['good', 'bad']),
    comment: reviewText.optional(),
    explanation: reviewText.optional(),
  }),
  output: P2P_REVIEW,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, rating: 'good', comment: 'Paid on time' } },
    { verdict: 'refuse', input: { tradeId: TRADE, rating: 'fine' } },
    { verdict: 'refuse', input: { tradeId: TRADE } },
  ],
});

export const P2P_REVIEWS_EDIT = defineProcedure({
  ...base,
  name: 'p2p.reviews.edit',
  kind: 'mutation',
  path: 'reviews.edit',
  access: WRITE,
  refusals: refuse({
    'p2p.config_unset': 'PRECONDITION_FAILED',
    'p2p.review_not_eligible': 'BAD_REQUEST',
    'p2p.explanation_required': 'BAD_REQUEST',
  }),
  input: z.object({
    tradeId: z.string().guid(),
    rating: z.enum(['good', 'bad']).optional(),
    comment: reviewText.optional(),
    explanation: reviewText.optional(),
  }),
  output: P2P_REVIEW,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, comment: 'Paid on time' } },
    { verdict: 'refuse', input: { tradeId: TRADE, rating: 'fine' } },
  ],
});

export const P2P_REVIEWS_REPLY = defineProcedure({
  ...base,
  name: 'p2p.reviews.reply',
  kind: 'mutation',
  path: 'reviews.reply',
  access: WRITE,
  refusals: refuse({ 'p2p.reason_required': 'BAD_REQUEST', 'p2p.review_not_eligible': 'BAD_REQUEST', 'p2p.review_exists': 'CONFLICT' }),
  input: z.object({ tradeId: z.string().guid(), text: reviewText }),
  output: P2P_REVIEW,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, text: 'Thank you' } },
    { verdict: 'refuse', input: { tradeId: TRADE } },
  ],
});

export const P2P_REVIEWS_LIST = defineProcedure({
  ...base,
  name: 'p2p.reviews.list',
  kind: 'query',
  path: 'reviews.list',
  access: READ,
  refusals: refuse({
    'p2p.blocked': 'FORBIDDEN',
    'p2p.review_list_limit_unset': 'PRECONDITION_FAILED',
    'p2p.cursor_invalid': 'BAD_REQUEST',
  }),
  input: z.object({
    userId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().max(200).nullable().optional(),
  }),
  output: z.object({ reviews: z.array(P2P_REVIEW), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: { userId: PEER, limit: 20 } },
    { verdict: 'refuse', input: { userId: PEER, limit: 500 } },
    { verdict: 'refuse', input: { userId: 'not-an-id', limit: 20 } },
  ],
});

export const P2P_REVIEWS_FOR_TRADE = defineProcedure({
  ...base,
  name: 'p2p.reviews.forTrade',
  kind: 'query',
  path: 'reviews.forTrade',
  access: READ,
  refusals: refuse(TRADE_NOT_FOUND),
  input: tradeId,
  output: z.object({ mine: P2P_REVIEW.nullable(), theirs: P2P_REVIEW.nullable() }),
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE } },
    { verdict: 'refuse', input: { tradeId: 'not-an-id' } },
  ],
});

export const P2P_REVIEWS_MODERATE = defineProcedure({
  ...base,
  name: 'p2p.reviews.moderate',
  kind: 'mutation',
  path: 'reviews.moderate',
  access: READ,
  refusals: refuse({
    'p2p.not_a_moderator': 'FORBIDDEN',
    'p2p.moderation_unreachable': 'PRECONDITION_FAILED',
    'p2p.ruling_not_attributed': 'BAD_REQUEST',
    'p2p.reason_required': 'BAD_REQUEST',
    'p2p.review_not_eligible': 'BAD_REQUEST',
  }),
  input: z.object({ reviewId: z.string().guid(), reason: z.string().min(1).max(2000) }),
  output: P2P_REVIEW,
  samples: [
    { verdict: 'accept', input: { reviewId: TRADE, reason: 'Abusive words' } },
    { verdict: 'refuse', input: { reviewId: TRADE, reason: '' } },
  ],
});

export const P2P_COMPLETION_APPEAL = z.object({
  id: z.string().guid(),
  userId: z.string(),
  tradeId: z.string().guid(),
  reason: z.string(),
  status: z.enum(['submitted', 'accepted', 'rejected']),
  submittedAt: z.string(),
  reviewDueAt: z.string(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionReason: z.string().nullable(),
});

export const P2P_REPUTATION_MY_APPEAL = defineProcedure({
  ...base,
  name: 'p2p.reputation.myAppeal',
  kind: 'query',
  path: 'reputation.myAppeal',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: P2P_COMPLETION_APPEAL.nullable(),
  samples: [{ verdict: 'accept' }],
});

export const P2P_REPUTATION_APPEAL = defineProcedure({
  ...base,
  name: 'p2p.reputation.appeal',
  kind: 'mutation',
  path: 'reputation.appeal',
  access: WRITE,
  refusals: refuse({
    ...TRADE_NOT_FOUND,
    'p2p.config_unset': 'PRECONDITION_FAILED',
    'p2p.reason_required': 'BAD_REQUEST',
    'p2p.appeal_used': 'CONFLICT',
    'p2p.appeal_not_eligible': 'BAD_REQUEST',
  }),
  input: z.object({ tradeId: z.string().guid(), reason: z.string().max(2000) }),
  output: P2P_COMPLETION_APPEAL,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, reason: 'The buyer never answered' } },
    { verdict: 'refuse', input: { tradeId: TRADE } },
  ],
});

export const P2P_REPUTATION_DECIDE_APPEAL = defineProcedure({
  ...base,
  name: 'p2p.reputation.decideAppeal',
  kind: 'mutation',
  path: 'reputation.decideAppeal',
  access: { caller: 'scope', scope: 'admin:compliance', module: 'p2p' },
  refusals: refuse({
    'p2p.reason_required': 'BAD_REQUEST',
    'p2p.appeal_not_found': 'NOT_FOUND',
    'p2p.appeal_self_decision': 'FORBIDDEN',
    'p2p.appeal_decided': 'CONFLICT',
  }),
  input: z.object({ appealId: z.string().guid(), decision: z.enum(['accepted', 'rejected']), reason: z.string().max(2000) }),
  output: P2P_COMPLETION_APPEAL,
  samples: [
    { verdict: 'accept', input: { appealId: TRADE, decision: 'accepted', reason: 'The order was the buyer’s fault' } },
    { verdict: 'refuse', input: { appealId: TRADE, decision: 'maybe', reason: 'x' } },
  ],
});

const int4 = z.number().int().nonnegative().max(2147483647);
const reputationCounts = z.object({
  tradesTotal: int4,
  completed: int4,
  cancelled: int4,
  disputed: int4,
  disputesLost: int4,
  avgReleaseSecs: int4,
  completionRate: z.number().min(0).max(1),
});
const percent = z
  .string()
  .regex(/^\d{1,3}\.\d{2}$/)
  .nullable();

export const P2P_REPUTATION_GET = defineProcedure({
  ...base,
  name: 'p2p.reputation.get',
  kind: 'query',
  path: 'reputation.get',
  access: READ,
  refusals: refuse({
    'p2p.blocked': 'FORBIDDEN',
    'p2p.user_not_found': 'NOT_FOUND',
    'p2p.public_profile_unavailable': 'PRECONDITION_FAILED',
  }),
  input: z.object({ userId: z.string().guid() }),
  output: z.object({
    tradesTotal: z.number().int(),
    completed: z.number().int(),
    cancelled: z.number().int(),
    disputed: z.number().int(),
    disputesLost: z.number().int(),
    completionRate: z.number(),
    avgReleaseSecs: z.number().int(),
    badges: z.array(z.string()),
    handle: z.string().nullable(),
    memberSince: z.string().nullable(),
    profile: z.object({
      status: z.enum(['unwired', 'found', 'absent']),
      code: z.enum(['p2p.public_profile_unwired', 'p2p.public_profile_found', 'p2p.public_profile_absent']),
    }),
    trades30d: z.number().int().nonnegative(),
    completionRate30d: percent,
    completionRateTotal: percent,
    completionDefinition: z.object({ numerator: z.string(), denominator: z.string(), window30d: z.string(), noHistory: z.string() }),
    avgPaySecs: z.number().int().nonnegative().nullable(),
    rating: z.object({ good: z.number().int().nonnegative(), bad: z.number().int().nonnegative() }).nullable(),
    verification: z.object({ level: z.string().min(1) }).nullable(),
    merchant: z.boolean().nullable(),
  }),
  accept: {
    counts: {
      says: 'every count is a non-negative 32-bit integer and the completion rate is a fraction from 0 to 1',
      holds: (reply) => reputationCounts.safeParse(reply).success,
    },
    consistent: {
      says: 'completed plus cancelled is at most the trades total, and disputes lost are at most the disputes',
      holds: (reply) => {
        const r = reputationCounts.safeParse(reply);
        return r.success && r.data.completed + r.data.cancelled <= r.data.tradesTotal && r.data.disputesLost <= r.data.disputed;
      },
    },
  },
  samples: [
    { verdict: 'accept', input: { userId: PEER } },
    { verdict: 'refuse', input: { userId: 'not-an-id' } },
  ],
});

export const PRESENCE_MODES = ['online', 'offline', 'scheduled'] as const;
export const MAX_PRESENCE_WINDOWS = 28;
export const TODO_KINDS = ['payment_required', 'release_required', 'counterparty_action', 'dispute_open'] as const;
export const POSTING_CHECK_IDS = ['kyc_tier', 'completed_orders', 'completion_rate', 'online_ads', 'jurisdiction'] as const;
export const POSTING_CHECK_STATES = ['met', 'not_met', 'unknown'] as const;
export const POSTING_POLICIES = ['thresholds', 'none', 'unset', 'invalid'] as const;
const MERCHANT_STATUSES = ['applied', 'approved', 'rejected', 'suspended', 'withdrawn'] as const;

const ADMIN = { caller: 'scope', scope: 'admin:compliance', module: 'p2p' } as const;
const APPROVAL_REFUSALS = {
  'action_approval.identity_unwired': 'PRECONDITION_FAILED',
  'action_approval.missing': 'PRECONDITION_FAILED',
  'action_approval.consume_failed': 'PRECONDITION_FAILED',
} as const;
const TRANSITION_REFUSALS = {
  'p2p.merchant_reason_required': 'BAD_REQUEST',
  'p2p.merchant_not_found': 'NOT_FOUND',
  'p2p.merchant_transition_invalid': 'CONFLICT',
  'p2p.merchant_ineligible': 'BAD_REQUEST',
} as const;

const presenceTimes = z.object({
  nextChangeAt: z.iso.datetime({ offset: true }).nullable(),
  updatedAt: z.iso.datetime({ offset: true }).nullable(),
});
const todoLinks = z.object({
  items: z.array(
    z.object({
      deadlineAt: z.iso.datetime({ offset: true }).nullable(),
      link: z.string().regex(/^\/uc\/order\?tradeId=[0-9a-f-]{36}$/),
    }),
  ),
});
const presence = z.object({
  mode: z.enum(PRESENCE_MODES),
  timezone: z.string(),
  windows: z.array(z.object({ day: z.number().int(), start: z.string(), end: z.string() })),
  onBoard: z.boolean(),
  nextChangeAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
});

export const P2P_MERCHANT = z.object({
  userId: z.string(),
  status: z.enum(MERCHANT_STATUSES),
  appliedCompletionRate: z.number(),
  appliedTradesTotal: z.number().int(),
  appliedAt: z.string(),
  decidedAt: z.string().nullable(),
});

export const P2P_MERCHANTS_PRESENCE = defineProcedure({
  ...base,
  name: 'p2p.merchants.presence',
  kind: 'query',
  path: 'merchants.presence',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: presence,
  accept: {
    times: {
      says: 'nextChangeAt and updatedAt are ISO 8601 date-times, or null',
      holds: (reply) => presenceTimes.safeParse(reply).success,
    },
  },
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_SET_PRESENCE = defineProcedure({
  ...base,
  name: 'p2p.merchants.setPresence',
  kind: 'mutation',
  path: 'merchants.setPresence',
  access: WRITE,
  refusals: refuse({ 'p2p.schedule_invalid': 'BAD_REQUEST' }),
  input: z.object({
    mode: z.enum(PRESENCE_MODES),
    timezone: z.string().min(1).max(64).optional(),
    windows: z
      .array(z.object({ day: z.number().int().min(1).max(7), start: z.string().max(5), end: z.string().max(5) }))
      .max(MAX_PRESENCE_WINDOWS)
      .optional(),
  }),
  output: presence,
  accept: {
    times: {
      says: 'nextChangeAt and updatedAt are ISO 8601 date-times, or null',
      holds: (reply) => presenceTimes.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { mode: 'scheduled', timezone: 'Europe/Berlin', windows: [{ day: 1, start: '09:00', end: '17:00' }] } },
    { verdict: 'refuse', input: { mode: 'away' } },
    { verdict: 'refuse', input: { mode: 'scheduled', windows: [{ day: 8, start: '09:00', end: '17:00' }] } },
  ],
});

export const P2P_MERCHANTS_TODOS = defineProcedure({
  ...base,
  name: 'p2p.merchants.todos',
  kind: 'query',
  path: 'merchants.todos',
  access: READ,
  refusals: refuse(),
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.object({
    items: z.array(
      z.object({
        kind: z.enum(TODO_KINDS),
        tradeId: z.string(),
        role: z.enum(['buyer', 'seller']),
        status: z.string(),
        asset: z.string(),
        amount: amountString,
        fiatCurrency: z.string(),
        fiatAmount: amountString,
        deadlineAt: z.string().nullable(),
        link: z.string(),
      }),
    ),
  }),
  accept: {
    orders: {
      says: 'each deadline is an ISO 8601 date-time or null, and each link is the order page of one trade',
      holds: (reply) => todoLinks.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const P2P_MERCHANTS_STATS = defineProcedure({
  ...base,
  name: 'p2p.merchants.stats',
  kind: 'query',
  path: 'merchants.stats',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({
    ordersTotal: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    disputed: z.number().int().nonnegative(),
    completionRate: z.number().min(0).max(1).nullable(),
    cancelRate: z.number().min(0).max(1).nullable(),
    avgReleaseSecs: z.number().int().nonnegative().nullable(),
    avgPaySecs: z.number().int().nonnegative().nullable(),
    volume: z.array(z.object({ asset: z.string(), fiatCurrency: z.string(), amount: amountString, fiatAmount: amountString })),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_API_ACCESS = defineProcedure({
  ...base,
  name: 'p2p.merchants.apiAccess',
  kind: 'query',
  path: 'merchants.apiAccess',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({
    eligible: z.boolean(),
    credential: z.enum(['session', 'api_key']),
    merchantStatus: z.enum(MERCHANT_STATUSES).nullable(),
    keyPlane: z.literal('identity'),
    rateLimitPlane: z.literal('edge'),
    disputeResolution: z.literal('interactive_human_only'),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_ADVERTISER_TERMS = defineProcedure({
  ...base,
  name: 'p2p.merchants.advertiserTerms',
  kind: 'query',
  path: 'merchants.advertiserTerms',
  access: READ,
  refusals: refuse({ 'p2p.config_unset': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: z.object({ version: z.string(), acceptedAt: z.string().nullable() }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_ACCEPT_ADVERTISER_TERMS = defineProcedure({
  ...base,
  name: 'p2p.merchants.acceptAdvertiserTerms',
  kind: 'mutation',
  path: 'merchants.acceptAdvertiserTerms',
  access: { ...WRITE, person: true },
  refusals: refuse({ 'p2p.config_unset': 'PRECONDITION_FAILED', 'p2p.terms_version_stale': 'CONFLICT' }),
  input: z.object({ version: z.string().min(1).max(64) }),
  output: z.object({ version: z.string(), acceptedAt: z.string() }),
  samples: [
    { verdict: 'accept', input: { version: 'TEST-2026-11' } },
    { verdict: 'refuse', input: { version: '' } },
  ],
});

export const P2P_MERCHANTS_POSTING_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'p2p.merchants.postingEligibility',
  kind: 'query',
  path: 'merchants.postingEligibility',
  access: READ,
  refusals: refuse(),
  input: z.object({ fiatCurrency: z.string().length(3) }),
  output: z.object({
    fiatCurrency: z.string(),
    policy: z.enum(POSTING_POLICIES),
    checks: z.array(
      z.object({
        id: z.enum(POSTING_CHECK_IDS),
        state: z.enum(POSTING_CHECK_STATES),
        current: z.string().nullable(),
        required: z.string().nullable(),
        reason: z.string(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { fiatCurrency: 'EUR' } },
    { verdict: 'refuse', input: { fiatCurrency: 'EURO' } },
  ],
});

export const P2P_MERCHANTS_ME = defineProcedure({
  ...base,
  name: 'p2p.merchants.me',
  kind: 'query',
  path: 'merchants.me',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: P2P_MERCHANT.nullable(),
  samples: [{ verdict: 'accept' }],
});

const limitMode = z.enum(['unset', 'unlimited', 'capped']);

export const P2P_MERCHANTS_OFFER_LIMITS = defineProcedure({
  ...base,
  name: 'p2p.merchants.offerLimits',
  kind: 'query',
  path: 'merchants.offerLimits',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({
    standardMax: z.string().nullable(),
    merchantMax: z.string().nullable(),
    configured: z.boolean(),
    posture: z.enum(['unset', 'unlimited', 'configured']),
    standardMode: limitMode,
    merchantMode: limitMode,
    summary: z.string(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_MY_OFFER_CEILING = defineProcedure({
  ...base,
  name: 'p2p.merchants.myOfferCeiling',
  kind: 'query',
  path: 'merchants.myOfferCeiling',
  access: READ,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.object({
    maxAmount: z.string().nullable(),
    band: z.enum(['standard', 'merchant']),
    limitMode,
    merchantStatus: z.enum(MERCHANT_STATUSES).nullable(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_SUBMIT_APPLICATION = defineProcedure({
  ...base,
  name: 'p2p.merchants.submitApplication',
  kind: 'mutation',
  path: 'merchants.submitApplication',
  access: WRITE,
  refusals: refuse({ 'p2p.merchant_ineligible': 'BAD_REQUEST', 'p2p.merchant_exists': 'CONFLICT' }),
  input: NO_INPUT,
  output: P2P_MERCHANT,
  samples: [{ verdict: 'accept' }],
});

export const P2P_MERCHANTS_WITHDRAW = defineProcedure({
  ...base,
  name: 'p2p.merchants.withdraw',
  kind: 'mutation',
  path: 'merchants.withdraw',
  access: WRITE,
  refusals: refuse(TRANSITION_REFUSALS),
  input: z.object({ reason: z.string().min(1) }),
  output: P2P_MERCHANT,
  samples: [
    { verdict: 'accept', input: { reason: 'Trading less' } },
    { verdict: 'refuse', input: { reason: '' } },
  ],
});

export const P2P_MERCHANTS_DECIDE = defineProcedure({
  ...base,
  name: 'p2p.merchants.decide',
  kind: 'mutation',
  path: 'merchants.decide',
  access: ADMIN,
  refusals: refuse({ ...TRANSITION_REFUSALS, ...APPROVAL_REFUSALS }),
  input: z.object({
    userId: z.string().guid(),
    to: z.enum(['approved', 'rejected', 'suspended']),
    reason: z.string().min(1),
    confirmOperatorId: z.string().max(128).nullish(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
  }),
  output: P2P_MERCHANT.extend({ confirmOperatorId: z.string() }),
  samples: [
    { verdict: 'accept', input: { userId: PEER, to: 'suspended', reason: 'Lost a dispute', approvalId: 'appr-1', operationId: 'op-1' } },
    { verdict: 'refuse', input: { userId: PEER, to: 'withdrawn', reason: 'x' } },
  ],
});

export const P2P_MERCHANTS_HISTORY = defineProcedure({
  ...base,
  name: 'p2p.merchants.history',
  kind: 'query',
  path: 'merchants.history',
  access: ADMIN,
  refusals: refuse({ 'p2p.merchant_history_limit_unset': 'PRECONDITION_FAILED' }),
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200).optional() }),
  output: z.array(
    z.object({
      seq: z.string(),
      fromStatus: z.string(),
      toStatus: z.string(),
      reason: z.string(),
      actorId: z.string(),
      actorScope: z.string(),
      createdAt: z.string(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { userId: PEER, limit: 50 } },
    { verdict: 'refuse', input: { userId: 'not-an-id', limit: 50 } },
  ],
});

const STEP_UP = {
  'auth.step_up_required': 'FORBIDDEN',
  'auth.step_up_expired': 'FORBIDDEN',
  'auth.step_up_failed': 'FORBIDDEN',
  'p2p.step_up_unverifiable': 'PRECONDITION_FAILED',
} as const;
const TRADE_MOVE = { ...TRADE_NOT_FOUND, 'p2p.invalid_transition': 'CONFLICT', 'p2p.trade_terminal': 'CONFLICT' } as const;
const ESCROW_HELD = {
  'p2p.escrow_contract_held': 'CONFLICT',
  'p2p.trade_moved': 'CONFLICT',
  'p2p.escrow_missing': 'CONFLICT',
  'p2p.escrow_terms_unproven': 'PRECONDITION_FAILED',
} as const;
const QUOTE_CHECKS = {
  'p2p.trading_disabled': 'FORBIDDEN',
  'p2p.offer_not_found': 'NOT_FOUND',
  'p2p.offer_private': 'NOT_FOUND',
  'p2p.share_link_expired': 'CONFLICT',
  'p2p.share_link_revoked': 'CONFLICT',
  'p2p.maker_offline': 'CONFLICT',
  'p2p.offer_not_active': 'BAD_REQUEST',
  'p2p.self_trade': 'FORBIDDEN',
  'p2p.blocked': 'FORBIDDEN',
  'p2p.requirement_not_met': 'FORBIDDEN',
  'p2p.invalid_security_change_lock': 'PRECONDITION_FAILED',
  'p2p.security_change_lock_unwired': 'PRECONDITION_FAILED',
  'p2p.take_refused': 'BAD_REQUEST',
  'p2p.method_delisted': 'BAD_REQUEST',
  'p2p.invalid_amount': 'BAD_REQUEST',
  'p2p.amount_below_min': 'BAD_REQUEST',
  'p2p.amount_above_max': 'BAD_REQUEST',
  'p2p.insufficient_offer_liquidity': 'BAD_REQUEST',
  'p2p.unsupported_fiat': 'BAD_REQUEST',
  'p2p.reference_price_unavailable': 'BAD_REQUEST',
  'p2p.fee_bps_unset': 'PRECONDITION_FAILED',
  'p2p.release_unpostable': 'BAD_REQUEST',
  'p2p.active_order_cap': 'CONFLICT',
  'p2p.config_unset': 'PRECONDITION_FAILED',
  'p2p.buying_restricted': 'CONFLICT',
  'p2p.pair_limit_exceeded': 'BAD_REQUEST',
  'p2p.verification_limits_invalid': 'PRECONDITION_FAILED',
  'p2p.verification_level_unwired': 'PRECONDITION_FAILED',
  'p2p.verification_limit_currency': 'BAD_REQUEST',
  'p2p.verification_order_min': 'BAD_REQUEST',
  'p2p.verification_order_max': 'BAD_REQUEST',
  'p2p.verification_daily_limit': 'BAD_REQUEST',
  'p2p.verification_lifetime_limit': 'BAD_REQUEST',
} as const;
const REFUSALS_STEP_UP_WINDOW = { 'auth.step_up_required': 'FORBIDDEN' } as const;
const REFUSALS_TAKE = {
  ...QUOTE_CHECKS,
  ...STEP_UP,
  'p2p.contact_required': 'FORBIDDEN',
  'p2p.contact_unverifiable': 'PRECONDITION_FAILED',
  'p2p.take_gate_unwired': 'PRECONDITION_FAILED',
  'p2p.contract_escrow_unavailable': 'PRECONDITION_FAILED',
  'p2p.ledger_escrow_off': 'PRECONDITION_FAILED',
  'p2p.counterparty_unverifiable': 'PRECONDITION_FAILED',
  'p2p.counterparty_unavailable': 'CONFLICT',
  'p2p.quote_not_found': 'NOT_FOUND',
  'p2p.quote_mismatch': 'BAD_REQUEST',
  'p2p.quote_expired': 'CONFLICT',
  'p2p.quote_changed': 'CONFLICT',
  'p2p.trade_exists': 'CONFLICT',
  'p2p.non_instant_not_accepted': 'BAD_REQUEST',
  'p2p.floating_not_allowed_for_method': 'BAD_REQUEST',
  'p2p.escrow_lock_uncertain': 'PRECONDITION_FAILED',
  'p2p.escrow_terms_unproven': 'PRECONDITION_FAILED',
  'p2p.trade_moved': 'CONFLICT',
  'p2p.insufficient_balance': 'CONFLICT',
  'p2p.offer_unfunded': 'CONFLICT',
} as const;
const REFUSALS_CONTRACT_ESCROW = {} as const;
const REFUSALS_ATTACH_CONTRACT_DEAL = {
  ...TRADE_MOVE,
  'p2p.contract_escrow_unavailable': 'PRECONDITION_FAILED',
  'p2p.escrow_deal_mismatch': 'CONFLICT',
  'p2p.escrow_kind_immutable': 'CONFLICT',
  'p2p.not_the_seller': 'FORBIDDEN',
  'p2p.trade_moved': 'CONFLICT',
} as const;
const REFUSALS_SYNC_CONTRACT_DEAL = {
  ...TRADE_MOVE,
  'p2p.escrow_deal_mismatch': 'CONFLICT',
  'p2p.contract_escrow_unavailable': 'PRECONDITION_FAILED',
  'p2p.trade_moved': 'CONFLICT',
  'p2p.escrow_terms_unproven': 'PRECONDITION_FAILED',
} as const;
const REFUSALS_MARK_FIAT_SENT = { ...TRADE_MOVE, 'p2p.not_the_buyer': 'FORBIDDEN' } as const;
const REFUSALS_CONFIRM_RECEIVED = {
  ...TRADE_MOVE,
  ...STEP_UP,
  ...ESCROW_HELD,
  'p2p.not_the_seller': 'FORBIDDEN',
  'p2p.dispute_already_open': 'CONFLICT',
  'p2p.release_unpostable': 'BAD_REQUEST',
} as const;
const REFUSALS_REMIND = {
  ...TRADE_MOVE,
  'p2p.not_the_buyer': 'FORBIDDEN',
  'p2p.config_unset': 'PRECONDITION_FAILED',
  'p2p.remind_rate_limited': 'CONFLICT',
  'p2p.remind_too_early': 'CONFLICT',
} as const;
const REFUSALS_REPORT_SENSITIVE_REMARK = {
  ...TRADE_MOVE,
  'p2p.remark_invalid': 'BAD_REQUEST',
  'p2p.remark_not_payee': 'FORBIDDEN',
  'p2p.remark_case_exists': 'CONFLICT',
} as const;
const REFUSALS_REMARK_CASE = TRADE_NOT_FOUND;
const REFUSALS_REPORT_MISMATCH = {
  ...TRADE_MOVE,
  'p2p.not_the_seller': 'FORBIDDEN',
  'p2p.mismatch_report_exists': 'CONFLICT',
  'p2p.invalid_amount': 'BAD_REQUEST',
  'p2p.unsupported_fiat': 'BAD_REQUEST',
} as const;
const REFUSALS_VALIDATE_PAYMENT = {
  ...TRADE_MOVE,
  ...STEP_UP,
  ...ESCROW_HELD,
  'p2p.not_the_seller': 'FORBIDDEN',
  'rail.bank': 'PRECONDITION_FAILED',
  'p2p.method_not_rail_validated': 'PRECONDITION_FAILED',
  'p2p.dispute_already_open': 'CONFLICT',
  'p2p.rail_mismatch': 'CONFLICT',
  'p2p.release_unpostable': 'BAD_REQUEST',
} as const;
const REFUSALS_CANCEL = {
  ...TRADE_MOVE,
  ...ESCROW_HELD,
  'p2p.not_the_seller': 'FORBIDDEN',
  'p2p.cancel_after_paid': 'CONFLICT',
  'p2p.dispute_already_open': 'CONFLICT',
  'p2p.cancel_reason_invalid': 'BAD_REQUEST',
  'p2p.escrow_lock_uncertain': 'PRECONDITION_FAILED',
} as const;
const REFUSALS_REQUEST_CANCEL = {
  ...TRADE_MOVE,
  'p2p.not_the_seller': 'FORBIDDEN',
  'p2p.owner_decision_pending': 'PRECONDITION_FAILED',
} as const;
const REFUSALS_GET = TRADE_NOT_FOUND;
const REFUSALS_LIST = { 'p2p.trade_list_limit_unset': 'PRECONDITION_FAILED' } as const;
const REFUSALS_PAGE = {
  'p2p.trade_list_limit_unset': 'PRECONDITION_FAILED',
  'p2p.cursor_invalid': 'BAD_REQUEST',
  'p2p.filter_invalid': 'BAD_REQUEST',
} as const;
const REFUSALS_QUOTE = { ...QUOTE_CHECKS, 'p2p.escrow_deadline_unset': 'PRECONDITION_FAILED' } as const;
const REFUSALS_LOCK_QUOTE = { ...REFUSALS_QUOTE, 'p2p.quote_not_found': 'NOT_FOUND', 'p2p.idempotency_conflict': 'CONFLICT' } as const;
const REFUSALS_EXPORT = {
  'p2p.config_unset': 'PRECONDITION_FAILED',
  'p2p.export_format_unbuilt': 'PRECONDITION_FAILED',
  'p2p.export_range_invalid': 'BAD_REQUEST',
  'p2p.export_range_too_large': 'BAD_REQUEST',
  'p2p.export_too_many_rows': 'BAD_REQUEST',
  'p2p.export_quota_reached': 'TOO_MANY_REQUESTS',
} as const;
const REFUSALS_RECEIPT = {
  ...TRADE_NOT_FOUND,
  'p2p.config_unset': 'PRECONDITION_FAILED',
  'p2p.receipt_not_available': 'BAD_REQUEST',
  'p2p.receipt_quota_reached': 'TOO_MANY_REQUESTS',
} as const;
const REFUSALS_PAYMENT_INSTRUMENT = {
  'p2p.instrument_not_found': 'NOT_FOUND',
  'p2p.escrow_terms_unproven': 'PRECONDITION_FAILED',
  'p2p.instrument_kms_required': 'PRECONDITION_FAILED',
} as const;

export const ORDER_TABS = ['in_progress', 'in_dispute', 'completed', 'cancelled'] as const;
export const DISPLAY_STATUSES = [
  'waiting_for_escrow',
  'waiting_for_buyer_to_pay',
  'waiting_for_seller_to_release',
  'appealing',
  'completed',
  'completed_by_dispute_ruling',
  'cancelled',
  'cancelled_by_timeout',
  'cancelled_by_dispute_ruling',
] as const;
export const MISMATCH_KINDS = ['under', 'over', 'partial'] as const;
export const MISMATCH_CLASSIFICATIONS = ['within_tolerance', 'outside_tolerance', 'reported'] as const;
export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
const TRADE_STATUSES = ['created', 'escrowed', 'fiat_sent', 'released', 'cancelled', 'disputed'] as const;

const OFFER = '33333333-3333-4333-8333-333333333333';
const QUOTE = '55555555-5555-4555-8555-555555555555';

export const P2P_SETTLEMENT = z.union([
  z.object({ instant: z.literal(true) }),
  z.object({ instant: z.literal(false), windowSeconds: z.number().int().positive().nullable() }),
]);

export const P2P_TRADE = z.object({
  id: z.string().guid(),
  offerId: z.string().guid(),
  sharedFrom: z.boolean(),
  releaseWindowSeconds: z.number().int().positive().nullable(),
  sellerId: z.string(),
  buyerId: z.string(),
  asset: z.string(),
  amount: amountString,
  fiatCurrency: z.string(),
  fiatAmount: amountString,
  price: amountString,
  method: z.string(),
  status: z.enum(TRADE_STATUSES),
  resolution: z.enum(['released', 'refunded', 'voided']).nullable(),
  deadlineAt: z.string().nullable(),
  createdAt: z.string(),
  escrowedAt: z.string().nullable(),
  resolvedAt: z.string().nullable(),
  settledAt: z.string().nullable(),
  escrowKind: z.enum(['ledger', 'contract']),
  contract: z
    .object({
      chainId: z.number().int().positive(),
      token: z.string(),
      units: z.string().regex(/^[1-9][0-9]*$/),
      buyerWallet: z.string(),
      disputeWindowSeconds: z.number().int().positive(),
      timeout: z.literal('refund_seller'),
      dealId: z.string().nullable(),
      sellerWallet: z.string().nullable(),
    })
    .nullable(),
});

export const P2P_TRADE_REMINDERS = z.object({
  count: z.number().int().nonnegative(),
  lastAt: z.string().datetime().nullable(),
  nextAt: z.string().datetime().nullable(),
  max: z.number().int().positive().nullable(),
});

export const P2P_TRADE_MISMATCH = z.object({
  kind: z.enum(MISMATCH_KINDS),
  amountReceived: amountString,
  expected: amountString,
  classification: z.enum(MISMATCH_CLASSIFICATIONS),
  toleranceBps: z.number().int().nonnegative().nullable(),
  reportedAt: z.string().datetime(),
});

export const P2P_REMARK_CASE = z.object({
  id: z.string(),
  tradeId: z.string(),
  reporterId: z.string(),
  reportedId: z.string(),
  reporterRole: z.enum(['buyer', 'seller']),
  remark: z.string(),
  status: z.literal('open'),
  openedAt: z.string(),
});

export const P2P_TRADE_DETAIL = P2P_TRADE.extend({
  terms: z.string().nullable(),
  displayStatus: z.enum(DISPLAY_STATUSES),
  feeBps: z.number().int(),
  fee: amountString.nullable(),
  netAmount: amountString.nullable(),
  settlement: P2P_SETTLEMENT,
  releasePreview: z.object({ fee: amountString, netAmount: amountString }).nullable(),
  escrowHeld: amountString.nullable(),
  reminders: P2P_TRADE_REMINDERS,
  mismatch: P2P_TRADE_MISMATCH.nullable(),
  paymentValidation: z.object({ blocker: z.enum(['rail.bank', 'p2p.method_not_rail_validated']).nullable() }),
  cancelReason: z.object({ by: z.enum(P2P_CANCELLED_BY), code: z.enum(P2P_CANCEL_REASONS).nullable() }).nullable(),
});

const stepUpApprovalId = z.string().min(1).max(128);
const remarkCaseIds = z.object({ id: z.string().guid(), tradeId: z.string().guid() });
const shareToken = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const stepUpWindow = z.object({ confirmedUntil: z.string().datetime().nullable() });
const stepUpWindowTimes = z.object({ confirmedUntil: z.iso.datetime({ offset: true }).nullable() });
const stepUpWindowAccept = {
  times: {
    says: 'confirmedUntil is an ISO 8601 date-time, or null',
    holds: (reply: unknown) => stepUpWindowTimes.safeParse(reply).success,
  },
} as const;
const TRADE_ID_SAMPLES = [
  { verdict: 'accept', input: { tradeId: TRADE } },
  { verdict: 'refuse', input: { tradeId: 'not-an-id' } },
] as const;

export const P2P_TRADES_STEP_UP_WINDOW = defineProcedure({
  ...base,
  name: 'p2p.trades.stepUpWindow',
  kind: 'query',
  path: 'trades.stepUpWindow',
  access: READ,
  refusals: refuse(REFUSALS_STEP_UP_WINDOW),
  input: NO_INPUT,
  output: stepUpWindow,
  accept: stepUpWindowAccept,
  samples: [{ verdict: 'accept' }],
});

export const P2P_TRADES_RELEASE_STEP_UP_WINDOW = defineProcedure({
  ...base,
  name: 'p2p.trades.releaseStepUpWindow',
  kind: 'query',
  path: 'trades.releaseStepUpWindow',
  access: READ,
  refusals: refuse(REFUSALS_STEP_UP_WINDOW),
  input: NO_INPUT,
  output: stepUpWindow,
  accept: stepUpWindowAccept,
  samples: [{ verdict: 'accept' }],
});

export const P2P_TRADES_TAKE = defineProcedure({
  ...base,
  name: 'p2p.trades.take',
  kind: 'mutation',
  path: 'trades.take',
  access: WRITE,
  refusals: refuse(REFUSALS_TAKE),
  input: z.object({
    offerId: z.string().guid(),
    tradeId: z.string().guid(),
    amount: amountString,
    method: z.string().min(1).max(64),
    quoteId: z.string().guid().optional(),
    stepUpApprovalId: stepUpApprovalId.optional(),
    shareToken: shareToken.optional(),
    escrowKind: z.enum(['ledger', 'contract']).default('ledger'),
    buyerWallet: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/)
      .optional(),
  }),
  output: P2P_TRADE,
  samples: [
    { verdict: 'accept', input: { offerId: OFFER, tradeId: TRADE, amount: '10', method: 'sepa' } },
    { verdict: 'refuse', input: { offerId: OFFER, tradeId: TRADE, amount: '-1', method: 'sepa' } },
    { verdict: 'refuse', input: { offerId: OFFER, tradeId: TRADE, amount: '10', method: 'sepa', buyerWallet: '0x12' } },
  ],
});

export const P2P_TRADES_CONTRACT_ESCROW = defineProcedure({
  ...base,
  name: 'p2p.trades.contractEscrow',
  kind: 'query',
  path: 'trades.contractEscrow',
  access: READ,
  refusals: refuse(REFUSALS_CONTRACT_ESCROW),
  input: z.object({ asset: z.string().min(1).max(32) }),
  output: z.object({
    available: z.boolean(),
    blocker: z.string().nullable(),
    reason: z.string().nullable(),
    network: z.object({ chainId: z.number().int().positive(), label: z.string(), escrow: z.string() }).nullable(),
    token: z.object({ address: z.string(), decimals: z.number().int() }).nullable(),
    disputeWindowSeconds: z.number().int().positive().nullable(),
    timeout: z.literal('refund_seller'),
    mainnet: z.object({ available: z.literal(false), blocker: z.literal('audit.external') }),
    audited: z.literal(false),
    ledgerEscrow: z.union([
      z.object({ available: z.literal(true), blocker: z.null() }),
      z.object({ available: z.literal(false), blocker: z.literal('p2p.ledger_escrow_off') }),
    ]),
  }),
  samples: [
    { verdict: 'accept', input: { asset: 'USDC' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});

export const P2P_TRADES_ATTACH_CONTRACT_DEAL = defineProcedure({
  ...base,
  name: 'p2p.trades.attachContractDeal',
  kind: 'mutation',
  path: 'trades.attachContractDeal',
  access: WRITE,
  refusals: refuse(REFUSALS_ATTACH_CONTRACT_DEAL),
  input: z.object({ tradeId: z.string().guid(), dealId: z.string().regex(/^[1-9][0-9]{0,77}$/) }),
  output: P2P_TRADE,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, dealId: '7' } },
    { verdict: 'refuse', input: { tradeId: TRADE, dealId: '0' } },
  ],
});

export const P2P_TRADES_SYNC_CONTRACT_DEAL = defineProcedure({
  ...base,
  name: 'p2p.trades.syncContractDeal',
  kind: 'mutation',
  path: 'trades.syncContractDeal',
  access: WRITE,
  refusals: refuse(REFUSALS_SYNC_CONTRACT_DEAL),
  input: tradeId,
  output: P2P_TRADE,
  samples: TRADE_ID_SAMPLES,
});

export const P2P_TRADES_MARK_FIAT_SENT = defineProcedure({
  ...base,
  name: 'p2p.trades.markFiatSent',
  kind: 'mutation',
  path: 'trades.markFiatSent',
  access: WRITE,
  refusals: refuse(REFUSALS_MARK_FIAT_SENT),
  input: tradeId,
  output: P2P_TRADE,
  samples: TRADE_ID_SAMPLES,
});

export const P2P_TRADES_CONFIRM_RECEIVED = defineProcedure({
  ...base,
  name: 'p2p.trades.confirmReceived',
  kind: 'mutation',
  path: 'trades.confirmReceived',
  access: WRITE,
  refusals: refuse(REFUSALS_CONFIRM_RECEIVED),
  input: z.object({ tradeId: z.string().guid(), stepUpApprovalId: stepUpApprovalId.optional() }),
  output: P2P_TRADE,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, stepUpApprovalId: 'appr-1' } },
    { verdict: 'refuse', input: { tradeId: TRADE, stepUpApprovalId: '' } },
  ],
});

export const P2P_TRADES_REMIND = defineProcedure({
  ...base,
  name: 'p2p.trades.remind',
  kind: 'mutation',
  path: 'trades.remind',
  access: WRITE,
  refusals: refuse(REFUSALS_REMIND),
  input: tradeId,
  output: P2P_TRADE_REMINDERS,
  samples: TRADE_ID_SAMPLES,
});

export const REMARK_MAX = 280;

export const P2P_TRADES_REPORT_SENSITIVE_REMARK = defineProcedure({
  ...base,
  name: 'p2p.trades.reportSensitiveRemark',
  kind: 'mutation',
  path: 'trades.reportSensitiveRemark',
  access: WRITE,
  refusals: refuse(REFUSALS_REPORT_SENSITIVE_REMARK),
  input: z.object({
    caseId: z.string().guid(),
    tradeId: z.string().guid(),
    remark: z.string().trim().min(1).max(REMARK_MAX),
  }),
  output: P2P_REMARK_CASE,
  accept: { ids: { says: 'the case id and the order id are UUIDs', holds: (reply) => remarkCaseIds.safeParse(reply).success } },
  samples: [
    { verdict: 'accept', input: { caseId: QUOTE, tradeId: TRADE, remark: 'for crypto' } },
    { verdict: 'refuse', input: { caseId: QUOTE, tradeId: TRADE, remark: '' } },
  ],
});

const inlineSchema1 = z.object({ mine: remarkCaseIds.nullable(), againstMe: z.object({ caseId: z.string().guid() }).nullable() });

export const P2P_TRADES_REMARK_CASE = defineProcedure({
  ...base,
  name: 'p2p.trades.remarkCase',
  kind: 'query',
  path: 'trades.remarkCase',
  access: READ,
  refusals: refuse(REFUSALS_REMARK_CASE),
  input: tradeId,
  output: z.object({
    mine: P2P_REMARK_CASE.nullable(),
    againstMe: z.object({ caseId: z.string(), openedAt: z.string() }).nullable(),
  }),
  accept: {
    ids: {
      says: 'the case ids and the order id are UUIDs',
      holds: (reply) => inlineSchema1.safeParse(reply).success,
    },
  },
  samples: TRADE_ID_SAMPLES,
});

export const P2P_TRADES_REPORT_MISMATCH = defineProcedure({
  ...base,
  name: 'p2p.trades.reportMismatch',
  kind: 'mutation',
  path: 'trades.reportMismatch',
  access: WRITE,
  refusals: refuse(REFUSALS_REPORT_MISMATCH),
  input: z.object({ tradeId: z.string().guid(), kind: z.enum(MISMATCH_KINDS), amountReceived: amountString }),
  output: P2P_TRADE_MISMATCH,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, kind: 'under', amountReceived: '90' } },
    { verdict: 'refuse', input: { tradeId: TRADE, kind: 'lost', amountReceived: '90' } },
  ],
});

export const P2P_TRADES_VALIDATE_PAYMENT = defineProcedure({
  ...base,
  name: 'p2p.trades.validatePayment',
  kind: 'mutation',
  path: 'trades.validatePayment',
  access: WRITE,
  refusals: refuse(REFUSALS_VALIDATE_PAYMENT),
  input: z.object({ tradeId: z.string().guid(), stepUpApprovalId: stepUpApprovalId.optional() }),
  output: z.object({ outcome: z.enum(['released', 'pending']), trade: P2P_TRADE }),
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE } },
    { verdict: 'refuse', input: { tradeId: TRADE, stepUpApprovalId: '' } },
  ],
});

export const P2P_TRADES_CANCEL = defineProcedure({
  ...base,
  name: 'p2p.trades.cancel',
  kind: 'mutation',
  path: 'trades.cancel',
  access: WRITE,
  refusals: refuse(REFUSALS_CANCEL),
  input: z.object({
    tradeId: z.string().guid(),
    reason: z.string().max(200).optional(),
    reasonCode: z.enum(P2P_CANCEL_REASONS).optional(),
  }),
  output: P2P_TRADE,
  samples: [
    { verdict: 'accept', input: { tradeId: TRADE, reason: 'changed my mind' } },
    { verdict: 'refuse', input: { tradeId: TRADE, reasonCode: 'not_a_reason' } },
  ],
});

export const P2P_TRADES_REQUEST_CANCEL = defineProcedure({
  ...base,
  name: 'p2p.trades.requestCancel',
  kind: 'mutation',
  path: 'trades.requestCancel',
  access: WRITE,
  refusals: refuse(REFUSALS_REQUEST_CANCEL),
  input: tradeId,
  output: P2P_TRADE,
  samples: TRADE_ID_SAMPLES,
});

const inlineSchema2 = z.object({ feeBps: z.number().min(0).max(9_999) });

export const P2P_TRADES_GET = defineProcedure({
  ...base,
  name: 'p2p.trades.get',
  kind: 'query',
  path: 'trades.get',
  access: READ,
  refusals: refuse(REFUSALS_GET),
  input: tradeId,
  output: P2P_TRADE_DETAIL,
  accept: {
    feeRate: {
      says: 'feeBps is a rate from 0 to 9999 basis points',
      holds: (reply) => inlineSchema2.safeParse(reply).success,
    },
  },
  samples: TRADE_ID_SAMPLES,
});

export const P2P_TRADES_LIST = defineProcedure({
  ...base,
  name: 'p2p.trades.list',
  kind: 'query',
  path: 'trades.list',
  access: READ,
  refusals: refuse(REFUSALS_LIST),
  input: z.object({ limit: z.number().int().min(1).max(200).optional() }).optional(),
  output: z.array(P2P_TRADE),
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const P2P_TRADES_PAGE = defineProcedure({
  ...base,
  name: 'p2p.trades.page',
  kind: 'query',
  path: 'trades.page',
  access: READ,
  refusals: refuse(REFUSALS_PAGE),
  input: z.object({
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().max(512).optional(),
    tab: z.string().max(32).optional(),
    asset: z.string().max(32).optional(),
    side: z.string().max(8).optional(),
    from: z.string().max(40).optional(),
    to: z.string().max(40).optional(),
    orderId: z.string().max(64).optional(),
  }),
  output: z.object({
    trades: z.array(P2P_TRADE.extend({ tab: z.enum(ORDER_TABS), displayStatus: z.enum(DISPLAY_STATUSES) })),
    nextCursor: z.string().nullable(),
    counts: z.object({
      in_progress: z.number().int().nonnegative(),
      in_dispute: z.number().int().nonnegative(),
      completed: z.number().int().nonnegative(),
      cancelled: z.number().int().nonnegative(),
    }),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 20, tab: 'in_progress' } },
    { verdict: 'refuse', input: { limit: 500 } },
  ],
});

const takeAmountShape = {
  offerId: z.string().guid(),
  amount: amountString.optional(),
  fiatAmount: amountString.optional(),
  method: z.string().min(1).max(64),
  shareToken: shareToken.optional(),
};
const oneTakeAmount = (value: { amount?: string; fiatAmount?: string }) =>
  (value.amount === undefined) !== (value.fiatAmount === undefined);
const ONE_TAKE_AMOUNT = { message: 'p2p.invalid_amount: give the amount in the coin or in fiat, not both', path: ['amount'] };
const oneTakeAmountCheck = {
  'p2p.one_take_amount': { at: 'input', says: 'exactly one of amount (the coin) and fiatAmount (the fiat) is given' },
};
const quoteFigures = z.object({ amount: z.string().regex(/[1-9]/), feeBps: z.number().max(9_999) });
const previewFigures = quoteFigures.extend({ reservationExpiresAt: z.iso.datetime({ offset: true }) });
const lockedFigures = quoteFigures.extend({ expiresAt: z.iso.datetime({ offset: true }) });

export const P2P_TRADES_QUOTE = defineProcedure({
  ...base,
  name: 'p2p.trades.quote',
  kind: 'query',
  path: 'trades.quote',
  access: READ,
  refusals: refuse(REFUSALS_QUOTE),
  checks: oneTakeAmountCheck,
  input: z.object(takeAmountShape).refine(oneTakeAmount, ONE_TAKE_AMOUNT),
  output: z.object({
    amount: amountString,
    price: amountString,
    fiatAmount: amountString,
    feeBps: z.number().int().nonnegative(),
    fee: amountString,
    netAmount: amountString,
    reservationExpiresAt: z.string(),
  }),
  accept: {
    figures: {
      says: 'the amount is above zero, feeBps is below 10000, and reservationExpiresAt is an ISO 8601 date-time',
      holds: (reply) => previewFigures.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { offerId: OFFER, amount: '10', method: 'sepa' } },
    { verdict: 'accept', input: { offerId: OFFER, fiatAmount: '100', method: 'sepa' } },
    { verdict: 'refuse', input: { offerId: OFFER, amount: '10', fiatAmount: '100', method: 'sepa' }, by: 'p2p.one_take_amount' },
    { verdict: 'refuse', input: { offerId: OFFER, amount: '10', method: '' } },
  ],
});

export const P2P_TRADES_LOCK_QUOTE = defineProcedure({
  ...base,
  name: 'p2p.trades.lockQuote',
  kind: 'mutation',
  path: 'trades.lockQuote',
  access: WRITE,
  refusals: refuse(REFUSALS_LOCK_QUOTE),
  checks: oneTakeAmountCheck,
  input: z.object({ ...takeAmountShape, quoteId: z.string().guid() }).refine(oneTakeAmount, ONE_TAKE_AMOUNT),
  output: z.object({
    quoteId: z.string().guid(),
    amount: amountString,
    price: amountString,
    fiatAmount: amountString,
    feeBps: z.number().int().nonnegative(),
    fee: amountString,
    netAmount: amountString,
    expiresAt: z.string(),
    expiresInMs: z.number().int().nonnegative(),
  }),
  accept: {
    figures: {
      says: 'the amount is above zero, feeBps is below 10000, and expiresAt is an ISO 8601 date-time',
      holds: (reply) => lockedFigures.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { offerId: OFFER, amount: '10', method: 'sepa', quoteId: QUOTE } },
    { verdict: 'refuse', input: { offerId: OFFER, method: 'sepa', quoteId: QUOTE }, by: 'p2p.one_take_amount' },
    { verdict: 'refuse', input: { offerId: OFFER, amount: '10', method: 'sepa' } },
  ],
});

export const P2P_TRADES_EXPORT = defineProcedure({
  ...base,
  name: 'p2p.trades.export',
  kind: 'query',
  path: 'trades.export',
  access: READ,
  refusals: refuse(REFUSALS_EXPORT),
  input: z.object({ from: z.string().min(1), to: z.string().min(1), format: z.enum(EXPORT_FORMATS).optional() }),
  output: z.object({
    csv: z.string(),
    rows: z.number().int().nonnegative(),
    format: z.literal('csv'),
    totals: z.array(z.object({ asset: z.string(), fiatCurrency: z.string(), amount: amountString, fiatAmount: amountString })),
  }),
  samples: [
    { verdict: 'accept', input: { from: '2026-11-01', to: '2026-11-20', format: 'csv' } },
    { verdict: 'refuse', input: { from: '', to: '2026-11-20' } },
  ],
});

export const P2P_TRADES_RECEIPT = defineProcedure({
  ...base,
  name: 'p2p.trades.receipt',
  kind: 'mutation',
  path: 'trades.receipt',
  access: READ,
  refusals: refuse(REFUSALS_RECEIPT),
  input: tradeId,
  output: z.object({
    receipt: z.object({
      tradeId: z.string().guid(),
      offerId: z.string().guid(),
      role: z.enum(['buyer', 'seller']),
      asset: z.string(),
      amount: amountString,
      fiatCurrency: z.string(),
      fiatAmount: amountString,
      price: amountString,
      feeBps: z.number().int().nonnegative(),
      method: z.string(),
      createdAt: z.string(),
      escrowedAt: z.string().nullable(),
      fiatSentAt: z.string().nullable(),
      resolvedAt: z.string().nullable(),
    }),
    dailyRemaining: z.number().int().nonnegative(),
    tradeRemaining: z.number().int().nonnegative(),
  }),
  samples: TRADE_ID_SAMPLES,
});

export const P2P_TRADES_PAYMENT_INSTRUMENT = defineProcedure({
  ...base,
  name: 'p2p.trades.paymentInstrument',
  kind: 'query',
  path: 'trades.paymentInstrument',
  access: READ,
  refusals: refuse(REFUSALS_PAYMENT_INSTRUMENT),
  input: tradeId,
  output: z.object({
    tradeId: z.string().guid(),
    methodId: z.string(),
    country: z.string(),
    fiatCurrency: z.string(),
    label: z.string(),
    details: z.record(z.string(), z.string()),
    fields: z.array(z.object({ key: z.string(), label: z.string() })),
    attachedAt: z.string(),
    payeeChange: z.object({ kind: z.enum(['changed', 'removed']) }).nullable(),
  }),
  samples: TRADE_ID_SAMPLES,
});

export const P2P_BOARD_SORTS = ['price_asc', 'price_desc'] as const;
export const P2P_BULK_ACTIONS = ['pause', 'resume', 'remove'] as const;
export const P2P_MAX_BULK_OFFERS = 100;
export const P2P_OFFER_STATUSES = ['active', 'paused', 'closed'] as const;

export const P2P_TAKER_REQUIREMENTS = z
  .object({
    minKycTier: z.enum(['basic', 'full', 'institutional']).optional(),
    minCompletedOrders: z
      .string()
      .regex(/^\d{1,9}$/)
      .optional(),
    minCompletionRatePct: z
      .string()
      .regex(/^(?:100(?:\.0{1,2})?|\d{1,2}(?:\.\d{1,2})?)$/)
      .optional(),
  })
  .strict();

export const P2P_OFFER = z.object({
  id: z.string().guid(),
  makerId: z.string(),
  side: z.enum(['buy', 'sell']),
  asset: z.string(),
  fiatCurrency: z.string(),
  priceType: z.enum(['fixed', 'float']),
  price: amountString,
  minAmount: amountString,
  maxAmount: amountString,
  remainingAmount: amountString,
  totalAmount: amountString,
  filledAmount: amountString,
  tradesCompleted: z.number().int().nonnegative(),
  referencePrice: amountString.nullable().optional(),
  resolvedPrice: amountString.nullable().optional(),
  methods: z.array(jsonValueSchema),
  nonInstantMethods: z.array(z.object({ methodId: z.string(), windowSeconds: z.number().int().positive().nullable() })),
  acceptsNonInstant: z.boolean(),
  releaseWindowSeconds: z.number().int().positive().nullable(),
  takerRequirements: P2P_TAKER_REQUIREMENTS.nullable(),
  autoReply: z.string(),
  terms: z.string(),
  status: z.enum(P2P_OFFER_STATUSES),
  pauseReason: z.enum(['method_removed', 'price_out_of_range']).nullable(),
  closeReason: z.enum(['by_you', 'sold_out']).nullable(),
  visibility: z.enum(['public', 'private']),
  statusSince: z.string(),
  relistedFrom: z.string().guid().nullable(),
  relistedAs: z.string().guid().nullable().optional(),
  createdAt: z.string(),
});

const offerFigures = z.object({
  asset: z.string().min(1).max(16),
  price: unsignedAmountSchema,
  minAmount: unsignedAmountSchema,
  maxAmount: unsignedAmountSchema,
  remainingAmount: unsignedAmountSchema,
  referencePrice: unsignedAmountSchema.nullable().optional(),
  resolvedPrice: unsignedAmountSchema.nullable().optional(),
});
const offerAccept = {
  figures: {
    says: 'the asset is 1 to 16 characters and price, minAmount, maxAmount, remainingAmount referencePrice and resolvedPrice are unsigned amounts',
    holds: (reply: unknown) => offerFigures.safeParse(reply).success,
  },
};
const inlineSchema3 = z.array(offerFigures);

const offersAccept = {
  figures: {
    says: 'every ad: the asset is 1 to 16 characters and its figures are unsigned amounts',
    holds: (reply: unknown) => inlineSchema3.safeParse(reply).success,
  },
};

export const P2P_SHARE_LINK = z.object({
  id: z.string().guid(),
  offerId: z.string().guid(),
  createdAt: z.string(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
});
const shareLinkTimes = z.object({ createdAt: z.iso.datetime(), expiresAt: z.iso.datetime(), revokedAt: z.iso.datetime().nullable() });
const shareLinkAccept = {
  times: {
    says: 'createdAt, expiresAt and revokedAt (when set) are ISO 8601 date-times',
    holds: (reply: unknown) => shareLinkTimes.safeParse(reply).success,
  },
};

export const P2P_SHARE_TOKEN = z.string().regex(/^[A-Za-z0-9_-]{32}$/);

const offerMethod = z.union([z.string().min(1).max(64), z.object({ id: z.string().min(1).max(64) })]);
const offerId = z.object({ offerId: z.string().guid() });
const OFFER_ID_SAMPLES = [
  { verdict: 'accept', input: { offerId: OFFER } },
  { verdict: 'refuse', input: { offerId: 'not-an-id' } },
] as const;
const LINK = '66666666-6666-4666-8666-666666666666';

const offerBoardShape = {
  asset: z.string().optional(),
  fiatCurrency: z.string().length(3).optional(),
  side: z.enum(['buy', 'sell']).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  methodId: z.string().min(1).max(64).optional(),
  makerId: z.string().min(1).max(128).optional(),
  minFiat: amountString.optional(),
  fiatAmount: amountString.optional(),
  sort: z.enum(P2P_BOARD_SORTS).optional(),
};

const SELL_LOCK = {
  'p2p.invalid_security_change_lock': 'PRECONDITION_FAILED',
  'p2p.security_change_lock_unwired': 'PRECONDITION_FAILED',
} as const;
const BUY_RANGE = {
  'p2p.verification_limits_invalid': 'PRECONDITION_FAILED',
  'p2p.verification_level_unwired': 'PRECONDITION_FAILED',
  'p2p.verification_limit_currency': 'BAD_REQUEST',
  'p2p.verification_order_min': 'BAD_REQUEST',
  'p2p.verification_order_max': 'BAD_REQUEST',
} as const;
const CONTENT = { 'p2p.content_rules_invalid': 'PRECONDITION_FAILED', 'p2p.content_rule_violation': 'BAD_REQUEST' } as const;
const IDEMPOTENT = { 'p2p.idempotency_conflict': 'CONFLICT', 'p2p.idempotency_in_progress': 'CONFLICT' } as const;
const OFFER_NOT_FOUND = { 'p2p.offer_not_found': 'NOT_FOUND' } as const;
const OWN_ACTIVE_OFFER = { ...OFFER_NOT_FOUND, 'p2p.not_a_party': 'FORBIDDEN', 'p2p.offer_not_active': 'BAD_REQUEST' } as const;
const LIST_LIMIT = { 'p2p.offer_list_limit_unset': 'PRECONDITION_FAILED' } as const;
const REFUSALS_POST = {
  'p2p.instrument_kms_required': 'PRECONDITION_FAILED',
  'p2p.trading_disabled': 'FORBIDDEN',
  ...SELL_LOCK,
  'p2p.config_unset': 'PRECONDITION_FAILED',
  'p2p.buying_restricted': 'CONFLICT',
  'p2p.unsupported_fiat': 'BAD_REQUEST',
  'p2p.offer_methods_required': 'BAD_REQUEST',
  'p2p.methods_over_cap': 'BAD_REQUEST',
  'p2p.instrument_method_unknown': 'BAD_REQUEST',
  'p2p.floating_not_allowed_for_method': 'BAD_REQUEST',
  'p2p.offer_method_no_destination': 'BAD_REQUEST',
  'p2p.non_instant_not_accepted': 'BAD_REQUEST',
  'p2p.offer_limit_exceeded': 'BAD_REQUEST',
  'p2p.release_window_out_of_bounds': 'BAD_REQUEST',
  ...CONTENT,
  ...BUY_RANGE,
  'p2p.terms_version_stale': 'CONFLICT',
  'p2p.terms_not_accepted': 'FORBIDDEN',
  'p2p.posting_thresholds_invalid': 'PRECONDITION_FAILED',
  'p2p.posting_threshold_not_met': 'BAD_REQUEST',
  'p2p.reference_price_unavailable': 'BAD_REQUEST',
  'p2p.insufficient_balance': 'CONFLICT',
  ...IDEMPOTENT,
  ...OFFER_NOT_FOUND,
} as const;

export const P2P_OFFERS_CREATE = defineProcedure({
  ...base,
  name: 'p2p.offers.create',
  kind: 'mutation',
  path: 'offers.create',
  access: WRITE,
  refusals: refuse(REFUSALS_POST),
  checks: { 'p2p.idempotency_key_required': { at: 'input', says: 'offerId or idempotencyKey is given' } },
  input: z
    .object({
      side: z.enum(['buy', 'sell']),
      asset: z.string().min(1).max(16),
      fiatCurrency: z.string().length(3),
      priceType: z.enum(['fixed', 'float']),
      price: amountString,
      minAmount: amountString,
      maxAmount: amountString,
      totalAmount: amountString.optional(),
      methods: z.array(offerMethod).min(1),
      terms: z.string().max(4000).optional(),
      acceptsNonInstant: z.boolean().optional(),
      offerId: z.string().guid().optional(),
      idempotencyKey: z.string().min(8).max(128).optional(),
      advertiserTermsVersion: z.string().min(1).max(64).optional(),
      releaseWindowSeconds: z.number().int().positive().optional(),
      takerRequirements: P2P_TAKER_REQUIREMENTS.optional(),
      autoReply: z.string().max(500).optional(),
    })
    .refine((value) => value.offerId !== undefined || value.idempotencyKey !== undefined, {
      message: 'p2p.idempotency_key_required',
      path: ['idempotencyKey'],
    }),
  output: P2P_OFFER,
  accept: offerAccept,
  samples: [
    {
      verdict: 'accept',
      input: {
        side: 'sell',
        asset: 'USDC',
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: '1',
        minAmount: '10',
        maxAmount: '100',
        methods: ['sepa'],
        offerId: OFFER,
      },
    },
    {
      verdict: 'refuse',
      input: {
        side: 'sell',
        asset: 'USDC',
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: '1',
        minAmount: '10',
        maxAmount: '100',
        methods: ['sepa'],
      },
      by: 'p2p.idempotency_key_required',
    },
    {
      verdict: 'refuse',
      input: {
        side: 'sell',
        asset: 'USDC',
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: '1',
        minAmount: '10',
        maxAmount: '100',
        methods: [],
        offerId: OFFER,
      },
    },
  ],
});

const inlineSchema4 = z.object({ available: unsignedAmountSchema });

export const P2P_OFFERS_SELL_BALANCE = defineProcedure({
  ...base,
  name: 'p2p.offers.sellBalance',
  kind: 'query',
  path: 'offers.sellBalance',
  access: READ,
  refusals: refuse(),
  input: z.object({ asset: z.string().min(1).max(16) }),
  output: z.object({ asset: z.string(), available: z.string() }),
  accept: {
    available: {
      says: 'available is an unsigned amount',
      holds: (reply) => inlineSchema4.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { asset: 'USDC' } },
    { verdict: 'refuse', input: { asset: '' } },
  ],
});

export const P2P_OFFERS_LIST = defineProcedure({
  ...base,
  name: 'p2p.offers.list',
  kind: 'query',
  path: 'offers.list',
  access: READ,
  refusals: refuse({ ...LIST_LIMIT, 'p2p.offer_cursor_invalid': 'BAD_REQUEST' }),
  input: z.object(offerBoardShape).optional(),
  output: z.array(P2P_OFFER),
  accept: offersAccept,
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

const inlineSchema5 = z.object({ offers: z.array(offerFigures) });

export const P2P_OFFERS_PAGE = defineProcedure({
  ...base,
  name: 'p2p.offers.page',
  kind: 'query',
  path: 'offers.page',
  access: READ,
  refusals: refuse({ ...LIST_LIMIT, 'p2p.offer_cursor_invalid': 'BAD_REQUEST' }),
  input: z.object({ ...offerBoardShape, cursor: z.string().max(500).nullable().optional() }).optional(),
  output: z.object({ offers: z.array(P2P_OFFER), nextCursor: z.string().nullable() }),
  accept: {
    figures: {
      says: 'every ad: the asset is 1 to 16 characters and its figures are unsigned amounts',
      holds: (reply) => inlineSchema5.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { limit: 20, sort: 'price_asc' } },
    { verdict: 'refuse', input: { limit: 20, sort: 'newest' } },
  ],
});

export const P2P_OFFERS_GET = defineProcedure({
  ...base,
  name: 'p2p.offers.get',
  kind: 'query',
  path: 'offers.get',
  access: READ,
  refusals: refuse({
    ...OFFER_NOT_FOUND,
    'p2p.offer_private': 'NOT_FOUND',
    'p2p.share_link_revoked': 'CONFLICT',
    'p2p.share_link_expired': 'CONFLICT',
    'p2p.blocked': 'FORBIDDEN',
  }),
  input: z.object({ offerId: z.string().guid(), shareToken: P2P_SHARE_TOKEN.optional() }),
  output: P2P_OFFER,
  accept: offerAccept,
  samples: [
    { verdict: 'accept', input: { offerId: OFFER } },
    { verdict: 'refuse', input: { offerId: OFFER, shareToken: 'short' } },
  ],
});

export const P2P_OFFERS_MINE = defineProcedure({
  ...base,
  name: 'p2p.offers.mine',
  kind: 'query',
  path: 'offers.mine',
  access: READ,
  refusals: refuse(LIST_LIMIT),
  input: z.object({ status: z.enum(P2P_OFFER_STATUSES), limit: z.number().int().min(1).max(200).optional() }),
  output: z.array(P2P_OFFER),
  accept: offersAccept,
  samples: [
    { verdict: 'accept', input: { status: 'paused', limit: 20 } },
    { verdict: 'refuse', input: { status: 'draft', limit: 20 } },
  ],
});

export const P2P_OFFERS_EDIT_QUOTA = defineProcedure({
  ...base,
  name: 'p2p.offers.editQuota',
  kind: 'query',
  path: 'offers.editQuota',
  access: READ,
  refusals: refuse({ 'p2p.config_unset': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: z.object({
    limit: z.number().int().positive(),
    used: z.number().int().nonnegative(),
    remaining: z.number().int().nonnegative(),
    resetsAt: z.string().datetime(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_OFFERS_RELIST = defineProcedure({
  ...base,
  name: 'p2p.offers.relist',
  kind: 'mutation',
  path: 'offers.relist',
  access: WRITE,
  refusals: refuse({ ...REFUSALS_POST, ...OWN_ACTIVE_OFFER }),
  input: offerId,
  output: P2P_OFFER,
  accept: offerAccept,
  samples: OFFER_ID_SAMPLES,
});

export const P2P_OFFERS_BULK = defineProcedure({
  ...base,
  name: 'p2p.offers.bulk',
  kind: 'mutation',
  path: 'offers.bulk',
  access: WRITE,
  refusals: refuse({ 'p2p.bulk_scope_invalid': 'BAD_REQUEST', ...IDEMPOTENT }),
  checks: { 'p2p.bulk_names_or_all': { at: 'input', says: 'exactly one of offerIds and all is given' } },
  input: z
    .object({
      action: z.enum(P2P_BULK_ACTIONS),
      offerIds: z.array(z.string().guid()).min(1).max(P2P_MAX_BULK_OFFERS).optional(),
      all: z.literal(true).optional(),
      idempotencyKey: z.string().min(8).max(200),
    })
    .refine((v) => (v.all === true) !== (v.offerIds !== undefined), { message: 'Name ads, or all, not both' }),
  output: z.object({
    action: z.enum(P2P_BULK_ACTIONS),
    replayed: z.boolean(),
    more: z.boolean(),
    results: z.array(
      z.object({ offerId: z.string(), ok: z.boolean(), status: z.enum(P2P_OFFER_STATUSES).nullable(), code: z.string().nullable() }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { action: 'pause', offerIds: [OFFER], idempotencyKey: 'bulk:pause:1' } },
    {
      verdict: 'refuse',
      input: { action: 'pause', offerIds: [OFFER], all: true, idempotencyKey: 'bulk:pause:1' },
      by: 'p2p.bulk_names_or_all',
    },
    { verdict: 'refuse', input: { action: 'archive', offerIds: [OFFER], idempotencyKey: 'bulk:pause:1' } },
  ],
});

export const P2P_OFFERS_SET_VISIBILITY = defineProcedure({
  ...base,
  name: 'p2p.offers.setVisibility',
  kind: 'mutation',
  path: 'offers.setVisibility',
  access: WRITE,
  refusals: refuse(OWN_ACTIVE_OFFER),
  input: z.object({ offerId: z.string().guid(), visibility: z.enum(['public', 'private']) }),
  output: P2P_OFFER,
  accept: offerAccept,
  samples: [
    { verdict: 'accept', input: { offerId: OFFER, visibility: 'private' } },
    { verdict: 'refuse', input: { offerId: OFFER, visibility: 'hidden' } },
  ],
});

export const P2P_OFFERS_SHARE_LINKS_CREATE = defineProcedure({
  ...base,
  name: 'p2p.offers.shareLinks.create',
  kind: 'mutation',
  path: 'offers.shareLinks.create',
  access: WRITE,
  refusals: refuse({ 'p2p.config_unset': 'PRECONDITION_FAILED', ...OWN_ACTIVE_OFFER, 'p2p.idempotency_conflict': 'CONFLICT' }),
  input: z.object({ linkId: z.string().guid(), offerId: z.string().guid(), seconds: z.number().int().min(1).max(31_536_000).optional() }),
  output: P2P_SHARE_LINK.extend({ token: P2P_SHARE_TOKEN }),
  accept: shareLinkAccept,
  samples: [
    { verdict: 'accept', input: { linkId: LINK, offerId: OFFER, seconds: 3600 } },
    { verdict: 'refuse', input: { linkId: LINK, offerId: OFFER, seconds: 0 } },
  ],
});

const inlineSchema6 = z.array(shareLinkTimes);

export const P2P_OFFERS_SHARE_LINKS_LIST = defineProcedure({
  ...base,
  name: 'p2p.offers.shareLinks.list',
  kind: 'query',
  path: 'offers.shareLinks.list',
  access: READ,
  refusals: refuse({ ...OFFER_NOT_FOUND, 'p2p.not_a_party': 'FORBIDDEN' }),
  input: offerId,
  output: z.array(P2P_SHARE_LINK),
  accept: {
    times: {
      says: 'every link: createdAt, expiresAt and revokedAt (when set) are ISO 8601 date-times',
      holds: (reply) => inlineSchema6.safeParse(reply).success,
    },
  },
  samples: OFFER_ID_SAMPLES,
});

export const P2P_OFFERS_SHARE_LINKS_REVOKE = defineProcedure({
  ...base,
  name: 'p2p.offers.shareLinks.revoke',
  kind: 'mutation',
  path: 'offers.shareLinks.revoke',
  access: WRITE,
  refusals: refuse(OFFER_NOT_FOUND),
  input: z.object({ linkId: z.string().guid() }),
  output: P2P_SHARE_LINK,
  accept: shareLinkAccept,
  samples: [
    { verdict: 'accept', input: { linkId: LINK } },
    { verdict: 'refuse', input: { linkId: 'not-an-id' } },
  ],
});

export const P2P_OFFERS_CLOSE = defineProcedure({
  ...base,
  name: 'p2p.offers.close',
  kind: 'mutation',
  path: 'offers.close',
  access: WRITE,
  refusals: refuse({ ...OFFER_NOT_FOUND, 'p2p.not_a_party': 'FORBIDDEN', 'p2p.offer_has_open_trades': 'CONFLICT' }),
  input: offerId,
  output: P2P_OFFER,
  accept: offerAccept,
  samples: OFFER_ID_SAMPLES,
});

export const P2P_OFFERS_PAUSE = defineProcedure({
  ...base,
  name: 'p2p.offers.pause',
  kind: 'mutation',
  path: 'offers.pause',
  access: WRITE,
  refusals: refuse(OWN_ACTIVE_OFFER),
  input: offerId,
  output: P2P_OFFER,
  accept: offerAccept,
  samples: OFFER_ID_SAMPLES,
});

export const P2P_OFFERS_RESUME = defineProcedure({
  ...base,
  name: 'p2p.offers.resume',
  kind: 'mutation',
  path: 'offers.resume',
  access: WRITE,
  refusals: refuse({
    'p2p.trading_disabled': 'FORBIDDEN',
    ...OWN_ACTIVE_OFFER,
    ...SELL_LOCK,
    'p2p.reference_price_unavailable': 'BAD_REQUEST',
    'p2p.price_out_of_range': 'BAD_REQUEST',
    'p2p.floating_not_allowed_for_method': 'BAD_REQUEST',
    'p2p.offer_method_no_destination': 'BAD_REQUEST',
  }),
  input: offerId,
  output: P2P_OFFER,
  accept: offerAccept,
  samples: OFFER_ID_SAMPLES,
});

export const P2P_OFFERS_UPDATE = defineProcedure({
  ...base,
  name: 'p2p.offers.update',
  kind: 'mutation',
  path: 'offers.update',
  access: WRITE,
  refusals: refuse({
    'p2p.offer_update_empty': 'BAD_REQUEST',
    ...OWN_ACTIVE_OFFER,
    ...SELL_LOCK,
    'p2p.offer_methods_required': 'BAD_REQUEST',
    'p2p.instrument_method_unknown': 'BAD_REQUEST',
    'p2p.floating_not_allowed_for_method': 'BAD_REQUEST',
    'p2p.offer_method_no_destination': 'BAD_REQUEST',
    'p2p.non_instant_not_accepted': 'BAD_REQUEST',
    ...IDEMPOTENT,
    'p2p.config_unset': 'PRECONDITION_FAILED',
    'p2p.edit_quota_reached': 'TOO_MANY_REQUESTS',
    ...BUY_RANGE,
    'p2p.insufficient_balance': 'CONFLICT',
    'p2p.offer_limit_exceeded': 'BAD_REQUEST',
    ...CONTENT,
  }),
  checks: {
    'p2p.offer_update_empty': {
      at: 'input',
      says: 'at least one of price, minAmount, maxAmount, totalAmount, methods and terms is given',
    },
  },
  input: z
    .object({
      offerId: z.string().guid(),
      idempotencyKey: z.string().min(8).max(128),
      price: amountString.optional(),
      minAmount: amountString.optional(),
      maxAmount: amountString.optional(),
      totalAmount: amountString.optional(),
      methods: z.array(offerMethod).min(1).optional(),
      terms: z.string().max(4000).optional(),
    })
    .refine(
      (value) =>
        value.price !== undefined ||
        value.minAmount !== undefined ||
        value.maxAmount !== undefined ||
        value.totalAmount !== undefined ||
        value.methods !== undefined ||
        value.terms !== undefined,
      { message: 'p2p.offer_update_empty' },
    ),
  output: P2P_OFFER,
  accept: offerAccept,
  samples: [
    { verdict: 'accept', input: { offerId: OFFER, idempotencyKey: 'edit:offer:1', price: '1.01' } },
    { verdict: 'refuse', input: { offerId: OFFER, idempotencyKey: 'edit:offer:1' }, by: 'p2p.offer_update_empty' },
    { verdict: 'refuse', input: { offerId: OFFER, idempotencyKey: 'short', price: '1.01' } },
  ],
});

const INSTRUMENT = '66666666-6666-4666-8666-666666666666';

export const NOTE_GUIDANCE_MAX = 500;
export const NOTE_FORBIDDEN_MAX_WORDS = 20;
export const NOTE_FORBIDDEN_WORD_MAX = 80;
export const CASH_TEXT_MAX = 1000;
export const CASH_RELEASE_MIN_SECONDS = 300;
export const CASH_RELEASE_MAX_SECONDS = 24 * 60 * 60;
export const SETTLEMENT_WINDOW_MIN_SECONDS = 60;
export const SETTLEMENT_WINDOW_MAX_SECONDS = 30 * 24 * 60 * 60;

export const P2P_METHOD_FIELD = z.object({
  key: z.string(),
  label: z.string(),
  required: z.boolean(),
  pattern: z.string().optional(),
  minLength: z.number().int().optional(),
  maxLength: z.number().int().optional(),
  sensitive: z.boolean().optional(),
  help: z.string().optional(),
  holderName: z.boolean().optional(),
});

export const P2P_METHOD_SCHEMA = z.object({
  methodId: z.string(),
  country: z.string(),
  label: z.string(),
  fields: z.array(P2P_METHOD_FIELD),
  enabled: z.boolean(),
  settlement: P2P_SETTLEMENT,
  kind: z.enum(['transfer', 'cash_in_person']),
  noteRules: z.object({ guidance: z.string(), forbidden: z.array(z.string()).readonly() }).nullable(),
  cashRules: z.object({ meetingGuidance: z.string(), proof: z.string(), releaseWindowSeconds: z.number() }).nullable(),
});
const inlineSchema7 = z.array(z.object({ cashRules: z.object({ releaseWindowSeconds: z.number().int() }).nullable() }));

const methodSchemaAccept = {
  cashWindow: {
    says: 'a cash release window is a whole number of seconds',
    holds: (reply: unknown) => inlineSchema7.safeParse(Array.isArray(reply) ? reply : [reply]).success,
  },
};

export const P2P_INSTRUMENT = z.object({
  id: z.string().guid(),
  methodId: z.string(),
  country: z.string(),
  fiatCurrency: z.string(),
  label: z.string(),
  status: z.enum(['active', 'removed']),
  createdAt: z.string(),
  updatedAt: z.string(),
  removedAt: z.string().nullable(),
});
export const P2P_REVEALED_INSTRUMENT = P2P_INSTRUMENT.extend({ details: z.record(z.string(), z.string()) });

const instrumentId = z.object({ instrumentId: z.string().guid() });
const instrumentDetails = z.record(z.string(), z.string());
const operatorApproval = {
  confirmOperatorId: z.string().max(128).nullish(),
  approvalId: z.string().max(128).nullish(),
  operationId: z.string().max(128).nullish(),
};
const NOT_FOUND_INSTRUMENT = { 'p2p.instrument_not_found': 'NOT_FOUND' } as const;
const INSTRUMENT_KMS = { 'p2p.instrument_kms_required': 'PRECONDITION_FAILED' } as const;
const DETAILS_REFUSALS = {
  'p2p.instrument_method_unknown': 'BAD_REQUEST',
  'p2p.instrument_method_disabled': 'BAD_REQUEST',
  'p2p.instrument_schema_invalid': 'BAD_REQUEST',
  'p2p.instrument_field_missing': 'BAD_REQUEST',
  'p2p.instrument_field_undeclared': 'BAD_REQUEST',
  'p2p.instrument_field_invalid': 'BAD_REQUEST',
  'p2p.account_format_invalid': 'BAD_REQUEST',
  'p2p.holder_name_mismatch': 'BAD_REQUEST',
  'p2p.holder_name_unverified': 'FORBIDDEN',
  'p2p.holder_name_unverifiable': 'PRECONDITION_FAILED',
} as const;
const INSTRUMENT_STEP_UP = {
  'auth.step_up_required': 'FORBIDDEN',
  'auth.step_up_failed': 'FORBIDDEN',
  'p2p.step_up_unverifiable': 'PRECONDITION_FAILED',
} as const;
const noteRulesInput = z.object({
  guidance: z.string().min(1).max(NOTE_GUIDANCE_MAX),
  forbidden: z.array(z.string().min(1).max(NOTE_FORBIDDEN_WORD_MAX)).max(NOTE_FORBIDDEN_MAX_WORDS).readonly(),
});
const cashRulesInput = z.object({
  meetingGuidance: z.string().min(1).max(CASH_TEXT_MAX),
  proof: z.string().min(1).max(CASH_TEXT_MAX),
  releaseWindowSeconds: z.number().int().min(CASH_RELEASE_MIN_SECONDS).max(CASH_RELEASE_MAX_SECONDS),
});

export const P2P_INSTRUMENTS_METHODS_LIST = defineProcedure({
  ...base,
  name: 'p2p.instruments.methods.list',
  kind: 'query',
  path: 'instruments.methods.list',
  access: READ,
  refusals: refuse({
    'p2p.method_schema_list_limit_unset': 'PRECONDITION_FAILED',
    'p2p.instrument_country_invalid': 'BAD_REQUEST',
    'p2p.instrument_schema_invalid': 'BAD_REQUEST',
    'p2p.instrument_method_unknown': 'BAD_REQUEST',
  }),
  input: z
    .object({
      country: z.string().length(2).optional(),
      methodId: z.string().max(64).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(P2P_METHOD_SCHEMA),
  accept: methodSchemaAccept,
  samples: [
    { verdict: 'accept', input: { country: 'NG', limit: 200 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const P2P_INSTRUMENTS_METHODS_REGISTER = defineProcedure({
  ...base,
  name: 'p2p.instruments.methods.register',
  kind: 'mutation',
  path: 'instruments.methods.register',
  access: ADMIN,
  refusals: refuse({
    ...APPROVAL_REFUSALS,
    'p2p.instrument_country_invalid': 'BAD_REQUEST',
    'p2p.instrument_schema_invalid': 'BAD_REQUEST',
    'p2p.delist_reason_required': 'BAD_REQUEST',
  }),
  input: z.object({
    methodId: z.string().min(1).max(64),
    country: z.string().min(1).max(2),
    label: z.string().min(1).max(120),
    fields: z.array(jsonValueSchema).min(1),
    enabled: z.boolean().optional(),
    settlement: z
      .discriminatedUnion('instant', [
        z.object({ instant: z.literal(true) }),
        z.object({
          instant: z.literal(false),
          windowSeconds: z.number().int().min(SETTLEMENT_WINDOW_MIN_SECONDS).max(SETTLEMENT_WINDOW_MAX_SECONDS).nullable(),
        }),
      ])
      .optional(),
    noteRules: noteRulesInput.nullable().optional(),
    cashRules: cashRulesInput.nullable().optional(),
    ...operatorApproval,
  }),
  output: P2P_METHOD_SCHEMA.extend({ confirmOperatorId: z.string() }),
  accept: methodSchemaAccept,
  samples: [
    {
      verdict: 'accept',
      input: {
        methodId: 'bank_transfer',
        country: 'NG',
        label: 'Bank transfer',
        fields: [{ label: 'Account number', required: true, key: 'example' }],
        approvalId: 'appr-1',
        operationId: 'op-1',
      },
    },
    { verdict: 'refuse', input: { methodId: 'bank_transfer', country: 'NG', label: 'Bank transfer', fields: [] } },
  ],
});

export const P2P_INSTRUMENTS_METHODS_SET_ENABLED = defineProcedure({
  ...base,
  name: 'p2p.instruments.methods.setEnabled',
  kind: 'mutation',
  path: 'instruments.methods.setEnabled',
  access: ADMIN,
  refusals: refuse({
    ...APPROVAL_REFUSALS,
    'p2p.delist_reason_required': 'BAD_REQUEST',
    'p2p.instrument_country_invalid': 'BAD_REQUEST',
    'p2p.instrument_schema_invalid': 'BAD_REQUEST',
    'p2p.instrument_method_unknown': 'BAD_REQUEST',
  }),
  input: z.object({
    methodId: z.string().min(1).max(64),
    country: z.string().min(1).max(2),
    enabled: z.boolean(),
    reason: z.enum(P2P_DELIST_REASONS).optional(),
    ...operatorApproval,
  }),
  output: P2P_METHOD_SCHEMA.extend({ confirmOperatorId: z.string() }),
  accept: methodSchemaAccept,
  samples: [
    { verdict: 'accept', input: { methodId: 'bank_transfer', country: 'NG', enabled: false, reason: 'regulation', approvalId: 'appr-1' } },
    { verdict: 'refuse', input: { methodId: 'bank_transfer', country: 'NG', enabled: false, reason: 'whim' } },
  ],
});

export const P2P_INSTRUMENTS_CREATE = defineProcedure({
  ...base,
  name: 'p2p.instruments.create',
  kind: 'mutation',
  path: 'instruments.create',
  access: WRITE,
  refusals: refuse({
    ...INSTRUMENT_KMS,
    ...INSTRUMENT_STEP_UP,
    'p2p.instrument_id_required': 'BAD_REQUEST',
    'p2p.instrument_country_invalid': 'BAD_REQUEST',
    ...DETAILS_REFUSALS,
    'p2p.instrument_slot_taken': 'CONFLICT',
  }),
  input: z.object({
    instrumentId: z.string().guid(),
    methodId: z.string().min(1).max(64),
    country: z.string().length(2),
    fiatCurrency: z.string().length(3),
    label: z.string().max(120).optional(),
    details: instrumentDetails,
    stepUpApprovalId: z.string().min(1).max(200).optional(),
  }),
  output: P2P_INSTRUMENT,
  samples: [
    {
      verdict: 'accept',
      input: {
        instrumentId: INSTRUMENT,
        methodId: 'bank_transfer',
        country: 'NG',
        fiatCurrency: 'NGN',
        details: { account: '0123456789' },
        stepUpApprovalId: 'appr-1',
      },
    },
    { verdict: 'refuse', input: { instrumentId: INSTRUMENT, methodId: 'bank_transfer', country: 'NGA', fiatCurrency: 'NGN', details: {} } },
  ],
});

export const P2P_INSTRUMENTS_UPDATE = defineProcedure({
  ...base,
  name: 'p2p.instruments.update',
  kind: 'mutation',
  path: 'instruments.update',
  access: WRITE,
  refusals: refuse({ ...INSTRUMENT_KMS, ...INSTRUMENT_STEP_UP, ...NOT_FOUND_INSTRUMENT, ...DETAILS_REFUSALS }),
  input: z.object({
    instrumentId: z.string().guid(),
    label: z.string().max(120).optional(),
    details: instrumentDetails.optional(),
    stepUpApprovalId: z.string().min(1).max(200).optional(),
  }),
  output: P2P_INSTRUMENT,
  samples: [
    { verdict: 'accept', input: { instrumentId: INSTRUMENT, label: 'Salary account', stepUpApprovalId: 'appr-1' } },
    { verdict: 'refuse', input: { instrumentId: 'not-a-uuid' } },
  ],
});

const inlineSchema8 = z.object({
  instrumentId: z.string().guid(),
  ads: z.array(z.object({ offerId: z.string().guid(), asset: z.string().min(1).max(16) })),
});

export const P2P_INSTRUMENTS_REMOVAL_IMPACT = defineProcedure({
  ...base,
  name: 'p2p.instruments.removalImpact',
  kind: 'query',
  path: 'instruments.removalImpact',
  access: READ,
  refusals: refuse(NOT_FOUND_INSTRUMENT),
  input: instrumentId,
  output: z.object({
    instrumentId: z.string(),
    methodId: z.string(),
    fiatCurrency: z.string(),
    ads: z.array(z.object({ offerId: z.string(), asset: z.string(), fiatCurrency: z.string(), pauses: z.boolean() })),
  }),
  accept: {
    ids: {
      says: 'the instrument id and every ad id are UUIDs, and every coin code is 1 to 16 characters',
      holds: (reply) => inlineSchema8.safeParse(reply).success,
    },
  },
  samples: [
    { verdict: 'accept', input: { instrumentId: INSTRUMENT } },
    { verdict: 'refuse', input: { instrumentId: 'not-a-uuid' } },
  ],
});

export const P2P_INSTRUMENTS_REMOVE = defineProcedure({
  ...base,
  name: 'p2p.instruments.remove',
  kind: 'mutation',
  path: 'instruments.remove',
  access: WRITE,
  refusals: refuse({ ...NOT_FOUND_INSTRUMENT, 'p2p.method_in_use': 'CONFLICT', ...INSTRUMENT_STEP_UP }),
  input: z.object({
    instrumentId: z.string().guid(),
    stepUpApprovalId: z.string().min(1).max(200).optional(),
    pauseOfferIds: z.array(z.string().guid()).max(1000).optional(),
  }),
  output: P2P_INSTRUMENT,
  samples: [
    { verdict: 'accept', input: { instrumentId: INSTRUMENT, stepUpApprovalId: 'appr-1', pauseOfferIds: [OFFER] } },
    { verdict: 'refuse', input: { instrumentId: INSTRUMENT, pauseOfferIds: ['not-a-uuid'] } },
  ],
});

export const P2P_INSTRUMENTS_LIST = defineProcedure({
  ...base,
  name: 'p2p.instruments.list',
  kind: 'query',
  path: 'instruments.list',
  access: READ,
  refusals: refuse({ 'p2p.instrument_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z
    .object({
      includeRemoved: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .optional(),
  output: z.array(P2P_INSTRUMENT),
  samples: [
    { verdict: 'accept', input: { limit: 200 } },
    { verdict: 'refuse', input: { limit: 201 } },
  ],
});

export const P2P_INSTRUMENTS_REVEAL = defineProcedure({
  ...base,
  name: 'p2p.instruments.reveal',
  kind: 'mutation',
  path: 'instruments.reveal',
  access: WRITE,
  refusals: refuse({ ...NOT_FOUND_INSTRUMENT, ...INSTRUMENT_KMS }),
  input: instrumentId,
  output: P2P_REVEALED_INSTRUMENT,
  samples: [
    { verdict: 'accept', input: { instrumentId: INSTRUMENT } },
    { verdict: 'refuse', input: {} },
  ],
});

export const P2P_INSTRUMENTS_REVEAL_MASKED = defineProcedure({
  ...base,
  name: 'p2p.instruments.revealMasked',
  kind: 'mutation',
  path: 'instruments.revealMasked',
  access: WRITE,
  refusals: refuse({ ...NOT_FOUND_INSTRUMENT, ...INSTRUMENT_KMS, 'p2p.instrument_schema_invalid': 'BAD_REQUEST' }),
  input: instrumentId,
  output: P2P_REVEALED_INSTRUMENT,
  samples: [
    { verdict: 'accept', input: { instrumentId: INSTRUMENT } },
    { verdict: 'refuse', input: {} },
  ],
});

export const P2P_INSTRUMENTS_ACCESS_LOG = defineProcedure({
  ...base,
  name: 'p2p.instruments.accessLog',
  kind: 'query',
  path: 'instruments.accessLog',
  access: READ,
  refusals: refuse({ 'p2p.access_log_limit_unset': 'PRECONDITION_FAILED' }),
  input: z.object({ limit: z.number().int().min(1).max(500).optional() }).optional(),
  output: z.array(
    z.object({
      id: z.string().guid(),
      instrumentId: z.string().guid().nullable(),
      viewerId: z.string(),
      viewerRole: z.enum(['owner', 'counterparty', 'moderator', 'other']),
      tradeId: z.string().guid().nullable(),
      outcome: z.enum(['revealed', 'denied']),
      denyReason: z.string().nullable(),
      at: z.string(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { limit: 100 } },
    { verdict: 'refuse', input: { limit: 501 } },
  ],
});

export const P2P_PROCEDURES = [
  P2P_HEALTH,
  P2P_FIAT_LIST,
  P2P_FEES_SCHEDULE,
  P2P_ACCESS_ELIGIBILITY,
  P2P_ACCESS_LIMITS,
  P2P_LIMITS_VERIFICATION,
  P2P_LIMITS_SECURITY_CHANGE,
  P2P_CONTACTS_LIST,
  P2P_CONTACTS_FOLLOW,
  P2P_CONTACTS_UNFOLLOW,
  P2P_CONTACTS_BLOCK,
  P2P_CONTACTS_UNBLOCK,
  P2P_CHAT_MESSAGES_LIST,
  P2P_CHAT_MESSAGES_SEND,
  P2P_CHAT_UNREAD,
  P2P_REVIEWS_LEAVE,
  P2P_REVIEWS_EDIT,
  P2P_REVIEWS_REPLY,
  P2P_REVIEWS_LIST,
  P2P_REVIEWS_FOR_TRADE,
  P2P_REVIEWS_MODERATE,
  P2P_REPUTATION_MY_APPEAL,
  P2P_REPUTATION_APPEAL,
  P2P_REPUTATION_DECIDE_APPEAL,
  P2P_REPUTATION_GET,
  P2P_MERCHANTS_PRESENCE,
  P2P_MERCHANTS_SET_PRESENCE,
  P2P_MERCHANTS_TODOS,
  P2P_MERCHANTS_STATS,
  P2P_MERCHANTS_API_ACCESS,
  P2P_MERCHANTS_ADVERTISER_TERMS,
  P2P_MERCHANTS_ACCEPT_ADVERTISER_TERMS,
  P2P_MERCHANTS_POSTING_ELIGIBILITY,
  P2P_MERCHANTS_ME,
  P2P_MERCHANTS_OFFER_LIMITS,
  P2P_MERCHANTS_MY_OFFER_CEILING,
  P2P_MERCHANTS_SUBMIT_APPLICATION,
  P2P_MERCHANTS_WITHDRAW,
  P2P_MERCHANTS_DECIDE,
  P2P_MERCHANTS_HISTORY,
  P2P_TRADES_STEP_UP_WINDOW,
  P2P_TRADES_RELEASE_STEP_UP_WINDOW,
  P2P_TRADES_TAKE,
  P2P_TRADES_CONTRACT_ESCROW,
  P2P_TRADES_ATTACH_CONTRACT_DEAL,
  P2P_TRADES_SYNC_CONTRACT_DEAL,
  P2P_TRADES_MARK_FIAT_SENT,
  P2P_TRADES_CONFIRM_RECEIVED,
  P2P_TRADES_REMIND,
  P2P_TRADES_REPORT_SENSITIVE_REMARK,
  P2P_TRADES_REMARK_CASE,
  P2P_TRADES_REPORT_MISMATCH,
  P2P_TRADES_VALIDATE_PAYMENT,
  P2P_TRADES_CANCEL,
  P2P_TRADES_REQUEST_CANCEL,
  P2P_TRADES_GET,
  P2P_TRADES_LIST,
  P2P_TRADES_PAGE,
  P2P_TRADES_QUOTE,
  P2P_TRADES_LOCK_QUOTE,
  P2P_TRADES_EXPORT,
  P2P_TRADES_RECEIPT,
  P2P_TRADES_PAYMENT_INSTRUMENT,
  P2P_OFFERS_CREATE,
  P2P_OFFERS_SELL_BALANCE,
  P2P_OFFERS_LIST,
  P2P_OFFERS_PAGE,
  P2P_OFFERS_GET,
  P2P_OFFERS_MINE,
  P2P_OFFERS_EDIT_QUOTA,
  P2P_OFFERS_RELIST,
  P2P_OFFERS_BULK,
  P2P_OFFERS_SET_VISIBILITY,
  P2P_OFFERS_SHARE_LINKS_CREATE,
  P2P_OFFERS_SHARE_LINKS_LIST,
  P2P_OFFERS_SHARE_LINKS_REVOKE,
  P2P_OFFERS_CLOSE,
  P2P_OFFERS_PAUSE,
  P2P_OFFERS_RESUME,
  P2P_OFFERS_UPDATE,
  P2P_INSTRUMENTS_METHODS_LIST,
  P2P_INSTRUMENTS_METHODS_REGISTER,
  P2P_INSTRUMENTS_METHODS_SET_ENABLED,
  P2P_INSTRUMENTS_CREATE,
  P2P_INSTRUMENTS_UPDATE,
  P2P_INSTRUMENTS_REMOVAL_IMPACT,
  P2P_INSTRUMENTS_REMOVE,
  P2P_INSTRUMENTS_LIST,
  P2P_INSTRUMENTS_REVEAL,
  P2P_INSTRUMENTS_REVEAL_MASKED,
  P2P_INSTRUMENTS_ACCESS_LOG,
] as const satisfies readonly ProcedureRecord[];

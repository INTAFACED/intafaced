import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-identity', module: 'identity', transport: 'trpc' } as const;
const pairing = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** 32 bytes made in the owner's browser. The connector file carries them, the service first knows only their SHA-256 (`claim`). */
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
// Separate fractions to keep the same positive, six-place check in every client's schema.
const amount = z.union([
  z.string().regex(/^[1-9]\d{0,14}(?:\.\d{1,6})?$/),
  z
    .string()
    .max(8)
    .regex(/^0\.0*[1-9]\d*$/),
]);
const market = z.enum(['BTC', 'ETH', 'SOL', 'HYPE']);
const test = z.strictObject({
  tool: z.literal('test'),
  market,
  interval: z.enum(['1h', '1m']),
  days: z.union([z.literal(90), z.literal(2)]),
  rule: z.enum(['ema_cross', 'sma_cross', 'sma_above_hold']),
  fast: z.int().min(2).max(100),
  slow: z.int().min(3).max(200),
  money: amount,
  order: amount,
  stopPercent: amount,
});
const run = z.strictObject({
  tool: z.literal('prepare_run'),
  maxOpen: amount,
  maxLeverage: amount,
  dailyLoss: amount,
  totalLoss: amount,
  ordersPerMinute: z.int().min(1).max(60),
  until: z.iso.datetime(),
});
const pay = z.strictObject({
  tool: z.literal('prepare_payment'),
  handle: z.string().regex(/^[a-zA-Z0-9_]{3,30}$/),
  amount,
  asset: z.literal('USDC'),
  note: z
    .string()
    .min(1)
    .max(200)
    .regex(new RegExp(String.raw`^[^\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]+$`))
    .optional(),
  membership: z
    .strictObject({
      code: z.string().regex(/^[A-Za-z0-9_-]{12,40}$/),
      every: z.enum(['month', 'week', 'minute']),
      freeDays: z.int().min(0).max(90),
      chat: z.enum(['telegram', 'discord']),
    })
    .optional(),
});
export const assistantProposal = z.discriminatedUnion('tool', [test, run, pay]);
export const assistantCall = z.union([
  assistantProposal,
  z.strictObject({ tool: z.enum(['access', 'status', 'watch']) }),
  z.strictObject({ tool: z.literal('hello'), invite: z.uuid(), secret }),
]);
export type AssistantCall = z.infer<typeof assistantCall>;
export type AssistantProposal = z.infer<typeof assistantProposal>;
export const assistantProof = z.strictObject({
  pairing,
  at: z.int().positive(),
  body: z.string().min(1).max(1024),
  signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
export type AssistantProof = z.infer<typeof assistantProof>;
const figure = z
  .string()
  .max(80)
  .regex(/^-?\d+(?:\.\d+)?$/);
export const assistantResult = z.strictObject({
  testId: z.uuid(),
  kind: z.enum(['try', 'final']),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  net: figure,
  fallPercent: figure,
  trades: z.int().nonnegative(),
  realCosts: z.boolean(),
  verdict: z.enum(['broken', 'lost_money', 'too_little', 'maybe_luck', 'fragile', 'failed_held_back', 'not_known', 'nothing_against_it']),
});
export type AssistantResult = z.infer<typeof assistantResult>;
const checks = z.array(assistantResult).min(1).max(2);
export const assistantReview = z.strictObject({
  testId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  idea: test,
  limits: run,
  checks: checks.optional(),
});
export type AssistantReview = z.infer<typeof assistantReview>;
const receipt = z.strictObject({ id: z.uuid(), handle: pay.shape.handle, amount, asset: pay.shape.asset, verifiedAt: z.iso.datetime() });
const refusedStart = z.strictObject({ at: z.iso.datetime(), words: z.string().trim().min(1).max(400) });
export const assistantJob = z.strictObject({
  id: z.uuid(),
  pairing,
  until: z.iso.datetime(),
  state: z.enum(['open', 'ended', 'expired', 'locked']),
  proposals: z.array(assistantProposal).max(3),
  receipt: receipt.optional(),
  testProgress: z.enum(['waiting_for_lab', 'awaiting_share', 'needs_owner']).optional(),
  ownerSawStart: z.boolean().optional(),
  results: z.array(assistantResult).max(2).optional(),
  /** Read by the owner in the app. Never included in a connector reply. */
  checked: checks.optional(),
  reviewedTest: assistantReview.shape.testId.optional(),
  /**
   * Why the start after the last yes was turned down, as the page that pressed heard it. It says nothing of whether a run stands: another device may
   * have begun one, and only the list of runs knows. Read by the owner in the app, never by the connector.
   */
  refused: refusedStart.optional(),
  stopped: z
    .strictObject({
      at: z.iso.datetime(),
      exposure: z.strictObject({ at: z.iso.datetime(), state: z.enum(['closed', 'closing', 'unknown']) }).optional(),
      reason: z.enum([
        'user_stop',
        'liquidated',
        'account_frozen',
        'attempts_exhausted',
        'daily_loss',
        'total_loss',
        'person_daily_loss',
        'unprotected',
        'strategy_failed',
        'day_unread',
        'service_away',
        'end_time',
      ]),
    })
    .optional(),
});
export type AssistantJob = z.infer<typeof assistantJob>;
export const assistantInvite = z.strictObject({ id: z.uuid(), until: z.iso.datetime(), pairing: pairing.nullable() });
export type AssistantInvite = z.infer<typeof assistantInvite>;
const decision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('invite'), claim: secret }),
  z.strictObject({ action: z.literal('cancel_invite'), id: z.uuid() }),
  z.strictObject({ action: z.literal('pair'), pairing, until: z.iso.datetime(), invite: z.uuid() }),
  z.strictObject({ action: z.literal('end'), id: z.uuid() }),
  z.strictObject({ action: z.literal('stop') }),
  z.strictObject({
    action: z.literal('progress'),
    id: z.uuid(),
    stage: z.enum(['waiting_for_lab', 'awaiting_share', 'needs_owner', 'owner_saw_start']),
  }),
  z.strictObject({ action: z.literal('share_receipt'), id: z.uuid(), itemId: z.uuid() }),
  z.strictObject({ action: z.literal('share_test'), id: z.uuid(), testId: z.uuid() }),
  z.strictObject({ action: z.literal('check_run'), id: z.uuid(), testId: z.uuid() }),
  z.strictObject({
    action: z.literal('review_run'),
    id: z.uuid(),
    review: assistantReview,
    acknowledged: z.array(z.uuid()).max(2).optional(),
  }),
  z.strictObject({
    action: z.literal('start_refused'),
    id: z.uuid(),
    testId: assistantReview.shape.testId,
    words: refusedStart.shape.words,
  }),
]);
export type AssistantDecision = z.infer<typeof decision>;
const refusal = z.strictObject({
  ok: z.literal(false),
  reason: z.enum(['unavailable', 'expired', 'changed', 'limit', 'wrong_order', 'invalid']),
});
export const assistantReply = z.union([
  refusal,
  z.strictObject({
    ok: z.literal(true),
    job: assistantJob.nullable(),
    invite: assistantInvite.optional(),
    advice: z
      .strictObject({
        owner: z.string(),
        authority: z.string(),
        progress: z.string().optional(),
        resume: z.literal('status').optional(),
        jobId: z.uuid().optional(),
        repeatTest: z.literal(false).optional(),
        retryAfterSeconds: z.int().optional(),
      })
      .optional(),
  }),
]);
export type AssistantReply = z.infer<typeof assistantReply>;
export const IDENTITY_ASSISTANT_LIST = defineProcedure({
  ...base,
  name: 'identity.assistant.list',
  kind: 'query',
  path: 'assistant.list',
  access: { caller: 'person', scope: 'identity:read' },
  refusals: {},
  input: NO_INPUT,
  output: z.strictObject({
    enabled: z.boolean(),
    invite: assistantInvite.optional(),
    canStart: z.boolean().optional(),
    jobs: z.array(assistantJob),
  }),
  samples: [{ verdict: 'accept' }, { verdict: 'refuse', input: 42 }],
});
export const IDENTITY_ASSISTANT_DECIDE = defineProcedure({
  ...base,
  name: 'identity.assistant.decide',
  kind: 'mutation',
  path: 'assistant.decide',
  access: { caller: 'person', scope: 'identity:write' },
  refusals: {},
  input: decision,
  output: assistantReply,
  samples: [
    { verdict: 'accept', input: { action: 'stop' } },
    { verdict: 'refuse', input: { action: 'pair' } },
  ],
});
/** The local connector has no customer session. Only a fresh proof under the paired public key can post a proposal. */
export const IDENTITY_ASSISTANT_ASK = defineProcedure({
  ...base,
  name: 'identity.assistant.ask',
  kind: 'mutation',
  path: 'assistant.ask',
  access: { caller: 'public' },
  refusals: {},
  input: assistantProof,
  output: assistantReply,
  samples: [
    { verdict: 'accept', input: { pairing: 'a'.repeat(43), at: 1, body: '{}', signature: 'b'.repeat(86) } },
    { verdict: 'refuse', input: { tool: 'pay' } },
  ],
});

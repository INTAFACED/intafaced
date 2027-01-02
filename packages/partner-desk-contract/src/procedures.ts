import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { refusalsOf } from './refusals.js';
import {
  addressString,
  approvalRequestSchema,
  attemptNumber,
  approvalResultSchema,
  deskSchema,
  healthSchema,
  inviteSchema,
  groupName,
  leaderName,
  instantString,
  leaderPartSchema,
  membershipSchema,
  orderSchema,
  postMark,
  MADE_UP_PEOPLE,
  preparedOrderSchema,
  prepareOrderSchema,
  readySchema,
  recipientSchema,
  sessionChallengeSchema,
  sessionSchema,
  signatureString,
  statementSchema,
  uuidString,
  versionedTermsSchema,
} from './schemas.js';

const service = 'svc-partner-desk';
const signedIn = { caller: 'signedIn', check: 'the wallet session of this service, in `x-partner-desk-key` or `Authorization`' } as const;
const deskParams = z.object({ id: z.string() });

const SAMPLE_ADDRESS = '0x1111111111111111111111111111111111111111';
const SAMPLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SAMPLE_SIGNATURE = `0x${'1b'.repeat(65)}`;
const SAMPLE_RECIPIENTS = [{ address: SAMPLE_ADDRESS, share: 50_000 }];

export const PARTNER_DESK_SESSION_CHALLENGE = defineProcedure({
  name: 'partnerDesk.session.challenge',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/session/challenge',
  access: { caller: 'public' },
  refusals: refusalsOf('request.invalid', 'caller.too_many_requests'),
  input: z.object({ address: addressString }),
  output: sessionChallengeSchema,
  samples: [
    { verdict: 'accept', input: { address: SAMPLE_ADDRESS } },
    { verdict: 'refuse', input: { address: '0x1' } },
  ],
});

export const PARTNER_DESK_SESSION_OPEN = defineProcedure({
  name: 'partnerDesk.session.open',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/session',
  access: { caller: 'public' },
  refusals: refusalsOf('request.invalid', 'session.challenge_unknown', 'session.signature_wrong', 'caller.too_many_requests'),
  input: z.object({ nonce: z.string().min(16).max(64), signature: signatureString }),
  output: sessionSchema,
  samples: [
    { verdict: 'accept', input: { nonce: 'a'.repeat(32), signature: SAMPLE_SIGNATURE } },
    { verdict: 'refuse', input: { nonce: 'a'.repeat(32), signature: '0x' } },
  ],
});

export const PARTNER_DESK_SESSION_END = defineProcedure({
  name: 'partnerDesk.session.end',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/session/end',
  access: signedIn,
  refusals: refusalsOf('session.required'),
  output: z.object({ ended: z.boolean() }),
});

export const PARTNER_DESK_CREATE = defineProcedure({
  name: 'partnerDesk.desks.create',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks',
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'account.not_on_venue',
    'desk.name_taken',
    'desk.name_not_yours',
    'desk.name_someone_elses',
    'owner.app_fee_unset',
    'owner.leader_share_unset',
    'owner.early_share_unset',
    'owner.early_most_unset',
    'owner.early_days_unset',
    'owner.builder_unset',
    'fee.above_venue_cap',
    'split.no_recipient',
    'split.too_many_recipients',
    'split.repeated_address',
    'split.share_not_positive',
    'split.shares_above_whole',
    'split.shares_above_leader_part',
    'split.recipient_is_intafaced',
    'split.recipient_is_nobody',
    'split.recipient_not_on_venue',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({ name: groupName, ledBy: leaderName.optional(), recipients: z.array(recipientSchema) }),
  output: deskSchema,
  samples: [
    { verdict: 'accept', input: { name: 'Night desk', recipients: SAMPLE_RECIPIENTS } },
    { verdict: 'accept', input: { name: 'Nino’s group', recipients: SAMPLE_RECIPIENTS } },
    { verdict: 'accept', input: { name: 'Night desk', ledBy: '@nightdesk', recipients: SAMPLE_RECIPIENTS } },
    { verdict: 'refuse', input: { name: '=1+1', recipients: SAMPLE_RECIPIENTS } },
  ],
});

export const PARTNER_DESK_NEW_SPLIT = defineProcedure({
  name: 'partnerDesk.desks.newSplit',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/splits',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'desk.not_found',
    'desk.not_yours',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({ recipients: z.array(recipientSchema) }),
  output: deskSchema,
  samples: [
    { verdict: 'accept', input: { recipients: SAMPLE_RECIPIENTS } },
    { verdict: 'refuse', input: { recipients: [{ address: SAMPLE_ADDRESS, share: '50000' }] } },
  ],
});

export const PARTNER_DESK_READ = defineProcedure({
  name: 'partnerDesk.desks.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/desks/:id',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf('session.required', 'desk.not_found', 'desk.not_yours'),
  output: deskSchema,
});

export const PARTNER_DESK_ME = defineProcedure({
  name: 'partnerDesk.me',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/me',
  access: signedIn,
  refusals: refusalsOf('session.required'),
  output: z.object({
    address: addressString,
    desks: z.array(z.object({ id: uuidString, name: z.string(), inviteCode: z.string() })),
    /** The largest part of the app fee this wallet may give out as a leader. Null when the owner's settings are not complete. */
    leaderPart: leaderPartSchema.nullable().default(null),
    /** The desk, on the terms this member accepted. */
    memberOf: inviteSchema.nullable(),
    /** Newer terms that wait for a yes. No order goes out until then. */
    termsToAccept: versionedTermsSchema.nullable(),
    /** The maximum fee has to be signed (again) before trading. */
    approvalNeeded: z.boolean(),
    /** The maximum that Hyperliquid held when we last read it, some minutes ago at most. Show the time with it. Null: not read yet. */
    approvalHeld: z.object({ maximumFeePercent: z.string(), readAt: instantString }).nullable(),
    /** They are in, and their wallet has no money at the exchange yet. It takes no fee approval before that. */
    needsDeposit: z.boolean(),
    approvalStillToSign: approvalRequestSchema.nullable(),
    orders: z.array(orderSchema),
  }),
});

export const PARTNER_DESK_INVITE = defineProcedure({
  name: 'partnerDesk.invites.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/invites/:code',
  params: z.object({ code: z.string() }),
  access: { caller: 'public' },
  refusals: refusalsOf('invite.not_found', 'caller.too_many_requests'),
  output: inviteSchema,
});

export const PARTNER_DESK_JOIN = defineProcedure({
  name: 'partnerDesk.members.join',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/members',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'member.only_in_the_app',
    'invite.not_found',
    'invite.terms_changed',
    'member.earns_from_desk',
    'member.already_in_a_desk',
    'member.place_taken',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  /** `splitVersion` names the terms the member saw. If they changed since, joining is refused. */
  input: z.object({
    inviteCode: z.string().min(1).max(64),
    splitVersion: z.number().int().positive(),
    walletChainId: z.number().int().positive().optional(),
    /** The mark of the post whose link they opened, if it had one. */
    trade: postMark.optional(),
    /** In practice alone: this is one of the people who aren't real, and this is their place among them. Each place is taken once. */
    madeUp: z.number().int().min(1).max(MADE_UP_PEOPLE).optional(),
  }),
  output: membershipSchema,
  samples: [
    { verdict: 'accept', input: { inviteCode: 'abc123', splitVersion: 1 } },
    { verdict: 'accept', input: { inviteCode: 'abc123', splitVersion: 1, trade: 'k7Qd' } },
    { verdict: 'refuse', input: { inviteCode: 'abc123', splitVersion: 1, trade: 'a wallet' } },
    { verdict: 'refuse', input: { inviteCode: 'abc123', splitVersion: 1, madeUp: 7 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const PARTNER_DESK_APPROVE = defineProcedure({
  name: 'partnerDesk.members.approve',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/members/me/approval',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'approval.not_found',
    'approval.signature_wrong',
    'approval.attempt_old',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({ approvalId: uuidString, signature: signatureString, attempt: attemptNumber }),
  output: approvalResultSchema,
  samples: [
    { verdict: 'accept', input: { approvalId: SAMPLE_ID, signature: SAMPLE_SIGNATURE } },
    { verdict: 'refuse', input: { approvalId: 'x', signature: SAMPLE_SIGNATURE } },
  ],
});

/** Says yes to a changed split. Until then `prepare` refuses with `split.not_accepted` and shows the old and the new terms. */
export const PARTNER_DESK_ACCEPT_SPLIT = defineProcedure({
  name: 'partnerDesk.members.acceptSplit',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/members/me/split',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'member.only_in_the_app',
    'account.not_on_venue',
    'member.not_in_a_desk',
    'invite.terms_changed',
    'wallet.not_a_test_network',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({ splitVersion: z.number().int().positive(), walletChainId: z.number().int().positive().optional() }),
  output: membershipSchema,
  samples: [
    { verdict: 'accept', input: { splitVersion: 2 } },
    { verdict: 'refuse', input: {} },
  ],
});

/** The recorded calls know GET and POST only, so leaving is a POST. */
export const PARTNER_DESK_LEAVE = defineProcedure({
  name: 'partnerDesk.members.leave',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/members/me/leave',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf('request.invalid', 'session.required', 'member.not_in_a_desk', 'venue.unavailable', 'owner.request_share_unset'),
  input: z.object({ walletChainId: z.number().int().positive().optional() }),
  /** Without an approval there is no fee at the exchange to end: they left before they had money there. */
  output: z.object({ deskId: uuidString, leftAt: z.string(), approval: approvalRequestSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { walletChainId: '1' } },
  ],
});

/** Needs the header `Idempotency-Key`. */
export const PARTNER_DESK_PREPARE_ORDER = defineProcedure({
  name: 'partnerDesk.orders.prepare',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders/prepare',
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'member.only_in_the_app',
    'idempotency.key_missing',
    'idempotency.key_reused',
    'member.not_in_a_desk',
    'member.earns_from_desk',
    'split.not_accepted',
    'order.too_many_prepared',
    'account.too_many_requests',
    'approval.too_low',
    'approval.too_high',
    'builder.below_minimum',
    'builder.wrong_account_mode',
    'fee.above_venue_cap',
    'order.market_unknown',
    'order.size_invalid',
    'order.price_invalid',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: prepareOrderSchema,
  output: preparedOrderSchema,
  samples: [
    { verdict: 'accept', input: { coin: 'BTC', side: 'buy', size: '0.01', limitPrice: '45000', tif: 'Ioc', reduceOnly: false } },
    { verdict: 'refuse', input: { coin: 'BTC', side: 'buy', size: 0.01, limitPrice: '45000', tif: 'Ioc', reduceOnly: false } },
  ],
});

export const PARTNER_DESK_SUBMIT_ORDER = defineProcedure({
  name: 'partnerDesk.orders.submit',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/orders/:id/submit',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'member.only_in_the_app',
    'order.not_found',
    'order.expired',
    'order.signature_wrong',
    'order.attempt_old',
    'order.signer_not_yours',
    'member.not_in_a_desk',
    'approval.too_low',
    'approval.too_high',
    'builder.below_minimum',
    'builder.wrong_account_mode',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({ signature: signatureString, attempt: attemptNumber }),
  output: orderSchema,
  samples: [
    { verdict: 'accept', input: { signature: SAMPLE_SIGNATURE } },
    { verdict: 'refuse', input: { signature: 'x' } },
  ],
});

export const PARTNER_DESK_READ_ORDER = defineProcedure({
  name: 'partnerDesk.orders.read',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/orders/:id',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf('session.required', 'order.not_found'),
  output: orderSchema,
});

/**
 * `from`, `to` and `format` travel in the query: UTC dates, one whole day or one whole month, and `to` is not included. Without them it is
 * yesterday, or today on the desk's first day. `format=csv` answers the same as text/csv.
 */
export const PARTNER_DESK_STATEMENT = defineProcedure({
  name: 'partnerDesk.desks.statement',
  service,
  transport: 'http',
  method: 'GET',
  path: '/v1/desks/:id/statement',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'request.invalid',
    'session.required',
    'desk.not_found',
    'desk.not_yours',
    'statement.period_invalid',
    'statement.version_unknown',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  input: z.object({
    from: z.string().max(10).optional(),
    to: z.string().max(10).optional(),
    format: z.enum(['json', 'csv']).optional(),
    version: z
      .string()
      .regex(/^[1-9][0-9]{0,5}$/)
      .optional(),
  }),
  output: statementSchema,
  samples: [
    { verdict: 'accept', input: { from: '2026-12-01', to: '2026-12-02' } },
    { verdict: 'refuse', input: { format: 'pdf' } },
  ],
});

/**
 * In practice alone, where the money isn't real: closes the day so far, by the same count that closes it at night, once for each desk and
 * UTC day. What is traded afterwards is counted when the whole day closes. A day that is over and still waits for its hour is closed first,
 * and leaves today's own close unused. The answer is the statement of the day it closed, `open` while it is still being counted. Asked
 * again, it gives the same one back.
 */
export const PARTNER_DESK_CLOSE_TODAY = defineProcedure({
  name: 'partnerDesk.desks.closeToday',
  service,
  transport: 'http',
  method: 'POST',
  path: '/v1/desks/:id/close-today',
  params: deskParams,
  access: signedIn,
  refusals: refusalsOf(
    'session.required',
    'desk.not_found',
    'desk.not_yours',
    'statement.closes_by_itself',
    'venue.unavailable',
    'owner.request_share_unset',
  ),
  output: statementSchema,
});

export const PARTNER_DESK_HEALTH = defineProcedure({
  name: 'partnerDesk.health',
  service,
  transport: 'http',
  method: 'GET',
  path: '/health',
  access: { caller: 'public' },
  output: healthSchema,
});

export const PARTNER_DESK_READY = defineProcedure({
  name: 'partnerDesk.ready',
  service,
  transport: 'http',
  method: 'GET',
  path: '/ready',
  access: { caller: 'public' },
  output: readySchema,
});

import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { createTicketWireInputSchema, supportCommentSchema, supportTicketSchema } from './support.js';
import { supportLinkedFactsSchema, SUPPORT_LINKED_KINDS } from './support-read-grants.js';
import { supportExpectedSequenceSchema } from './support-workspace.js';

const STATUS = {
  'support.not_found': 'NOT_FOUND',
  'support.client_request_id_required': 'BAD_REQUEST',
  'support.idempotency_conflict': 'CONFLICT',
  'support.stale_ticket': 'CONFLICT',
  'support.category_unknown': 'BAD_REQUEST',
  'support.category_guided': 'BAD_REQUEST',
  'support.form_unknown': 'BAD_REQUEST',
  'support.field_value_invalid': 'BAD_REQUEST',
  'support.comment_secret_refused': 'BAD_REQUEST',
  'support.headers_not_allowed': 'BAD_REQUEST',
  'support.follow_up_invalid': 'PRECONDITION_FAILED',
  'support.fraud_report_key_required': 'PRECONDITION_FAILED',
  'support.fraud_route_missing': 'PRECONDITION_FAILED',
  'support.fraud_route_unset': 'PRECONDITION_FAILED',
  'support.comment.terminal': 'PRECONDITION_FAILED',
  'support.comment_cap_reached': 'PRECONDITION_FAILED',
  'support.comment_cap_unset': 'PRECONDITION_FAILED',
  'support.macro_placeholder_blank': 'BAD_REQUEST',
  'support.list_mine_limit_unset': 'PRECONDITION_FAILED',
  'support.list_comments_limit_unset': 'PRECONDITION_FAILED',
  'support.list_events_limit_unset': 'PRECONDITION_FAILED',
  'support.list_kb_limit_unset': 'PRECONDITION_FAILED',
  'support.list_attachments_limit_unset': 'PRECONDITION_FAILED',
  'support.search_query_too_long': 'BAD_REQUEST',
  'support.kb_invalid': 'BAD_REQUEST',
  'support.kb_vendor_name': 'BAD_REQUEST',
  'support.kb_version_unknown': 'PRECONDITION_FAILED',
  'support.kb.not_published': 'PRECONDITION_FAILED',
  'support.feedback_comment_too_long': 'BAD_REQUEST',
  'support.feedback_rate_exceeded': 'TOO_MANY_REQUESTS',
  'support.feedback_rate_limit_unset': 'PRECONDITION_FAILED',
  'support.feedback_request_invalid': 'BAD_REQUEST',
  'support.settle.refused': 'PRECONDITION_FAILED',
  'support.transition_same_status': 'PRECONDITION_FAILED',
  'support.transition_illegal': 'PRECONDITION_FAILED',
  'support.already_rated': 'CONFLICT',
  'support.rate_note_too_long': 'BAD_REQUEST',
  'support.rate_score_out_of_range': 'BAD_REQUEST',
  'support.rate_status_refused': 'PRECONDITION_FAILED',
  'support.attachment_body_invalid': 'BAD_REQUEST',
  'support.attachment_type_refused': 'BAD_REQUEST',
  'support.attachment_count_reached': 'PRECONDITION_FAILED',
  'support.attachment_count_unset': 'PRECONDITION_FAILED',
  'support.attachment_scan_refused': 'PRECONDITION_FAILED',
  'support.attachment_scan_unknown': 'PRECONDITION_FAILED',
  'support.attachment_too_large': 'PRECONDITION_FAILED',
  'support.attachments_unconfigured': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const READ = { caller: 'scope', scope: 'support:read' } as const;
const WRITE = { caller: 'scope', scope: 'support:write' } as const;
const PUBLIC = { caller: 'public' } as const;
const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;

const TICKET = '11111111-1111-4111-8111-111111111111';
const ticketId = z.string().guid();
const clientRequestId = z.string().min(1).max(200);
const limit = z.number().int().positive().max(500).optional();
const TICKET_INPUT_SAMPLES = [
  { verdict: 'accept', input: { ticketId: TICKET } },
  { verdict: 'refuse', input: { ticketId: 'not-a-ticket' } },
  { verdict: 'refuse', input: {} },
] as const;

const supportRatingSchema = z.object({
  ticketId: z.string().guid(),
  userId: z.string().guid(),
  score: z.number().int(),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
});

export const SUPPORT_CREATE = defineProcedure({
  ...base,
  name: 'support.create',
  kind: 'mutation',
  path: 'create',
  access: WRITE,
  refusals: refuse(
    'support.category_unknown',
    'support.category_guided',
    'support.form_unknown',
    'support.field_value_invalid',
    'support.comment_secret_refused',
    'support.headers_not_allowed',
    'support.follow_up_invalid',
    'support.fraud_report_key_required',
    'support.fraud_route_missing',
    'support.fraud_route_unset',
    'support.idempotency_conflict',
    'support.not_found',
  ),
  input: createTicketWireInputSchema,
  output: supportTicketSchema,
  samples: [
    { verdict: 'accept', input: { category: 'account', subject: 'Locked out', body: 'I cannot sign in.', clientRequestId: 'create:1' } },
    { verdict: 'refuse', input: { category: 'account', subject: '', body: 'I cannot sign in.' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const SUPPORT_LIST_MINE = defineProcedure({
  ...base,
  name: 'support.listMine',
  kind: 'query',
  path: 'listMine',
  access: READ,
  refusals: refuse('support.list_mine_limit_unset'),
  input: z.object({ limit }).optional(),
  output: z.array(supportTicketSchema),
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const SUPPORT_GET = defineProcedure({
  ...base,
  name: 'support.get',
  kind: 'query',
  path: 'get',
  access: READ,
  refusals: refuse('support.not_found'),
  input: z.object({ ticketId }),
  output: supportTicketSchema,
  samples: TICKET_INPUT_SAMPLES,
});

export const SUPPORT_COMMENT = defineProcedure({
  ...base,
  name: 'support.comment',
  kind: 'mutation',
  path: 'comment',
  access: WRITE,
  refusals: refuse(
    'support.client_request_id_required',
    'support.comment.terminal',
    'support.comment_cap_reached',
    'support.comment_cap_unset',
    'support.comment_secret_refused',
    'support.idempotency_conflict',
    'support.macro_placeholder_blank',
    'support.not_found',
    'support.stale_ticket',
  ),
  input: z.object({
    ticketId,
    body: z.string().min(1).max(10_000),
    clientRequestId: clientRequestId.optional(),
    expectedSequence: supportExpectedSequenceSchema.optional(),
  }),
  output: supportCommentSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, body: 'Thanks', clientRequestId: 'reply:1' } },
    { verdict: 'refuse', input: { ticketId: TICKET, body: '' } },
  ],
});

export const SUPPORT_LIST_COMMENTS = defineProcedure({
  ...base,
  name: 'support.listComments',
  kind: 'query',
  path: 'listComments',
  access: READ,
  refusals: refuse('support.list_comments_limit_unset', 'support.not_found'),
  input: z.object({ ticketId, limit }),
  output: z.array(supportCommentSchema),
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, limit: 50 } },
    { verdict: 'refuse', input: { ticketId: TICKET, limit: 501 } },
  ],
});

export const SUPPORT_CLOSE = defineProcedure({
  ...base,
  name: 'support.close',
  kind: 'mutation',
  path: 'close',
  access: WRITE,
  refusals: refuse(
    'support.client_request_id_required',
    'support.not_found',
    'support.settle.refused',
    'support.transition_same_status',
    'support.transition_illegal',
  ),
  input: z.object({ ticketId, clientRequestId }),
  output: supportTicketSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, clientRequestId: 'close:1' } },
    { verdict: 'refuse', input: { ticketId: TICKET } },
  ],
});

export const SUPPORT_RATE = defineProcedure({
  ...base,
  name: 'support.rate',
  kind: 'mutation',
  path: 'rate',
  access: WRITE,
  refusals: refuse(
    'support.already_rated',
    'support.client_request_id_required',
    'support.not_found',
    'support.rate_note_too_long',
    'support.rate_score_out_of_range',
    'support.rate_status_refused',
  ),
  input: z.object({ ticketId, score: z.number().int(), note: z.string().max(500).optional(), clientRequestId }),
  output: supportRatingSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, score: 5, clientRequestId: 'rate:1' } },
    { verdict: 'refuse', input: { ticketId: TICKET, score: 4.5, clientRequestId: 'rate:1' } },
  ],
});

export const SUPPORT_RATING = defineProcedure({
  ...base,
  name: 'support.rating',
  kind: 'query',
  path: 'rating',
  access: READ,
  refusals: refuse('support.not_found'),
  input: z.object({ ticketId }),
  output: supportRatingSchema.nullable(),
  samples: TICKET_INPUT_SAMPLES,
});

const supportMyLinkedRecordSchema = z
  .object({
    kind: z.enum(SUPPORT_LINKED_KINDS),
    recordId: z.string().min(3).max(200),
    linkedAt: z.string().datetime(),
    facts: supportLinkedFactsSchema.nullable(),
  })
  .strict();
export type SupportMyLinkedRecord = z.infer<typeof supportMyLinkedRecordSchema>;

/** External: The customer's own orders, deposits and withdrawals the team linked to this request, with what their venue account says of each now. `facts` is null while that could not be read. */
export const SUPPORT_MY_LINKED_RECORDS = defineProcedure({
  ...base,
  name: 'support.myLinkedRecords',
  kind: 'query',
  path: 'myLinkedRecords',
  access: READ,
  refusals: refuse('support.not_found'),
  input: z.object({ ticketId }),
  output: z.array(supportMyLinkedRecordSchema),
  samples: TICKET_INPUT_SAMPLES,
});

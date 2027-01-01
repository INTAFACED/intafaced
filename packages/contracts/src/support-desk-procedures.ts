import { z } from 'zod';
import { defineProcedure, NO_INPUT, type Refusals, type RefusalStatus } from './procedure.js';
import { supportTicketSchema, supportTicketStatusSchema } from './support.js';
import { supportExpectedSequenceSchema } from './support-workspace.js';
export const SUPPORT_TICKET_LINK_KINDS = ['order', 'withdrawal', 'deposit'] as const;

const STATUS = {
  'support.not_found': 'NOT_FOUND',
  'support.not_lead': 'FORBIDDEN',
  'support.not_staff': 'FORBIDDEN',
  'support.idempotency_conflict': 'CONFLICT',
  'support.stale_ticket': 'CONFLICT',
  'support.client_request_id_required': 'BAD_REQUEST',
  'support.comment_secret_refused': 'BAD_REQUEST',
  'support.label_invalid': 'BAD_REQUEST',
  'support.claim.not_found': 'NOT_FOUND',
  'support.claim.not_queueable': 'PRECONDITION_FAILED',
  'support.claim.already_claimed': 'CONFLICT',
  'support.claim.invalid_operator': 'PRECONDITION_FAILED',
  'support.claim.not_assignee': 'BAD_REQUEST',
  'support.claim.queue_empty': 'PRECONDITION_FAILED',
  'support.release.not_found': 'NOT_FOUND',
  'support.release.not_queueable': 'PRECONDITION_FAILED',
  'support.release.already_claimed': 'BAD_REQUEST',
  'support.release.invalid_operator': 'BAD_REQUEST',
  'support.release.not_assignee': 'FORBIDDEN',
  'support.assign.not_found': 'NOT_FOUND',
  'support.assign.not_queueable': 'PRECONDITION_FAILED',
  'support.assign.already_claimed': 'BAD_REQUEST',
  'support.assign.invalid_operator': 'BAD_REQUEST',
  'support.assign.not_assignee': 'BAD_REQUEST',
  'support.identity_grounding_unwired': 'PRECONDITION_FAILED',
  'support.rating_window_invalid': 'PRECONDITION_FAILED',
  'support.comment.terminal': 'PRECONDITION_FAILED',
  'support.comment_cap_reached': 'PRECONDITION_FAILED',
  'support.comment_cap_unset': 'PRECONDITION_FAILED',
  'support.note_empty': 'BAD_REQUEST',
  'support.hold_reason_required': 'PRECONDITION_FAILED',
  'support.settle.refused': 'PRECONDITION_FAILED',
  'support.transition_illegal': 'PRECONDITION_FAILED',
  'support.transition_same_status': 'PRECONDITION_FAILED',
  'support.escalation.terminal': 'PRECONDITION_FAILED',
  'support.case_file.ungrounded': 'PRECONDITION_FAILED',
  'support.case_file.empty_summary': 'PRECONDITION_FAILED',
  'support.property_invalid': 'BAD_REQUEST',
  'support.ticket_closed': 'PRECONDITION_FAILED',
  'support.merge_not_allowed': 'PRECONDITION_FAILED',
  'support.merge_same_ticket': 'PRECONDITION_FAILED',
  'support.bulk_cap_unset': 'PRECONDITION_FAILED',
  'support.bulk_too_large': 'BAD_REQUEST',
  'support.group_name_taken': 'CONFLICT',
  'support.group_unknown': 'NOT_FOUND',
  'support.group_member_duplicate': 'CONFLICT',
  'support.availability_invalid': 'BAD_REQUEST',
  'support.heartbeat_window_unset': 'PRECONDITION_FAILED',
  'support.routing_mode_invalid': 'BAD_REQUEST',
  'support.capacity_invalid': 'BAD_REQUEST',
  'support.skill_invalid': 'BAD_REQUEST',
  'support.macro_not_found': 'NOT_FOUND',
  'support.macro_revision_stale': 'CONFLICT',
  'support.macro_placeholder_blank': 'BAD_REQUEST',
  'support.list_kb_limit_unset': 'PRECONDITION_FAILED',
  'support.kb_invalid': 'BAD_REQUEST',
  'support.kb_revision_stale': 'CONFLICT',
  'support.kb_section_unknown': 'PRECONDITION_FAILED',
  'support.kb_vendor_name': 'BAD_REQUEST',
  'support.kb_version_unknown': 'PRECONDITION_FAILED',
  'support.kb_audience_invalid': 'BAD_REQUEST',
  'support.link_record_not_owned': 'PRECONDITION_FAILED',
  'support.link_record_unverifiable': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const CLAIM = [
  'support.claim.not_found',
  'support.claim.not_queueable',
  'support.claim.already_claimed',
  'support.claim.invalid_operator',
  'support.claim.not_assignee',
] as const;
const RELEASE = [
  'support.release.not_found',
  'support.release.not_queueable',
  'support.release.already_claimed',
  'support.release.invalid_operator',
  'support.release.not_assignee',
] as const;
const TRANSITION = [
  'support.transition_illegal',
  'support.transition_same_status',
  'support.settle.refused',
  'support.hold_reason_required',
] as const;

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;
const OPS = { caller: 'scope', scope: 'support:ops' } as const;
const TICKET = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const guid = z.string().guid();
const pageSize = z.number().int().positive().max(500).optional();

const availability = z.enum(['online', 'busy', 'offline']);
const groupRef = z.object({ id: z.string(), name: z.string() });

export const supportDeskGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdBy: z.string(),
  createdAt: z.string(),
  memberIds: z.array(z.string()),
});
export const supportDeskScopeSchema = z.object({ restricted: z.boolean(), groups: z.array(groupRef), seesAllGroups: z.boolean() });
export const supportGroupLogSchema = z.array(
  z.object({ groupId: z.string(), action: z.string(), subject: z.string().nullable(), by: z.string(), at: z.string() }),
);
const skill = z.string().trim().min(1).max(40);

export const supportTicketLinkSchema = z.object({
  ticketId: z.string(),
  kind: z.enum(SUPPORT_TICKET_LINK_KINDS),
  recordId: z.string(),
  recoveryRequired: z.boolean(),
  linkedBy: z.string(),
  linkedAt: z.string(),
});

export const SUPPORT_DESK_TICKET_LINKS = defineProcedure({
  ...base,
  name: 'support.ticketLinks',
  kind: 'query',
  path: 'ticketLinks',
  access: OPS,
  refusals: refuse('support.not_found'),
  input: z.object({ ticketId: guid }).strict(),
  output: z.array(supportTicketLinkSchema),
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET } },
    { verdict: 'refuse', input: { ticketId: TICKET, kind: 'order' } },
  ],
});

export const SUPPORT_DESK_LINK_RECORD = defineProcedure({
  ...base,
  name: 'support.linkRecord',
  kind: 'mutation',
  path: 'linkRecord',
  access: OPS,
  refusals: refuse('support.not_found', 'support.ticket_closed', 'support.link_record_not_owned', 'support.link_record_unverifiable'),
  input: z.object({ ticketId: guid, kind: z.enum(SUPPORT_TICKET_LINK_KINDS), recordId: z.string().min(1).max(200) }).strict(),
  output: supportTicketLinkSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, kind: 'withdrawal', recordId: 'withdraw:0xabc:1' } },
    { verdict: 'refuse', input: { ticketId: TICKET, kind: 'card', recordId: 'x' } },
  ],
});

export const SUPPORT_DESK_SET_STATUS = defineProcedure({
  ...base,
  name: 'support.setStatus',
  kind: 'mutation',
  path: 'setStatus',
  access: OPS,
  refusals: refuse(...TRANSITION, 'support.comment_secret_refused', 'support.not_found', 'support.stale_ticket'),
  input: z.object({
    ticketId: guid,
    status: supportTicketStatusSchema,
    note: z.string().min(1).max(500).optional(),
    expectedSequence: supportExpectedSequenceSchema.optional(),
  }),
  output: supportTicketSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, status: 'pending' } },
    { verdict: 'refuse', input: { ticketId: TICKET, status: 'deleted' } },
  ],
});

export const SUPPORT_DESK_GROUPS_LIST = defineProcedure({
  ...base,
  name: 'support.groupsList',
  kind: 'query',
  path: 'groupsList',
  access: OPS,
  refusals: refuse(),
  input: NO_INPUT,
  output: z.array(supportDeskGroupSchema),
  samples: [{ verdict: 'accept' }],
});

export const SUPPORT_DESK_SCOPE = defineProcedure({
  ...base,
  name: 'support.deskScope',
  kind: 'query',
  path: 'deskScope',
  access: OPS,
  refusals: refuse(),
  input: NO_INPUT,
  output: supportDeskScopeSchema,
  samples: [{ verdict: 'accept' }],
});

export const SUPPORT_DESK_GROUPS_SAVE = defineProcedure({
  ...base,
  name: 'support.groupsSave',
  kind: 'mutation',
  path: 'groupsSave',
  access: OPS,
  refusals: refuse('support.group_name_taken', 'support.group_unknown', 'support.idempotency_conflict', 'support.not_lead'),
  input: z.object({ groupId: guid.optional(), name: z.string().trim().min(1).max(80), idempotencyKey: z.string().min(8).max(200) }),
  output: supportDeskGroupSchema,
  samples: [
    { verdict: 'accept', input: { name: 'Deposits', idempotencyKey: 'group:deposits:1' } },
    { verdict: 'refuse', input: { name: 'Deposits', idempotencyKey: 'short' } },
  ],
});

export const SUPPORT_DESK_GROUPS_ADD_MEMBER = defineProcedure({
  ...base,
  name: 'support.groupsAddMember',
  kind: 'mutation',
  path: 'groupsAddMember',
  access: OPS,
  refusals: refuse('support.group_member_duplicate', 'support.group_unknown', 'support.not_lead', 'support.not_staff'),
  input: z.object({ groupId: guid, userId: guid }),
  output: supportDeskGroupSchema,
  samples: [
    { verdict: 'accept', input: { groupId: TICKET, userId: OTHER } },
    { verdict: 'refuse', input: { groupId: TICKET } },
  ],
});

export const SUPPORT_DESK_GROUPS_REMOVE_MEMBER = defineProcedure({
  ...base,
  name: 'support.groupsRemoveMember',
  kind: 'mutation',
  path: 'groupsRemoveMember',
  access: OPS,
  refusals: refuse('support.group_unknown', 'support.not_lead'),
  input: z.object({ groupId: guid, userId: guid }),
  output: supportDeskGroupSchema,
  samples: [
    { verdict: 'accept', input: { groupId: TICKET, userId: OTHER } },
    { verdict: 'refuse', input: { groupId: TICKET, userId: 'someone' } },
  ],
});

export const SUPPORT_DESK_GROUPS_LOG = defineProcedure({
  ...base,
  name: 'support.groupsLog',
  kind: 'query',
  path: 'groupsLog',
  access: OPS,
  refusals: refuse('support.group_unknown', 'support.not_staff'),
  input: z.object({ groupId: guid }),
  output: supportGroupLogSchema,
  samples: [
    { verdict: 'accept', input: { groupId: TICKET } },
    { verdict: 'refuse', input: {} },
  ],
});

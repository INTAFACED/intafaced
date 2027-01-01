import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import { supportDisclosureSchema } from './support-read-grants.js';
import {
  supportDisclosureReadInputSchema,
  supportRecordVerificationCheckInputSchema,
  supportTicketOnlyInputSchema,
  supportVerificationCheckSchema,
  supportVerificationChecksSchema,
} from './support-verification-checks.js';

const STATUS = {
  'support.not_found': 'NOT_FOUND',
  'support.ticket_closed': 'PRECONDITION_FAILED',
  'support.kb_title_blank': 'BAD_REQUEST',
  'support.kb_title_invalid': 'BAD_REQUEST',
  'support.kb_body_invalid': 'BAD_REQUEST',
  'support.kb_vendor_name': 'BAD_REQUEST',
  'support.kb_template_unknown': 'BAD_REQUEST',
  'support.kb_section_unknown': 'PRECONDITION_FAILED',
  'support.kb_revision_stale': 'CONFLICT',
  'support.kb_draft_unknown': 'NOT_FOUND',
  'support.kb_same_operator': 'FORBIDDEN',
  'support.kb_not_in_review': 'PRECONDITION_FAILED',
  'support.kb_not_approved': 'PRECONDITION_FAILED',
  'support.kb_already_in_review': 'PRECONDITION_FAILED',
  'support.kb_template_revision_stale': 'CONFLICT',
  'support.attachments_unconfigured': 'PRECONDITION_FAILED',
  'support.attachment_body_invalid': 'BAD_REQUEST',
  'support.attachment_type_refused': 'BAD_REQUEST',
  'support.attachment_too_large': 'PRECONDITION_FAILED',
  'support.attachment_count_unset': 'PRECONDITION_FAILED',
  'support.attachment_count_reached': 'PRECONDITION_FAILED',
  'support.attachment_scan_refused': 'PRECONDITION_FAILED',
  'support.attachment_scan_unknown': 'PRECONDITION_FAILED',
  'support.client_request_id_required': 'BAD_REQUEST',
  'support.verification_checks_required': 'PRECONDITION_FAILED',
  'support.verification_mismatch': 'BAD_REQUEST',
  'support.disclosure_unwired': 'PRECONDITION_FAILED',
  'support.verification_attempts_unset': 'PRECONDITION_FAILED',
  'support.verification_attempts_exhausted': 'TOO_MANY_REQUESTS',
  'support.read_grant_required': 'PRECONDITION_FAILED',
  'support.read_withdrawal_unlinked': 'PRECONDITION_FAILED',
  'action_approval.missing': 'PRECONDITION_FAILED',
  'action_approval.consume_failed': 'PRECONDITION_FAILED',
  'action_approval.identity_unwired': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));
const FILES = [
  'support.not_found',
  'support.attachments_unconfigured',
  'support.attachment_scan_refused',
  'support.attachment_scan_unknown',
] as const;
const GATE = [
  'support.not_found',
  'support.ticket_closed',
  'support.read_grant_required',
  'support.read_withdrawal_unlinked',
  'support.disclosure_unwired',
] as const;

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;
const PUBLIC = { caller: 'public' } as const;
const DESK = { caller: 'scope', scope: 'support:ops' } as const;
const TICKET = '11111111-1111-4111-8111-111111111111';
const FILE = '22222222-2222-4222-8222-222222222222';

export const SUPPORT_DESK_VERIFICATION_CHECKS = defineProcedure({
  ...base,
  name: 'support.verificationChecks',
  kind: 'query',
  path: 'verificationChecks',
  access: DESK,
  refusals: refuse('support.not_found'),
  input: supportTicketOnlyInputSchema,
  output: supportVerificationChecksSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET } },
    { verdict: 'refuse', input: { ticketId: TICKET, userId: TICKET } },
  ],
});

export const SUPPORT_DESK_RECORD_VERIFICATION_CHECK = defineProcedure({
  ...base,
  name: 'support.recordVerificationCheck',
  kind: 'mutation',
  path: 'recordVerificationCheck',
  access: DESK,
  refusals: refuse(
    'support.not_found',
    'support.ticket_closed',
    'support.verification_mismatch',
    'support.verification_attempts_unset',
    'support.verification_attempts_exhausted',
    'support.disclosure_unwired',
  ),
  input: supportRecordVerificationCheckInputSchema,
  output: supportVerificationCheckSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, kind: 'client_order_id', value: 'order-1' } },
    { verdict: 'refuse', input: { ticketId: TICKET, kind: 'withdrawal_id', value: 'order-1' } },
  ],
});

export const SUPPORT_DESK_READ_DISCLOSURE = defineProcedure({
  ...base,
  name: 'support.readDisclosure',
  kind: 'query',
  path: 'readDisclosure',
  access: DESK,
  refusals: refuse(...GATE),
  input: supportDisclosureReadInputSchema,
  output: supportDisclosureSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, kind: 'balance' } },
    { verdict: 'refuse', input: { ticketId: TICKET, kind: 'password' } },
  ],
});

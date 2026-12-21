import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { amountString } from './bank-earn-procedures.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

export const PERSONAL_REFUND_ASK_STATUSES = ['open', 'declined', 'cancelled', 'refunded'] as const;
export const PERSONAL_REFUND_STATES = ['not_refunded', 'partly_refunded', 'refunded', 'returned'] as const;
const askStatus = z.enum(PERSONAL_REFUND_ASK_STATUSES);

export const personalRefundAskSchema = z.object({
  askId: z.string().guid(),
  transferId: z.string(),
  askerUserId: z.string(),
  recipientUserId: z.string(),
  assetId: assetIdSchema,
  amount: amountString,
  note: z.string().nullable(),
  status: askStatus,
  refundId: z.string().nullable(),
  declineNote: z.string().nullable(),
  createdAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable(),
});
export type PersonalRefundAsk = z.output<typeof personalRefundAskSchema>;

export const personalRefundSchema = z.object({
  refundId: z.string(),
  transferId: z.string(),
  sequence: z.number().int().min(1),
  amount: amountString,
  assetId: assetIdSchema,
  status: z.enum(['confirming', 'completed']),
  ledgerTxId: z.string().nullable(),
  askId: z.string().guid().nullable(),
  note: z.string().nullable(),
  createdAt: z.string().datetime(),
  postedAt: z.string().datetime().nullable(),
});
export type PersonalRefund = z.output<typeof personalRefundSchema>;

export const personalRefundPaymentSchema = z.object({
  transferId: z.string(),
  role: z.enum(['sender', 'recipient']),
  assetId: assetIdSchema,
  amount: amountString,
  received: amountString,
  refunded: amountString,
  confirming: amountString,
  refundable: amountString,
  state: z.enum(PERSONAL_REFUND_STATES),
  nextSequence: z.number().int().min(1),
  blocker: z.enum(['bank.partner_path_not_built', 'bank.personal_refund_on_hold']).nullable(),
  refunds: z.array(personalRefundSchema),
  asks: z.array(personalRefundAskSchema),
});
export type PersonalRefundPayment = z.output<typeof personalRefundPaymentSchema>;

const STATUS = {
  'bank.personal_transfer_not_found': 'NOT_FOUND',
  'bank.personal_refund_not_found': 'NOT_FOUND',
  'bank.personal_refund_exceeds_received': 'CONFLICT',
  'bank.personal_refund_nothing_left': 'CONFLICT',
  'bank.personal_refund_sequence': 'CONFLICT',
  'bank.personal_refund_conflict': 'CONFLICT',
  'bank.personal_refund_ask_open': 'CONFLICT',
  'bank.personal_refund_ask_closed': 'CONFLICT',
  'bank.personal_refund_on_hold': 'CONFLICT',
  'bank.personal_refund_unconfirmed': 'SERVICE_UNAVAILABLE',
  'bank.personal_refund_list_limit_unset': 'BAD_REQUEST',
  'bank.personal_note_invalid': 'BAD_REQUEST',
  'bank.validation_failed': 'BAD_REQUEST',
  'bank.partner_path_not_built': 'PRECONDITION_FAILED',
  'bank.no_partner_bank': 'PRECONDITION_FAILED',
  'bank.insufficient_funds': 'BAD_REQUEST',
  'bank.recipient_cannot_receive': 'PRECONDITION_FAILED',
  'bank.recipient_check_unavailable': 'SERVICE_UNAVAILABLE',
  'bank.sender_cannot_send': 'PRECONDITION_FAILED',
  'bank.space_not_found': 'NOT_FOUND',
  'bank.space_locked': 'CONFLICT',
  'bank.security_locked': 'PRECONDITION_FAILED',
  'bank.security_lock_unavailable': 'SERVICE_UNAVAILABLE',
  'bank.kyc_gates_unavailable': 'SERVICE_UNAVAILABLE',
  'bank.step_up_required': 'PRECONDITION_FAILED',
  'bank.step_up_mismatch': 'PRECONDITION_FAILED',
  'bank.step_up_used': 'PRECONDITION_FAILED',
  'bank.step_up_unavailable': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'bank:read', module: 'bank' } as const;
const WRITE = { caller: 'scope', scope: 'bank:write', module: 'bank' } as const;
const TRANSFER_ID = 'send-2026-12-20-0001';
const ASK_ID = 'c4d5e6f7-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const transferId = z.string().min(8).max(64);
const note = z.string().max(140).optional();
const byAsk = z.object({ askId: z.string().guid() });

export const BANK_PERSONAL_REFUND_ASK = defineProcedure({
  ...base,
  name: 'bank.personalRefund.ask',
  kind: 'mutation',
  path: 'personalRefund.ask',
  access: WRITE,
  refusals: refuse(
    'bank.personal_transfer_not_found',
    'bank.partner_path_not_built',
    'bank.personal_refund_on_hold',
    'bank.personal_refund_nothing_left',
    'bank.personal_refund_exceeds_received',
    'bank.personal_refund_ask_open',
    'bank.personal_refund_conflict',
    'bank.personal_note_invalid',
    'bank.validation_failed',
  ),
  input: z.object({
    transferId,
    amount: amountString.optional(),
    note,
    idempotencyKey: z.string().min(8).max(64),
  }),
  output: personalRefundAskSchema,
  samples: [
    { verdict: 'accept', input: { transferId: TRANSFER_ID, idempotencyKey: 'refund-ask-0001' } },
    { verdict: 'accept', input: { transferId: TRANSFER_ID, amount: '2.5', note: 'Paid twice', idempotencyKey: 'refund-ask-0002' } },
    { verdict: 'refuse', input: { transferId: TRANSFER_ID, amount: '-1', idempotencyKey: 'refund-ask-0003' } },
    { verdict: 'refuse', input: { transferId: TRANSFER_ID, idempotencyKey: 'short' } },
  ],
});

export const BANK_PERSONAL_REFUND_CANCEL = defineProcedure({
  ...base,
  name: 'bank.personalRefund.cancel',
  kind: 'mutation',
  path: 'personalRefund.cancel',
  access: WRITE,
  refusals: refuse('bank.personal_refund_not_found', 'bank.personal_refund_ask_closed'),
  input: byAsk,
  output: personalRefundAskSchema,
  samples: [
    { verdict: 'accept', input: { askId: ASK_ID } },
    { verdict: 'refuse', input: { askId: 'not-an-ask' } },
  ],
});

export const BANK_PERSONAL_REFUND_DECLINE = defineProcedure({
  ...base,
  name: 'bank.personalRefund.decline',
  kind: 'mutation',
  path: 'personalRefund.decline',
  access: WRITE,
  refusals: refuse('bank.personal_refund_not_found', 'bank.personal_refund_ask_closed', 'bank.personal_note_invalid'),
  input: z.object({ askId: z.string().guid(), note }),
  output: personalRefundAskSchema,
  samples: [
    { verdict: 'accept', input: { askId: ASK_ID } },
    { verdict: 'accept', input: { askId: ASK_ID, note: 'It was for the concert tickets' } },
    { verdict: 'refuse', input: { askId: ASK_ID, note: 'x'.repeat(141) } },
  ],
});

export const BANK_PERSONAL_REFUND_ISSUE = defineProcedure({
  ...base,
  name: 'bank.personalRefund.issue',
  kind: 'mutation',
  path: 'personalRefund.issue',
  access: WRITE,
  refusals: refuse(
    'bank.personal_transfer_not_found',
    'bank.personal_refund_not_found',
    'bank.partner_path_not_built',
    'bank.no_partner_bank',
    'bank.personal_refund_on_hold',
    'bank.personal_refund_nothing_left',
    'bank.personal_refund_exceeds_received',
    'bank.personal_refund_sequence',
    'bank.personal_refund_conflict',
    'bank.personal_refund_ask_closed',
    'bank.personal_refund_unconfirmed',
    'bank.personal_note_invalid',
    'bank.validation_failed',
    'bank.insufficient_funds',
    'bank.recipient_cannot_receive',
    'bank.recipient_check_unavailable',
    'bank.sender_cannot_send',
    'bank.space_not_found',
    'bank.space_locked',
    'bank.security_locked',
    'bank.security_lock_unavailable',
    'bank.kyc_gates_unavailable',
    'bank.step_up_required',
    'bank.step_up_mismatch',
    'bank.step_up_used',
    'bank.step_up_unavailable',
  ),
  input: z.object({
    transferId,
    sequence: z.number().int().min(1).max(1000),
    amount: amountString,
    askId: z.string().guid().optional(),
    note,
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: personalRefundSchema,
  samples: [
    { verdict: 'accept', input: { transferId: TRANSFER_ID, sequence: 1, amount: '12.5' } },
    { verdict: 'accept', input: { transferId: TRANSFER_ID, sequence: 2, amount: '0.5', askId: ASK_ID, note: 'Sorry' } },
    { verdict: 'refuse', input: { transferId: TRANSFER_ID, sequence: 0, amount: '1' } },
    { verdict: 'refuse', input: { transferId: TRANSFER_ID, sequence: 1, amount: '1.5e3' } },
  ],
});

export const BANK_PERSONAL_REFUND_FOR_TRANSFER = defineProcedure({
  ...base,
  name: 'bank.personalRefund.forTransfer',
  kind: 'query',
  path: 'personalRefund.forTransfer',
  access: READ,
  refusals: refuse('bank.personal_transfer_not_found'),
  input: z.object({ transferId }),
  output: personalRefundPaymentSchema,
  samples: [
    { verdict: 'accept', input: { transferId: TRANSFER_ID } },
    { verdict: 'refuse', input: { transferId: 'short' } },
  ],
});

export const BANK_PERSONAL_REFUND_LIST = defineProcedure({
  ...base,
  name: 'bank.personalRefund.list',
  kind: 'query',
  path: 'personalRefund.list',
  access: READ,
  refusals: refuse('bank.personal_refund_list_limit_unset'),
  input: z.object({
    direction: z.enum(['incoming', 'outgoing']),
    status: askStatus.optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  output: z.array(personalRefundAskSchema),
  samples: [
    { verdict: 'accept', input: { direction: 'incoming', limit: 50 } },
    { verdict: 'accept', input: { direction: 'outgoing', status: 'open', limit: 100 } },
    { verdict: 'refuse', input: { direction: 'sideways', limit: 50 } },
    { verdict: 'refuse', input: { direction: 'incoming', limit: 101 } },
  ],
});

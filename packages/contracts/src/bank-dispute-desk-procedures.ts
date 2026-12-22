import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { PAYMENT_DISPUTE_REASONS, paymentDisputeCaseSchema } from './bank-payment-dispute-procedures.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

export const DISPUTE_DESK_ASK_STATES = ['open', 'answered', 'lapsed', 'ended'] as const;

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/);
const side = z.enum(['sender', 'recipient']);
const at = z.string().datetime();
const caseId = z.string().guid();

export const disputeDeskQueueSchema = z.object({
  slaHours: z.number().int().min(1),
  cases: z.array(
    z.object({
      caseId,
      transferId: z.string(),
      senderHandle: z.string().nullable(),
      recipientHandle: z.string().nullable(),
      assetId: assetIdSchema,
      amount,
      reason: z.enum(PAYMENT_DISPUTE_REASONS),
      status: z.enum(['claim', 'appealed']),
      appealedBy: side.nullable(),
      since: at.nullable(),
      dueAt: at.nullable(),
      overdue: z.boolean().nullable(),
      openAsks: z.number().int().min(0),
    }),
  ),
  heldSends: z.object({ count: z.number().int().min(0), oldestSince: at.nullable() }),
});
export type DisputeDeskQueue = z.output<typeof disputeDeskQueueSchema>;

export const disputeDeskWorkspaceSchema = z.object({
  case: paymentDisputeCaseSchema,
  desk: z.object({
    onDesk: z.boolean(),
    since: at.nullable(),
    dueAt: at.nullable(),
    overdue: z.boolean().nullable(),
    slaHours: z.number().int().min(1),
    infoReplyHours: z.number().int().min(1),
  }),
  asks: z.array(
    z.object({
      askId: z.string().guid(),
      party: side,
      question: z.string(),
      askedBy: z.string(),
      askedAt: at,
      dueAt: at,
      status: z.enum(DISPUTE_DESK_ASK_STATES),
    }),
  ),
  decisions: z.array(
    z.object({
      seq: z.number().int().min(1),
      kind: z.enum(['decided', 'final_decision']),
      agentId: z.string(),
      approverId: z.string().nullable(),
      at: at.nullable(),
    }),
  ),
  decisionLimit: z.object({ soloMax: amount.nullable(), needsSecondPerson: z.boolean().nullable() }),
});
export type DisputeDeskWorkspace = z.output<typeof disputeDeskWorkspaceSchema>;

export const disputeDeskQuestionsSchema = z.object({
  questions: z.array(
    z.object({
      askId: z.string().guid(),
      question: z.string(),
      askedAt: at,
      dueAt: at,
      status: z.enum(DISPUTE_DESK_ASK_STATES),
    }),
  ),
});
export type DisputeDeskQuestions = z.output<typeof disputeDeskQuestionsSchema>;

const STATUS = {
  'bank.dispute_desk_terms_unset': 'PRECONDITION_FAILED',
  'bank.dispute_decision_limit_unset': 'PRECONDITION_FAILED',
  'bank.dispute_desk_party_agent': 'FORBIDDEN',
  'bank.dispute_desk_same_agent': 'FORBIDDEN',
  'bank.dispute_desk_second_person': 'FORBIDDEN',
  'bank.dispute_desk_case_moved': 'CONFLICT',
  'bank.dispute_desk_not_on_desk': 'CONFLICT',
  'bank.dispute_desk_question_invalid': 'BAD_REQUEST',
  'bank.dispute_desk_ask_conflict': 'CONFLICT',
  'bank.dispute_desk_ask_open': 'CONFLICT',
  'bank.dispute_desk_ask_limit': 'TOO_MANY_REQUESTS',
  'bank.dispute_desk_limit_invalid': 'BAD_REQUEST',
  'bank.payment_dispute_not_found': 'NOT_FOUND',
  'bank.payment_dispute_closed': 'CONFLICT',
  'bank.payment_dispute_wrong_state': 'CONFLICT',
  'bank.payment_dispute_decision_conflict': 'CONFLICT',
  'bank.payment_dispute_terms_unset': 'PRECONDITION_FAILED',
  'bank.payment_dispute_statement_invalid': 'BAD_REQUEST',
  'action_approval.missing': 'PRECONDITION_FAILED',
  'action_approval.identity_unwired': 'PRECONDITION_FAILED',
  'action_approval.consume_failed': 'PRECONDITION_FAILED',
  'action_approval.not_founders': 'PRECONDITION_FAILED',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'admin:read' } as const;
const WORK = { caller: 'scope', scope: 'support:ops' } as const;
const CASE_ID = 'c3a7c1e2-4d5f-4a6b-8c9d-0e1f2a3b4c5d';
const WORKED = ['bank.dispute_desk_terms_unset', 'bank.payment_dispute_not_found', 'bank.dispute_desk_party_agent'] as const;

export const BANK_OPS_PAYMENT_DISPUTE_DESK = defineProcedure({
  ...base,
  name: 'bank.ops.paymentDisputeDesk',
  kind: 'query',
  path: 'ops.paymentDisputeDesk',
  access: READ,
  refusals: refuse('bank.dispute_desk_terms_unset', 'bank.dispute_desk_limit_invalid', 'bank.dispute_desk_party_agent'),
  input: z.object({ limit: z.number().int().min(1).max(100) }).strict(),
  output: disputeDeskQueueSchema,
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BANK_OPS_PAYMENT_DISPUTE_CASE = defineProcedure({
  ...base,
  name: 'bank.ops.paymentDisputeCase',
  kind: 'query',
  path: 'ops.paymentDisputeCase',
  access: READ,
  refusals: refuse(...WORKED),
  input: z.object({ caseId }).strict(),
  output: disputeDeskWorkspaceSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: { caseId: 'case-1' } },
  ],
});

export const BANK_OPS_PAYMENT_DISPUTE_ASK = defineProcedure({
  ...base,
  name: 'bank.ops.paymentDisputeAsk',
  kind: 'mutation',
  path: 'ops.paymentDisputeAsk',
  access: WORK,
  refusals: refuse(
    ...WORKED,
    'bank.dispute_desk_not_on_desk',
    'bank.dispute_desk_question_invalid',
    'bank.dispute_desk_ask_conflict',
    'bank.dispute_desk_ask_open',
    'bank.dispute_desk_ask_limit',
  ),
  input: z
    .object({
      caseId,
      party: side,
      question: z.string().min(1).max(1000),
      askKey: z.string().min(8).max(64),
    })
    .strict(),
  output: disputeDeskWorkspaceSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, party: 'recipient', question: 'TEST send the tracking number', askKey: 'ask-1-key' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, party: 'review', question: 'TEST', askKey: 'ask-1-key' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, party: 'sender', question: '', askKey: 'ask-1-key' } },
  ],
});

export const BANK_OPS_PAYMENT_DISPUTE_DECIDE = defineProcedure({
  ...base,
  name: 'bank.ops.paymentDisputeDecide',
  kind: 'mutation',
  path: 'ops.paymentDisputeDecide',
  access: WORK,
  refusals: refuse(
    ...WORKED,
    'bank.dispute_decision_limit_unset',
    'bank.dispute_desk_not_on_desk',
    'bank.dispute_desk_same_agent',
    'bank.dispute_desk_second_person',
    'bank.dispute_desk_case_moved',
    'bank.payment_dispute_closed',
    'bank.payment_dispute_wrong_state',
    'bank.payment_dispute_decision_conflict',
    'bank.payment_dispute_terms_unset',
    'bank.payment_dispute_statement_invalid',
    'action_approval.missing',
    'action_approval.identity_unwired',
    'action_approval.consume_failed',
    'action_approval.not_founders',
  ),
  input: z
    .object({
      caseId,
      outcome: side,
      reason: z.string().min(1).max(2000),
      approvalId: z.string().min(1).max(128).optional(),
      operationId: z.string().min(1).max(128).optional(),
    })
    .strict(),
  output: disputeDeskWorkspaceSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, outcome: 'sender', reason: 'TEST the evidence shows it never arrived' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, outcome: 'split', reason: 'TEST' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_QUESTIONS = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.questions',
  kind: 'query',
  path: 'paymentDisputes.questions',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: refuse('bank.payment_dispute_not_found'),
  input: z.object({ caseId }).strict(),
  output: disputeDeskQuestionsSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: { caseId: 'case-1' } },
  ],
});

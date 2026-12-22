import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { bankTransferIdSchema } from './bank-transfer-id.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

export const PAYMENT_DISPUTE_REASONS = ['not_received', 'not_as_described', 'wrong_amount', 'duplicate', 'other'] as const;
export const PAYMENT_DISPUTE_STATUSES = ['awaiting_response', 'contested', 'claim', 'decided', 'appealed', 'closed'] as const;
export const PAYMENT_DISPUTE_OUTCOMES = ['withdrawn', 'recipient_accepted', 'settled', 'for_sender', 'for_recipient'] as const;
export const PAYMENT_DISPUTE_EVENTS = [
  'opened',
  'evidence',
  'accepted',
  'contested',
  'offer_made',
  'offer_accepted',
  'offer_declined',
  'escalated',
  'withdrawn',
  'decided',
  'decision_accepted',
  'appealed',
  'final_decision',
] as const;

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/);
const side = z.enum(['sender', 'recipient']);
const party = z.enum(['sender', 'recipient', 'review']);
const at = z.string().datetime();

export const paymentDisputeSummarySchema = z.object({
  caseId: z.string().guid(),
  transferId: z.string(),
  role: party,
  senderHandle: z.string().nullable(),
  recipientHandle: z.string().nullable(),
  assetId: assetIdSchema,
  amount,
  reason: z.enum(PAYMENT_DISPUTE_REASONS),
  details: z.string(),
  route: z.enum(['recipient', 'review']),
  status: z.enum(PAYMENT_DISPUTE_STATUSES),
  outcome: z.enum(PAYMENT_DISPUTE_OUTCOMES).nullable(),
  decision: side.nullable(),
  appealedBy: side.nullable(),
  responseDueAt: at,
  appealDueAt: at.nullable(),
  offerPending: z.boolean(),
  createdAt: at,
  updatedAt: at,
});
export type PaymentDisputeSummary = z.output<typeof paymentDisputeSummarySchema>;

export const paymentDisputeCaseSchema = paymentDisputeSummarySchema.extend({
  timeline: z.array(
    z.object({
      seq: z.number().int().min(1),
      kind: z.enum(PAYMENT_DISPUTE_EVENTS),
      by: party,
      body: z.string().nullable(),
      offerId: z.string().guid().nullable(),
      at: at.nullable(),
    }),
  ),
  offers: z.array(
    z.object({
      offerId: z.string().guid(),
      amount,
      note: z.string().nullable(),
      status: z.enum(['pending', 'accepted', 'declined', 'lapsed']),
      createdAt: at.nullable(),
      answeredAt: at.nullable(),
    }),
  ),
});
export type PaymentDisputeCase = z.output<typeof paymentDisputeCaseSchema>;

export const paymentDisputeEligibilitySchema = z.object({
  transferId: z.string(),
  eligible: z.boolean(),
  blocker: z.string().nullable(),
  reasons: z.array(z.enum(PAYMENT_DISPUTE_REASONS)),
  openUntil: at.nullable(),
  caseId: z.string().guid().nullable(),
});
export type PaymentDisputeEligibility = z.output<typeof paymentDisputeEligibilitySchema>;

const STATUS = {
  'bank.payment_dispute_terms_unset': 'PRECONDITION_FAILED',
  'bank.payment_dispute_not_found': 'NOT_FOUND',
  'bank.payment_dispute_not_sender': 'FORBIDDEN',
  'bank.payment_dispute_not_recipient': 'FORBIDDEN',
  'bank.payment_dispute_not_appellant': 'FORBIDDEN',
  'bank.payment_dispute_review_only': 'FORBIDDEN',
  'bank.payment_dispute_closed': 'CONFLICT',
  'bank.payment_dispute_wrong_state': 'CONFLICT',
  'bank.payment_dispute_response_late': 'CONFLICT',
  'bank.payment_dispute_not_escalatable': 'PRECONDITION_FAILED',
  'bank.payment_dispute_offer_pending': 'CONFLICT',
  'bank.payment_dispute_offer_not_found': 'NOT_FOUND',
  'bank.payment_dispute_appeal_closed': 'CONFLICT',
  'bank.payment_dispute_decision_conflict': 'CONFLICT',
  'bank.payment_dispute_transfer_not_found': 'NOT_FOUND',
  'bank.payment_dispute_transfer_pending': 'PRECONDITION_FAILED',
  'bank.payment_dispute_window_closed': 'PRECONDITION_FAILED',
  'bank.payment_dispute_reason_ineligible': 'PRECONDITION_FAILED',
  'bank.payment_dispute_exists': 'CONFLICT',
  'bank.payment_dispute_details_invalid': 'BAD_REQUEST',
  'bank.payment_dispute_statement_invalid': 'BAD_REQUEST',
  'bank.payment_dispute_evidence_conflict': 'CONFLICT',
  'bank.payment_dispute_evidence_limit': 'TOO_MANY_REQUESTS',
  'bank.payment_dispute_offer_conflict': 'CONFLICT',
  'bank.payment_dispute_offer_closed': 'CONFLICT',
  'bank.payment_dispute_offer_amount_invalid': 'BAD_REQUEST',
  'bank.payment_dispute_list_limit_invalid': 'BAD_REQUEST',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'bank:read', module: 'bank' } as const;
const WRITE = { caller: 'scope', scope: 'bank:write', module: 'bank' } as const;
const CASE_ID = 'c3a7c1e2-4d5f-4a6b-8c9d-0e1f2a3b4c5d';
const OFFER_ID = 'd4a7c1e2-4d5f-4a6b-8c9d-0e1f2a3b4c5d';
const caseId = z.string().guid();
const key = z.string().min(8).max(64);
const statement = z.string().min(1).max(2000);

const ONE_CASE = ['bank.payment_dispute_not_found'] as const;
const STEP = [...ONE_CASE, 'bank.payment_dispute_closed', 'bank.payment_dispute_wrong_state'] as const;

export const BANK_PAYMENT_DISPUTE_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.eligibility',
  kind: 'query',
  path: 'paymentDisputes.eligibility',
  access: READ,
  refusals: refuse('bank.payment_dispute_transfer_not_found', 'bank.payment_dispute_not_sender', 'bank.payment_dispute_terms_unset'),
  input: z.object({ transferId: bankTransferIdSchema }).strict(),
  output: paymentDisputeEligibilitySchema,
  samples: [
    { verdict: 'accept', input: { transferId: 'send:personal:abc123' } },
    { verdict: 'refuse', input: { transferId: 'short' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_OPEN = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.open',
  kind: 'mutation',
  path: 'paymentDisputes.open',
  access: WRITE,
  refusals: refuse(
    'bank.payment_dispute_transfer_not_found',
    'bank.payment_dispute_not_sender',
    'bank.payment_dispute_terms_unset',
    'bank.payment_dispute_transfer_pending',
    'bank.payment_dispute_window_closed',
    'bank.payment_dispute_reason_ineligible',
    'bank.payment_dispute_exists',
    'bank.payment_dispute_details_invalid',
  ),
  input: z
    .object({
      transferId: bankTransferIdSchema,
      reason: z.enum(PAYMENT_DISPUTE_REASONS),
      details: z.string().min(1).max(1000),
    })
    .strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { transferId: 'send:personal:abc123', reason: 'not_received', details: 'TEST it never came' } },
    { verdict: 'refuse', input: { transferId: 'send:personal:abc123', reason: 'changed_my_mind', details: 'TEST' } },
    { verdict: 'refuse', input: { transferId: 'send:personal:abc123', reason: 'other', details: '' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_LIST = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.list',
  kind: 'query',
  path: 'paymentDisputes.list',
  access: READ,
  refusals: refuse('bank.payment_dispute_list_limit_invalid'),
  input: z
    .object({
      role: side,
      state: z.enum(['active', 'closed']).optional(),
      limit: z.number().int().min(1).max(100),
    })
    .strict(),
  output: z.object({ cases: z.array(paymentDisputeSummarySchema) }),
  samples: [
    { verdict: 'accept', input: { role: 'sender', limit: 20 } },
    { verdict: 'accept', input: { role: 'recipient', state: 'closed', limit: 1 } },
    { verdict: 'refuse', input: { role: 'sender', limit: 101 } },
  ],
});

export const BANK_PAYMENT_DISPUTE_GET = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.get',
  kind: 'query',
  path: 'paymentDisputes.get',
  access: READ,
  refusals: refuse(...ONE_CASE),
  input: z.object({ caseId }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: { caseId: 'case-1' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_ADD_EVIDENCE = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.addEvidence',
  kind: 'mutation',
  path: 'paymentDisputes.addEvidence',
  access: WRITE,
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_not_sender',
    'bank.payment_dispute_statement_invalid',
    'bank.payment_dispute_evidence_conflict',
    'bank.payment_dispute_evidence_limit',
  ),
  input: z.object({ caseId, evidenceKey: key, statement }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, evidenceKey: 'evidence-1', statement: 'TEST tracking says lost' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, evidenceKey: 'e1', statement: 'TEST' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_RESPOND = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.respond',
  kind: 'mutation',
  path: 'paymentDisputes.respond',
  access: WRITE,
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_not_recipient',
    'bank.payment_dispute_response_late',
    'bank.payment_dispute_statement_invalid',
  ),
  input: z.object({ caseId, answer: z.enum(['accept', 'contest']), statement: statement.optional() }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, answer: 'contest', statement: 'TEST it was delivered' } },
    { verdict: 'accept', input: { caseId: CASE_ID, answer: 'accept' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, answer: 'maybe' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_OFFER = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.offer',
  kind: 'mutation',
  path: 'paymentDisputes.offer',
  access: WRITE,
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_not_recipient',
    'bank.payment_dispute_offer_pending',
    'bank.payment_dispute_offer_conflict',
    'bank.payment_dispute_offer_amount_invalid',
    'bank.payment_dispute_statement_invalid',
  ),
  input: z.object({ caseId, offerKey: key, amount, note: z.string().max(500).optional() }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, offerKey: 'offer-1-key', amount: '5.5' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, offerKey: 'offer-1-key', amount: '-1' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_ANSWER_OFFER = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.answerOffer',
  kind: 'mutation',
  path: 'paymentDisputes.answerOffer',
  access: WRITE,
  refusals: refuse(...STEP, 'bank.payment_dispute_not_sender', 'bank.payment_dispute_offer_not_found', 'bank.payment_dispute_offer_closed'),
  input: z.object({ caseId, offerId: z.string().guid(), answer: z.enum(['accept', 'decline']) }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, offerId: OFFER_ID, answer: 'decline' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, offerId: OFFER_ID, answer: 'counter' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_ESCALATE = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.escalate',
  kind: 'mutation',
  path: 'paymentDisputes.escalate',
  access: WRITE,
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_not_sender',
    'bank.payment_dispute_not_escalatable',
    'bank.payment_dispute_statement_invalid',
  ),
  input: z.object({ caseId, statement: statement.optional() }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: { caseId: CASE_ID, statement: '' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_WITHDRAW = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.withdraw',
  kind: 'mutation',
  path: 'paymentDisputes.withdraw',
  access: WRITE,
  refusals: refuse(...STEP, 'bank.payment_dispute_not_sender'),
  input: z.object({ caseId }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: { caseId: CASE_ID, reason: 'x' } },
  ],
});

export const BANK_PAYMENT_DISPUTE_ACCEPT_DECISION = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.acceptDecision',
  kind: 'mutation',
  path: 'paymentDisputes.acceptDecision',
  access: WRITE,
  refusals: refuse(...STEP, 'bank.payment_dispute_not_appellant'),
  input: z.object({ caseId }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BANK_PAYMENT_DISPUTE_APPEAL = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.appeal',
  kind: 'mutation',
  path: 'paymentDisputes.appeal',
  access: WRITE,
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_not_appellant',
    'bank.payment_dispute_appeal_closed',
    'bank.payment_dispute_statement_invalid',
  ),
  input: z.object({ caseId, statement }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, statement: 'TEST the parcel was empty' } },
    { verdict: 'refuse', input: { caseId: CASE_ID } },
  ],
});

export const BANK_PAYMENT_DISPUTE_DECIDE = defineProcedure({
  ...base,
  name: 'bank.paymentDisputes.decide',
  kind: 'mutation',
  path: 'paymentDisputes.decide',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: refuse(
    ...STEP,
    'bank.payment_dispute_review_only',
    'bank.payment_dispute_decision_conflict',
    'bank.payment_dispute_terms_unset',
    'bank.payment_dispute_statement_invalid',
  ),
  input: z.object({ caseId, outcome: side, reason: statement }).strict(),
  output: paymentDisputeCaseSchema,
  samples: [
    { verdict: 'accept', input: { caseId: CASE_ID, outcome: 'sender', reason: 'TEST the evidence shows it never arrived' } },
    { verdict: 'refuse', input: { caseId: CASE_ID, outcome: 'both', reason: 'TEST' } },
  ],
});

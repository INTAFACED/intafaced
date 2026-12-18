import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { P2P_MODERATION, P2P_TRADE } from './p2p-procedures.js';
import { protocolEscrowBuildOutputSchema, protocolEscrowDealStateSchema } from './protocol-escrow.js';
import { disputeOutput, evidenceOutput, MAX_EVIDENCE_PER_CALL } from './p2p-call-schemas.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

const base = { service: 'svc-p2p', module: 'p2p', transport: 'trpc' } as const;

export const P2P_DISPUTES_BACKLOG = defineProcedure({
  ...base,
  name: 'p2p.disputes.backlog',
  kind: 'query',
  path: 'disputes.backlog',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    open: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    escalated: z.number().int().nonnegative(),
    neverSeen: z.number().int().nonnegative(),
    moderationConfigured: z.boolean(),
    moderation: P2P_MODERATION,
  }),
  samples: [{ verdict: 'accept' }],
});

export const P2P_DISPUTES_LIST = defineProcedure({
  ...base,
  name: 'p2p.disputes.list',
  kind: 'query',
  path: 'disputes.list',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z
    .object({
      status: z.enum(['open', 'resolved', 'unsigned']).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      cursor: z.string().max(200).nullable().optional(),
    })
    .optional(),
  output: z.object({ disputes: z.array(disputeOutput), nextCursor: z.string().nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const P2P_DISPUTES_ESCALATE = defineProcedure({
  ...base,
  name: 'p2p.disputes.escalate',
  kind: 'mutation',
  path: 'disputes.escalate',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({
    disputeId: z.string().guid(),
    reason: z.string().min(1).max(2000),
    clientRequestId: z.string().min(1).max(128),
  }),
  output: z.object({
    disputeId: z.string().guid(),
    tradeId: z.string().guid(),
    escalatedAt: z.string(),
    escalations: z.number().int(),
    deadlineAt: z.string(),
    actorId: z.string(),
    reason: z.string(),
    replay: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { disputeId: '11111111-1111-4111-8111-111111111111', reason: 'USDC', clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const P2P_DISPUTES_RESOLVE = defineProcedure({
  ...base,
  name: 'p2p.disputes.resolve',
  kind: 'mutation',
  path: 'disputes.resolve',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({
    tradeId: z.string().guid(),
    resolution: z.enum(['release', 'refund']),
    notes: z.string().max(2000).optional(),
    approvalId: z.string().max(128).optional(),
    operationId: z.string().max(128).optional(),
  }),
  output: P2P_TRADE,
  samples: [
    { verdict: 'accept', input: { tradeId: '11111111-1111-4111-8111-111111111111', resolution: 'release' } },
    { verdict: 'refuse', input: { tradeId: '11111111-1111-4111-8111-111111111111', resolution: 'split' } },
  ],
});

/** Reads a disputed deal again, records where it stands, and answers the call two judges sign once a ruling is recorded. */
export const P2P_DISPUTES_CONTRACT_RULING = defineProcedure({
  ...base,
  name: 'p2p.disputes.contractRuling',
  kind: 'mutation',
  path: 'disputes.contractRuling',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({ tradeId: z.string().guid() }),
  output: z.object({
    tradeId: z.string().guid(),
    /** Null when the ledger holds the order's coins, not a contract. */
    contract: z
      .object({
        dealId: z.string(),
        network: z.number().int().positive(),
        judge: z.string().nullable(),
        state: protocolEscrowDealStateSchema,
        ruling: z.enum(['release', 'refund']).nullable(),
        signedBy: z.string().nullable(),
        call: protocolEscrowBuildOutputSchema.nullable(),
      })
      .nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { tradeId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const P2P_DISPUTES_GET = defineProcedure({
  ...base,
  name: 'p2p.disputes.get',
  kind: 'query',
  path: 'disputes.get',
  access: { caller: 'scope', scope: 'p2p:read', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({ tradeId: z.string().guid() }),
  output: disputeOutput,
  samples: [
    { verdict: 'accept', input: { tradeId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const P2P_DISPUTES_OPEN = defineProcedure({
  ...base,
  name: 'p2p.disputes.open',
  kind: 'mutation',
  path: 'disputes.open',
  access: { caller: 'scope', scope: 'p2p:write', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({
    tradeId: z.string().guid(),
    reason: z.string().min(1).max(2000),
    evidence: z.array(jsonValueSchema).max(MAX_EVIDENCE_PER_CALL).optional(),
  }),
  output: z.object({
    disputeId: z.string().guid(),
    tradeId: z.string().guid(),
    chatThreadId: z.string().guid(),
    deadlineAt: z.string(),
    ifNobodyRules: z.literal('escalated_and_held'),
    moderationConfigured: z.boolean(),
    moderation: P2P_MODERATION,
  }),
  samples: [
    { verdict: 'accept', input: { tradeId: '11111111-1111-4111-8111-111111111111', reason: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const P2P_DISPUTES_APPEND_EVIDENCE = defineProcedure({
  ...base,
  name: 'p2p.disputes.appendEvidence',
  kind: 'mutation',
  path: 'disputes.appendEvidence',
  access: { caller: 'scope', scope: 'p2p:write', module: 'p2p', check: 'merchantApi' },
  refusals: {},
  input: z.object({
    tradeId: z.string().guid(),
    evidence: z.array(jsonValueSchema).min(1).max(MAX_EVIDENCE_PER_CALL),
  }),
  output: z.object({ disputeId: z.string().guid(), tradeId: z.string().guid(), evidence: z.array(evidenceOutput) }),
  samples: [
    { verdict: 'accept', input: { tradeId: '11111111-1111-4111-8111-111111111111', evidence: [{}] } },
    { verdict: 'refuse', input: 42 },
  ],
});

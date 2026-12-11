import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure, NO_INPUT, type Refusals } from './procedure.js';
import { jsonValueSchema } from './procedure-strict-schema.js';
import {
  tokenAccessViewSchema,
  tokenAmountSchema as amount,
  tokenBallotSchema,
  tokenBurnedSupplySchema,
  tokenPowerHistorySchema,
  tokenProposalClosedSchema,
  tokenProposalDetailSchema,
  tokenProposalIdSchema,
  tokenProposalKindSchema,
  tokenProposalPowerSchema,
  tokenProposalStatusSchema,
  tokenProposalViewSchema,
  tokenStakeViewSchema,
  tokenVoteChoiceSchema,
  tokenVoteMessageSchema,
  tokenVoteSchema,
  tokenVotingTypeSchema,
  TOKEN_MAX_CHOICES,
} from './token-governance.js';

const base = { service: 'svc-token', module: 'token', transport: 'trpc' } as const;
const READER = { caller: 'scope', scope: 'token:read', module: 'token' } as const;
const ANY_READER = { caller: 'scope', scope: 'token:read' } as const;
const STAKER = { caller: 'scope', scope: 'token:stake', module: 'token' } as const;
const SIGNED_IN = { caller: 'signedIn', module: 'token' } as const;
const MEMBER_OR_OPERATOR = { caller: 'anyScope', scopes: ['token:read', 'admin:read'] } as const;
const OPERATOR_READ = { caller: 'scope', scope: 'admin:read' } as const;
const OPERATOR_WRITE = { caller: 'scope', scope: 'admin:write' } as const;

const freeze = (r: Refusals): Refusals => Object.freeze(r);
const PARAMS_REASON = z.enum(['token.params_unset', 'token.params_missing', 'token.params_invalid']);
const iso = z.string().datetime({ offset: true });
const bps = z.number().int().min(0).max(10_000);

export const tokenHistoryInputSchema = z
  .object({
    limit: z.number().int().min(1).max(200).optional(),
    cursor: z.string().min(1).max(512).optional(),
  })
  .default({});

export const tokenPayoutHistorySchema = z.object({
  items: z.array(
    z.object({
      windowId: z.string(),
      amount: amount.nullable(),
      assetId: assetIdSchema.nullable(),
      ledgerTxId: z.string().nullable(),
      reason: z.literal('ledger_tx_unread').nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const TOKEN_ACCESS_OF = defineProcedure({
  ...base,
  name: 'token.accessOf',
  kind: 'query',
  path: 'accessOf',
  access: READER,
  refusals: freeze({
    'token.params_unset': 'PRECONDITION_FAILED',
    'token.params_invalid': 'BAD_REQUEST',
    'token.fee_discount_invalid': 'BAD_REQUEST',
    'token.stake_ledger_mismatch': 'PRECONDITION_FAILED',
  }),
  input: z.object({}).optional(),
  output: tokenAccessViewSchema,
  samples: [{ verdict: 'accept' }, { verdict: 'accept', input: {} }, { verdict: 'refuse', input: 7 }],
});

export const TOKEN_LIST_STAKES = defineProcedure({
  ...base,
  name: 'token.listStakes',
  kind: 'query',
  path: 'listStakes',
  access: READER,
  refusals: freeze({ 'token.stakes_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z
    .object({
      status: z.enum(['active', 'closed', 'pending', 'all']).default('active'),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .default({ status: 'active' }),
  output: z.array(tokenStakeViewSchema),
  samples: [
    { verdict: 'accept', input: { status: 'all', limit: 50 } },
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { status: 'gone' } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const TOKEN_EMISSION_SCHEDULE = defineProcedure({
  ...base,
  name: 'token.emissionSchedule',
  kind: 'query',
  path: 'emissionSchedule',
  access: READER,
  refusals: freeze({ 'token.emission_schedule_count_unset': 'PRECONDITION_FAILED' }),
  input: z.object({ count: z.number().int().min(1).max(200).optional() }).default({}),
  output: z.object({
    params: z
      .object({
        initialEpochReward: amount,
        halvingIntervalEpochs: z.number().int().positive(),
        maxSupply: amount,
      })
      .nullable(),
    epochs: z.array(z.object({ epoch: z.number().int().nonnegative(), reward: amount })).nullable(),
    missing: z.string().nullable(),
    reason: PARAMS_REASON.nullable(),
  }),
  accept: {
    setOrRefused: {
      says: 'the owner parameters are there exactly when no reason is given',
      holds: (reply) =>
        typeof reply === 'object' &&
        reply !== null &&
        'params' in reply &&
        'reason' in reply &&
        (reply.params === null) === (reply.reason !== null),
    },
  },
  samples: [
    { verdict: 'accept', input: { count: 12 } },
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { count: 0 } },
  ],
});

export const TOKEN_REVENUE_SHARE_HISTORY = defineProcedure({
  ...base,
  name: 'token.revenueShareHistory',
  kind: 'query',
  path: 'revenueShareHistory',
  access: READER,
  refusals: freeze({ 'token.history_list_limit_unset': 'PRECONDITION_FAILED', 'token.history_cursor_invalid': 'BAD_REQUEST' }),
  input: tokenHistoryInputSchema,
  output: tokenPayoutHistorySchema,
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'accept', input: { limit: 50, cursor: 'c-1' } },
    { verdict: 'refuse', input: { limit: 201 } },
  ],
});

export const TOKEN_TREASURY = defineProcedure({
  ...base,
  name: 'token.treasury',
  kind: 'query',
  path: 'treasury',
  access: READER,
  refusals: freeze({ 'token.treasury_figure_unreadable': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: z.object({
    minted: amount.nullable(),
    burned: amount,
    bought: amount.nullable(),
    toRewards: amount.nullable(),
    distributed: amount.nullable(),
    lastBuyback: z.object({ bought: amount, burned: amount, toRewards: amount, executedAt: iso }).nullable(),
  }),
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_BUYBACK_RUNS = defineProcedure({
  ...base,
  name: 'token.buybackRuns',
  kind: 'query',
  path: 'buybackRuns',
  access: READER,
  refusals: freeze({ 'token.treasury_figure_unreadable': 'PRECONDITION_FAILED' }),
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.object({
    job: z.enum(['set', 'unset']),
    runs: z.array(
      z.object({
        id: z.string().min(1),
        bought: amount,
        burned: amount,
        toRewards: amount,
        executedAt: iso,
        windowFrom: iso,
        windowTo: iso,
      }),
    ),
    rate: z.object({ buybackBps: bps, burnSplitBps: bps }).nullable(),
    missing: z.string().nullable(),
    reason: PARAMS_REASON.nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const TOKEN_BURNED_SUPPLY = defineProcedure({
  ...base,
  name: 'token.burnedSupply',
  kind: 'query',
  path: 'burnedSupply',
  access: ANY_READER,
  refusals: freeze({}),
  input: NO_INPUT,
  output: tokenBurnedSupplySchema,
  samples: [{ verdict: 'accept' }],
});

const proposalId = tokenProposalIdSchema;
const PROPOSAL_ACCESS_CODE = z.enum([
  'token.proposer_rule_unset',
  'token.proposal_limit_unset',
  'token.proposal_not_allowed',
  'token.proposal_limit_reached',
]);
export const TOKEN_GOVERNANCE_ROLES = ['controller', 'admin', 'moderator', 'author'] as const;
export const tokenGovernanceRoleSchema = z.enum(TOKEN_GOVERNANCE_ROLES);
const msWire = z.string().regex(/^\d{1,15}$/);
const WHOLE_MS = /^(?:0|[1-9][0-9]{0,14})$/;
const msOrNull = (v: unknown) => v === null || (typeof v === 'string' && WHOLE_MS.test(v));
export const tokenGovernanceSettingsSchema = z.object({
  votingDelayMs: z.string().nullable(),
  votingPeriodMs: z.string().nullable(),
  revision: z.number().int().nonnegative(),
});
const settingsAreWholeMs = {
  says: 'each setting is a whole number of milliseconds with no leading zero, or null',
  holds: (reply: unknown) =>
    typeof reply === 'object' &&
    reply !== null &&
    'votingDelayMs' in reply &&
    'votingPeriodMs' in reply &&
    msOrNull(reply.votingDelayMs) &&
    msOrNull(reply.votingPeriodMs),
};
const approvalIds = { approvalId: z.string().max(128).nullish(), operationId: z.string().max(128).nullish() };

export const TOKEN_GOVERNANCE_HOME = defineProcedure({
  ...base,
  name: 'token.governanceHome',
  kind: 'query',
  path: 'governanceHome',
  access: READER,
  refusals: freeze({ 'token.stake_ledger_mismatch': 'PRECONDITION_FAILED' }),
  input: NO_INPUT,
  output: z.object({
    spaceId: z.string(),
    following: z.boolean(),
    proposal: z.object({ code: PROPOSAL_ACCESS_CODE.nullable(), minStake: amount.nullable() }),
  }),
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_FOLLOW_SPACE = defineProcedure({
  ...base,
  name: 'token.followSpace',
  kind: 'mutation',
  path: 'followSpace',
  access: READER,
  refusals: freeze({}),
  input: z.object({ following: z.boolean() }),
  output: z.object({ spaceId: z.string(), following: z.boolean() }),
  samples: [
    { verdict: 'accept', input: { following: true } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TOKEN_LIST_PROPOSALS = defineProcedure({
  ...base,
  name: 'token.listProposals',
  kind: 'query',
  path: 'listProposals',
  access: ANY_READER,
  refusals: freeze({ 'token.proposal_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z
    .object({
      status: tokenProposalStatusSchema.optional(),
      kind: tokenProposalKindSchema.optional(),
      limit: z.number().int().min(1).max(200).optional(),
      q: z.string().optional(),
    })
    .default({}),
  output: z.array(tokenProposalViewSchema),
  samples: [
    { verdict: 'accept', input: { limit: 50 } },
    { verdict: 'accept', input: { limit: 50, status: 'open', kind: 'grant', q: 'x' } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: { status: 'gone' } },
  ],
});

export const TOKEN_CREATE_PROPOSAL = defineProcedure({
  ...base,
  name: 'token.createProposal',
  kind: 'mutation',
  path: 'createProposal',
  access: SIGNED_IN,
  refusals: freeze({
    'token.proposer_rule_unset': 'PRECONDITION_FAILED',
    'token.proposal_limit_unset': 'PRECONDITION_FAILED',
    'token.proposal_limit_reached': 'PRECONDITION_FAILED',
    'token.proposal_not_allowed': 'FORBIDDEN',
    'token.proposal_window_unset': 'PRECONDITION_FAILED',
    'token.proposal_window': 'BAD_REQUEST',
    'token.proposal_title_invalid': 'BAD_REQUEST',
    'token.proposal_handle_invalid': 'BAD_REQUEST',
    'token.voting_type_unsupported': 'BAD_REQUEST',
    'token.ballot_invalid': 'BAD_REQUEST',
    'token.stake_ledger_mismatch': 'PRECONDITION_FAILED',
  }),
  input: z.object({
    kind: tokenProposalKindSchema,
    body: z.record(z.string(), jsonValueSchema).default({}),
    opensAt: iso.optional(),
    closesAt: iso.optional(),
    handle: z.string().optional(),
    title: z.string().optional(),
    bodyMd: z.string().optional(),
    discussionLink: z.string().optional(),
    votingType: tokenVotingTypeSchema.optional(),
    choices: z.array(z.string().max(1000)).max(TOKEN_MAX_CHOICES).optional(),
  }),
  output: tokenProposalViewSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'listing' } },
    { verdict: 'accept', input: { kind: 'grant', title: 't', votingType: 'approval', choices: ['a', 'b'] } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { kind: 'listing', opensAt: 'soon' } },
  ],
});

export const TOKEN_EDIT_PROPOSAL = defineProcedure({
  ...base,
  name: 'token.editProposal',
  kind: 'mutation',
  path: 'editProposal',
  access: SIGNED_IN,
  refusals: freeze({
    'token.proposal_not_found': 'NOT_FOUND',
    'token.proposal_not_allowed': 'FORBIDDEN',
    'token.proposal_not_editable': 'PRECONDITION_FAILED',
    'token.proposal_title_invalid': 'BAD_REQUEST',
    'token.proposal_window': 'BAD_REQUEST',
    'token.permission_denied': 'FORBIDDEN',
  }),
  input: z.object({
    proposalId,
    title: z.string().optional(),
    bodyMd: z.string().optional(),
    discussionLink: z.string().optional(),
    body: z.record(z.string(), jsonValueSchema).optional(),
    opensAt: iso.optional(),
    closesAt: iso.optional(),
  }),
  output: tokenProposalViewSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1', title: 't' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { proposalId: '' } },
  ],
});

export const TOKEN_GOVERNANCE_CANCEL = defineProcedure({
  ...base,
  name: 'token.governance.cancel',
  kind: 'mutation',
  path: 'governance.cancel',
  access: STAKER,
  refusals: freeze({
    'token.proposal_not_found': 'NOT_FOUND',
    'token.proposal_not_cancellable': 'BAD_REQUEST',
    'token.cancel_reason_invalid': 'BAD_REQUEST',
    'token.permission_denied': 'FORBIDDEN',
  }),
  input: z.object({ proposalId, reason: z.string().max(2000) }),
  output: tokenProposalViewSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1', reason: 'duplicate' } },
    { verdict: 'refuse', input: { proposalId: 'gov:proposal:s:a:1' } },
  ],
});

export const TOKEN_GET_PROPOSAL = defineProcedure({
  ...base,
  name: 'token.getProposal',
  kind: 'query',
  path: 'getProposal',
  access: ANY_READER,
  refusals: freeze({ 'token.proposal_not_found': 'NOT_FOUND' }),
  input: z.object({ proposalId }),
  output: tokenProposalDetailSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TOKEN_CLOSE_PROPOSAL = defineProcedure({
  ...base,
  name: 'token.closeProposal',
  kind: 'mutation',
  path: 'closeProposal',
  access: STAKER,
  refusals: freeze({
    'token.proposal_not_found': 'NOT_FOUND',
    'token.proposal_not_open': 'BAD_REQUEST',
    'token.proposal_window': 'BAD_REQUEST',
    'token.governance_quorum_unset': 'PRECONDITION_FAILED',
    'token.governance_snapshot_missing': 'PRECONDITION_FAILED',
    'token.vote_history_unreadable': 'PRECONDITION_FAILED',
  }),
  input: z.object({ proposalId }),
  output: tokenProposalClosedSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TOKEN_CAST_VOTE = defineProcedure({
  ...base,
  name: 'token.castVote',
  kind: 'mutation',
  path: 'castVote',
  access: STAKER,
  refusals: freeze({
    'token.proposal_not_found': 'NOT_FOUND',
    'token.proposal_not_open': 'BAD_REQUEST',
    'token.proposal_window': 'BAD_REQUEST',
    'token.already_voted': 'FORBIDDEN',
    'token.no_voting_weight': 'BAD_REQUEST',
    'token.ballot_invalid': 'BAD_REQUEST',
    'token.governance_snapshot_missing': 'PRECONDITION_FAILED',
    'token.vote_rule_unset': 'PRECONDITION_FAILED',
    'token.vote_rule_not_met': 'BAD_REQUEST',
    'token.signed_vote_unavailable': 'PRECONDITION_FAILED',
    'token.vote_signature_required': 'BAD_REQUEST',
    'token.vote_signature_invalid': 'BAD_REQUEST',
  }),
  input: z.object({
    proposalId,
    choice: tokenVoteChoiceSchema.optional(),
    ballot: tokenBallotSchema.optional(),
    signature: z
      .string()
      .regex(/^0x[0-9a-fA-F]{130}$/)
      .optional(),
  }),
  output: tokenVoteSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1', choice: 'for', signature: `0x${'a'.repeat(130)}` } },
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1', ballot: { kind: 'pick', choices: [0] } } },
    { verdict: 'refuse', input: { proposalId: 'gov:proposal:s:a:1', choice: 'maybe' } },
    { verdict: 'refuse', input: { proposalId: 'gov:proposal:s:a:1', signature: '0x12' } },
  ],
});

export const TOKEN_VOTE_MESSAGE = defineProcedure({
  ...base,
  name: 'token.voteMessage',
  kind: 'query',
  path: 'voteMessage',
  access: READER,
  refusals: freeze({}),
  input: z.object({ proposalId, choice: tokenVoteChoiceSchema.optional(), ballot: tokenBallotSchema.optional() }),
  output: tokenVoteMessageSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1', choice: 'against' } },
    { verdict: 'refuse', input: { choice: 'for' } },
  ],
});

export const TOKEN_VOTING_POWER_OF_PROPOSAL = defineProcedure({
  ...base,
  name: 'token.votingPower.ofProposal',
  kind: 'query',
  path: 'votingPower.ofProposal',
  access: READER,
  refusals: freeze({ 'token.proposal_not_found': 'NOT_FOUND' }),
  input: z.object({ proposalId }),
  output: tokenProposalPowerSchema,
  samples: [
    { verdict: 'accept', input: { proposalId: 'gov:proposal:s:a:1' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TOKEN_VOTING_POWER_HISTORY = defineProcedure({
  ...base,
  name: 'token.votingPower.history',
  kind: 'query',
  path: 'votingPower.history',
  access: READER,
  refusals: freeze({ 'token.history_list_limit_unset': 'PRECONDITION_FAILED' }),
  input: z.object({ limit: z.number().int().min(1).max(200).optional() }).default({}),
  output: tokenPowerHistorySchema,
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

export const TOKEN_DELEGATION = defineProcedure({
  ...base,
  name: 'token.delegation',
  kind: 'query',
  path: 'delegation',
  access: READER,
  refusals: freeze({}),
  input: NO_INPUT,
  output: z.object({ delegateeUserId: z.null(), blocker: z.literal('no_chain_service') }),
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_DELEGATE = defineProcedure({
  ...base,
  name: 'token.delegate',
  kind: 'mutation',
  path: 'delegate',
  access: STAKER,
  refusals: freeze({
    'token.delegation_delegatee_unset': 'BAD_REQUEST',
    'token.delegation_delegatee_invalid': 'BAD_REQUEST',
    'token.delegation_unavailable': 'PRECONDITION_FAILED',
  }),
  input: z.object({ delegateeUserId: z.string().max(128).nullish() }).strict(),
  output: z.never(),
  samples: [
    { verdict: 'accept', input: { delegateeUserId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: { delegateeUserId: 7 } },
    { verdict: 'refuse', input: { delegateeUserId: null, extra: 1 } },
  ],
});

export const TOKEN_FEE_DISCOUNT_GET = defineProcedure({
  ...base,
  name: 'token.feeDiscount.get',
  kind: 'query',
  path: 'feeDiscount.get',
  access: MEMBER_OR_OPERATOR,
  refusals: freeze({}),
  input: NO_INPUT,
  output: z.object({ schedule: jsonValueSchema, version: z.string() }),
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_GOVERNANCE_SETTINGS = defineProcedure({
  ...base,
  name: 'token.governance.settings',
  kind: 'query',
  path: 'governance.settings',
  access: MEMBER_OR_OPERATOR,
  refusals: freeze({}),
  input: NO_INPUT,
  output: tokenGovernanceSettingsSchema,
  accept: { settingsAreWholeMs },
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_GOVERNANCE_SETTINGS_HISTORY = defineProcedure({
  ...base,
  name: 'token.governance.settingsHistory',
  kind: 'query',
  path: 'governance.settingsHistory',
  access: OPERATOR_READ,
  refusals: freeze({}),
  input: NO_INPUT,
  output: z.array(
    z.object({
      ordinal: z.number().int().positive(),
      votingDelayMs: z.string().nullable(),
      votingPeriodMs: z.string().nullable(),
      actorId: z.string(),
      approverId: z.string(),
      at: z.string(),
    }),
  ),
  accept: {
    settingsAreWholeMs: {
      says: 'each stored setting is a whole number of milliseconds with no leading zero, or null',
      holds: (reply) => Array.isArray(reply) && reply.every((move) => settingsAreWholeMs.holds(move)),
    },
  },
  samples: [{ verdict: 'accept' }],
});

export const TOKEN_GOVERNANCE_SET_SETTINGS = defineProcedure({
  ...base,
  name: 'token.governance.setSettings',
  kind: 'mutation',
  path: 'governance.setSettings',
  access: OPERATOR_WRITE,
  refusals: freeze({ 'token.settings_invalid': 'BAD_REQUEST', 'token.settings_stale': 'CONFLICT' }),
  input: z.object({
    votingDelayMs: msWire.nullable(),
    votingPeriodMs: msWire.nullable(),
    expectedRevision: z.number().int().nonnegative(),
    ...approvalIds,
  }),
  output: tokenGovernanceSettingsSchema.extend({ confirmOperatorId: z.string() }),
  accept: { settingsAreWholeMs },
  samples: [
    { verdict: 'accept', input: { votingDelayMs: '0', votingPeriodMs: '3600000', expectedRevision: 0, approvalId: 'a', operationId: 'o' } },
    { verdict: 'refuse', input: { votingDelayMs: '1.5', votingPeriodMs: null, expectedRevision: 0 } },
    { verdict: 'refuse', input: { votingDelayMs: null, votingPeriodMs: null } },
  ],
});

export const TOKEN_GOVERNANCE_ROLES_LIST = defineProcedure({
  ...base,
  name: 'token.governance.roles',
  kind: 'query',
  path: 'governance.roles',
  access: OPERATOR_READ,
  refusals: freeze({}),
  input: z.object({ limit: z.number().int().min(1).max(200) }),
  output: z.array(z.object({ userId: z.string(), role: tokenGovernanceRoleSchema.nullable(), revision: z.number().int().positive() })),
  samples: [
    { verdict: 'accept', input: { limit: 200 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const TOKEN_GOVERNANCE_SET_ROLE = defineProcedure({
  ...base,
  name: 'token.governance.setRole',
  kind: 'mutation',
  path: 'governance.setRole',
  access: OPERATOR_WRITE,
  refusals: freeze({
    'token.role_invalid': 'BAD_REQUEST',
    'token.role_stale': 'CONFLICT',
  }),
  input: z.object({
    userId: z.string().min(1).max(128),
    role: tokenGovernanceRoleSchema.nullable(),
    expectedRevision: z.number().int().nonnegative(),
    ...approvalIds,
    stepUpApprovalId: z.string().max(128).nullish(),
  }),
  output: z.object({
    userId: z.string(),
    role: tokenGovernanceRoleSchema.nullable(),
    revision: z.number().int().positive(),
    confirmOperatorId: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { userId: 'u-2', role: 'moderator', expectedRevision: 0, approvalId: 'a', stepUpApprovalId: 's' } },
    { verdict: 'refuse', input: { userId: 'u-2', role: 'king', expectedRevision: 0 } },
  ],
});

export const TOKEN_PROCEDURES = [
  TOKEN_ACCESS_OF,
  TOKEN_LIST_STAKES,
  TOKEN_EMISSION_SCHEDULE,
  TOKEN_REVENUE_SHARE_HISTORY,
  TOKEN_TREASURY,
  TOKEN_BUYBACK_RUNS,
  TOKEN_BURNED_SUPPLY,
  TOKEN_GOVERNANCE_HOME,
  TOKEN_FOLLOW_SPACE,
  TOKEN_LIST_PROPOSALS,
  TOKEN_CREATE_PROPOSAL,
  TOKEN_EDIT_PROPOSAL,
  TOKEN_GOVERNANCE_CANCEL,
  TOKEN_GET_PROPOSAL,
  TOKEN_CLOSE_PROPOSAL,
  TOKEN_CAST_VOTE,
  TOKEN_VOTE_MESSAGE,
  TOKEN_VOTING_POWER_OF_PROPOSAL,
  TOKEN_VOTING_POWER_HISTORY,
  TOKEN_DELEGATION,
  TOKEN_DELEGATE,
  TOKEN_FEE_DISCOUNT_GET,
  TOKEN_GOVERNANCE_SETTINGS,
  TOKEN_GOVERNANCE_SETTINGS_HISTORY,
  TOKEN_GOVERNANCE_SET_SETTINGS,
  TOKEN_GOVERNANCE_ROLES_LIST,
  TOKEN_GOVERNANCE_SET_ROLE,
] as const;

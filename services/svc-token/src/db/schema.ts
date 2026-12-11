import { bigint, boolean, index, integer, jsonb, numeric, pgSchema, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { amount, bps, createdAt, tstz, updatedAt } from '@intafaced/db';

export const token = pgSchema('token');

export const stakeTierEnum = token.enum('stake_tier', ['flex', 'm3', 'm12']);

export const stakeStatusEnum = token.enum('stake_status', ['pending', 'active', 'unstaking', 'closed']);

export const proposalKindEnum = token.enum('proposal_kind', ['listing', 'fee_param', 'curriculum', 'grant']);

export const proposalStatusEnum = token.enum('proposal_status', [
  'draft',
  'open',
  'passed',
  'rejected',
  'executed',
  'cancelled',
  'closed_ranked',
]);

export const voteChoiceEnum = token.enum('vote_choice', ['for', 'against', 'abstain']);

export const tokenParams = token.table('token_params', {
  id: boolean('id').primaryKey().default(true),
  totalSupply: amount('total_supply'),
  emissionCurve: jsonb('emission_curve'),
  halvingInterval: integer('halving_interval'),
  feeDiscountSchedule: jsonb('fee_discount_schedule'),
  buybackBps: bps('buyback_bps'),
  burnSplitBps: bps('burn_split_bps'),
  updatedAt: updatedAt(),
});

export const stakes = token.table(
  'stakes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').notNull(),
    amount: amount('amount').notNull(),
    tier: stakeTierEnum('tier').notNull(),
    multiplierBps: bps('multiplier_bps').notNull(),
    startedAt: tstz('started_at').notNull().defaultNow(),
    unlocksAt: tstz('unlocks_at'),
    status: stakeStatusEnum('status').notNull().default('pending'),
    createdAt: createdAt(),
  },
  (t) => [
    index('stakes_user_status_idx').on(t.userId, t.status),
    index('stakes_status_idx').on(t.status),
    index('stakes_unlocks_idx').on(t.unlocksAt),
  ],
);

export const emissionEpochs = token.table('emission_epochs', {
  epoch: integer('epoch').primaryKey(),
  scheduledAmount: amount('scheduled_amount').notNull(),
  minedAmount: amount('mined_amount').notNull().default('0'),
  difficulty: numeric('difficulty', { precision: 38, scale: 18 }).notNull().default('1'),
  closed: boolean('closed').notNull().default(false),
  createdAt: createdAt(),
});

export const buybackRuns = token.table(
  'buyback_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    revenueWindowFrom: tstz('revenue_window_from').notNull(),
    revenueWindowTo: tstz('revenue_window_to').notNull(),
    revenueTotal: jsonb('revenue_total').notNull().default({}),
    tokensBought: amount('tokens_bought').notNull(),
    tokensBurned: amount('tokens_burned').notNull(),
    tokensToRewards: amount('tokens_to_rewards').notNull(),
    executedAt: tstz('executed_at').notNull().defaultNow(),
    createdAt: createdAt(),
    lastPostAt: tstz('last_post_at'),
  },
  (t) => [
    uniqueIndex('buyback_runs_window_idx').on(t.revenueWindowFrom, t.revenueWindowTo),
    index('buyback_runs_executed_idx').on(t.executedAt),
  ],
);

export const proposals = token.table(
  'proposals',
  {
    id: text('id').primaryKey(),
    kind: proposalKindEnum('kind').notNull(),
    body: jsonb('body').notNull().default({}),
    status: proposalStatusEnum('status').notNull().default('draft'),
    opensAt: tstz('opens_at').notNull(),
    closesAt: tstz('closes_at').notNull(),
    createdAt: createdAt(),
    authorId: text('author_id'),
    title: text('title'),
    bodyMd: text('body_md'),
    discussionLink: text('discussion_link'),
    businessKey: text('business_key'),
    requestHandle: text('request_handle'),
    revision: integer('revision').notNull().default(1),
    ordinal: integer('ordinal'),
    spaceId: text('space_id'),
    votingType: text('voting_type').notNull().default('basic'),
    choices: jsonb('choices'),
    snapshotCount: integer('snapshot_count'),
    snapshotTotal: amount('snapshot_total'),
    snapshotHash: text('snapshot_hash'),
    ranking: jsonb('ranking'),
  },
  (t) => [
    index('proposals_status_closes_idx').on(t.status, t.closesAt),
    index('proposals_kind_idx').on(t.kind),
    index('proposals_author_created_idx').on(t.authorId, t.createdAt),
  ],
);

export const governanceSpaces = token.table('governance_spaces', {
  id: text('id').primaryKey(),
  createdAt: createdAt(),
});

export const governanceFollows = token.table(
  'governance_follows',
  {
    spaceId: text('space_id')
      .notNull()
      .references(() => governanceSpaces.id),
    accountId: text('account_id').notNull(),
    following: boolean('following').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.accountId] })],
);

export const governanceProposer = token.table('governance_proposer', {
  id: boolean('id').primaryKey().default(true),
  kind: text('kind'),
  minStake: amount('min_stake'),
  accounts: jsonb('accounts'),
  periodLimit: integer('period_limit'),
  periodMs: bigint('period_ms', { mode: 'bigint' }),
  updatedAt: updatedAt(),
});

export const governanceVotes = token.table(
  'governance_votes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    proposalId: text('proposal_id')
      .notNull()
      .references(() => proposals.id),
    userId: text('user_id').notNull(),
    weight: amount('weight').notNull(),
    eligibleStake: amount('eligible_stake'),
    choice: voteChoiceEnum('choice'),
    ballot: jsonb('ballot'),
    castAt: tstz('cast_at').notNull().defaultNow(),
    signedBy: text('signed_by'),
    signature: text('signature'),
    signedMessage: text('signed_message'),
  },
  (t) => [
    index('governance_votes_proposal_idx').on(t.proposalId),
    uniqueIndex('governance_votes_one_per_user_idx').on(t.proposalId, t.userId),
  ],
);

export const governanceSnapshots = token.table(
  'governance_snapshots',
  {
    proposalId: text('proposal_id')
      .notNull()
      .references(() => proposals.id),
    userId: text('user_id').notNull(),
    power: amount('power').notNull(),
    takenAt: tstz('taken_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.proposalId, t.userId] }), index('governance_snapshots_user_idx').on(t.userId, t.takenAt)],
);

export const yieldWindows = token.table('yield_windows', {
  windowId: text('window_id').primaryKey(),
  totalAmount: amount('total_amount').notNull(),
  claimedAt: tstz('claimed_at').notNull().defaultNow(),
});

export const yieldWindowSources = token.table(
  'yield_window_sources',
  {
    windowId: text('window_id').notNull(),
    module: text('module').notNull(),
    amount: amount('amount').notNull(),
  },
  (t) => [primaryKey({ columns: [t.windowId, t.module] })],
);

export const yieldPayouts = token.table(
  'yield_payouts',
  {
    windowId: text('window_id').notNull(),
    userId: text('user_id').notNull(),
    amount: amount('amount').notNull(),
    ledgerTxId: text('ledger_tx_id'),
    paidAt: tstz('paid_at'),
    plannedAt: tstz('planned_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.windowId, t.userId] }),
    index('yield_payouts_unpaid_idx').on(t.windowId),
  ],
);

export const schema = {
  tokenParams,
  stakes,
  emissionEpochs,
  buybackRuns,
  proposals,
  governanceVotes,
  governanceSpaces,
  governanceFollows,
  governanceProposer,
  yieldWindows,
  yieldWindowSources,
  yieldPayouts,
};

import { z } from 'zod';
import type { Sql } from 'postgres';
import { jsonValueSchema, type JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import { claimRow, transaction, type Queryable } from '@intafaced/db';
import type { EventBus } from '@intafaced/events';
import {
  formatAmount,
  parseAmount,
  burnAccount,
  houseFees,
  tokenStakeAccount,
  MoneyError,
  type Amount,
  refusedWith,
} from '@intafaced/ledger-client';
import {
  STAKE_TIERS,
  accessTierFor,
  feeDiscountBps,
  isUnlocked,
  feeDiscountScheduleBlank,
  feeDiscountScheduleVersion,
  parseFeeDiscountSchedule,
  publishableFeeDiscountSchedule,
  stakeWeight,
  unlockDate,
  type FeeDiscountSchedule,
  type PublishedFeeDiscountSchedule,
  type StakeTier,
} from './economics/staking.js';
import { distributeYield, splitBuyback, type BuybackParams } from './economics/buyback.js';
import { cumulativeEmission, epochReward, type EmissionParams } from './economics/emission.js';
import { withMoneySpan } from './tracing.js';
import type { TokenLedger } from './ledger-client.js';
import {
  BALLOT_BPS,
  BallotError,
  MAX_CHOICES,
  assertVotingType,
  normalizeChoices,
  parseStoredBallot,
  tallyChoices,
  validateBallot,
  type Ballot,
  type ChoiceTally,
  type VotingType,
} from './ballot-tally.js';
import {
  parseVoteRule,
  readPowerHistory,
  readProposalPower,
  readSealedSnapshot,
  SIGNED_VOTE_UNAVAILABLE,
  sealFromRow,
  type PowerHistoryEntry,
  type ProposalPower,
  type SnapshotSeal,
} from './governance-vote.js';
import { GOVERNANCE_EXECUTE_UNWIRED, GOVERNANCE_QUORUM_UNSET, decideProposalOutcome, executeUnwiredFor } from './governance-close.js';
import { voteMessage, type VoteSignaturePort } from './vote-signature.js';
import {
  cancelGovernanceProposal,
  governanceRoleOf,
  governanceRoles,
  governanceSettingsHistory,
  precheckGovernanceRole,
  precheckGovernanceSettings,
  proposalWindow,
  readGovernanceSettings,
  setGovernanceRole,
  setGovernanceSettings,
  type GovernanceRole,
  type GovernanceRoleRow,
  type GovernanceSettings,
} from './governance-settings.js';
import {
  reportBuybackRuns,
  reportLastBuyback,
  reportTreasury,
  type BuybackRunRow,
  type BuybackRunView,
  type LastBuybackRow,
  type TokenTreasuryView,
  type TreasurySums,
} from './treasury-view.js';
import {
  assessProposalAccess,
  editGovernanceDraft,
  insertGovernanceProposal,
  listGovernanceProposals,
  loadProposalRow,
  openDueDrafts,
  proposalCard,
  readGovernanceSpace,
  setGovernanceFollow,
  type ProposalAccess,
} from './governance-home.js';

const YieldSourceRow = z.object({ module: z.string(), amount: z.string() });

export class TokenError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'token.stake_not_found'
      | 'token.stake_locked'
      | 'token.stake_closed'
      | 'token.stake_conflict'
      | 'token.stake_id_required'
      | 'token.stake_claim_missing'
      | 'token.stake_ledger_mismatch'
      | 'token.epoch_closed'
      | 'token.epoch_too_early'
      | 'token.supply_exhausted'
      | 'token.nothing_to_distribute'
      | 'token.yield_source_underfunded'
      | 'token.yield_window_mismatch'
      | 'token.yield_job_unset'
      | 'token.emissions_tick_unset'
      | 'token.buyback_window_overlap'
      | 'token.buyback_window_invalid'
      | 'token.buyback_run_conflict'
      | 'token.buyback_revenue_invalid'
      | 'token.buyback_tokens_unmoved'
      | 'token.buyback_job_unset'
      | 'token.buyback_book_empty'
      | 'token.params_missing'
      | 'token.params_invalid'
      | 'token.params_unset'
      | 'token.fee_discount_stale'
      | 'token.fee_discount_invalid'
      | 'token.proposal_not_found'
      | 'token.proposal_not_open'
      | 'token.proposal_window'
      | 'token.proposal_not_allowed'
      | 'token.already_voted'
      | 'token.no_voting_weight'
      | 'token.proposal_list_limit_unset'
      | 'token.stakes_list_limit_unset'
      | 'token.governance_quorum_unset'
      | 'token.governance_snapshot_missing'
      | 'token.governance_execute_unwired'
      | 'token.staking_asset_unpublished'
      | 'token.stake_tier_unknown'
      | 'token.stake_amount_invalid'
      | 'token.history_list_limit_unset'
      | 'token.history_cursor_invalid'
      | 'token.emission_schedule_count_unset'
      | 'token.ledger_tx_unread'
      | 'token.delegation_delegatee_unset'
      | 'token.delegation_delegatee_invalid'
      | 'token.delegation_unavailable'
      | 'token.treasury_figure_unreadable'
      | 'token.vote_history_unreadable'
      | 'token.proposer_rule_unset'
      | 'token.proposal_limit_unset'
      | 'token.proposal_limit_reached'
      | 'token.proposal_not_editable'
      | 'token.proposal_title_invalid'
      | 'token.proposal_handle_invalid'
      | 'token.ballot_invalid'
      | 'token.voting_type_unsupported'
      | 'token.vote_rule_unset'
      | 'token.vote_rule_not_met'
      | 'token.signed_vote_unavailable'
      | 'token.vote_signature_required'
      | 'token.vote_signature_invalid'
      | 'token.proposal_window_unset'
      | 'token.permission_denied'
      | 'token.role_invalid'
      | 'token.role_stale'
      | 'token.settings_invalid'
      | 'token.settings_stale'
      | 'token.cancel_reason_invalid'
      | 'token.proposal_not_cancellable',
    readonly retryAfterMs?: number,
    readonly config?: string,
    readonly blocker?: 'no_chain_service',
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

export function assertProposalListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new TokenError('Proposal list limit is unset', 'token.proposal_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new TokenError('Proposal list limit is unset', 'token.proposal_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertStakesListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new TokenError('Stake list limit is unset', 'token.stakes_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new TokenError('Stake list limit is unset', 'token.stakes_list_limit_unset');
  }
  return Math.min(200, n);
}

function assertHistoryListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new TokenError('History list limit is unset', 'token.history_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new TokenError('History list limit is unset', 'token.history_list_limit_unset');
  }
  return Math.min(200, n);
}

function assertEmissionScheduleCount(count: number | undefined): number {
  if (count === undefined || typeof count !== 'number' || !Number.isFinite(count)) {
    throw new TokenError('Emission schedule length is unset', 'token.emission_schedule_count_unset');
  }
  const n = Math.floor(count);
  if (n < 1) {
    throw new TokenError('Emission schedule length is unset', 'token.emission_schedule_count_unset');
  }
  return Math.min(200, n);
}

const HISTORY_CURSOR_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export interface HistoryCursor {
  readonly at: string;
  readonly key: string;
}

function encodeHistoryCursor(at: string, key: string): string {
  return Buffer.from(JSON.stringify({ v: 1, at, key }), 'utf8').toString('base64url');
}

function decodeHistoryCursor(raw: string): HistoryCursor {
  if (raw.length < 1 || raw.length > 512 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
    throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
  }
  const { v, at, key } = parsed as { v?: unknown; at?: unknown; key?: unknown };
  if (v !== 1 || typeof at !== 'string' || !HISTORY_CURSOR_AT.test(at)) {
    throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
  }
  if (typeof key !== 'string' || key.length < 1 || key.length > 128) {
    throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
  }
  return { at, key };
}

export interface StakePreview {
  readonly tier: StakeTier;
  readonly unlocksAt: string | null;
  readonly multiplierBps: number;
  readonly effectiveWeight: string;
}

export function previewStakeTerms(input: { amount: Amount; tier: string; at: Date; stakingAssetPublished: boolean }): StakePreview {
  if (!input.stakingAssetPublished) {
    throw new TokenError('Staking asset is not published', 'token.staking_asset_unpublished');
  }
  if (!Object.hasOwn(STAKE_TIERS, input.tier)) {
    throw new TokenError(`Unknown stake tier "${input.tier}"`, 'token.stake_tier_unknown');
  }
  if (input.amount <= 0n) {
    throw new TokenError('Stake amount must be positive', 'token.stake_amount_invalid');
  }
  const tier = input.tier as StakeTier;
  const unlocksAt = unlockDate(tier, input.at);
  return {
    tier,
    unlocksAt: unlocksAt === null ? null : unlocksAt.toISOString(),
    multiplierBps: STAKE_TIERS[tier].multiplierBps,
    effectiveWeight: formatAmount(stakeWeight(input.amount, tier)),
  };
}

export interface UnstakePreview {
  readonly status: 'locked_until' | 'ready' | 'closing' | 'pending' | 'closed';
  readonly unlocksAt: string | null;
  readonly amount: string;
  readonly afterUnlock: 'full_principal' | null;
  readonly refusal: 'token.stake_locked' | 'token.stake_closed' | null;
}

export interface PayoutHistoryItem {
  readonly windowId: string;
  readonly amount: string | null;
  readonly assetId: string | null;
  readonly ledgerTxId: string | null;
  readonly reason: 'ledger_tx_unread' | null;
}

export interface PayoutHistoryPage {
  readonly items: PayoutHistoryItem[];
  readonly nextCursor: string | null;
}

export type VoteHistoryItem = {
  readonly proposalId: string;
  readonly title: string | null;
  readonly titleReason: 'proposal_title_unset' | null;
  readonly votingType: VotingType;
  readonly weight: string;
  readonly castAt: string;
} & (
  | { readonly choice: 'for' | 'against' | 'abstain'; readonly ballot: null }
  | { readonly choice: null; readonly ballot: Ballot }
);

export interface VoteHistoryPage {
  readonly items: VoteHistoryItem[];
  readonly nextCursor: string | null;
}

export interface EmissionScheduleView {
  readonly params: {
    readonly initialEpochReward: string;
    readonly halvingIntervalEpochs: number;
    readonly maxSupply: string;
  } | null;
  readonly epochs: Array<{ readonly epoch: number; readonly reward: string }> | null;
  readonly missing: string | null;
  readonly reason: 'token.params_unset' | 'token.params_missing' | 'token.params_invalid' | null;
}

export type BuybackRunStatus = 'pending' | 'settled';

export type ProposalKind = 'listing' | 'fee_param' | 'curriculum' | 'grant';
export type ProposalStatus = 'draft' | 'open' | 'passed' | 'rejected' | 'executed' | 'cancelled' | 'closed_ranked';
export type VoteChoice = 'for' | 'against' | 'abstain';

export interface ProposalCounts {
  votes: number;
  for: number;
  against: number;
  abstain: number;
}

export interface ProposalRecord {
  id: string;
  kind: ProposalKind;
  body: Record<string, unknown>;
  status: ProposalStatus;
  opensAt: Date;
  closesAt: Date;
  createdAt: Date;
  title: string | null;
  bodyMd: string | null;
  discussionLink: string | null;
  businessKey: string | null;
  authorId: string | null;
  revision: number;
  votingType: VotingType;
  choices: string[] | null;
  snapshot: SnapshotSeal | null;
  ranking: number[] | null;
  cancel: { reason: string; at: Date } | null;
  counts: ProposalCounts;
}

export interface VoteRecord {
  id: string;
  proposalId: string;
  userId: string;
  weight: Amount;
  choice: VoteChoice | null;
  ballot: Ballot | null;
  castAt: Date;
  signedBy: string;
}

export interface ProposalTally {
  forWeight: Amount;
  againstWeight: Amount;
  abstainWeight: Amount;
  totalWeight: Amount;
  voterCount: number;
}

export interface VoteRuleState {
  minPower: Amount | null;
  code: TokenError['code'] | null;
}

export interface ProposalDetail extends ProposalRecord {
  tally: ProposalTally;
  choiceTally: ChoiceTally | null;
}

export interface ProposalCloseResult extends ProposalDetail {
  execute: typeof GOVERNANCE_EXECUTE_UNWIRED | null;
}

export interface TokenServiceOptions {
  assetId?: string;
  emission?: EmissionParams;
  buyback?: BuybackParams;
  feeScheduleTtlMs?: number;
  loadParamsFromDb?: boolean;
  governanceQuorumBps?: number;
  governanceThresholdBps?: number;
  emissionEpochMs?: number;
  voteRule?: string;
  voteSignatures?: VoteSignaturePort;
}

const DEFAULT_EMISSION_EPOCH_MS = 86_400_000;

function describeDuration(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 1000));
  const units: Array<[string, number]> = [
    ['d', Math.floor(total / 86_400)],
    ['h', Math.floor((total % 86_400) / 3_600)],
    ['m', Math.floor((total % 3_600) / 60)],
    ['s', total % 60],
  ];
  return units
    .filter(([, n]) => n > 0)
    .map(([u, n]) => `${n}${u}`)
    .join(' ');
}

export interface YieldPlanRow {
  userId: string;
  amount: Amount;
  ledgerTxId: string | null;
}

export interface YieldRunResult {
  windowId: string;
  distributed: Amount;
  recipients: number;
  skipped: number;
  alreadyPaid: number;
}

export interface BuybackRunResult {
  runId: string;
  tokensBought: Amount;
  burned: Amount;
  toRewards: Amount;
}

export interface StakeRecord {
  id: string;
  userId: string;
  amount: Amount;
  tier: StakeTier;
  startedAt: Date;
  unlocksAt: Date | null;
  status: 'pending' | 'active' | 'unstaking' | 'closed';
}

function proposalTitle(body: unknown): { title: string | null; reason: 'proposal_title_unset' | null } {
  if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
    const title = (body as Record<string, unknown>).title;
    if (typeof title === 'string' && title.trim() !== '') return { title, reason: null };
  }
  return { title: null, reason: 'proposal_title_unset' };
}

async function readFeeDiscountRow(sql: Queryable, opts: { forUpdate?: boolean } = {}): Promise<unknown> {
  const rows = opts.forUpdate
    ? await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true FOR UPDATE`
    : await sql<Array<{ fee_discount_schedule: unknown }>>`SELECT fee_discount_schedule FROM token.token_params WHERE id = true`;
  if (rows.length === 0) throw new TokenError('token_params singleton row is missing — run migrations', 'token.params_missing');
  return rows[0]!.fee_discount_schedule;
}

export function feeDiscountLadderToPublish(raw: unknown): PublishedFeeDiscountSchedule {
  try {
    return publishableFeeDiscountSchedule(raw);
  } catch (err) {
    if (err instanceof RangeError || err instanceof MoneyError) throw new TokenError(err.message, 'token.fee_discount_invalid');
    throw err;
  }
}

function throwParamsUnset(config: string): never {
  throw new TokenError(`${config} is unset`, 'token.params_unset', undefined, config);
}

const BUYBACK_QUIET_SECONDS = 120;

export class TokenService {
  private readonly assetId: string;
  private readonly feeScheduleTtlMs: number;
  private readonly loadParamsFromDb: boolean;
  private feeScheduleCache: { schedule: FeeDiscountSchedule; loadedAt: number } | null = null;
  private feeScheduleGeneration = 0;
  private buybackParamsCache: { params: BuybackParams; loadedAt: number } | null = null;
  private readonly emissionEpochMs: number;
  private emissionParamsCache: { params: EmissionParams; loadedAt: number } | null = null;

  constructor(
    private readonly sql: Sql,
    private readonly ledger: TokenLedger,
    private readonly bus: EventBus,
    private readonly options: TokenServiceOptions,
  ) {
    this.assetId = options.assetId ?? 'IFC';
    this.feeScheduleTtlMs = options.feeScheduleTtlMs ?? 60_000;
    this.loadParamsFromDb = options.loadParamsFromDb !== false;
    this.emissionEpochMs = options.emissionEpochMs ?? DEFAULT_EMISSION_EPOCH_MS;
    if (!Number.isSafeInteger(this.emissionEpochMs) || this.emissionEpochMs < 0) {
      throw new Error('TokenService emissionEpochMs must be a non-negative integer (0 = gate off, tests only)');
    }
    if (!this.loadParamsFromDb) {
      if (!options.emission || !options.buyback) {
        throw new Error('TokenService test mode requires emission and buyback overrides when loadParamsFromDb is false');
      }
    }
  }

  async stake(input: { userId: string; amount: Amount; tier: StakeTier; stakeId: string }): Promise<StakeRecord> {
    const stakeId = input.stakeId?.trim() ?? '';
    if (!stakeId) {
      throw new TokenError('stakeId is required; a stake does not mint one', 'token.stake_id_required');
    }

    return withMoneySpan(
      'token.stake',
      { operation: 'stake', userId: input.userId, amount: formatAmount(input.amount), tier: input.tier },
      async () => {
        const startedAt = new Date();
        const unlocksAt = unlockDate(input.tier, startedAt);

        const { fresh, ...claimed } = await this.claimStakePending({
          stakeId,
          userId: input.userId,
          amount: input.amount,
          tier: input.tier,
          startedAt,
          unlocksAt,
        });

        if (claimed.status === 'active' || claimed.status === 'unstaking' || claimed.status === 'closed') {
          return claimed;
        }

        try {
          await this.ledger.postRecipe({
            recipe: 'stake',
            input: {
              stakeId: claimed.id,
              userId: claimed.userId,
              assetId: this.assetId,
              amount: formatAmount(claimed.amount),
              tier: claimed.tier,
            },
          });
        } catch (err) {
          if (fresh && refusedWith(err, ['ledger.insufficient_funds'])) {
            await this.sql`
              DELETE FROM token.stakes WHERE id = ${claimed.id} AND status = 'pending'
            `;
          }
          throw err;
        }

        const activated = await this.sql<
          Array<{
            id: string;
            user_id: string;
            amount: string;
            tier: StakeTier;
            started_at: Date;
            unlocks_at: Date | null;
            status: string;
          }>
        >`
          UPDATE token.stakes SET status = 'active' WHERE id = ${claimed.id} AND status = 'pending'
          RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
        `;

        if (!activated[0]) {
          const existing = await this.getStake(claimed.id);
          if (existing && (existing.status === 'active' || existing.status === 'unstaking' || existing.status === 'closed')) {
            return existing;
          }
          throw new TokenError(
            `Stake claim ${claimed.id} vanished after the ledger post — principal may still be in the stake account; retry the same stakeId or reconcile, do not invent a new claim`,
            'token.stake_claim_missing',
          );
        }

        const row = activated[0];

        await this.bus.publish(
          'stakeCreated',
          {
            stakeId: row.id,
            userId: row.user_id,
            amount: formatAmount(parseAmount(row.amount)),
            tier: row.tier,
            unlocksAt: row.unlocks_at?.toISOString() ?? null,
          },
          { idempotencyKey: `token.stake:${row.id}` },
        );

        return {
          id: row.id,
          userId: row.user_id,
          amount: parseAmount(row.amount),
          tier: row.tier,
          startedAt: row.started_at,
          unlocksAt: row.unlocks_at,
          status: 'active' as const,
        };
      },
    );
  }

  private async claimStakePending(input: {
    stakeId: string;
    userId: string;
    amount: Amount;
    tier: StakeTier;
    startedAt: Date;
    unlocksAt: Date | null;
  }): Promise<StakeRecord & { fresh: boolean }> {
    const inserted = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      INSERT INTO token.stakes (id, user_id, amount, tier, multiplier_bps, started_at, unlocks_at, status)
      VALUES (
        ${input.stakeId}, ${input.userId}, ${formatAmount(input.amount)}::numeric, ${input.tier},
        ${STAKE_TIERS[input.tier].multiplierBps}, ${input.startedAt}, ${input.unlocksAt}, 'pending'
      )
      ON CONFLICT (id) DO NOTHING
      RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
    `;
    if (inserted[0]) {
      const row = inserted[0];
      return {
        id: row.id,
        userId: row.user_id,
        amount: parseAmount(row.amount),
        tier: row.tier,
        startedAt: row.started_at,
        unlocksAt: row.unlocks_at,
        status: row.status as StakeRecord['status'],
        fresh: true,
      };
    }

    const rows = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      SELECT id, user_id, amount, tier, started_at, unlocks_at, status
        FROM token.stakes WHERE id = ${input.stakeId} FOR UPDATE
    `;
    const existing = rows[0];
    if (!existing) {
      throw new TokenError(`Stake ${input.stakeId} disappeared after conflict`, 'token.stake_not_found');
    }

    const amount = parseAmount(existing.amount);
    const mismatch = existing.user_id !== input.userId || amount !== input.amount || existing.tier !== input.tier;
    if (mismatch) {
      throw new TokenError(
        `Stake ${input.stakeId} was already claimed as ${formatAmount(amount)} ${existing.tier} by ${existing.user_id}`,
        'token.stake_conflict',
      );
    }

    return {
      id: existing.id,
      userId: existing.user_id,
      amount,
      tier: existing.tier,
      startedAt: existing.started_at,
      unlocksAt: existing.unlocks_at,
      status: existing.status as StakeRecord['status'],
      fresh: false,
    };
  }

  async unstake(stakeId: string, now: Date = new Date()): Promise<StakeRecord> {
    return withMoneySpan('token.unstake', { operation: 'unstake' }, async () => this.unstakeInner(stakeId, now));
  }

  private async unstakeInner(stakeId: string, now: Date): Promise<StakeRecord> {
    const claimed = await transaction(
      this.sql,
      async (tx) => {
        const rows = await tx<
          Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
        >`
          SELECT id, user_id, amount, tier, started_at, unlocks_at, status
            FROM token.stakes WHERE id = ${stakeId} FOR UPDATE
        `;

        const row = rows[0];
        if (!row) throw new TokenError(`Stake ${stakeId} not found`, 'token.stake_not_found');
        if (row.status === 'closed') throw new TokenError('Stake is already closed', 'token.stake_closed');
        if (row.status === 'pending') {
          throw new TokenError('Stake is still pending funding — cannot unstake', 'token.stake_locked');
        }
        if (row.status !== 'active' && row.status !== 'unstaking') {
          throw new TokenError(`Stake is not unstakable (status=${row.status})`, 'token.stake_closed');
        }

        if (row.status === 'active' && !isUnlocked(row.tier, row.started_at, now)) {
          throw new TokenError(`Stake is locked until ${row.unlocks_at?.toISOString() ?? 'unlock'} (${row.tier})`, 'token.stake_locked');
        }

        const recorded = parseAmount(row.amount);
        const book = (await this.ledger.balance(tokenStakeAccount(row.user_id, this.assetId, row.id))).amount;
        const retryingCommittedUnstake = row.status === 'unstaking' && book === 0n;
        if (book !== recorded && !retryingCommittedUnstake) {
          throw new TokenError(
            `Stake ${row.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
            'token.stake_ledger_mismatch',
          );
        }

        if (row.status === 'active') {
          await tx`UPDATE token.stakes SET status = 'unstaking' WHERE id = ${stakeId} AND status = 'active'`;
        }

        return {
          id: stakeId,
          userId: row.user_id,
          amount: parseAmount(row.amount),
          tier: row.tier,
          startedAt: row.started_at,
          unlocksAt: row.unlocks_at,
        };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );

    await this.ledger.postRecipe({
      recipe: 'unstake',
      input: {
        stakeId: claimed.id,
        userId: claimed.userId,
        assetId: this.assetId,
        amount: formatAmount(claimed.amount),
        tier: claimed.tier,
      },
    });

    const closed = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      UPDATE token.stakes
         SET status = 'closed'
       WHERE id = ${claimed.id} AND status = 'unstaking'
   RETURNING id, user_id, amount, tier, started_at, unlocks_at, status
    `;

    if (closed.length === 0) {
      throw new TokenError('Stake is already closed', 'token.stake_closed');
    }

    const done = closed[0]!;
    return {
      id: done.id,
      userId: done.user_id,
      amount: parseAmount(done.amount),
      tier: done.tier,
      startedAt: done.started_at,
      unlocksAt: done.unlocks_at,
      status: 'closed' as const,
    };
  }

  async stakeOf(userId: string): Promise<Amount> {
    return this.stakeOfOn(this.sql, userId);
  }

  private async stakeOfOn(sql: Sql, userId: string): Promise<Amount> {
    const rows = await sql<Array<{ id: string; amount: string }>>`
      SELECT id, amount FROM token.stakes WHERE user_id = ${userId} AND status = 'active' ORDER BY id
    `;
    let total: Amount = 0n;
    for (const row of rows) {
      const recorded = parseAmount(row.amount);
      const book = (await this.ledger.balance(tokenStakeAccount(userId, this.assetId, row.id))).amount;
      if (book !== recorded) {
        throw new TokenError(
          `Stake ${row.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
          'token.stake_ledger_mismatch',
        );
      }
      total += book;
    }
    return total;
  }

  private async snapshotActiveStake(sql: Queryable): Promise<{ total: Amount; byUser: Map<string, Amount> }> {
    const rows = await sql<Array<{ id: string; user_id: string; amount: string }>>`
      SELECT id, user_id, amount
        FROM token.stakes
       WHERE status = 'active'
       ORDER BY id
       FOR UPDATE
    `;
    const byUser = new Map<string, Amount>();
    let total: Amount = 0n;
    for (const row of rows) {
      const recorded = parseAmount(row.amount);
      const book = (await this.ledger.balance(tokenStakeAccount(row.user_id, this.assetId, row.id))).amount;
      if (book !== recorded) {
        throw new TokenError(
          `Stake ${row.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
          'token.stake_ledger_mismatch',
        );
      }
      total += book;
      byUser.set(row.user_id, (byUser.get(row.user_id) ?? 0n) + book);
    }
    return { total, byUser };
  }

  async getStake(stakeId: string): Promise<StakeRecord | null> {
    const rows = await this.sql<
      Array<{ id: string; user_id: string; amount: string; tier: StakeTier; started_at: Date; unlocks_at: Date | null; status: string }>
    >`
      SELECT id, user_id, amount, tier, started_at, unlocks_at, status
        FROM token.stakes WHERE id = ${stakeId}
    `;
    const row = rows[0];
    if (!row) return null;
    if (row.status !== 'active' && row.status !== 'unstaking' && row.status !== 'closed' && row.status !== 'pending') {
      return null;
    }
    return {
      id: row.id,
      userId: row.user_id,
      amount: parseAmount(row.amount),
      tier: row.tier,
      startedAt: row.started_at,
      unlocksAt: row.unlocks_at,
      status: row.status as StakeRecord['status'],
    };
  }

  async listStakes(userId: string, status: 'active' | 'closed' | 'pending' | 'all' = 'active', limit?: number): Promise<StakeRecord[]> {
    const page = assertStakesListLimit(limit);
    const rows =
      status === 'all'
        ? await this.sql<
            Array<{
              id: string;
              user_id: string;
              amount: string;
              tier: StakeTier;
              started_at: Date;
              unlocks_at: Date | null;
              status: string;
            }>
          >`
            SELECT id, user_id, amount, tier, started_at, unlocks_at, status
              FROM token.stakes
             WHERE user_id = ${userId} AND status IN ('pending', 'active', 'unstaking', 'closed')
             ORDER BY started_at DESC, id ASC
             LIMIT ${page}
          `
        : await this.sql<
            Array<{
              id: string;
              user_id: string;
              amount: string;
              tier: StakeTier;
              started_at: Date;
              unlocks_at: Date | null;
              status: string;
            }>
          >`
            SELECT id, user_id, amount, tier, started_at, unlocks_at, status
              FROM token.stakes
             WHERE user_id = ${userId} AND status = ${status}
             ORDER BY started_at DESC, id ASC
             LIMIT ${page}
          `;

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      amount: parseAmount(row.amount),
      tier: row.tier,
      startedAt: row.started_at,
      unlocksAt: row.unlocks_at,
      status: row.status as StakeRecord['status'],
    }));
  }

  previewStake(input: { amount: Amount; tier: string; at?: Date; stakingAssetPublished: boolean }): StakePreview {
    return previewStakeTerms({
      amount: input.amount,
      tier: input.tier,
      at: input.at ?? new Date(),
      stakingAssetPublished: input.stakingAssetPublished,
    });
  }

  async previewUnstake(stakeId: string, userId: string, now: Date = new Date()): Promise<UnstakePreview> {
    const rows = await this.sql<
      Array<{
        id: string;
        user_id: string;
        amount: string;
        tier: StakeTier;
        started_at: Date;
        unlocks_at: Date | null;
        status: string;
      }>
    >`
      SELECT id, user_id, amount, tier, started_at, unlocks_at, status
        FROM token.stakes WHERE id = ${stakeId}
    `;
    const row = rows[0];
    if (!row || row.user_id !== userId) {
      throw new TokenError(`Stake ${stakeId} not found`, 'token.stake_not_found');
    }
    if (row.status !== 'active' && row.status !== 'unstaking' && row.status !== 'closed' && row.status !== 'pending') {
      throw new TokenError(`Stake ${stakeId} not found`, 'token.stake_not_found');
    }

    const amount = formatAmount(parseAmount(row.amount));
    const unlocksAt = row.unlocks_at ? row.unlocks_at.toISOString() : null;

    if (row.status === 'closed') {
      return { status: 'closed', unlocksAt, amount, afterUnlock: null, refusal: 'token.stake_closed' };
    }
    if (row.status === 'pending') {
      return { status: 'pending', unlocksAt, amount, afterUnlock: null, refusal: 'token.stake_locked' };
    }
    if (row.status === 'unstaking') {
      return { status: 'closing', unlocksAt, amount, afterUnlock: 'full_principal', refusal: null };
    }
    if (!isUnlocked(row.tier, row.started_at, now)) {
      return { status: 'locked_until', unlocksAt, amount, afterUnlock: 'full_principal', refusal: 'token.stake_locked' };
    }
    return { status: 'ready', unlocksAt, amount, afterUnlock: 'full_principal', refusal: null };
  }

  async yieldHistory(userId: string, limit: number | undefined, cursor?: string): Promise<PayoutHistoryPage> {
    const page = await this.listOwnYieldRows(userId, limit, cursor);
    return {
      items: page.rows.map((row) => ({
        windowId: row.window_id,
        amount: formatAmount(parseAmount(row.amount)),
        assetId: this.assetId,
        ledgerTxId: row.ledger_tx_id,
        reason: null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  async revenueShareHistory(userId: string, limit: number | undefined, cursor?: string): Promise<PayoutHistoryPage> {
    const page = await this.listOwnYieldRows(userId, limit, cursor);
    const items: PayoutHistoryItem[] = [];
    for (const row of page.rows) {
      const tx = await this.ledger.getTxByKey(`reward:yield:${row.window_id}:${userId}`);
      const debit = tx?.entries.find((entry) => entry.direction === 'debit');
      const idAgrees = tx !== null && (row.ledger_tx_id === null || tx.id === row.ledger_tx_id);
      if (!tx || !debit || !idAgrees) {
        items.push({
          windowId: row.window_id,
          amount: null,
          assetId: null,
          ledgerTxId: null,
          reason: 'ledger_tx_unread',
        });
        continue;
      }
      items.push({
        windowId: row.window_id,
        amount: formatAmount(debit.amount),
        assetId: debit.assetId,
        ledgerTxId: tx.id,
        reason: null,
      });
    }
    return { items, nextCursor: page.nextCursor };
  }

  async myVotes(userId: string, limit: number | undefined, cursor?: string): Promise<VoteHistoryPage> {
    const page = assertHistoryListLimit(limit);
    const mark = cursor === undefined ? null : decodeHistoryCursor(cursor);
    if (mark && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(mark.key)) {
      throw new TokenError('History cursor is not valid', 'token.history_cursor_invalid');
    }
    const rows = await this.sql<
      Array<{
        proposal_id: string;
        body: unknown;
        voting_type: string;
        choice: 'for' | 'against' | 'abstain' | null;
        ballot: unknown;
        weight: string;
        cast_at: Date;
        cast_cursor: string;
        id: string;
      }>
    >`
      SELECT v.proposal_id, p.body, p.voting_type, v.choice, v.ballot, v.weight::text AS weight, v.cast_at, v.id,
             to_char(v.cast_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cast_cursor
        FROM token.governance_votes v
        JOIN token.proposals p ON p.id = v.proposal_id
       WHERE v.user_id = ${userId}
         ${mark ? this.sql`AND (v.cast_at, v.id) < (${mark.at}::timestamptz, ${mark.key}::uuid)` : this.sql``}
       ORDER BY v.cast_at DESC, v.id DESC
       LIMIT ${page + 1}
    `;
    const kept = rows.slice(0, page);
    const last = kept[kept.length - 1];
    return {
      items: kept.map((row): VoteHistoryItem => {
        const title = proposalTitle(row.body);
        const shared = {
          proposalId: row.proposal_id,
          title: title.title,
          titleReason: title.reason,
          votingType: storedVoteHistoryType(row.voting_type),
          weight: formatAmount(parseAmount(row.weight)),
          castAt: row.cast_at.toISOString(),
        };
        const ballot = storedVoteHistoryBallot(row.ballot);
        if (row.choice !== null && ballot === null) return { ...shared, choice: row.choice, ballot: null };
        if (row.choice === null && ballot !== null) return { ...shared, choice: null, ballot };
        throw voteHistoryUnreadable();
      }),
      nextCursor: rows.length > page && last ? encodeHistoryCursor(last.cast_cursor, last.id) : null,
    };
  }

  private async listOwnYieldRows(
    userId: string,
    limit: number | undefined,
    cursor: string | undefined,
  ): Promise<{
    rows: Array<{ window_id: string; amount: string; ledger_tx_id: string | null; planned_cursor: string }>;
    nextCursor: string | null;
  }> {
    const page = assertHistoryListLimit(limit);
    const mark = cursor === undefined ? null : decodeHistoryCursor(cursor);
    const rows = await this.sql<Array<{ window_id: string; amount: string; ledger_tx_id: string | null; planned_cursor: string }>>`
      SELECT window_id, amount::text AS amount, ledger_tx_id,
             to_char(planned_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS planned_cursor
        FROM token.yield_payouts
       WHERE user_id = ${userId}
         ${mark ? this.sql`AND (planned_at, window_id) < (${mark.at}::timestamptz, ${mark.key})` : this.sql``}
       ORDER BY planned_at DESC, window_id DESC
       LIMIT ${page + 1}
    `;
    const kept = rows.slice(0, page);
    const last = kept[kept.length - 1];
    return {
      rows: kept,
      nextCursor: rows.length > page && last ? encodeHistoryCursor(last.planned_cursor, last.window_id) : null,
    };
  }

  async feeDiscountSchedule(now: number = Date.now()): Promise<FeeDiscountSchedule> {
    const cached = this.feeScheduleCache;
    if (cached && this.feeScheduleTtlMs > 0 && now - cached.loadedAt < this.feeScheduleTtlMs) return cached.schedule;

    const generation = this.feeScheduleGeneration;
    const raw = await readFeeDiscountRow(this.sql);
    if (feeDiscountScheduleBlank(raw)) {
      throwParamsUnset('token_params.fee_discount_schedule');
    }

    let schedule: FeeDiscountSchedule;
    try {
      schedule = parseFeeDiscountSchedule(raw);
    } catch (err) {
      if (err instanceof TokenError) throw err;
      throw new TokenError('token_params.fee_discount_schedule is not a valid schedule', 'token.params_invalid');
    }
    if (generation === this.feeScheduleGeneration) this.feeScheduleCache = { schedule, loadedAt: now };
    return schedule;
  }

  async feeDiscountScheduleRow(): Promise<{ schedule: JsonValue; version: string }> {
    const raw = await readFeeDiscountRow(this.sql);
    return { schedule: feeDiscountScheduleBlank(raw) ? null : jsonValueSchema.parse(raw), version: feeDiscountScheduleVersion(raw) };
  }

  async publishFeeDiscountSchedule(input: {
    schedule: unknown;
    expectedVersion: string;
  }): Promise<{ schedule: PublishedFeeDiscountSchedule; version: string; previousVersion: string }> {
    const schedule = feeDiscountLadderToPublish(input.schedule);
    const written = await transaction(this.sql, async (tx) => {
      const previousVersion = feeDiscountScheduleVersion(await readFeeDiscountRow(tx, { forUpdate: true }));
      if (previousVersion !== input.expectedVersion) {
        throw new TokenError(
          `expectedVersion ${input.expectedVersion} is stale; the stored schedule is ${previousVersion}`,
          'token.fee_discount_stale',
        );
      }
      await tx`
        UPDATE token.token_params SET fee_discount_schedule = ${tx.json(schedule as never)}, updated_at = now() WHERE id = true
      `;
      return { previousVersion };
    });
    this.feeScheduleGeneration += 1;
    this.feeScheduleCache = null;
    return { schedule, version: feeDiscountScheduleVersion(schedule), previousVersion: written.previousVersion };
  }

  async buybackParams(now: number = Date.now()): Promise<BuybackParams> {
    if (!this.loadParamsFromDb) return this.options.buyback!;
    const cached = this.buybackParamsCache;
    if (cached && this.feeScheduleTtlMs > 0 && now - cached.loadedAt < this.feeScheduleTtlMs) return cached.params;

    const rows = await this.sql<Array<{ buyback_bps: string | null; burn_split_bps: string | null }>>`
      SELECT buyback_bps::text, burn_split_bps::text FROM token.token_params WHERE id = true
    `;
    if (rows.length === 0) throw new TokenError('token_params singleton row is missing — run migrations', 'token.params_missing');
    const buybackRaw = rows[0]!.buyback_bps;
    const burnRaw = rows[0]!.burn_split_bps;
    if (buybackRaw == null || buybackRaw.trim() === '') {
      throwParamsUnset('token_params.buyback_bps');
    }
    if (burnRaw == null || burnRaw.trim() === '') {
      throwParamsUnset('token_params.burn_split_bps');
    }
    const params: BuybackParams = {
      buybackBps: Number(buybackRaw),
      burnSplitBps: Number(burnRaw),
    };
    if (!Number.isInteger(params.buybackBps) || params.buybackBps < 0 || params.buybackBps > 10_000) {
      throw new TokenError(`token_params.buyback_bps out of range: ${params.buybackBps}`, 'token.params_invalid');
    }
    if (!Number.isInteger(params.burnSplitBps) || params.burnSplitBps < 0 || params.burnSplitBps > 10_000) {
      throw new TokenError(`token_params.burn_split_bps out of range: ${params.burnSplitBps}`, 'token.params_invalid');
    }
    this.buybackParamsCache = { params, loadedAt: now };
    return params;
  }

  async emissionParams(now: number = Date.now()): Promise<EmissionParams> {
    if (!this.loadParamsFromDb) return this.options.emission!;
    const cached = this.emissionParamsCache;
    if (cached && this.feeScheduleTtlMs > 0 && now - cached.loadedAt < this.feeScheduleTtlMs) return cached.params;

    const rows = await this.sql<Array<{ total_supply: string | null; halving_interval: number | null; emission_curve: unknown }>>`
      SELECT total_supply::text, halving_interval, emission_curve FROM token.token_params WHERE id = true
    `;
    if (rows.length === 0) throw new TokenError('token_params singleton row is missing — run migrations', 'token.params_missing');
    const row = rows[0]!;
    if (row.total_supply == null || row.total_supply.trim() === '') {
      throwParamsUnset('token_params.total_supply');
    }
    if (row.halving_interval == null) {
      throwParamsUnset('token_params.halving_interval');
    }
    const curve = row.emission_curve;
    if (feeDiscountScheduleBlank(curve)) {
      throwParamsUnset('token_params.emission_curve');
    }
    if (typeof curve !== 'object' || Array.isArray(curve)) {
      throw new TokenError('token_params.emission_curve is not an object', 'token.params_invalid');
    }
    const curveObj = curve as Record<string, unknown>;
    const initialRaw = curveObj.initialEpochReward;
    if (typeof initialRaw === 'number') {
      throw new TokenError(
        'token_params.emission_curve.initialEpochReward must be a decimal string, not a JSON number',
        'token.params_invalid',
      );
    }
    if (typeof initialRaw !== 'string' || initialRaw.trim() === '') {
      throwParamsUnset('token_params.emission_curve.initialEpochReward');
    }
    const params: EmissionParams = {
      initialEpochReward: parseAmount(initialRaw),
      halvingIntervalEpochs: Number(row.halving_interval),
      maxSupply: parseAmount(row.total_supply),
    };
    if (!Number.isInteger(params.halvingIntervalEpochs) || params.halvingIntervalEpochs < 1) {
      throw new TokenError(`token_params.halving_interval invalid: ${params.halvingIntervalEpochs}`, 'token.params_invalid');
    }
    this.emissionParamsCache = { params, loadedAt: now };
    return params;
  }

  async accessOf(userId: string) {
    const [staked, schedule] = await Promise.all([this.stakeOf(userId), this.feeDiscountSchedule()]);
    return { staked, tier: accessTierFor(staked), feeDiscountBps: feeDiscountBps(staked, schedule) };
  }

  async stakeAccessOf(userId: string) {
    const [staked, schedule] = await Promise.all([
      this.stakeOf(userId),
      this.feeDiscountSchedule().catch((err: unknown) => {
        if (err instanceof TokenError && err.code === 'token.params_unset') return null;
        throw err;
      }),
    ]);
    return {
      staked,
      tier: accessTierFor(staked),
      feeDiscountBps: schedule === null ? null : feeDiscountBps(staked, schedule),
    };
  }

  async distributeRevenue(input: {
    windowId: string;
    sources: ReadonlyArray<{ module: string; amount: Amount }>;
  }): Promise<YieldRunResult> {
    return withMoneySpan('token.distributeRevenue', { operation: 'yield', windowId: input.windowId }, async (span) => {
      const result = await this.distributeRevenueInner(input);
      span.setAttribute('intafaced.recipients', result.recipients);
      span.setAttribute('intafaced.distributed', formatAmount(result.distributed));
      span.setAttribute('intafaced.already_paid', result.alreadyPaid);
      return result;
    });
  }

  private async distributeRevenueInner(input: {
    windowId: string;
    sources: ReadonlyArray<{ module: string; amount: Amount }>;
  }): Promise<YieldRunResult> {
    const byModule = new Map<string, Amount>();
    for (const source of input.sources) {
      if (source.amount <= 0n) continue;
      byModule.set(source.module, (byModule.get(source.module) ?? 0n) + source.amount);
    }

    const total = [...byModule.values()].reduce((acc, a) => acc + a, 0n);
    if (total <= 0n) throw new TokenError('No revenue to distribute for this window', 'token.nothing_to_distribute');

    const alreadyClaimed = await this.readYieldWindowHeader(this.sql, input.windowId);
    if (alreadyClaimed === null) {
      for (const [module, amount] of byModule) {
        const held = (await this.ledger.balance(houseFees(module, this.assetId))).amount;
        if (held < amount) {
          throw new TokenError(
            `Module "${module}" houseFees holds ${formatAmount(held)} ${this.assetId} but this window names ` +
              `${formatAmount(amount)} — refuse rather than underfund the plan or die mid-sweep`,
            'token.yield_source_underfunded',
          );
        }
      }
    }

    const plan = await this.planYieldWindow(input.windowId, total, byModule);

    for (const [module, amount] of byModule) {
      await this.ledger.postRecipe({
        recipe: 'sweepFeesToRewards',
        input: { windowId: input.windowId, sourceModule: module, assetId: this.assetId, amount: formatAmount(amount) },
      });
    }

    if (plan.rows.length === 0) {
      return { windowId: input.windowId, distributed: 0n, recipients: 0, skipped: plan.skipped, alreadyPaid: 0 };
    }

    let distributed = 0n;
    let recipients = 0;
    let alreadyPaid = 0;

    for (const row of plan.rows) {
      if (row.ledgerTxId !== null) {
        alreadyPaid++;
        continue;
      }

      const posted = await this.ledger.postRecipe({
        recipe: 'rewardPay',
        input: {
          rewardId: `yield:${input.windowId}:${row.userId}`,
          userId: row.userId,
          assetId: this.assetId,
          amount: formatAmount(row.amount),
          reason: 'token.yield.distributed',
        },
      });

      const marked = await this.sql<Array<{ user_id: string }>>`
        UPDATE token.yield_payouts
           SET ledger_tx_id = ${posted.id}, paid_at = now()
         WHERE window_id = ${input.windowId} AND user_id = ${row.userId} AND paid_at IS NULL
     RETURNING user_id
      `;
      if (marked.length === 0) {
        alreadyPaid++;
        continue;
      }

      distributed += row.amount;
      recipients++;
    }

    return { windowId: input.windowId, distributed, recipients, skipped: plan.skipped, alreadyPaid };
  }

  private async planYieldWindow(
    windowId: string,
    total: Amount,
    byModule: ReadonlyMap<string, Amount>,
  ): Promise<{ rows: YieldPlanRow[]; skipped: number }> {
    const existingHeader = await this.readYieldWindowHeader(this.sql, windowId);
    if (existingHeader !== null) {
      this.assertWindowTotal(windowId, existingHeader, total);
      await this.assertSameSources(this.sql, windowId, byModule);
      return { rows: await this.readYieldPlan(this.sql, windowId), skipped: 0 };
    }

    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`token.yield:${windowId}`})::bigint)`;

        const racedHeader = await this.readYieldWindowHeader(tx, windowId);
        if (racedHeader !== null) {
          this.assertWindowTotal(windowId, racedHeader, total);
          await this.assertSameSources(tx, windowId, byModule);
          return { rows: await this.readYieldPlan(tx, windowId), skipped: 0 };
        }

        await tx`
          INSERT INTO token.yield_windows (window_id, total_amount)
          VALUES (${windowId}, ${formatAmount(total)}::numeric)
        `;
        for (const [module, amount] of byModule) {
          await tx`
            INSERT INTO token.yield_window_sources (window_id, module, amount)
            VALUES (${windowId}, ${module}, ${formatAmount(amount)}::numeric)
          `;
        }

        const stakes = await tx<Array<{ id: string; user_id: string; amount: string; tier: StakeTier; multiplier_bps: string }>>`
          SELECT id, user_id, amount, tier, multiplier_bps FROM token.stakes WHERE status = 'active' ORDER BY id ASC
        `;
        if (stakes.length === 0) return { rows: [], skipped: 0 };

        const weighed: Array<{ userId: string; amount: Amount; tier: StakeTier; multiplierBps: number }> = [];
        for (const s of stakes) {
          const recorded = parseAmount(s.amount);
          const book = (await this.ledger.balance(tokenStakeAccount(s.user_id, this.assetId, s.id))).amount;
          if (book !== recorded) {
            throw new TokenError(
              `Stake ${s.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
              'token.stake_ledger_mismatch',
            );
          }
          weighed.push({
            userId: s.user_id,
            amount: book,
            tier: s.tier,
            multiplierBps: Number(s.multiplier_bps),
          });
        }

        const shares = distributeYield(total, weighed);

        const perUser = new Map<string, Amount>();
        for (const share of shares) {
          perUser.set(share.userId, (perUser.get(share.userId) ?? 0n) + share.share);
        }

        const rows: YieldPlanRow[] = [];
        let skipped = 0;

        for (const [userId, amount] of [...perUser.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
          if (amount <= 0n) {
            skipped++;
            continue;
          }
          rows.push({ userId, amount, ledgerTxId: null });
        }

        for (const row of rows) {
          await tx`
            INSERT INTO token.yield_payouts (window_id, user_id, amount)
            VALUES (${windowId}, ${row.userId}, ${formatAmount(row.amount)}::numeric)
          `;
        }

        return { rows, skipped };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  async claimedYieldSources(windowId: string): Promise<Array<{ module: string; amount: Amount }> | null> {
    return this.readYieldSources(this.sql, windowId);
  }

  private async readYieldSources(sql: Queryable, windowId: string): Promise<Array<{ module: string; amount: Amount }> | null> {
    const rows = YieldSourceRow.array().parse(
      await sql`
        SELECT module, amount::text AS amount FROM token.yield_window_sources WHERE window_id = ${windowId} ORDER BY module ASC
      `,
    );
    if (rows.length === 0) return null;
    return rows.map((r) => ({ module: r.module, amount: parseAmount(r.amount) }));
  }

  private async assertSameSources(sql: Queryable, windowId: string, byModule: ReadonlyMap<string, Amount>): Promise<void> {
    const claimed = await this.readYieldSources(sql, windowId);
    if (claimed === null) return;
    const same = claimed.length === byModule.size && claimed.every((c) => byModule.get(c.module) === c.amount);
    if (!same) {
      const named = [...byModule].map(([module, amount]) => `${module} ${formatAmount(amount)}`).join(', ');
      const held = claimed.map((c) => `${c.module} ${formatAmount(c.amount)}`).join(', ');
      throw new TokenError(
        `Window ${windowId} was already claimed from ${held} ${this.assetId}, but this call names ${named} — a re-run must ` +
          `sweep the same fee pots for the same amounts. Use a new window id for other revenue`,
        'token.yield_window_mismatch',
      );
    }
  }

  private async readYieldWindowHeader(sql: Queryable, windowId: string): Promise<Amount | null> {
    const rows = await sql<Array<{ total_amount: string }>>`
      SELECT total_amount FROM token.yield_windows WHERE window_id = ${windowId}
    `;
    const row = rows[0];
    return row ? parseAmount(row.total_amount) : null;
  }

  private async readYieldPlan(sql: Queryable, windowId: string): Promise<YieldPlanRow[]> {
    const rows = await sql<Array<{ user_id: string; amount: string; ledger_tx_id: string | null }>>`
      SELECT user_id, amount, ledger_tx_id FROM token.yield_payouts
       WHERE window_id = ${windowId} ORDER BY user_id ASC
    `;
    return rows.map((r) => ({ userId: r.user_id, amount: parseAmount(r.amount), ledgerTxId: r.ledger_tx_id }));
  }

  private assertWindowTotal(windowId: string, claimed: Amount, total: Amount): void {
    if (claimed !== total) {
      throw new TokenError(
        `Window ${windowId} was already claimed for ${formatAmount(claimed)} ${this.assetId}, but this call names ` +
          `${formatAmount(total)} — a re-run must carry the same revenue. Use a new window id to distribute a different amount`,
        'token.yield_window_mismatch',
      );
    }
  }

  async recordBuyback(input: {
    runId: string;
    revenueWindow: { from: Date; to: Date };
    revenueTotal: Record<string, string>;
    tokensBought: Amount;
  }): Promise<{ runId: string; burned: Amount; toRewards: Amount }> {
    return withMoneySpan('token.recordBuyback', { operation: 'buyback', amount: formatAmount(input.tokensBought) }, async () =>
      this.recordBuybackInner(input),
    );
  }

  private async recordBuybackInner(input: {
    runId: string;
    revenueWindow: { from: Date; to: Date };
    revenueTotal: Record<string, string>;
    tokensBought: Amount;
  }): Promise<{ runId: string; burned: Amount; toRewards: Amount }> {
    if (!(input.revenueWindow.from.getTime() < input.revenueWindow.to.getTime())) {
      throw new TokenError(
        `Revenue window [${iso(input.revenueWindow.from)}, ${iso(input.revenueWindow.to)}) is empty or inverted`,
        'token.buyback_window_invalid',
      );
    }

    if (input.tokensBought <= 0n) {
      throw new TokenError(
        'tokensBought must be positive — a zero buy still claims the revenue window and blocks a later real burn',
        'token.buyback_revenue_invalid',
      );
    }

    const revenueTotal = normaliseRevenueTotal(input.revenueTotal);

    const buyback = await this.buybackParams();
    const { toBurn, toRewards } = splitBuyback(input.tokensBought, buyback);

    const claimed = await this.claimBuybackWindow({
      runId: input.runId,
      window: input.revenueWindow,
      revenueTotal,
      tokensBought: input.tokensBought,
      toBurn,
      toRewards,
    });

    if (claimed.status === 'settled') {
      return { runId: claimed.id, burned: claimed.burned, toRewards: claimed.toRewards };
    }

    // No existing recipe books tokensBought onto the ledger. Do not post
    // `burn(toBurn)` from the fee-funded engine (that is not a buy). Do not
    // settle because two consecutive `balance` reads happened to sum to the
    // operator figure (paper-settle — a concurrent yield/mint/burn can mint a
    // `buybackExecuted` this run never posted). A future buyback recipe posts
    // here, then settles only against *this run's* posted keys.
    //
    // Do not restore `this.bus.publish('buybackExecuted', …)` here. Nothing
    // posted — the burn leg does not run — so the event would lie. Doctrine
    // event-wiring is red for that missing publisher on purpose. The repo
    // pattern is a WIRING_SOCKETS missing-publisher row in
    // packages/events/src/catalog.ts ("publisher waits on a buyback recipe").
    // This service does not add it here (that file is a shared package).
    // Clear the gate with a packages/events change, or restore
    // the publisher here only after a recipe actually posts.
    return this.refuseUnbookedBuyback(claimed.id, input.runId, input.tokensBought, { fresh: claimed.fresh });
  }

  async settleBuybackFill(input: {
    runId: string;
    revenueWindow: { from: Date; to: Date };
    revenueTotal: Record<string, string>;
    tokensBought: Amount;
  }): Promise<{ runId: string; burned: Amount; toRewards: Amount }> {
    return withMoneySpan('token.settleBuybackFill', { operation: 'buyback', amount: formatAmount(input.tokensBought) }, async () =>
      this.settleBuybackFillInner(input),
    );
  }

  private async settleBuybackFillInner(input: {
    runId: string;
    revenueWindow: { from: Date; to: Date };
    revenueTotal: Record<string, string>;
    tokensBought: Amount;
  }): Promise<{ runId: string; burned: Amount; toRewards: Amount }> {
    if (!(input.revenueWindow.from.getTime() < input.revenueWindow.to.getTime())) {
      throw new TokenError(
        `Revenue window [${iso(input.revenueWindow.from)}, ${iso(input.revenueWindow.to)}) is empty or inverted`,
        'token.buyback_window_invalid',
      );
    }
    if (input.tokensBought <= 0n) {
      throw new TokenError(
        'tokensBought must be positive — a zero fill is token.buyback_book_empty on the job, not a settle',
        'token.buyback_revenue_invalid',
      );
    }

    const revenueTotal = normaliseRevenueTotal(input.revenueTotal);
    const buyback = await this.buybackParams();
    const planned = splitBuyback(input.tokensBought, buyback);

    const claimed = await this.claimBuybackWindow({
      runId: input.runId,
      window: input.revenueWindow,
      revenueTotal,
      tokensBought: input.tokensBought,
      toBurn: planned.toBurn,
      toRewards: planned.toRewards,
    });
    let toBurn = claimed.burned;
    let toRewards = claimed.toRewards;

    if (claimed.status === 'settled') {
      return { runId: claimed.id, burned: claimed.burned, toRewards: claimed.toRewards };
    }

    let stampedAt: string | null = null;
    if (toBurn > 0n) {
      const attempt = await this.stampBuybackPostAttempt(claimed.id);
      if (attempt.outcome === 'settled') {
        return { runId: claimed.id, burned: attempt.burned, toRewards: attempt.toRewards };
      }
      if (attempt.outcome !== 'stamped') {
        throw new TokenError(
          `Buyback run ${input.runId} is no longer a pending claim — refusing to burn. The quiet-period release won the row, and NOTHING was posted`,
          'token.buyback_run_conflict',
        );
      }
      toBurn = attempt.burned;
      toRewards = attempt.toRewards;
      stampedAt = attempt.stampedAt;
    }

    try {
      if (toBurn > 0n) {
        await this.ledger.postRecipe({
          recipe: 'burn',
          input: { runId: input.runId, assetId: this.assetId, amount: formatAmount(toBurn) },
        });
      }
    } catch (err) {
      if (claimed.fresh && refusedWith(err, ['ledger.insufficient_funds'])) {
        const buybackStampRow = z.object({
          status: z.enum(['pending', 'settled']),
          last_post_at: z.string().nullable(),
        });
        await claimRow(this.sql, {
          lock: (tx) => tx`
            SELECT status, last_post_at::text AS last_post_at
              FROM token.buyback_runs
             WHERE id = ${claimed.id}
             FOR UPDATE
          `,
          decide: async (rows, tx) => {
            const [row] = buybackStampRow.array().parse(rows);
            if (!row || row.status !== 'pending') return;
            if (stampedAt !== null && row.last_post_at !== stampedAt) return;
            await tx`
              DELETE FROM token.buyback_runs WHERE id = ${claimed.id} AND status = 'pending'
            `;
          },
        });
      }
      throw err;
    }

    const buybackStatusRow = z.object({ status: z.enum(['pending', 'settled']) });
    await claimRow(this.sql, {
      lock: (tx) => tx`
        SELECT status FROM token.buyback_runs WHERE id = ${claimed.id} FOR UPDATE
      `,
      decide: async (rows, tx) => {
        const [row] = buybackStatusRow.array().parse(rows);
        if (!row || row.status !== 'pending') return;
        await tx`
          UPDATE token.buyback_runs SET status = 'settled' WHERE id = ${claimed.id} AND status = 'pending'
        `;
      },
    });

    return { runId: claimed.id, burned: toBurn, toRewards };
  }

  private async stampBuybackPostAttempt(
    runId: string,
  ): Promise<
    | { outcome: 'stamped'; burned: Amount; toRewards: Amount; stampedAt: string }
    | { outcome: 'settled'; burned: Amount; toRewards: Amount }
    | { outcome: 'gone' }
  > {
    const buybackAttemptRow = z.object({
      id: z.string(),
      status: z.enum(['pending', 'settled']),
      tokens_burned: z.string(),
      tokens_to_rewards: z.string(),
    });
    const stampedRow = z.object({ last_post_at: z.string() });
    return claimRow(this.sql, {
      lock: (tx) => tx`
        SELECT id, status, tokens_burned, tokens_to_rewards
          FROM token.buyback_runs
         WHERE id = ${runId}
         FOR UPDATE
      `,
      decide: async (rows, tx) => {
        const [row] = buybackAttemptRow.array().parse(rows);
        if (!row) return { outcome: 'gone' as const };
        const burned = parseAmount(row.tokens_burned);
        const toRewards = parseAmount(row.tokens_to_rewards);
        if (row.status === 'settled') return { outcome: 'settled' as const, burned, toRewards };
        if (row.status !== 'pending') return { outcome: 'gone' as const };
        const [stamped] = stampedRow.array().parse(
          await tx`
            UPDATE token.buyback_runs
               SET last_post_at = clock_timestamp()
             WHERE id = ${runId} AND status = 'pending'
            RETURNING last_post_at::text AS last_post_at
          `,
        );
        if (!stamped) return { outcome: 'gone' as const };
        return { outcome: 'stamped' as const, burned, toRewards, stampedAt: stamped.last_post_at };
      },
    });
  }

  private async refuseUnbookedBuyback(claimedId: string, runId: string, tokensBought: Amount, opts: { fresh: boolean }): Promise<never> {
    let release = opts.fresh;
    if (!release) {
      try {
        const burnTx = await this.ledger.getTxByKey(`token.burn:${this.assetId}:${runId}`);
        release = burnTx === null;
      } catch {
        release = false;
      }
    }
    if (release) {
      await transaction(
        this.sql,
        async (tx) => {
          const locked = await tx<Array<{ releasable: boolean }>>`
            SELECT (
              last_post_at IS NULL
              OR last_post_at < clock_timestamp() - make_interval(secs => ${BUYBACK_QUIET_SECONDS})
            ) AS releasable
              FROM token.buyback_runs
             WHERE id = ${claimedId} AND status = 'pending'
             FOR UPDATE
          `;
          if (locked[0]?.releasable !== true) return;
          await tx`
            DELETE FROM token.buyback_runs
             WHERE id = ${claimedId} AND status = 'pending'
          `;
        },
        { isolation: 'read committed' },
      );
    }
    throw new TokenError(
      `Buyback run ${runId} asserted tokensBought=${formatAmount(tokensBought)} ${this.assetId} but that figure did not move on the ledger — no recipe books a market-buy into the rewards engine. Refusing to settle a DB-only buyback. A burn from the engine would spend fee revenue, not purchased tokens`,
      'token.buyback_tokens_unmoved',
    );
  }

  private async claimBuybackWindow(input: {
    runId: string;
    window: { from: Date; to: Date };
    revenueTotal: Record<string, string>;
    tokensBought: Amount;
    toBurn: Amount;
    toRewards: Amount;
  }): Promise<{ id: string; status: BuybackRunStatus; burned: Amount; toRewards: Amount; fresh: boolean }> {
    type Row = {
      id: string;
      revenue_window_from: Date;
      revenue_window_to: Date;
      tokens_bought: string;
      tokens_burned: string;
      tokens_to_rewards: string;
      status: BuybackRunStatus;
    };
    type Held = { id: string; revenue_window_from: Date; revenue_window_to: Date; status: BuybackRunStatus };

    const mapRow = (row: Row, fresh: boolean) => ({
      id: row.id,
      status: row.status,
      burned: parseAmount(row.tokens_burned),
      toRewards: parseAmount(row.tokens_to_rewards),
      fresh,
    });

    try {
      return await transaction(
        this.sql,
        async (tx) => {
          // Global on purpose: nested/partial overlaps do not share from/to, so
          // a per-window lock would still race the exclusion constraint.
          await tx`SELECT pg_advisory_xact_lock(hashtext(${'token.buyback'})::bigint)`;

          const overlapping = await tx<Held[]>`
            SELECT id, revenue_window_from, revenue_window_to, status
              FROM token.buyback_runs
             WHERE tstzrange(revenue_window_from, revenue_window_to, '[)')
                && tstzrange(${input.window.from}, ${input.window.to}, '[)')
               AND id <> ${input.runId}
             ORDER BY revenue_window_from
             LIMIT 5
          `;
          if (overlapping[0]) {
            throw this.overlapError(input.runId, input.window, overlapping);
          }

          const inserted = await tx<Row[]>`
            INSERT INTO token.buyback_runs (
              id, revenue_window_from, revenue_window_to, revenue_total,
              tokens_bought, tokens_burned, tokens_to_rewards, status, executed_at
            )
            VALUES (
              ${input.runId}, ${input.window.from}, ${input.window.to},
              ${this.sql.json(input.revenueTotal as never)},
              ${formatAmount(input.tokensBought)}::numeric, ${formatAmount(input.toBurn)}::numeric,
              ${formatAmount(input.toRewards)}::numeric, 'pending', now()
            )
            ON CONFLICT (id) DO NOTHING
            RETURNING id, revenue_window_from, revenue_window_to, tokens_bought, tokens_burned, tokens_to_rewards, status
          `;

          const row = inserted[0];
          if (row) return mapRow(row, true);

          const rows = await tx<Row[]>`
            SELECT id, revenue_window_from, revenue_window_to, tokens_bought, tokens_burned, tokens_to_rewards, status
              FROM token.buyback_runs WHERE id = ${input.runId} FOR UPDATE
          `;
          const existing = rows[0];
          if (!existing) {
            throw new TokenError(`Buyback run ${input.runId} disappeared after conflict`, 'token.buyback_run_conflict');
          }

          const mismatch =
            existing.revenue_window_from.getTime() !== input.window.from.getTime() ||
            existing.revenue_window_to.getTime() !== input.window.to.getTime() ||
            parseAmount(existing.tokens_bought) !== input.tokensBought;

          if (mismatch) {
            throw new TokenError(
              `Buyback run ${input.runId} was already claimed for [${iso(existing.revenue_window_from)}, ` +
                `${iso(existing.revenue_window_to)}) buying ${formatAmount(parseAmount(existing.tokens_bought))} — ` +
                `refusing to post [${iso(input.window.from)}, ${iso(input.window.to)}) buying ${formatAmount(input.tokensBought)} against it`,
              'token.buyback_run_conflict',
            );
          }

          return mapRow(existing, false);
        },
        { isolation: 'read committed' },
      );
    } catch (err) {
      const named = asTokenError(err);
      if (named) throw named;
      if (isExclusionViolation(err) || isUniqueViolation(err) || isContention(err)) {
        throw await this.windowAlreadyClaimed(input.runId, input.window);
      }
      throw err;
    }
  }

  private async windowAlreadyClaimed(runId: string, window: { from: Date; to: Date }): Promise<TokenError> {
    const rows = await this.sql<Array<{ id: string; revenue_window_from: Date; revenue_window_to: Date; status: BuybackRunStatus }>>`
      SELECT id, revenue_window_from, revenue_window_to, status
        FROM token.buyback_runs
       WHERE tstzrange(revenue_window_from, revenue_window_to, '[)')
          && tstzrange(${window.from}, ${window.to}, '[)')
       ORDER BY revenue_window_from
       LIMIT 5
    `;
    return this.overlapError(runId, window, rows);
  }

  private overlapError(
    runId: string,
    window: { from: Date; to: Date },
    rows: Array<{ id: string; revenue_window_from: Date; revenue_window_to: Date; status: BuybackRunStatus }>,
  ): TokenError {
    const held = rows.map((r) => `${r.id} [${iso(r.revenue_window_from)}, ${iso(r.revenue_window_to)}) ${r.status}`).join(', ');
    return new TokenError(
      `Revenue window [${iso(window.from)}, ${iso(window.to)}) overlaps an already-claimed buyback run, so run ${runId} was refused ` +
        `and NOTHING was burned. Windows are half-open [from, to) and may not overlap. Already claimed: ${held || '(unknown)'}`,
      'token.buyback_window_overlap',
    );
  }

  async buybackRuns(limit: number): Promise<{
    runs: BuybackRunView[];
    rate: BuybackParams | null;
    missing: string | null;
    reason: 'token.params_unset' | 'token.params_missing' | 'token.params_invalid' | null;
  }> {
    const rows = await this.sql<
      Array<{
        id: string | null;
        bought: string | null;
        burned: string | null;
        to_rewards: string | null;
        executed_at: Date | string | null;
        window_from: Date | string | null;
        window_to: Date | string | null;
      }>
    >`
      SELECT id::text AS id,
             tokens_bought::text AS bought,
             tokens_burned::text AS burned,
             tokens_to_rewards::text AS to_rewards,
             executed_at,
             revenue_window_from AS window_from,
             revenue_window_to AS window_to
        FROM token.buyback_runs
       WHERE status = 'settled'
       ORDER BY executed_at DESC, id DESC
       LIMIT ${limit}
    `;
    const stored: BuybackRunRow[] = rows.map((row) => ({
      id: row.id,
      bought: row.bought,
      burned: row.burned,
      toRewards: row.to_rewards,
      executedAt: row.executed_at,
      windowFrom: row.window_from,
      windowTo: row.window_to,
    }));
    const reported = reportBuybackRuns(stored);
    if (!reported.ok) {
      throw new TokenError('A buyback run this service recorded could not be read', reported.code);
    }
    try {
      return { runs: reported.runs, rate: await this.buybackParams(), missing: null, reason: null };
    } catch (err) {
      if (
        err instanceof TokenError &&
        (err.code === 'token.params_unset' || err.code === 'token.params_missing' || err.code === 'token.params_invalid')
      ) {
        return { runs: reported.runs, rate: null, missing: err.config ?? 'token_params', reason: err.code };
      }
      throw err;
    }
  }

  async burnedSupply(): Promise<Amount> {
    return (await this.ledger.balance(burnAccount(this.assetId))).amount;
  }

  async treasuryView(): Promise<TokenTreasuryView> {
    const rows = await this.sql<
      Array<{
        minted: string | null;
        minted_count: string;
        bought: string | null;
        to_rewards: string | null;
        settled_count: string;
        distributed: string | null;
        distributed_count: string;
        last_bought: string | null;
        last_burned: string | null;
        last_to_rewards: string | null;
        last_executed_at: Date | string | null;
      }>
    >`
      SELECT
        (SELECT SUM(mined_amount)::text FROM token.emission_epochs WHERE closed = true) AS minted,
        (SELECT COUNT(*)::text FROM token.emission_epochs WHERE closed = true) AS minted_count,
        (SELECT SUM(tokens_bought)::text FROM token.buyback_runs WHERE status = 'settled') AS bought,
        (SELECT SUM(tokens_to_rewards)::text FROM token.buyback_runs WHERE status = 'settled') AS to_rewards,
        (SELECT COUNT(*)::text FROM token.buyback_runs WHERE status = 'settled') AS settled_count,
        (SELECT SUM(amount)::text FROM token.yield_payouts WHERE ledger_tx_id IS NOT NULL AND btrim(ledger_tx_id) <> '') AS distributed,
        (SELECT COUNT(*)::text FROM token.yield_payouts WHERE ledger_tx_id IS NOT NULL AND btrim(ledger_tx_id) <> '') AS distributed_count,
        last.bought AS last_bought,
        last.burned AS last_burned,
        last.to_rewards AS last_to_rewards,
        last.executed_at AS last_executed_at
      FROM (SELECT 1) AS anchor
      LEFT JOIN LATERAL (
        SELECT tokens_bought::text AS bought,
               tokens_burned::text AS burned,
               tokens_to_rewards::text AS to_rewards,
               executed_at
          FROM token.buyback_runs
         WHERE status = 'settled'
         ORDER BY executed_at DESC, id DESC
         LIMIT 1
      ) AS last ON true
    `;
    const row = rows[0];
    if (!row) {
      throw new TokenError('The treasury read returned no row', 'token.treasury_figure_unreadable');
    }
    const sums: TreasurySums = {
      minted: row.minted,
      mintedCount: row.minted_count,
      bought: row.bought,
      boughtCount: row.settled_count,
      toRewards: row.to_rewards,
      toRewardsCount: row.settled_count,
      distributed: row.distributed,
      distributedCount: row.distributed_count,
    };
    const reported = reportTreasury(sums);
    if (!reported.ok) {
      throw new TokenError('A treasury figure this service recorded could not be read', reported.code);
    }
    const lastRow: LastBuybackRow = {
      bought: row.last_bought,
      burned: row.last_burned,
      toRewards: row.last_to_rewards,
      executedAt: row.last_executed_at,
    };
    const last = reportLastBuyback(lastRow);
    if (!last.ok) {
      throw new TokenError('A treasury figure this service recorded could not be read', last.code);
    }
    return {
      ...reported.view,
      burned: formatAmount(await this.burnedSupply()),
      lastBuyback: last.last,
    };
  }

  async nextEmissionEpoch(): Promise<number> {
    const rows = await this.sql<Array<{ next: number | string }>>`
      SELECT COALESCE(MAX(epoch) + 1, 0) AS next FROM token.emission_epochs WHERE closed = true
    `;
    return Number(rows[0]?.next ?? 0);
  }

  async emissionSchedule(count: number | undefined): Promise<EmissionScheduleView> {
    const n = assertEmissionScheduleCount(count);
    let params: EmissionParams;
    try {
      params = await this.emissionParams();
    } catch (err) {
      if (
        err instanceof TokenError &&
        (err.code === 'token.params_unset' || err.code === 'token.params_missing' || err.code === 'token.params_invalid')
      ) {
        return {
          params: null,
          epochs: null,
          missing: err.config ?? 'token_params',
          reason: err.code,
        };
      }
      throw err;
    }
    const start = await this.nextEmissionEpoch();
    const epochs: Array<{ epoch: number; reward: string }> = [];
    for (let i = 0; i < n; i++) {
      const epoch = start + i;
      epochs.push({ epoch, reward: formatAmount(epochReward(epoch, params)) });
    }
    return {
      params: {
        initialEpochReward: formatAmount(params.initialEpochReward),
        halvingIntervalEpochs: params.halvingIntervalEpochs,
        maxSupply: formatAmount(params.maxSupply),
      },
      epochs,
      missing: null,
      reason: null,
    };
  }

  async mintEpoch(epoch: number): Promise<{ epoch: number; minted: Amount }> {
    return withMoneySpan('token.mintEpoch', { operation: 'emission', epoch }, async () => this.mintEpochInner(epoch));
  }

  async mintNextEpoch(): Promise<{ epoch: number; minted: Amount }> {
    const epoch = await this.nextEmissionEpoch();
    return this.mintEpoch(epoch);
  }

  private async mintEpochInner(epoch: number): Promise<{
    epoch: number;
    minted: Amount;
  }> {
    const claimed = await this.claimEmissionEpoch(epoch);

    await this.ledger.postRecipe({ recipe: 'mintEmission', input: { epoch, assetId: this.assetId, amount: formatAmount(claimed.reward) } });

    await this.sql`
      UPDATE token.emission_epochs
         SET closed = true, mined_amount = ${formatAmount(claimed.reward)}::numeric
       WHERE epoch = ${epoch} AND closed = false
    `;

    return { epoch, minted: claimed.reward };
  }

  private async claimEmissionEpoch(epoch: number): Promise<{ reward: Amount }> {
    const emission = await this.emissionParams();
    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${`token.mint:${this.assetId}`})::bigint)`;

        const rows = await tx<Array<{ epoch: number; closed: boolean; scheduled_amount: string }>>`
          SELECT epoch, closed, scheduled_amount
            FROM token.emission_epochs WHERE epoch = ${epoch} FOR UPDATE
        `;
        const existing = rows[0];
        if (existing?.closed) {
          throw new TokenError(`Epoch ${epoch} is already closed`, 'token.epoch_closed');
        }
        if (existing) {
          const reward = parseAmount(existing.scheduled_amount);
          if (reward <= 0n) throw new TokenError('Emission schedule is exhausted', 'token.supply_exhausted');
          return { reward };
        }

        const reward = epochReward(epoch, emission);
        if (reward <= 0n) throw new TokenError('Emission schedule is exhausted', 'token.supply_exhausted');

        const cumulative = cumulativeEmission(epoch, emission);
        if (cumulative > emission.maxSupply) {
          throw new TokenError('Emission would exceed max supply', 'token.supply_exhausted');
        }

        /**
         * THE CEILING HAS TO BE MEASURED AGAINST THE BOOK, NOT AGAINST THE PLAN.
         *
         * The guard above asks the CURVE what should have been emitted by this
         * epoch. The curve lives in `token_params.emission_curve` and
         * `token_params.total_supply`, both of which are editable — §4.3 hands
         * parameter control to governance on purpose, and the README's whole
         * argument for the kill-switch is that a curve can be MIS-TUNED and
         * retuned.
         *
         * So the plan can be rewritten under an already-minted supply. Mint
         * epochs 0..k under a generous curve, then lower `initialEpochReward`
         * (or lower `total_supply`) — and `cumulativeEmission(k+1)` recomputes
         * small, passes the cap, and mints again. What was already emitted is
         * nowhere in that comparison. Nothing else catches it either:
         * `emission_epochs_mined_within_scheduled_ck` bounds one ROW against its
         * own schedule, never the total against the cap.
         *
         * The book cannot be retuned. `SUM(mined_amount)` is what this service
         * has claimed or closed — open claims reserve supply the same way a
         * closed row does — and it is the only figure the ceiling can honestly
         * be measured against — "inflation cannot be un-minted" is precisely
         * why this must refuse BEFORE the post.
         */
        const [emitted] = await tx<Array<{ total: string }>>`
          SELECT COALESCE(SUM(mined_amount), 0) AS total FROM token.emission_epochs
        `;
        const alreadyEmitted = parseAmount(emitted?.total ?? '0');
        if (alreadyEmitted + reward > emission.maxSupply) {
          throw new TokenError(
            `Minting epoch ${epoch} would take emitted supply to ${formatAmount(alreadyEmitted + reward)} ${this.assetId}, ` +
              `past the ${formatAmount(emission.maxSupply)} cap — ${formatAmount(alreadyEmitted)} is already emitted`,
            'token.supply_exhausted',
          );
        }

        if (this.emissionEpochMs > 0) {
          const [last] = await tx<Array<{ epoch: number; elapsed_ms: number | string }>>`
            SELECT epoch, (EXTRACT(EPOCH FROM (clock_timestamp() - created_at)) * 1000)::float8 AS elapsed_ms
              FROM token.emission_epochs
             ORDER BY created_at DESC, epoch DESC
             LIMIT 1
          `;
          if (last) {
            const elapsedMs = Number(last.elapsed_ms);
            const remainingMs = Math.ceil(this.emissionEpochMs - elapsedMs);
            if (remainingMs > 0) {
              throw new TokenError(
                `Epoch ${epoch} cannot start yet: epochs are ${describeDuration(this.emissionEpochMs)} long and epoch ${last.epoch} ` +
                  `was claimed ${describeDuration(Math.max(0, elapsedMs))} ago — wait ${describeDuration(remainingMs)} more`,
                'token.epoch_too_early',
                remainingMs,
              );
            }
          }
        }

        await tx`
          INSERT INTO token.emission_epochs (epoch, scheduled_amount, mined_amount, closed, created_at)
          VALUES (${epoch}, ${formatAmount(reward)}::numeric, ${formatAmount(reward)}::numeric, false, clock_timestamp())
        `;

        return { reward };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  governanceSettings(): Promise<GovernanceSettings> {
    return readGovernanceSettings(this.sql);
  }

  governanceSettingsHistory() {
    return governanceSettingsHistory(this.sql);
  }

  precheckGovernanceSettings(input: Parameters<typeof precheckGovernanceSettings>[1]): Promise<void> {
    return precheckGovernanceSettings(this.sql, input);
  }

  precheckGovernanceRole(input: Parameters<typeof precheckGovernanceRole>[1]): Promise<void> {
    return precheckGovernanceRole(this.sql, input);
  }

  setGovernanceSettings(input: Parameters<typeof setGovernanceSettings>[1]): Promise<GovernanceSettings> {
    return setGovernanceSettings(this.sql, input);
  }

  governanceRoles(limit: number): Promise<GovernanceRoleRow[]> {
    return governanceRoles(this.sql, limit);
  }

  governanceRoleOf(userId: string): Promise<GovernanceRole | null> {
    return governanceRoleOf(this.sql, userId);
  }

  setGovernanceRole(input: Parameters<typeof setGovernanceRole>[1]): Promise<GovernanceRoleRow> {
    return setGovernanceRole(this.sql, input);
  }

  async cancelProposal(input: { proposalId: string; reason: string; actorId: string; now?: Date }): Promise<ProposalRecord> {
    await cancelGovernanceProposal(this.sql, { ...input, now: input.now ?? new Date() });
    const row = await loadProposalRow(this.sql, input.proposalId);
    if (!row) throw new TokenError(`Proposal ${input.proposalId} not found`, 'token.proposal_not_found');
    return row;
  }

  async createProposal(input: {
    kind: ProposalKind;
    body?: Record<string, unknown>;
    createdBy: string;
    asAdmin?: boolean;
    opensAt?: Date;
    closesAt?: Date;
    handle?: string;
    title?: string;
    bodyMd?: string;
    discussionLink?: string;
    votingType?: string;
    choices?: string[];
    now?: Date;
  }): Promise<ProposalRecord> {
    const now = input.now ?? new Date();
    const votingType = assertBallotType(input.votingType ?? 'basic');
    const choices = asBallotError(() => normalizeChoices(votingType, input.choices));
    const asAdmin = input.asAdmin === true;
    const peeked = await assessProposalAccess(this.sql, { userId: input.createdBy, asAdmin, staked: 0n, now });
    if (peeked.code === 'token.proposer_rule_unset' || peeked.code === 'token.proposal_limit_unset') {
      throw new TokenError(
        peeked.code === 'token.proposer_rule_unset' ? 'Who may open a proposal is not set' : 'The proposal limit is not set',
        peeked.code,
      );
    }

    const snapshots = new WeakMap<Queryable, Promise<Map<string, Amount>>>();
    const snapshotOf = (tx: Queryable) => {
      let read = snapshots.get(tx);
      if (!read) {
        read = this.snapshotActiveStake(tx).then((snap) => snap.byUser);
        snapshots.set(tx, read);
      }
      return read;
    };

    return insertGovernanceProposal(this.sql, {
      kind: input.kind,
      body: input.body ?? {},
      authorId: input.createdBy,
      asAdmin,
      window: async (tx) => {
        const needsSettings = !input.opensAt || !input.closesAt;
        const settings = needsSettings ? await readGovernanceSettings(tx) : { votingDelayMs: null, votingPeriodMs: null };
        const window = proposalWindow(settings, { opensAt: input.opensAt, closesAt: input.closesAt, now });
        if (!(window.closesAt.getTime() > window.opensAt.getTime())) {
          throw new TokenError('Proposal window must close after it opens', 'token.proposal_window');
        }
        return window;
      },
      now,
      handle: input.handle,
      title: input.title,
      bodyMd: input.bodyMd,
      discussionLink: input.discussionLink,
      lockedStake: async (tx) => (await snapshotOf(tx)).get(input.createdBy) ?? 0n,
      votingType,
      choices,
      snapshot: snapshotOf,
    });
  }

  async editProposal(input: {
    proposalId: string;
    authorId: string;
    asAdmin?: boolean;
    title?: string;
    bodyMd?: string;
    discussionLink?: string;
    body?: Record<string, unknown>;
    opensAt?: Date;
    closesAt?: Date;
  }): Promise<ProposalRecord> {
    return editGovernanceDraft(this.sql, input);
  }

  async followSpace(userId: string, following: boolean): Promise<{ spaceId: string; following: boolean }> {
    return setGovernanceFollow(this.sql, userId, following);
  }

  async governanceHome(userId: string, asAdmin: boolean): Promise<{ spaceId: string; following: boolean; proposal: ProposalAccess }> {
    const space = await readGovernanceSpace(this.sql, userId);
    const now = new Date();
    const peeked = await assessProposalAccess(this.sql, { userId, asAdmin, staked: 0n, now });
    if (peeked.code === 'token.proposer_rule_unset' || peeked.code === 'token.proposal_limit_unset' || peeked.minStake == null) {
      return { ...space, proposal: peeked };
    }
    const staked = asAdmin ? 0n : await this.stakeOf(userId);
    return { ...space, proposal: await assessProposalAccess(this.sql, { userId, asAdmin, staked, now }) };
  }

  async openDueProposals(now?: Date): Promise<{ opened: number }> {
    return { opened: await openDueDrafts(this.sql, now ?? new Date()) };
  }

  async castVote(input: {
    proposalId: string;
    userId: string;
    choice?: VoteChoice;
    ballot?: Ballot;
    signature?: string;
    now?: Date;
  }): Promise<VoteRecord> {
    if (input.signature === undefined || input.signature === '') {
      throw new TokenError('A vote must be signed by a wallet linked to the account', 'token.vote_signature_required');
    }
    const rule = parseVoteRule(this.options.voteRule ?? process.env.TOKEN_VOTE_RULE);
    if ((input.choice === undefined) === (input.ballot === undefined)) {
      throw new TokenError('A vote is either a for/against/abstain choice or a ballot', 'token.ballot_invalid');
    }
    const now = input.now ?? new Date();
    const signature = input.signature.toLowerCase();
    const signedMessage = voteMessage(input);
    const signedBy = await this.voteSigner(input.userId, signedMessage, signature);

    return transaction(
      this.sql,
      async (tx) => {
        const proposals = await tx<
          Array<{
            id: string;
            status: ProposalStatus;
            opens_at: Date;
            closes_at: Date;
            voting_type: string | null;
            choices: unknown;
            snapshot_count: number | null;
            snapshot_total: string | null;
            snapshot_hash: string | null;
          }>
        >`
          SELECT id, status, opens_at, closes_at, voting_type, choices,
                 snapshot_count, snapshot_total::text AS snapshot_total, snapshot_hash
            FROM token.proposals
           WHERE id = ${input.proposalId}
           FOR UPDATE
        `;

        const proposal = proposals[0];
        if (!proposal) throw new TokenError(`Proposal ${input.proposalId} not found`, 'token.proposal_not_found');
        if (proposal.status !== 'open') {
          throw new TokenError(`Proposal is ${proposal.status}, not open for voting`, 'token.proposal_not_open');
        }
        if (now.getTime() < proposal.opens_at.getTime() || now.getTime() >= proposal.closes_at.getTime()) {
          throw new TokenError('Proposal voting window is not active', 'token.proposal_window');
        }

        const votingType = assertBallotType(proposal.voting_type ?? 'basic');
        let choice: VoteChoice | null = null;
        let ballot: Ballot | null = null;
        if (votingType === 'basic') {
          if (input.choice === undefined) throw new TokenError('A basic proposal takes for, against or abstain', 'token.ballot_invalid');
          choice = input.choice;
        } else if (input.choice !== undefined) {
          if (input.choice !== 'abstain') throw new TokenError('This proposal takes a ballot, not for or against', 'token.ballot_invalid');
          ballot = { kind: 'abstain' };
        } else {
          const count = Array.isArray(proposal.choices) ? proposal.choices.length : 0;
          ballot = asBallotError(() => validateBallot(votingType, count, input.ballot!));
        }

        const seal = sealFromRow(proposal);
        if (!seal) {
          throw new TokenError('No voting power was fixed when this proposal was created', 'token.governance_snapshot_missing');
        }
        const power = await readSealedSnapshot(tx, input.proposalId, seal);
        const weight = power.get(input.userId) ?? 0n;
        const eligible = seal.total;
        if (weight <= 0n) {
          throw new TokenError('No voting power on this proposal — voting weight is zero', 'token.no_voting_weight');
        }
        if (weight < rule.minPower) {
          throw new TokenError('Voting power on this proposal is below the vote rule', 'token.vote_rule_not_met');
        }

        const voteId = crypto.randomUUID();
        try {
          const rows = await tx<
            Array<{
              id: string;
              proposal_id: string;
              user_id: string;
              weight: string;
              choice: VoteChoice | null;
              ballot: unknown;
              cast_at: Date;
              signed_by: string;
            }>
          >`
            INSERT INTO token.governance_votes (
              id, proposal_id, user_id, weight, eligible_stake, choice, ballot, cast_at, signed_by, signature, signed_message
            )
            VALUES (
              ${voteId}, ${input.proposalId}, ${input.userId},
              ${formatAmount(weight)}::numeric, ${formatAmount(eligible)}::numeric,
              ${choice}, ${ballot === null ? null : tx.json(ballot as never)}, ${now}, ${signedBy}, ${signature}, ${signedMessage}
            )
            RETURNING id, proposal_id, user_id, weight, choice, ballot, cast_at, signed_by
          `;

          const row = rows[0]!;
          return {
            id: row.id,
            proposalId: row.proposal_id,
            userId: row.user_id,
            weight: parseAmount(row.weight),
            choice: row.choice,
            ballot: asBallotError(() => parseStoredBallot(row.ballot)),
            castAt: row.cast_at,
            signedBy: row.signed_by,
          };
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw new TokenError('Already voted on this proposal', 'token.already_voted');
          }
          throw err;
        }
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }

  private async voteSigner(userId: string, message: string, signature: string): Promise<string> {
    const port = this.options.voteSignatures;
    const unavailable = (why: string) => new TokenError(`Signed votes cannot be checked: ${why}`, SIGNED_VOTE_UNAVAILABLE);
    if (!port) throw unavailable('the identity service is not configured');
    const answer = await port.verify({ userId, message, signature });
    if (answer === null) throw unavailable('the identity service did not answer');
    switch (answer.state) {
      case 'linked':
        return answer.address;
      case 'no_wallet':
        throw unavailable('no wallet is linked to this account');
      case 'account_inactive':
        throw unavailable('this account may not act');
      default:
        throw new TokenError('The vote is not signed by a wallet linked to this account', 'token.vote_signature_invalid');
    }
  }

  async proposalPower(proposalId: string, userId: string): Promise<ProposalPower & { rule: VoteRuleState }> {
    const power = await readProposalPower(this.sql, proposalId, userId);
    return { ...power, rule: this.voteRuleState() };
  }

  signedVotesConfigured(): boolean {
    return this.options.voteSignatures !== undefined;
  }

  voteRuleState(): VoteRuleState {
    try {
      return { minPower: parseVoteRule(this.options.voteRule ?? process.env.TOKEN_VOTE_RULE).minPower, code: null };
    } catch (err) {
      if (err instanceof TokenError) return { minPower: null, code: err.code };
      throw err;
    }
  }

  async votingPowerHistory(userId: string, limit: number | undefined): Promise<PowerHistoryEntry[]> {
    return readPowerHistory(this.sql, userId, limit);
  }

  private async choiceTallyOf(sql: Queryable, card: ProposalRecord): Promise<ChoiceTally | null> {
    if (card.votingType === 'basic') return null;
    const rows = await sql<Array<{ weight: string; choice: VoteChoice | null; ballot: unknown }>>`
      SELECT weight::text AS weight, choice, ballot
        FROM token.governance_votes
       WHERE proposal_id = ${card.id}
       ORDER BY cast_at, id
    `;
    return asBallotError(() =>
      tallyChoices(
        card.votingType,
        card.choices?.length ?? 0,
        rows.map((row) => ({ weight: parseAmount(row.weight), choice: row.choice, ballot: parseStoredBallot(row.ballot) })),
      ),
    );
  }

  async listProposals(
    input: {
      status?: ProposalStatus;
      kind?: ProposalKind;
      q?: string;
      limit?: number;
    } = {},
  ): Promise<ProposalRecord[]> {
    const limit = assertProposalListLimit(input.limit);
    return listGovernanceProposals(this.sql, {
      status: input.status,
      kind: input.kind,
      q: input.q,
      limit,
    });
  }

  async getProposal(proposalId: string): Promise<ProposalDetail> {
    const row = await loadProposalRow(this.sql, proposalId);
    if (!row) throw new TokenError(`Proposal ${proposalId} not found`, 'token.proposal_not_found');

    const tallies = await this.sql<Array<{ choice: VoteChoice; weight: string; n: string }>>`
      SELECT choice, COALESCE(SUM(weight), 0)::text AS weight, COUNT(*)::text AS n
        FROM token.governance_votes
       WHERE proposal_id = ${proposalId}
         AND choice IS NOT NULL
       GROUP BY choice
    `;

    const folded = foldTally(tallies);
    const choiceTally = await this.choiceTallyOf(this.sql, row);
    if (choiceTally) {
      return {
        ...row,
        choiceTally,
        tally: {
          forWeight: 0n,
          againstWeight: 0n,
          abstainWeight: choiceTally.abstainWeight,
          totalWeight: choiceTally.participatingWeight,
          voterCount: choiceTally.voterCount,
        },
      };
    }

    return {
      ...row,
      choiceTally,
      counts: {
        votes: folded.voterCount,
        for: folded.forCount,
        against: folded.againstCount,
        abstain: folded.abstainCount,
      },
      tally: {
        forWeight: folded.forWeight,
        againstWeight: folded.againstWeight,
        abstainWeight: folded.abstainWeight,
        totalWeight: folded.forWeight + folded.againstWeight + folded.abstainWeight,
        voterCount: folded.voterCount,
      },
    };
  }

  async closeProposal(input: { proposalId: string; now?: Date }): Promise<ProposalCloseResult> {
    const quorumBps = this.options.governanceQuorumBps;
    const thresholdBps = this.options.governanceThresholdBps;
    const now = input.now ?? new Date();

    return transaction(
      this.sql,
      async (tx) => {
        const proposals = await tx<
          Array<{
            id: string;
            kind: ProposalKind;
            body: Record<string, unknown>;
            status: ProposalStatus;
            opens_at: Date;
            closes_at: Date;
            created_at: Date;
            title: string | null;
            body_md: string | null;
            discussion_link: string | null;
            business_key: string | null;
            author_id: string | null;
            revision: number | null;
            voting_type: string | null;
            choices: unknown;
            snapshot_count: number | null;
            snapshot_total: string | null;
            snapshot_hash: string | null;
            ranking: unknown;
          }>
        >`
          SELECT id, kind, body, status, opens_at, closes_at, created_at,
                 title, body_md, discussion_link, business_key, author_id, revision,
                 voting_type, choices, snapshot_count, snapshot_total::text AS snapshot_total, snapshot_hash, ranking
            FROM token.proposals
           WHERE id = ${input.proposalId}
           FOR UPDATE
        `;

        const row = proposals[0];
        if (!row) throw new TokenError(`Proposal ${input.proposalId} not found`, 'token.proposal_not_found');
        if (row.status !== 'open') {
          throw new TokenError(`Proposal is ${row.status}, not open for close`, 'token.proposal_not_open');
        }
        if (now.getTime() < row.closes_at.getTime()) {
          throw new TokenError('Proposal voting window is still active', 'token.proposal_window');
        }

        const card = proposalCard(row);
        const choiceTally = await this.choiceTallyOf(tx, card);
        if (choiceTally) {
          await tx`
            UPDATE token.proposals
               SET status = 'closed_ranked',
                   ranking = ${tx.json(choiceTally.ranking as never)}
             WHERE id = ${input.proposalId}
          `;
          const closed = await loadProposalRow(tx, input.proposalId);
          if (!closed) throw new TokenError(`Proposal ${input.proposalId} not found`, 'token.proposal_not_found');
          return {
            ...closed,
            choiceTally,
            tally: {
              forWeight: 0n,
              againstWeight: 0n,
              abstainWeight: choiceTally.abstainWeight,
              totalWeight: choiceTally.participatingWeight,
              voterCount: choiceTally.voterCount,
            },
            execute: executeUnwiredFor(row.kind),
          };
        }
        if (quorumBps === undefined || thresholdBps === undefined) {
          throw new TokenError(
            'Governance quorum/threshold is unset (TOKEN_GOVERNANCE_QUORUM_BPS / TOKEN_GOVERNANCE_THRESHOLD_BPS)',
            GOVERNANCE_QUORUM_UNSET,
          );
        }

        const tallies = await tx<Array<{ choice: VoteChoice; weight: string; n: string }>>`
          SELECT choice, COALESCE(SUM(weight), 0)::text AS weight, COUNT(*)::text AS n
            FROM token.governance_votes
           WHERE proposal_id = ${input.proposalId}
           GROUP BY choice
        `;
        const folded = foldTally(tallies);

        const stakeRows = await tx<Array<{ id: string; user_id: string; amount: string }>>`
          SELECT id, user_id, amount
            FROM token.stakes
           WHERE status = 'active'
           ORDER BY id
        `;
        for (const stakeRow of stakeRows) {
          const recorded = parseAmount(stakeRow.amount);
          const book = (await this.ledger.balance(tokenStakeAccount(stakeRow.user_id, this.assetId, stakeRow.id))).amount;
          if (book !== recorded) {
            throw new TokenError(
              `Stake ${stakeRow.id} table amount ${formatAmount(recorded)} disagrees with ledger ${formatAmount(book)}`,
              'token.stake_ledger_mismatch',
            );
          }
        }

        const snap = await tx<Array<{ missing: string; eligible: string | null }>>`
          SELECT COUNT(*) FILTER (WHERE eligible_stake IS NULL)::text AS missing,
                 MAX(eligible_stake)::text AS eligible
            FROM token.governance_votes
           WHERE proposal_id = ${input.proposalId}
        `;
        const missing = BigInt(snap[0]?.missing ?? '0');
        if (missing !== 0n) {
          throw new TokenError(
            'A ballot is missing the eligible-stake snapshot from when it was cast',
            'token.governance_snapshot_missing',
          );
        }
        const eligibleRaw = snap[0]?.eligible;
        const eligibleStake = eligibleRaw == null ? 0n : parseAmount(eligibleRaw);

        const status = decideProposalOutcome({
          forWeight: folded.forWeight,
          againstWeight: folded.againstWeight,
          abstainWeight: folded.abstainWeight,
          eligibleStake,
          quorumBps,
          thresholdBps,
        });

        await tx`
          UPDATE token.proposals
             SET status = ${status}
           WHERE id = ${input.proposalId}
        `;

        return {
          ...card,
          status,
          choiceTally: null,
          counts: {
            votes: folded.voterCount,
            for: folded.forCount,
            against: folded.againstCount,
            abstain: folded.abstainCount,
          },
          tally: {
            forWeight: folded.forWeight,
            againstWeight: folded.againstWeight,
            abstainWeight: folded.abstainWeight,
            totalWeight: folded.forWeight + folded.againstWeight + folded.abstainWeight,
            voterCount: folded.voterCount,
          },
          execute: executeUnwiredFor(row.kind),
        };
      },
      { isolation: 'read committed', maxAttempts: 5 },
    );
  }
}

export function foldTally(rows: Array<{ choice: VoteChoice; weight: string; n: string }>): {
  forWeight: Amount;
  againstWeight: Amount;
  abstainWeight: Amount;
  voterCount: number;
  forCount: number;
  againstCount: number;
  abstainCount: number;
} {
  let forWeight = 0n;
  let againstWeight = 0n;
  let abstainWeight = 0n;
  let voterCount = 0;
  let forCount = 0;
  let againstCount = 0;
  let abstainCount = 0;

  for (const t of rows) {
    const w = parseAmount(t.weight);
    const ballots = Number(t.n);
    voterCount += ballots;
    if (t.choice === 'for') {
      forWeight += w;
      forCount += ballots;
    } else if (t.choice === 'against') {
      againstWeight += w;
      againstCount += ballots;
    } else {
      abstainWeight += w;
      abstainCount += ballots;
    }
  }

  return { forWeight, againstWeight, abstainWeight, voterCount, forCount, againstCount, abstainCount };
}

function voteHistoryUnreadable(): TokenError {
  return new TokenError('A stored vote could not be read', 'token.vote_history_unreadable');
}

function storedVoteHistoryType(value: string): VotingType {
  try {
    return assertVotingType(value);
  } catch {
    throw voteHistoryUnreadable();
  }
}

function storedVoteHistoryBallot(raw: unknown): Ballot | null {
  let ballot: Ballot | null;
  try {
    ballot = parseStoredBallot(raw);
  } catch {
    throw voteHistoryUnreadable();
  }
  const index = (n: number) => Number.isInteger(n) && n >= 0 && n < MAX_CHOICES;
  if (ballot === null || ballot.kind === 'abstain') return ballot;
  if (ballot.kind === 'pick') {
    if (ballot.choices.length < 1 || ballot.choices.length > MAX_CHOICES || !ballot.choices.every(index)) throw voteHistoryUnreadable();
    return { kind: 'pick', choices: [...ballot.choices] };
  }
  if (
    ballot.parts.length < 1 ||
    ballot.parts.length > MAX_CHOICES ||
    !ballot.parts.every((part) => index(part.choice) && Number.isInteger(part.bps) && part.bps >= 1 && part.bps <= BALLOT_BPS)
  ) {
    throw voteHistoryUnreadable();
  }
  return { kind: 'split', parts: ballot.parts.map((part) => ({ choice: part.choice, bps: part.bps })) };
}

function asBallotError<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof BallotError) throw new TokenError(err.message, err.code);
    throw err;
  }
}

function assertBallotType(value: string): VotingType {
  return asBallotError(() => assertVotingType(value));
}

function asTokenError(err: unknown): TokenError | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4; depth += 1) {
    if (current instanceof TokenError) return current;
    if (typeof current !== 'object' || current === null || !('cause' in current)) return undefined;
    current = (current as { cause: unknown }).cause;
  }
  return undefined;
}

function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== 'object' || current === null) return undefined;
    if ('code' in current) {
      const code = (current as { code: unknown }).code;
      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    }
    current = 'cause' in current ? (current as { cause: unknown }).cause : undefined;
  }
  return undefined;
}

function isUniqueViolation(err: unknown): boolean {
  return pgCode(err) === '23505';
}

function isExclusionViolation(err: unknown): boolean {
  return pgCode(err) === '23P01';
}

function isContention(err: unknown): boolean {
  const code = pgCode(err);
  return code === '40P01' || code === '40001';
}

function iso(d: Date): string {
  return d.toISOString();
}

const ASSET_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

function normaliseRevenueTotal(raw: Record<string, string>): Record<string, string> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TokenError('revenueTotal must be an object of assetId → decimal amount string', 'token.buyback_revenue_invalid');
  }

  const out: Record<string, string> = {};

  for (const [assetId, value] of Object.entries(raw)) {
    if (!ASSET_ID_RE.test(assetId)) {
      throw new TokenError(`revenueTotal key ${JSON.stringify(assetId)} is not a usable asset id`, 'token.buyback_revenue_invalid');
    }

    if (typeof value !== 'string') {
      throw new TokenError(
        `revenueTotal[${JSON.stringify(assetId)}] must be a decimal STRING — a ${typeof value} cannot carry money (§0.6)`,
        'token.buyback_revenue_invalid',
      );
    }

    let amount: Amount;
    try {
      amount = parseAmount(value);
    } catch (err) {
      throw new TokenError(
        `revenueTotal[${JSON.stringify(assetId)}] is not a valid amount: ${err instanceof Error ? err.message : String(err)}`,
        'token.buyback_revenue_invalid',
      );
    }

    if (amount < 0n) {
      throw new TokenError(
        `revenueTotal[${JSON.stringify(assetId)}] is negative (${value}) — revenue collected cannot be negative`,
        'token.buyback_revenue_invalid',
      );
    }

    out[assetId] = formatAmount(amount);
  }

  return out;
}

import { z } from 'zod';
import type { StepUpCheck } from '@intafaced/contracts';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import { router, publicProcedure, scopedProcedure, serviceProcedureFor, TRPCError } from '@intafaced/contracts/trpc';
import {
  tokenAmountSchema as amountString,
  tokenBallotSchema as ballotWire,
  tokenProposalIdSchema as proposalIdWire,
  tokenProposalKindSchema as proposalKind,
  tokenProposalStatusSchema as proposalStatus,
  tokenStakeTierSchema as stakeTier,
  tokenStakeViewSchema as stakeOutput,
  tokenVoteChoiceSchema as voteChoice,
  tokenVotingTypeSchema as votingType,
} from '@intafaced/contracts/token-governance';
import { LedgerError, formatAmount, parseAmount } from '@intafaced/ledger-client';
import { AuthError, hasScope, requireScope, type Principal, type Scope } from '@intafaced/auth';
import {
  ActionApprovalConsumeError,
  consumeTokenApproval,
  unwiredApprovalConsumer,
  type ActionApprovalConsumer,
} from './action-approval-consume.js';
import { DualControlError, requireDualControl } from './dual-control.js';
import type { GovernanceSettings } from './governance-settings.js';
import {
  GOVERNANCE_ROLE_ACTION,
  GOVERNANCE_ROLE_STEP_UP_SCOPE,
  GOVERNANCE_SETTINGS_ACTION,
  governanceRolePayload,
  governanceRoleStepUpFields,
  governanceRoleStepUpRequestId,
  governanceSettingsPayload,
} from './governance-payload.js';
import {
  TokenError,
  feeDiscountLadderToPublish,
  previewStakeTerms,
  type BuybackRunResult,
  type TokenService,
  type YieldRunResult,
} from './token-service.js';
import { publishedStakeTiers, stakingAssetPublication } from './terms.js';
import { JOB_CALLER, JOB_FORBIDDEN } from './job-hmac.js';
import { refuseDelegation, unavailableDelegation } from './delegation.js';
import { userCopy } from './user-copy.js';
import type { ChoiceTally } from './ballot-tally.js';
import type { SnapshotSeal } from './governance-vote.js';
import { voteMessage } from './vote-signature.js';
import { feeDiscountSchedulePayload } from './economics/staking.js';
import { mountTokenRecord } from './record-mount.js';
import { jsonValueSchema } from '@intafaced/contracts/procedure-strict-schema';
import {
  TOKEN_ACCESS_OF,
  TOKEN_BUYBACK_RUNS,
  TOKEN_BURNED_SUPPLY,
  TOKEN_CAST_VOTE,
  TOKEN_CLOSE_PROPOSAL,
  TOKEN_CREATE_PROPOSAL,
  TOKEN_DELEGATE,
  TOKEN_DELEGATION,
  TOKEN_EDIT_PROPOSAL,
  TOKEN_EMISSION_SCHEDULE,
  TOKEN_FEE_DISCOUNT_GET,
  TOKEN_FOLLOW_SPACE,
  TOKEN_GET_PROPOSAL,
  TOKEN_GOVERNANCE_CANCEL,
  TOKEN_GOVERNANCE_HOME,
  TOKEN_GOVERNANCE_ROLES_LIST,
  TOKEN_GOVERNANCE_SET_ROLE,
  TOKEN_GOVERNANCE_SET_SETTINGS,
  TOKEN_GOVERNANCE_SETTINGS,
  TOKEN_GOVERNANCE_SETTINGS_HISTORY,
  TOKEN_LIST_PROPOSALS,
  TOKEN_LIST_STAKES,
  TOKEN_REVENUE_SHARE_HISTORY,
  TOKEN_TREASURY,
  TOKEN_VOTE_MESSAGE,
  TOKEN_VOTING_POWER_HISTORY,
  TOKEN_VOTING_POWER_OF_PROPOSAL,
  tokenGovernanceRoleSchema,
  tokenHistoryInputSchema,
  tokenPayoutHistorySchema,
} from '@intafaced/contracts/token-procedures';
import { createLaunchRouter, type LaunchRouterOptions } from './launch/router.js';
import type { LaunchService } from './launch/launch-service.js';
import { TOKEN_DISTRIBUTE_REVENUE } from '@intafaced/contracts/token-distribute-revenue-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { tokenRefusal } from './refusal.js';
import { TOKEN_NEXT_EMISSION_EPOCH } from '@intafaced/contracts/token-next-emission-epoch-procedures';
import { TOKEN_MINT_EPOCH } from '@intafaced/contracts/token-mint-epoch-procedures';

const FEE_DISCOUNT_PUBLISH_ACTION = 'token.fee_discount.publish';
export {
  GOVERNANCE_ROLE_ACTION,
  GOVERNANCE_SETTINGS_ACTION,
  governanceRolePayload,
  governanceSettingsPayload,
} from './governance-payload.js';

const governanceRole = tokenGovernanceRoleSchema;

function settingsToWire(s: GovernanceSettings) {
  return { votingDelayMs: s.votingDelayMs?.toString() ?? null, votingPeriodMs: s.votingPeriodMs?.toString() ?? null, revision: s.revision };
}

export interface TokenRouterOptions {
  stepUp?: StepUpCheck | null;
  emissionsEnabled?: boolean;
  runYieldWindow?: (input: { windowId: string }) => Promise<YieldRunResult>;
  runBuybackWindow?: (input: { runId: string; revenueWindow: { from: Date; to: Date } }) => Promise<BuybackRunResult>;
  buybackJobSet?: boolean;
  approvals?: ActionApprovalConsumer;
  launch?: { service: LaunchService } & Omit<LaunchRouterOptions, 'approvals'>;
}

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof StepUpCheckError) {
    const code = err.code === 'identity.step_up_required' ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof LedgerError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: userCopy(err.code), cause: err });
  }
  if (err instanceof TokenError) {
    const message = err.code === 'token.params_unset' ? userCopy(err.code, err.config ? { config: err.config } : {}) : userCopy(err.code);
    switch (err.code) {
      case 'token.proposal_not_found':
      case 'token.stake_not_found':
        return new TRPCError({ code: 'NOT_FOUND', message, cause: err });
      case 'token.proposal_not_allowed':
      case 'token.already_voted':
        return new TRPCError({ code: 'FORBIDDEN', message, cause: err });
      case 'token.epoch_too_early':
        return new TRPCError({ code: 'TOO_MANY_REQUESTS', message: err.message, cause: err });
      case 'token.buyback_window_overlap':
      case 'token.buyback_run_conflict':
      case 'token.fee_discount_stale':
      case 'token.settings_stale':
      case 'token.role_stale':
        return new TRPCError({ code: 'CONFLICT', message, cause: err });
      case 'token.permission_denied':
        return new TRPCError({ code: 'FORBIDDEN', message, cause: err });
      case 'token.proposal_window_unset':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
      case 'token.fee_discount_invalid':
        return new TRPCError({ code: 'BAD_REQUEST', message: `${message} ${err.message}`, cause: err });
      case 'token.buyback_window_invalid':
      case 'token.buyback_revenue_invalid':
      case 'token.buyback_tokens_unmoved':
      case 'token.buyback_book_empty':
        return new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
      case 'token.stake_id_required':
      case 'token.stake_locked':
      case 'token.stake_closed':
      case 'token.stake_conflict':
      case 'token.stake_claim_missing':
      case 'token.epoch_closed':
      case 'token.supply_exhausted':
      case 'token.nothing_to_distribute':
      case 'token.yield_source_underfunded':
      case 'token.params_missing':
      case 'token.params_invalid':
        return new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
      case 'token.params_unset':
      case 'token.yield_job_unset':
      case 'token.buyback_job_unset':
      case 'token.governance_quorum_unset':
      case 'token.governance_snapshot_missing':
      case 'token.governance_execute_unwired':
      case 'token.delegation_unavailable':
      case 'token.treasury_figure_unreadable':
      case 'token.vote_history_unreadable':
      case 'token.proposal_list_limit_unset':
      case 'token.proposer_rule_unset':
      case 'token.proposal_limit_unset':
      case 'token.proposal_limit_reached':
      case 'token.proposal_not_editable':
      case 'token.stakes_list_limit_unset':
      case 'token.history_list_limit_unset':
      case 'token.emission_schedule_count_unset':
      case 'token.staking_asset_unpublished':
      case 'token.stake_ledger_mismatch':
      case 'token.vote_rule_unset':
      case 'token.signed_vote_unavailable':
        return new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
      case 'token.stake_tier_unknown':
      case 'token.stake_amount_invalid':
      case 'token.history_cursor_invalid':
      case 'token.delegation_delegatee_unset':
      case 'token.delegation_delegatee_invalid':
      case 'token.proposal_title_invalid':
      case 'token.proposal_handle_invalid':
      case 'token.ballot_invalid':
      case 'token.voting_type_unsupported':
      case 'token.vote_signature_required':
      case 'token.vote_signature_invalid':
      case 'token.vote_rule_not_met':
        return new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
      default:
        return new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
    }
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: userCopy('error.generic'), cause: err });
}

function operatorRights(principal: Principal): boolean {
  return OPERATOR_SCOPES.some((scope) => {
    if (!hasScope(principal.scopes, scope)) return false;
    try {
      requireScope(principal, scope);
      return true;
    } catch {
      return false;
    }
  });
}

const OPERATOR_SCOPES: readonly Scope[] = ['admin:write', 'admin:treasury'];

function proposalWriter(principal: Principal, call: string): boolean {
  let refused: AuthError | null = null;
  for (const scope of [...OPERATOR_SCOPES, 'token:stake'] as const) {
    if (!hasScope(principal.scopes, scope)) continue;
    try {
      requireScope(principal, scope);
      return scope !== 'token:stake';
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      if (refused === null || err.code === 'mfa.required') refused = err;
    }
  }
  if (refused?.code === 'mfa.required') throw new TRPCError({ code: 'UNAUTHORIZED', message: refused.message, cause: refused });
  throw new TRPCError({
    code: 'FORBIDDEN',
    message: refused?.message ?? `${call} requires token:stake or admin:write`,
    ...(refused ? { cause: refused } : {}),
  });
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw toTrpcError(err);
  }
}

function assertSelf(principalUserId: string | undefined, ownerId: string): void {
  if (principalUserId !== ownerId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: userCopy('error.forbidden') });
  }
}

function stakeToWire(s: {
  id: string;
  userId: string;
  amount: bigint;
  tier: 'flex' | 'm3' | 'm12';
  startedAt: Date;
  unlocksAt: Date | null;
  status: 'pending' | 'active' | 'unstaking' | 'closed';
}) {
  return {
    id: s.id,
    userId: s.userId,
    amount: formatAmount(s.amount),
    tier: s.tier,
    startedAt: s.startedAt.toISOString(),
    unlocksAt: s.unlocksAt?.toISOString() ?? null,
    status: s.status,
  };
}

const proposalBody = z.record(z.string(), jsonValueSchema);

function proposalToWire(p: {
  id: string;
  kind: z.infer<typeof proposalKind>;
  body: Record<string, unknown>;
  status: z.infer<typeof proposalStatus>;
  opensAt: Date;
  closesAt: Date;
  createdAt: Date;
  title: string | null;
  bodyMd: string | null;
  discussionLink: string | null;
  businessKey: string | null;
  authorId: string | null;
  revision: number;
  votingType: z.infer<typeof votingType>;
  choices: string[] | null;
  snapshot: SnapshotSeal | null;
  ranking: number[] | null;
  cancel: { reason: string; at: Date } | null;
  counts: { votes: number; for: number; against: number; abstain: number };
}) {
  return {
    id: p.id,
    kind: p.kind,
    body: proposalBody.parse(p.body),
    status: p.status,
    opensAt: p.opensAt.toISOString(),
    closesAt: p.closesAt.toISOString(),
    createdAt: p.createdAt.toISOString(),
    title: p.title,
    bodyMd: p.bodyMd,
    discussionLink: p.discussionLink,
    businessKey: p.businessKey,
    authorId: p.authorId,
    revision: p.revision,
    votingType: p.votingType,
    choices: p.choices,
    snapshot: p.snapshot ? { count: p.snapshot.count, total: formatAmount(p.snapshot.total), hash: p.snapshot.hash } : null,
    ranking: p.ranking,
    cancel: p.cancel ? { reason: p.cancel.reason, at: p.cancel.at.toISOString() } : null,
    counts: p.counts,
  };
}

function choiceTallyToWire(t: ChoiceTally | null) {
  if (!t) return null;
  return {
    totals: t.totals.map(formatAmount),
    abstainWeight: formatAmount(t.abstainWeight),
    participatingWeight: formatAmount(t.participatingWeight),
    voterCount: t.voterCount,
    ranking: t.ranking,
    rounds: t.rounds ? t.rounds.map((round) => round.map(formatAmount)) : null,
  };
}

function frameField(value: string): string {
  return `${Buffer.byteLength(value, 'utf8')}:${value}\n`;
}

function stableJoined(pairs: ReadonlyArray<readonly [string, string]>): string {
  return [...pairs]
    .map(([key, value]) => `${frameField(key)}${frameField(value)}`)
    .sort()
    .join('');
}

export function createTokenRouter(token: TokenService, options: TokenRouterOptions = {}) {
  const emissionsEnabled = options.emissionsEnabled ?? true;
  const runYieldWindow = options.runYieldWindow;
  const runBuybackWindow = options.runBuybackWindow;
  const buybackJobSet = options.buybackJobSet ?? false;
  const approvals = options.approvals ?? unwiredApprovalConsumer();
  const stepUp = options.stepUp ?? null;

  const jobProcedure = serviceProcedureFor([JOB_CALLER], { forbidden: JOB_FORBIDDEN });

  return router({
    health: publicProcedure
      .output(z.object({ ok: z.boolean(), service: z.literal('svc-token') }))
      .query(() => ({ ok: true, service: 'svc-token' as const })),

    stakeOf: scopedProcedure('token:read', { module: 'token' })
      .input(z.object({}).optional())
      .output(z.object({ staked: z.string() }))
      .query(async ({ ctx }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          const staked = await token.stakeOf(userId);
          return { staked: formatAmount(staked) };
        }),
      ),

    accessOf: mountTokenRecord(TOKEN_ACCESS_OF, async ({ ctx }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        const access = await token.accessOf(userId);
        return {
          staked: formatAmount(access.staked),
          tier: access.tier.name,
          feeDiscountBps: access.feeDiscountBps,
        };
      }),
    ),

    terms: scopedProcedure('token:read', { module: 'token' })
      .output(
        z.object({
          tiers: z.array(
            z.object({
              name: stakeTier,
              label: z.string(),
              lockDays: z.number().int().nonnegative(),
              multiplierBps: z.number().int().nonnegative(),
              minimumStake: z.null(),
              minimumStakeReason: z.literal('stake_minimum_unpublished'),
            }),
          ),
          stakingAsset: z.discriminatedUnion('published', [
            z.object({ published: z.literal(true), assetId: z.string().min(1) }),
            z.object({
              published: z.literal(false),
              assetId: z.null(),
              reason: z.literal('staking_asset_unpublished'),
            }),
          ]),
        }),
      )
      .query(() => ({
        tiers: publishedStakeTiers(),
        stakingAsset: stakingAssetPublication(),
      })),

    stakePreview: scopedProcedure('token:read', { module: 'token' })
      .input(z.object({ amount: amountString, tier: z.string().min(1).max(32) }))
      .output(
        z.object({
          tier: stakeTier,
          unlocksAt: z.string().nullable(),
          multiplierBps: z.number().int().nonnegative(),
          effectiveWeight: amountString,
        }),
      )
      .query(({ input }) =>
        guard(async () => {
          const amount = parseAmount(input.amount);
          return previewStakeTerms({
            amount,
            tier: input.tier,
            at: new Date(),
            stakingAssetPublished: stakingAssetPublication().published,
          });
        }),
      ),

    unstakePreview: scopedProcedure('token:read', { module: 'token' })
      .input(z.object({ stakeId: z.string().guid() }))
      .output(
        z.object({
          status: z.enum(['locked_until', 'ready', 'closing', 'pending', 'closed']),
          unlocksAt: z.string().nullable(),
          amount: amountString,
          afterUnlock: z.literal('full_principal').nullable(),
          refusal: z.enum(['token.stake_locked', 'token.stake_closed']).nullable(),
        }),
      )
      .query(({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          return token.previewUnstake(input.stakeId, userId);
        }),
      ),

    stake: scopedProcedure('token:stake', { module: 'token' })
      .input(
        z.object({
          amount: amountString,
          tier: stakeTier,
          stakeId: z.string().guid(),
        }),
      )
      .output(stakeOutput)
      .mutation(async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

          const amount = parseAmount(input.amount);
          if (amount <= 0n) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: 'Stake amount must be positive' });
          }

          const stake = await token.stake({
            userId,
            amount,
            tier: input.tier,
            stakeId: input.stakeId,
          });
          return stakeToWire(stake);
        }),
      ),

    unstake: scopedProcedure('token:stake', { module: 'token' })
      .input(z.object({ stakeId: z.string().guid() }))
      .output(stakeOutput)
      .mutation(async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

          const existing = await token.getStake(input.stakeId);
          if (!existing) throw new TokenError(`Stake ${input.stakeId} not found`, 'token.stake_not_found');
          assertSelf(userId, existing.userId);

          const stake = await token.unstake(input.stakeId);
          return stakeToWire(stake);
        }),
      ),

    listStakes: mountTokenRecord(TOKEN_LIST_STAKES, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        const stakes = await token.listStakes(userId, input.status, input.limit);
        return stakes.map(stakeToWire);
      }),
    ),

    mintEpoch: mountRecord(
      TOKEN_MINT_EPOCH,
      async ({ input }) =>
        guard(async () => {
          if (!emissionsEnabled) {
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message: 'Emissions are disabled (EMISSIONS_ENABLED=false)',
            });
          }
          const result = input.epoch === undefined ? await token.mintNextEpoch() : await token.mintEpoch(input.epoch);
          return { epoch: result.epoch, minted: formatAmount(result.minted) };
        }),
      tokenRefusal,
    ),

    nextEmissionEpoch: mountRecord(
      TOKEN_NEXT_EMISSION_EPOCH,
      async () => guard(async () => ({ epoch: await token.nextEmissionEpoch() })),
      tokenRefusal,
    ),

    emissionSchedule: mountTokenRecord(TOKEN_EMISSION_SCHEDULE, ({ input }) => guard(async () => token.emissionSchedule(input.count))),

    yieldHistory: scopedProcedure('token:read', { module: 'token' })
      .input(tokenHistoryInputSchema)
      .output(tokenPayoutHistorySchema)
      .query(({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          return token.yieldHistory(userId, input.limit, input.cursor);
        }),
      ),

    revenueShareHistory: mountTokenRecord(TOKEN_REVENUE_SHARE_HISTORY, ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        return token.revenueShareHistory(userId, input.limit, input.cursor);
      }),
    ),

    myVotes: scopedProcedure('token:read', { module: 'token' })
      .input(tokenHistoryInputSchema)
      .output(
        z.object({
          items: z.array(
            z
              .object({
                proposalId: proposalIdWire,
                title: z.string().nullable(),
                titleReason: z.literal('proposal_title_unset').nullable(),
                votingType,
                weight: amountString,
                castAt: z.string(),
              })
              .and(z.union([z.object({ choice: voteChoice, ballot: z.null() }), z.object({ choice: z.null(), ballot: ballotWire })])),
          ),
          nextCursor: z.string().nullable(),
        }),
      )
      .query(({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          return token.myVotes(userId, input.limit, input.cursor);
        }),
      ),

    buyback: router({
      runWindow: jobProcedure
        .input(
          z
            .object({
              runId: z.string().guid(),
              revenueWindow: z.object({
                from: z.string().datetime({ offset: true }),
                to: z.string().datetime({ offset: true }),
              }),
            })
            .strict(),
        )
        .output(
          z.object({
            runId: z.string().guid(),
            tokensBought: amountString,
            burned: amountString,
            toRewards: amountString,
          }),
        )
        .mutation(async ({ input }) =>
          guard(async () => {
            if (!runBuybackWindow) {
              throw new TokenError('Buyback market-buy job is unset (BUYBACK_JOB_ENABLED=false)', 'token.buyback_job_unset');
            }
            const from = new Date(input.revenueWindow.from);
            const to = new Date(input.revenueWindow.to);
            if (!(from.getTime() < to.getTime())) {
              throw new TRPCError({
                code: 'BAD_REQUEST',
                message: 'revenueWindow.from must be strictly before revenueWindow.to',
              });
            }
            const result = await runBuybackWindow({ runId: input.runId, revenueWindow: { from, to } });
            return {
              runId: result.runId,
              tokensBought: formatAmount(result.tokensBought),
              burned: formatAmount(result.burned),
              toRewards: formatAmount(result.toRewards),
            };
          }),
        ),
    }),

    yield: router({
      runWindow: jobProcedure
        .input(z.object({ windowId: z.string().min(1).max(128) }).strict())
        .output(
          z.object({
            windowId: z.string(),
            distributed: amountString,
            recipients: z.number().int().nonnegative(),
            skipped: z.number().int().nonnegative(),
            alreadyPaid: z.number().int().nonnegative(),
          }),
        )
        .mutation(async ({ input }) =>
          guard(async () => {
            if (!runYieldWindow) {
              throw new TokenError('Yield aggregation job is unset (YIELD_JOB_ENABLED=false)', 'token.yield_job_unset');
            }
            const result = await runYieldWindow({ windowId: input.windowId });
            return {
              windowId: result.windowId,
              distributed: formatAmount(result.distributed),
              recipients: result.recipients,
              skipped: result.skipped,
              alreadyPaid: result.alreadyPaid,
            };
          }),
        ),
    }),

    distributeRevenue: mountRecord(
      TOKEN_DISTRIBUTE_REVENUE,
      async ({ ctx, input }) =>
        guard(async () => {
          const consumed = await consumeTokenApproval(
            approvals,
            input,
            'token.revenue.distribute',
            {
              windowId: input.windowId,
              sources: stableJoined(input.sources.map((s) => [s.module, s.amount] as const)),
            },
            input.windowId,
          );
          const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
          const result = await token.distributeRevenue({
            windowId: input.windowId,
            sources: input.sources.map((s) => ({ module: s.module, amount: parseAmount(s.amount) })),
          });
          return {
            windowId: result.windowId,
            distributed: formatAmount(result.distributed),
            recipients: result.recipients,
            skipped: result.skipped,
            alreadyPaid: result.alreadyPaid,
            confirmOperatorId,
          };
        }),
      tokenRefusal,
    ),

    feeDiscount: router({
      get: mountTokenRecord(TOKEN_FEE_DISCOUNT_GET, () => guard(() => token.feeDiscountScheduleRow())),
      publish: scopedProcedure('admin:write')
        .input(
          z.object({
            schedule: z
              .object({
                basis: z.literal('staked'),
                tiers: z
                  .array(z.object({ minStake: z.string().min(1).max(64), discountBps: z.number().int() }).strict())
                  .min(1)
                  .max(32),
              })
              .strict(),
            expectedVersion: z.string().min(1).max(80),
            approvalId: z.string().max(128).nullish(),
            operationId: z.string().max(128).nullish(),
          }),
        )
        .output(
          z.object({
            schedule: z.object({
              basis: z.literal('staked'),
              tiers: z.array(z.object({ minStake: z.string(), discountBps: z.number().int() })),
            }),
            version: z.string(),
            previousVersion: z.string(),
            confirmOperatorId: z.string(),
          }),
        )
        .mutation(({ ctx, input }) =>
          guard(async () => {
            feeDiscountLadderToPublish(input.schedule);
            const stored = await token.feeDiscountScheduleRow();
            if (stored.version !== input.expectedVersion) {
              throw new TokenError(
                `expectedVersion ${input.expectedVersion} is stale; the stored schedule is ${stored.version}`,
                'token.fee_discount_stale',
              );
            }
            const consumed = await consumeTokenApproval(
              approvals,
              input,
              FEE_DISCOUNT_PUBLISH_ACTION,
              { schedule: feeDiscountSchedulePayload(input.schedule), expectedVersion: input.expectedVersion },
              input.expectedVersion,
            );
            const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
            const result = await token.publishFeeDiscountSchedule({ schedule: input.schedule, expectedVersion: input.expectedVersion });
            return { ...result, confirmOperatorId };
          }),
        ),
    }),

    recordBuyback: scopedProcedure('admin:treasury')
      .input(
        z.object({
          runId: z.string().guid(),
          revenueWindow: z.object({
            from: z.string().datetime({ offset: true }),
            to: z.string().datetime({ offset: true }),
          }),
          revenueTotal: z.record(z.string(), amountString),
          tokensBought: amountString,
          confirmOperatorId: z.string().max(128).nullish(),
          approvalId: z.string().max(128).nullish(),
          operationId: z.string().max(128).nullish(),
        }),
      )
      .output(
        z.object({
          runId: z.string().guid(),
          burned: amountString,
          toRewards: amountString,
          confirmOperatorId: z.string(),
        }),
      )
      .mutation(async ({ ctx, input }) =>
        guard(async () => {
          const from = new Date(input.revenueWindow.from);
          const to = new Date(input.revenueWindow.to);
          if (!(from.getTime() < to.getTime())) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'revenueWindow.from must be strictly before revenueWindow.to',
            });
          }
          const consumed = await consumeTokenApproval(
            approvals,
            input,
            'token.buyback.record',
            {
              runId: input.runId,
              from: input.revenueWindow.from,
              to: input.revenueWindow.to,
              tokensBought: input.tokensBought,
              revenueTotal: stableJoined(Object.entries(input.revenueTotal)),
            },
            input.runId,
          );
          const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
          const result = await token.recordBuyback({
            runId: input.runId,
            revenueWindow: { from, to },
            revenueTotal: input.revenueTotal,
            tokensBought: parseAmount(input.tokensBought),
          });
          return {
            runId: result.runId,
            burned: formatAmount(result.burned),
            toRewards: formatAmount(result.toRewards),
            confirmOperatorId,
          };
        }),
      ),

    delegation: mountTokenRecord(TOKEN_DELEGATION, ({ ctx }) => {
      if (!ctx.principal.userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
      return unavailableDelegation();
    }),

    delegate: mountTokenRecord(TOKEN_DELEGATE, ({ ctx, input }) => {
      if (!ctx.principal.userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
      return guard(async () => {
        refuseDelegation(input.delegateeUserId);
      });
    }),

    treasury: mountTokenRecord(TOKEN_TREASURY, ({ ctx }) => {
      if (!ctx.principal.userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
      return guard(() => token.treasuryView());
    }),

    buybackRuns: mountTokenRecord(TOKEN_BUYBACK_RUNS, ({ ctx, input }) => {
      if (!ctx.principal.userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
      return guard(async () => {
        const read = await token.buybackRuns(input.limit);
        return { job: buybackJobSet && read.rate ? ('set' as const) : ('unset' as const), ...read };
      });
    }),

    burnedSupply: mountTokenRecord(TOKEN_BURNED_SUPPLY, async () =>
      guard(async () => ({
        burned: formatAmount(await token.burnedSupply()),
      })),
    ),

    governance: router({
      settings: mountTokenRecord(TOKEN_GOVERNANCE_SETTINGS, () => guard(async () => settingsToWire(await token.governanceSettings()))),
      settingsHistory: mountTokenRecord(TOKEN_GOVERNANCE_SETTINGS_HISTORY, () =>
        guard(async () =>
          (await token.governanceSettingsHistory()).map((m) => ({
            ordinal: m.ordinal,
            votingDelayMs: m.votingDelayMs?.toString() ?? null,
            votingPeriodMs: m.votingPeriodMs?.toString() ?? null,
            actorId: m.actorId,
            approverId: m.approverId,
            at: m.at.toISOString(),
          })),
        ),
      ),
      setSettings: mountTokenRecord(TOKEN_GOVERNANCE_SET_SETTINGS, ({ ctx, input }) =>
        guard(async () => {
          const votingDelayMs = input.votingDelayMs === null ? null : BigInt(input.votingDelayMs);
          const votingPeriodMs = input.votingPeriodMs === null ? null : BigInt(input.votingPeriodMs);
          await token.precheckGovernanceSettings({ votingDelayMs, votingPeriodMs, expectedRevision: input.expectedRevision });
          const consumed = await consumeTokenApproval(
            approvals,
            input,
            GOVERNANCE_SETTINGS_ACTION,
            governanceSettingsPayload(input),
            String(input.expectedRevision),
          );
          const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
          const stored = await token.setGovernanceSettings({
            votingDelayMs,
            votingPeriodMs,
            expectedRevision: input.expectedRevision,
            actorId: ctx.principal.userId!,
            approverId: confirmOperatorId,
          });
          return { ...settingsToWire(stored), confirmOperatorId };
        }),
      ),
      roles: mountTokenRecord(TOKEN_GOVERNANCE_ROLES_LIST, ({ input }) => guard(async () => await token.governanceRoles(input.limit))),
      myRole: scopedProcedure('token:read', { module: 'token' })
        .output(z.object({ role: governanceRole.nullable() }))
        .query(({ ctx }) => guard(async () => ({ role: await token.governanceRoleOf(ctx.principal.userId) }))),
      setRole: mountTokenRecord(TOKEN_GOVERNANCE_SET_ROLE, ({ ctx, input }) =>
        guard(async () => {
          if (input.userId === ctx.principal.userId)
            throw new TokenError('A role is never asked for by the account that receives it', 'token.role_invalid');
          await token.precheckGovernanceRole({
            userId: input.userId,
            role: input.role,
            expectedRevision: input.expectedRevision,
            actorId: ctx.principal.userId ?? '',
          });
          if (!stepUp) {
            throw new StepUpCheckError(
              'Your confirmation could not be checked right now, so nothing was changed: identity is not wired in this deployment',
              'identity.step_up_unavailable',
            );
          }
          await stepUp.require({
            scope: GOVERNANCE_ROLE_STEP_UP_SCOPE,
            userId: ctx.principal.userId ?? '',
            sessionId: ctx.principal.sid ?? '',
            approvalId: input.stepUpApprovalId,
            fields: governanceRoleStepUpFields(input),
            requestId: governanceRoleStepUpRequestId(input),
          });
          const consumed = await consumeTokenApproval(
            approvals,
            input,
            GOVERNANCE_ROLE_ACTION,
            governanceRolePayload(input),
            String(input.expectedRevision),
          );
          const confirmOperatorId = requireDualControl(ctx.principal.userId, consumed.approverId);
          if (consumed.requesterId === input.userId || consumed.approverId === input.userId)
            throw new TokenError('A role is never asked for or approved by the account that receives it', 'token.role_invalid');
          const stored = await token.setGovernanceRole({
            userId: input.userId,
            role: input.role,
            expectedRevision: input.expectedRevision,
            actorId: ctx.principal.userId!,
            approverId: confirmOperatorId,
          });
          return { ...stored, confirmOperatorId };
        }),
      ),
      cancel: mountTokenRecord(TOKEN_GOVERNANCE_CANCEL, ({ ctx, input }) =>
        guard(async () =>
          proposalToWire(await token.cancelProposal({ proposalId: input.proposalId, reason: input.reason, actorId: ctx.principal.userId })),
        ),
      ),
    }),

    createProposal: mountTokenRecord(TOKEN_CREATE_PROPOSAL, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

        const asAdmin = proposalWriter(ctx.principal, 'createProposal');

        const proposal = await token.createProposal({
          kind: input.kind,
          body: input.body,
          createdBy: userId,
          asAdmin,
          opensAt: input.opensAt ? new Date(input.opensAt) : undefined,
          closesAt: input.closesAt ? new Date(input.closesAt) : undefined,
          handle: input.handle,
          title: input.title,
          bodyMd: input.bodyMd,
          discussionLink: input.discussionLink,
          votingType: input.votingType,
          choices: input.choices,
        });
        return proposalToWire(proposal);
      }),
    ),

    castVote: mountTokenRecord(TOKEN_CAST_VOTE, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });

        const vote = await token.castVote({
          proposalId: input.proposalId,
          userId,
          choice: input.choice,
          ballot: input.ballot,
          signature: input.signature,
        });
        return {
          id: vote.id,
          proposalId: vote.proposalId,
          userId: vote.userId,
          weight: formatAmount(vote.weight),
          choice: vote.choice,
          ballot: vote.ballot,
          castAt: vote.castAt.toISOString(),
          signedBy: vote.signedBy,
        };
      }),
    ),

    voteMessage: mountTokenRecord(TOKEN_VOTE_MESSAGE, ({ ctx, input }) => {
      const userId = ctx.principal.userId;
      if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
      return { message: voteMessage({ proposalId: input.proposalId, userId, choice: input.choice, ballot: input.ballot }) };
    }),

    listProposals: mountTokenRecord(TOKEN_LIST_PROPOSALS, async ({ input }) =>
      guard(async () => {
        const rows = await token.listProposals(input);
        return rows.map(proposalToWire);
      }),
    ),

    getProposal: mountTokenRecord(TOKEN_GET_PROPOSAL, async ({ input }) =>
      guard(async () => {
        const detail = await token.getProposal(input.proposalId);
        return {
          ...proposalToWire(detail),
          choiceTally: choiceTallyToWire(detail.choiceTally),
          tally: {
            forWeight: formatAmount(detail.tally.forWeight),
            againstWeight: formatAmount(detail.tally.againstWeight),
            abstainWeight: formatAmount(detail.tally.abstainWeight),
            totalWeight: formatAmount(detail.tally.totalWeight),
            voterCount: detail.tally.voterCount,
          },
        };
      }),
    ),

    closeProposal: mountTokenRecord(TOKEN_CLOSE_PROPOSAL, async ({ input }) =>
      guard(async () => {
        const closed = await token.closeProposal({ proposalId: input.proposalId });
        return {
          ...proposalToWire(closed),
          choiceTally: choiceTallyToWire(closed.choiceTally),
          tally: {
            forWeight: formatAmount(closed.tally.forWeight),
            againstWeight: formatAmount(closed.tally.againstWeight),
            abstainWeight: formatAmount(closed.tally.abstainWeight),
            totalWeight: formatAmount(closed.tally.totalWeight),
            voterCount: closed.tally.voterCount,
          },
          execute: closed.execute,
        };
      }),
    ),

    votingPower: router({
      ofProposal: mountTokenRecord(TOKEN_VOTING_POWER_OF_PROPOSAL, async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          const power = await token.proposalPower(input.proposalId, userId);
          return {
            ...power,
            power: formatAmount(power.power),
            takenAt: power.takenAt?.toISOString() ?? null,
            rule: { minPower: power.rule.minPower === null ? null : formatAmount(power.rule.minPower), code: power.rule.code },
            signing: token.signedVotesConfigured()
              ? { required: true as const, available: true, code: null }
              : { required: true as const, available: false, code: 'token.signed_vote_unavailable' as const },
          };
        }),
      ),
      history: mountTokenRecord(TOKEN_VOTING_POWER_HISTORY, async ({ ctx, input }) =>
        guard(async () => {
          const userId = ctx.principal.userId;
          if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
          const rows = await token.votingPowerHistory(userId, input.limit);
          return rows.map((row) => ({ ...row, takenAt: row.takenAt.toISOString(), power: formatAmount(row.power) }));
        }),
      ),
    }),

    editProposal: mountTokenRecord(TOKEN_EDIT_PROPOSAL, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        const asAdmin = proposalWriter(ctx.principal, 'editProposal');
        const proposal = await token.editProposal({
          proposalId: input.proposalId,
          authorId: userId,
          asAdmin,
          title: input.title,
          bodyMd: input.bodyMd,
          discussionLink: input.discussionLink,
          body: input.body,
          opensAt: input.opensAt ? new Date(input.opensAt) : undefined,
          closesAt: input.closesAt ? new Date(input.closesAt) : undefined,
        });
        return proposalToWire(proposal);
      }),
    ),

    followSpace: mountTokenRecord(TOKEN_FOLLOW_SPACE, async ({ ctx, input }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        return token.followSpace(userId, input.following);
      }),
    ),

    governanceHome: mountTokenRecord(TOKEN_GOVERNANCE_HOME, async ({ ctx }) =>
      guard(async () => {
        const userId = ctx.principal.userId;
        if (!userId) throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Principal required' });
        return token.governanceHome(userId, operatorRights(ctx.principal));
      }),
    ),
    ...(options.launch ? { launch: createLaunchRouter(options.launch.service, { ...options.launch, approvals }) } : {}),
  });
}

export type TokenRouter = ReturnType<typeof createTokenRouter>;

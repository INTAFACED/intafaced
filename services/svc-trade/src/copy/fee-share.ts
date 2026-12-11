import { formatAmount, mulBps, parseAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall, type RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { COPY_FEE_SHARE_RESIDUAL, CopyError } from './errors.js';
import { requirePublishedCopyFeeShareLaw, type CopyFeeShareLaw } from './fee-share-law.js';

const COPY_FILL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function canonicalizeCopyFillId(fillId: string): string {
  const trimmed = fillId.trim();
  if (!trimmed) {
    throw new CopyError('fillId is required', 'trade.copy_settle_refused');
  }
  return COPY_FILL_UUID_RE.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

export interface FeeShareAttributionInput {
  readonly law: CopyFeeShareLaw;
  readonly fillId: string;
  readonly leaderId: string;
  readonly followerId: string;
  readonly assetId: string;
  readonly followerFillNotional: Amount;
  readonly protocolFeeBps: number;
  readonly fillFeeAmount?: Amount;
  readonly roundTripsThisPeriod: number;
  readonly earningsPaidThisPeriod: Amount;
  readonly feeShareKilled: boolean;
}

export interface FeeShareAttribution {
  readonly fillId: string;
  readonly leaderId: string;
  readonly followerId: string;
  readonly assetId: string;
  readonly protocolFee: Amount;
  readonly appliedShareBps: number;
  readonly grossLeaderShare: Amount;
  readonly cappedLeaderShare: Amount;
  readonly skippedReason: null | 'cap_reached' | 'zero_share';
}

export interface FeeShareSettlePlan {
  readonly attribution: FeeShareAttribution;
  readonly sweep: PostRecipeCall;
  readonly payout: PostRecipeCall;
}

export function attributeCopyFeeShare(input: FeeShareAttributionInput): FeeShareAttribution {
  const law = requirePublishedCopyFeeShareLaw(input.law);
  const fillId = canonicalizeCopyFillId(input.fillId);

  if (input.feeShareKilled) {
    throw new CopyError('Fee-share killed for this leader/follow — refuse payout', 'trade.copy_fee_share_killed');
  }

  if (input.fillFeeAmount === undefined) {
    throw new CopyError(
      'Settled fill fee is required — refuse rather than invent protocolFee from notional×bps',
      'trade.copy_settle_refused',
    );
  }
  if (input.fillFeeAmount < 0n) {
    throw new CopyError('fillFeeAmount must not be negative', 'trade.copy_settle_refused');
  }

  const protocolFee = input.fillFeeAmount;
  const appliedShareBps =
    law.decayRoundTrips > 0 && input.roundTripsThisPeriod >= law.decayRoundTrips ? law.decayShareBps : law.leaderShareBps;

  const grossLeaderShare = mulBps(protocolFee, appliedShareBps, 'floor');
  const cap = parseAmount(law.earningsCapPerFollower);
  const remaining = cap > input.earningsPaidThisPeriod ? cap - input.earningsPaidThisPeriod : 0n;

  if (remaining <= 0n) {
    return {
      fillId,
      leaderId: input.leaderId,
      followerId: input.followerId,
      assetId: input.assetId,
      protocolFee,
      appliedShareBps,
      grossLeaderShare,
      cappedLeaderShare: 0n,
      skippedReason: 'cap_reached',
    };
  }

  const cappedLeaderShare = grossLeaderShare <= remaining ? grossLeaderShare : remaining;
  if (cappedLeaderShare <= 0n) {
    return {
      fillId,
      leaderId: input.leaderId,
      followerId: input.followerId,
      assetId: input.assetId,
      protocolFee,
      appliedShareBps,
      grossLeaderShare,
      cappedLeaderShare: 0n,
      skippedReason: 'zero_share',
    };
  }

  return {
    fillId,
    leaderId: input.leaderId,
    followerId: input.followerId,
    assetId: input.assetId,
    protocolFee,
    appliedShareBps,
    grossLeaderShare,
    cappedLeaderShare,
    skippedReason: null,
  };
}

function copyFeeShareWindowId(fillId: string): string {
  return `copy-fee:${canonicalizeCopyFillId(fillId)}`;
}

function copyFeeShareRewardId(fillId: string, leaderId: string): string {
  return `copy-leader-share:${canonicalizeCopyFillId(fillId)}:${leaderId}`;
}

export function copyFeeShareLedgerKeys(
  fillId: string,
  leaderId: string,
  assetId: string,
): { readonly sweep: string; readonly payout: string } {
  return {
    sweep: `token.fee.sweep:${copyFeeShareWindowId(fillId)}:trade:${assetId}`,
    payout: `reward:${copyFeeShareRewardId(fillId, leaderId)}`,
  };
}

export function planCopyFeeShareSettle(attribution: FeeShareAttribution): FeeShareSettlePlan {
  if (attribution.skippedReason !== null || attribution.cappedLeaderShare <= 0n) {
    throw new CopyError(
      'No fee-share to settle (cap or zero) — refuse rather than invent a payout',
      'trade.copy_settle_refused',
      COPY_FEE_SHARE_RESIDUAL,
    );
  }

  const fillId = canonicalizeCopyFillId(attribution.fillId);
  const amount = formatAmount(attribution.cappedLeaderShare);
  const sweep: PostRecipeCall = {
    recipe: 'sweepFeesToRewards',
    input: { windowId: copyFeeShareWindowId(fillId), sourceModule: 'trade', assetId: attribution.assetId, amount },
  };
  const payout: PostRecipeCall = {
    recipe: 'rewardPay',
    input: {
      rewardId: copyFeeShareRewardId(fillId, attribution.leaderId),
      userId: attribution.leaderId,
      assetId: attribution.assetId,
      amount,
      reason: 'trade.copy.fee_share',
    },
  };
  postRecipeRequest(sweep);
  postRecipeRequest(payout);
  return { attribution, sweep, payout };
}

export async function postCopyFeeShareSettle(ledger: RecipePoster, plan: FeeShareSettlePlan): Promise<void> {
  await ledger.postRecipe(plan.sweep);
  await ledger.postRecipe(plan.payout);
}

export function refusePnlLinkedCopyFee(): never {
  logRefusalSpec('trade.copy_pnl_fee_forbidden');
  throw new CopyError(
    'Copy trading does not charge a fee on profit. Only a share of the trading fee is allowed, and that share is not set.',
    'trade.copy_pnl_fee_forbidden',
    COPY_FEE_SHARE_RESIDUAL,
  );
}

export function presentFeeShareAttribution(a: FeeShareAttribution) {
  return {
    fillId: a.fillId,
    leaderId: a.leaderId,
    followerId: a.followerId,
    assetId: a.assetId,
    protocolFee: formatAmount(a.protocolFee),
    appliedShareBps: a.appliedShareBps,
    grossLeaderShare: formatAmount(a.grossLeaderShare),
    cappedLeaderShare: formatAmount(a.cappedLeaderShare),
    skippedReason: a.skippedReason,
  };
}

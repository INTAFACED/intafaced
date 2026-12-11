import type { AlgoPlaceGrant } from '../algo/durable-principal.js';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { copyNewIntentFenced, followRelationshipState, type CopyRelationshipState } from './copy-lifecycle.js';
import { customerStatus, type CopyLeaderCustomerStatus, type CopyLeaderListingState } from './leader-listing.js';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { COPY_JURISDICTION_RESIDUAL, CopyError } from './errors.js';
import type { CopyJurisdictionLaw } from './fee-share-law.js';
import type { CopySizingMode, CopySmartSync } from './follow-rules.js';

export interface CopyEnvelope {
  readonly permittedMarkets: readonly string[];
  readonly maxNotionalPerOrder: Amount;
  readonly maxAggregateExposure: Amount;
  readonly maxLoss?: Amount;
  readonly maxSlippageBps?: number;
  readonly maxConcurrent?: number;
  readonly maxDrawdown?: Amount;
  readonly expiresAt: Date;
  readonly fixedOrderSize?: Amount;
  readonly sizingMode?: CopySizingMode;
  readonly smartSync?: CopySmartSync;
  readonly maxPerMarket?: Amount;
  readonly maxPerDay?: Amount;
}

export interface CopyFollowReserve {
  readonly asset: string;
  readonly amount: Amount;
  readonly heldAt: Date;
  readonly releasedAt: Date | null;
}

export function copyReserveKey(followId: string): string {
  return `copy.reserve:${followId}`;
}

export interface CopyFollow {
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string;
  readonly envelope: CopyEnvelope;
  readonly region: string;
  readonly createdAt: Date;
  readonly feeShareKilled: boolean;
  readonly sessionKeyHash?: string | null;
  readonly sessionKeyPrefix?: string | null;
  readonly sessionKeyRevoked?: boolean;
  readonly relationshipState?: CopyRelationshipState;
  readonly peakResult?: Amount;
  readonly reserve?: CopyFollowReserve;
  readonly placeGrant?: AlgoPlaceGrant;
  readonly copyCursor?: CopyCursor;
}

export type CopyCursor = { readonly at: Date; readonly fillId: string | null };

export interface PresentCopyFollow {
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string | null;
  readonly leaderRef: string | null;
  readonly permittedMarkets: readonly string[];
  readonly maxNotionalPerOrder: string;
  readonly maxAggregateExposure: string;
  readonly fixedOrderSize: string | null;
  readonly sizingMode: CopySizingMode;
  readonly smartSync: { readonly followerTotal: string } | null;
  readonly maxPerMarket: string | null;
  readonly maxPerDay: string | null;
  readonly reserve: { readonly asset: string; readonly amount: string; readonly released: boolean } | null;
  readonly maxLoss: string | null;
  readonly maxSlippageBps: number | null;
  readonly maxConcurrent: number | null;
  readonly maxDrawdown: string | null;
  readonly peakResult: string | null;
  readonly currentExposure: string;
  readonly remainingExposure: string;
  readonly expiresAt: string;
  readonly region: string;
  readonly createdAt: string;
  readonly feeShareKilled: boolean;
  readonly sessionKeyGranted: boolean;
  readonly sessionKeyRevoked: boolean;
  readonly sessionKeyPrefix?: string;
  readonly sessionKeyId?: string;
  readonly sessionKey?: string;
  readonly relationshipState: CopyRelationshipState;
  readonly newIntentFenced: boolean;
  readonly leaderStatus: CopyLeaderCustomerStatus;
}

export function parseCopyEnvelope(input: {
  permittedMarkets: readonly string[];
  maxNotionalPerOrder: string;
  maxAggregateExposure: string;
  maxLoss?: string;
  fixedOrderSize?: string | null;
  expiresAt: Date | string;
  now: Date;
}): CopyEnvelope {
  const markets = input.permittedMarkets.map((m) => m.trim()).filter(Boolean);
  if (markets.length === 0) {
    throw new CopyError('Copy envelope requires at least one permitted market', 'trade.copy_envelope_invalid');
  }

  let maxNotionalPerOrder: Amount;
  let maxAggregateExposure: Amount;
  try {
    maxNotionalPerOrder = parseAmount(input.maxNotionalPerOrder);
    maxAggregateExposure = parseAmount(input.maxAggregateExposure);
  } catch {
    throw new CopyError('Copy envelope caps must be valid decimal amounts', 'trade.copy_envelope_invalid');
  }
  if (maxNotionalPerOrder <= 0n || maxAggregateExposure <= 0n) {
    throw new CopyError('Copy envelope caps must be strictly positive', 'trade.copy_envelope_invalid');
  }
  if (maxNotionalPerOrder > maxAggregateExposure) {
    throw new CopyError('maxNotionalPerOrder cannot exceed maxAggregateExposure', 'trade.copy_envelope_invalid');
  }

  let maxLoss: Amount | undefined;
  const lossRaw = input.maxLoss?.trim();
  if (lossRaw) {
    try {
      maxLoss = parseAmount(lossRaw);
    } catch {
      throw new CopyError('Copy envelope caps must be valid decimal amounts', 'trade.copy_envelope_invalid');
    }
    if (maxLoss <= 0n) {
      throw new CopyError('Copy envelope caps must be strictly positive', 'trade.copy_envelope_invalid');
    }
  }

  let fixedOrderSize: Amount | undefined;
  const fixedRaw = input.fixedOrderSize?.trim();
  if (fixedRaw) {
    try {
      fixedOrderSize = parseAmount(fixedRaw);
    } catch {
      throw new CopyError('The fixed amount must be a valid decimal amount', 'trade.copy_envelope_invalid');
    }
    if (fixedOrderSize <= 0n) {
      throw new CopyError('The fixed amount must be above zero', 'trade.copy_envelope_invalid');
    }
    if (fixedOrderSize > maxNotionalPerOrder) {
      throw new CopyError(
        `The fixed amount cannot be above the most per order, ${formatAmount(maxNotionalPerOrder)}`,
        'trade.copy_fixed_size_above_cap',
      );
    }
  }

  const expiresAt = input.expiresAt instanceof Date ? input.expiresAt : new Date(input.expiresAt);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= input.now.getTime()) {
    throw new CopyError('Copy envelope expiry must be in the future', 'trade.copy_envelope_invalid');
  }

  return {
    permittedMarkets: markets,
    maxNotionalPerOrder,
    maxAggregateExposure,
    expiresAt,
    ...(maxLoss !== undefined ? { maxLoss } : {}),
    ...(fixedOrderSize !== undefined ? { fixedOrderSize } : {}),
  };
}

export function copyRegionClosed(law: CopyJurisdictionLaw, region: string): CopyError | null {
  if (!law || law.published !== true) {
    logRefusalSpec('trade.copy_jurisdiction_blank');
    return new CopyError(COPY_JURISDICTION_RESIDUAL, 'trade.copy_jurisdiction_blank', COPY_JURISDICTION_RESIDUAL);
  }
  const code = region.trim().toUpperCase();
  if (!code) {
    return new CopyError('Follower region is required for copy screening', 'trade.copy_jurisdiction_blocked');
  }
  if (!law.allowedRegions.includes(code)) {
    return new CopyError(`Copy follow refused for region ${code} — not on owner-published allowlist`, 'trade.copy_jurisdiction_blocked');
  }
  return null;
}

export function assertCopyRegionAllowed(law: CopyJurisdictionLaw, region: string): string {
  const closed = copyRegionClosed(law, region);
  if (closed) throw closed;
  return region.trim().toUpperCase();
}

export function presentCopyFollow(
  follow: CopyFollow,
  currentExposure: Amount = 0n,
  listing: { readonly leaderRef: string; readonly state: CopyLeaderListingState } | null = null,
): PresentCopyFollow {
  const remaining = follow.envelope.maxAggregateExposure > currentExposure ? follow.envelope.maxAggregateExposure - currentExposure : 0n;
  return {
    followId: follow.followId,
    followerId: follow.followerId,
    leaderId: listing ? null : follow.leaderId,
    leaderRef: listing ? listing.leaderRef : null,
    permittedMarkets: follow.envelope.permittedMarkets,
    maxNotionalPerOrder: formatAmount(follow.envelope.maxNotionalPerOrder),
    maxAggregateExposure: formatAmount(follow.envelope.maxAggregateExposure),
    fixedOrderSize: follow.envelope.fixedOrderSize !== undefined ? formatAmount(follow.envelope.fixedOrderSize) : null,
    sizingMode: follow.envelope.sizingMode ?? 'fixed_amount',
    smartSync: follow.envelope.smartSync ? { followerTotal: formatAmount(follow.envelope.smartSync.followerTotal) } : null,
    maxPerMarket: follow.envelope.maxPerMarket !== undefined ? formatAmount(follow.envelope.maxPerMarket) : null,
    maxPerDay: follow.envelope.maxPerDay !== undefined ? formatAmount(follow.envelope.maxPerDay) : null,
    reserve: follow.reserve
      ? { asset: follow.reserve.asset, amount: formatAmount(follow.reserve.amount), released: follow.reserve.releasedAt !== null }
      : null,
    maxLoss: follow.envelope.maxLoss !== undefined ? formatAmount(follow.envelope.maxLoss) : null,
    maxSlippageBps: follow.envelope.maxSlippageBps ?? null,
    maxConcurrent: follow.envelope.maxConcurrent ?? null,
    maxDrawdown: follow.envelope.maxDrawdown !== undefined ? formatAmount(follow.envelope.maxDrawdown) : null,
    peakResult: follow.peakResult !== undefined ? formatAmount(follow.peakResult) : null,
    currentExposure: formatAmount(currentExposure),
    remainingExposure: formatAmount(remaining),
    expiresAt: follow.envelope.expiresAt.toISOString(),
    region: follow.region,
    createdAt: follow.createdAt.toISOString(),
    feeShareKilled: follow.feeShareKilled,
    sessionKeyGranted: Boolean(follow.sessionKeyHash) && follow.sessionKeyRevoked !== true,
    sessionKeyRevoked: follow.sessionKeyRevoked === true,
    relationshipState: followRelationshipState(follow),
    newIntentFenced: copyNewIntentFenced(followRelationshipState(follow)),
    leaderStatus: customerStatus(listing?.state),
    ...(follow.sessionKeyPrefix ? { sessionKeyPrefix: follow.sessionKeyPrefix, sessionKeyId: follow.sessionKeyPrefix } : {}),
  };
}

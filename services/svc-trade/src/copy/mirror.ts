import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { CopyError } from './errors.js';
import { canonicalizeCopyFillId } from './fee-share.js';
import type { CopyFollow } from './follows.js';

export type MirrorSide = 'buy' | 'sell';

export interface LeaderFillObservation {
  readonly fillId: string;
  readonly leaderId: string;
  readonly marketId: string;
  readonly side: MirrorSide;
  readonly qty: Amount;
  readonly notional: Amount;
  readonly observedAt: Date;
}

export interface MirrorPlan {
  readonly fillId: string;
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string;
  readonly marketId: string;
  readonly side: MirrorSide;
  readonly qty: Amount;
  readonly notional: Amount;
  readonly nextExposure: Amount;
  readonly reason: 'within_envelope';
}

export interface PresentMirrorPlan {
  readonly fillId: string;
  readonly followId: string;
  readonly followerId: string;
  readonly leaderId: string;
  readonly marketId: string;
  readonly side: MirrorSide;
  readonly qty: string;
  readonly notional: string;
  readonly nextExposure: string;
  readonly reason: 'within_envelope';
}

function exposureAfterMirror(currentExposure: Amount, _side: MirrorSide, notional: Amount): Amount {
  return currentExposure + notional;
}

export function planMirror(input: {
  follow: CopyFollow;
  observation: LeaderFillObservation;
  currentExposure: Amount;
  now: Date;
  lotSize?: Amount;
}): MirrorPlan {
  const { follow, observation } = input;

  if (follow.leaderId !== observation.leaderId) {
    throw new CopyError('Observation leader does not match follow', 'trade.copy_envelope_invalid');
  }

  if (input.now.getTime() >= follow.envelope.expiresAt.getTime()) {
    throw new CopyError('Copy session envelope expired — refuse rather than invent', 'trade.copy_key_expired');
  }

  if (!follow.envelope.permittedMarkets.includes(observation.marketId)) {
    throw new CopyError(`Market ${observation.marketId} is outside the follower envelope`, 'trade.copy_market_not_permitted');
  }

  if (observation.qty <= 0n || observation.notional <= 0n) {
    throw new CopyError('Leader fill qty/notional must be strictly positive', 'trade.copy_envelope_invalid');
  }

  const fixed = follow.envelope.fixedOrderSize;
  const sync = follow.envelope.sizingMode === 'smart_sync' ? follow.envelope.smartSync : undefined;
  if (follow.envelope.sizingMode === 'smart_sync' && !sync) {
    throw new CopyError('Smart sync has no readings to size by — refuse rather than invent', 'trade.copy_limit_unevaluable');
  }
  const resized = sync !== undefined || fixed !== undefined;
  const scaled = sync
    ? (observation.qty * sync.followerTotal) / sync.leaderEquity
    : fixed === undefined
      ? observation.qty
      : (observation.qty * fixed) / observation.notional;
  const qty = resized && input.lotSize !== undefined && input.lotSize > 0n ? scaled - (scaled % input.lotSize) : scaled;
  if (qty <= 0n) {
    throw new CopyError(
      sync
        ? 'Smart sync sizes this copy below the smallest quantity'
        : 'The fixed amount buys less than the smallest quantity at this price',
      'trade.copy_cap_exceeded',
    );
  }
  const notional = resized ? (qty * observation.notional) / observation.qty : observation.notional;

  if (notional > follow.envelope.maxNotionalPerOrder) {
    throw new CopyError(
      `Mirror notional ${formatAmount(notional)} exceeds per-order cap ${formatAmount(follow.envelope.maxNotionalPerOrder)}`,
      'trade.copy_cap_exceeded',
    );
  }

  const nextExposure = exposureAfterMirror(input.currentExposure, observation.side, notional);
  if (nextExposure > follow.envelope.maxAggregateExposure) {
    throw new CopyError(
      `Mirror would exceed aggregate exposure cap ${formatAmount(follow.envelope.maxAggregateExposure)}`,
      'trade.copy_cap_exceeded',
    );
  }

  return {
    fillId: observation.fillId,
    followId: follow.followId,
    followerId: follow.followerId,
    leaderId: follow.leaderId,
    marketId: observation.marketId,
    side: observation.side,
    qty,
    notional,
    nextExposure,
    reason: 'within_envelope',
  };
}

export function parseLeaderFillObservation(input: {
  fillId: string;
  leaderId: string;
  marketId: string;
  side: MirrorSide;
  qty: string;
  notional: string;
  observedAt?: Date;
}): LeaderFillObservation {
  if (input.side !== 'buy' && input.side !== 'sell') {
    throw new CopyError('Mirror side must be buy|sell', 'trade.copy_envelope_invalid');
  }
  const trimmed = input.fillId.trim();
  if (!trimmed) {
    throw new CopyError('Leader fill id required — without it a redelivered fill would mirror twice', 'trade.copy_envelope_invalid');
  }
  if (trimmed.length > 128) {
    throw new CopyError('Leader fill id exceeds 128 chars', 'trade.copy_envelope_invalid');
  }
  const fillId = canonicalizeCopyFillId(trimmed);
  const marketId = input.marketId.trim();
  if (!marketId) {
    throw new CopyError('Market id required', 'trade.copy_envelope_invalid');
  }
  let qty: Amount;
  let notional: Amount;
  try {
    qty = parseAmount(input.qty);
    notional = parseAmount(input.notional);
  } catch {
    throw new CopyError('Leader fill amounts must be valid decimals', 'trade.copy_envelope_invalid');
  }
  return {
    fillId,
    leaderId: input.leaderId.trim(),
    marketId,
    side: input.side,
    qty,
    notional,
    observedAt: input.observedAt ?? new Date(),
  };
}

export function presentMirrorPlan(plan: MirrorPlan): PresentMirrorPlan {
  return {
    fillId: plan.fillId,
    followId: plan.followId,
    followerId: plan.followerId,
    leaderId: plan.leaderId,
    marketId: plan.marketId,
    side: plan.side,
    qty: formatAmount(plan.qty),
    notional: formatAmount(plan.notional),
    nextExposure: formatAmount(plan.nextExposure),
    reason: plan.reason,
  };
}

export function refuseCopyLeaderRanking(): never {
  logRefusalSpec('trade.copy_ranking_forbidden');
  throw new CopyError('Copy trading does not rank leaders by returns. Search verified history instead.', 'trade.copy_ranking_forbidden');
}

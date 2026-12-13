import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { CopyError } from './errors.js';
import {
  parseOptionalConcurrent,
  parseOptionalDrawdown,
  parseOptionalSlippageBps,
  parsePositiveLimit,
  presentLimit,
} from './follow-limits-extra.js';
import type { CopyEnvelope } from './follows.js';

export type CopyLeaderLimitSettings = {
  readonly maxAllocation?: string | null;
  readonly permittedInstruments?: readonly string[] | null;
  readonly maxLoss?: string | null;
  readonly maxSlippageBps?: number | null;
  readonly maxConcurrent?: number | null;
  readonly maxDrawdown?: string | null;
};

export type CopyFollowerLimitInput = {
  readonly maxAllocation?: string | null;
  readonly permittedInstruments?: readonly string[] | null;
  readonly maxLoss?: string | null;
  readonly maxSlippageBps?: number | null;
  readonly maxConcurrent?: number | null;
  readonly maxDrawdown?: string | null;
};

export type BoundCopyFollowerLimits = {
  readonly maxAllocation: Amount;
  readonly permittedInstruments: readonly string[];
  readonly maxLoss: Amount | null;
  readonly maxSlippageBps: number | null;
  readonly maxConcurrent: number | null;
  readonly maxDrawdown: Amount | null;
};

function requireFollowerAllocation(raw: string | null | undefined): Amount {
  const presentRaw = presentLimit(raw);
  if (!presentRaw) {
    throw new CopyError('Follower allocation limit is required — refuse rather than inherit a leader cap', 'trade.copy_limit_missing');
  }
  return parsePositiveLimit(presentRaw, 'allocation', 'follower');
}

function requireFollowerInstruments(raw: readonly string[] | null | undefined): readonly string[] {
  const markets = (raw ?? []).map((m) => m.trim()).filter(Boolean);
  if (markets.length === 0) {
    throw new CopyError('Follower instrument universe is required — refuse rather than inherit a leader list', 'trade.copy_limit_missing');
  }
  return markets;
}

function parseOptionalLeaderCap(raw: string | null | undefined, axis: 'allocation' | 'loss'): Amount | undefined {
  const presentRaw = presentLimit(raw);
  if (!presentRaw) return undefined;
  return parsePositiveLimit(presentRaw, axis, 'leader');
}

function parseOptionalLeaderInstruments(raw: readonly string[] | null | undefined): readonly string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  return raw.map((m) => m.trim()).filter(Boolean);
}

function tighterLimit<T extends number | bigint>(leader: T | undefined, follower: T | undefined, axis: string): T | null {
  if (follower === undefined && leader === undefined) return null;
  if (follower === undefined) {
    throw new CopyError(`Follower ${axis} limit is required — refuse rather than inherit a leader cap`, 'trade.copy_limit_missing');
  }
  return leader !== undefined && leader < follower ? leader : follower;
}

export function bindCopyFollowerLimits(input: {
  follower: CopyFollowerLimitInput;
  leader?: CopyLeaderLimitSettings | null;
}): BoundCopyFollowerLimits {
  const maxAllocation = requireFollowerAllocation(input.follower.maxAllocation);
  const permittedInstruments = requireFollowerInstruments(input.follower.permittedInstruments);

  const leader = input.leader ?? null;
  const leaderAllocation = leader ? parseOptionalLeaderCap(leader.maxAllocation, 'allocation') : undefined;
  const leaderInstruments = leader ? parseOptionalLeaderInstruments(leader.permittedInstruments) : undefined;
  const leaderLoss = leader ? parseOptionalLeaderCap(leader.maxLoss, 'loss') : undefined;

  const followerLossRaw = presentLimit(input.follower.maxLoss);
  const lossAxisRequired = followerLossRaw !== undefined || leaderLoss !== undefined;
  let maxLoss: Amount | null = null;
  if (lossAxisRequired) {
    if (!followerLossRaw) {
      throw new CopyError('Follower loss limit is required — refuse rather than inherit a leader cap', 'trade.copy_limit_missing');
    }
    maxLoss = parsePositiveLimit(followerLossRaw, 'loss', 'follower');
  }

  const allocation = leaderAllocation !== undefined && leaderAllocation < maxAllocation ? leaderAllocation : maxAllocation;

  let instruments = permittedInstruments;
  if (leaderInstruments !== undefined) {
    const allowed = new Set(leaderInstruments);
    instruments = permittedInstruments.filter((m) => allowed.has(m));
    if (instruments.length === 0) {
      throw new CopyError(
        'Leader instrument universe cannot replace follower instruments — intersection is empty',
        'trade.copy_market_not_permitted',
      );
    }
  }

  if (maxLoss !== null && leaderLoss !== undefined && leaderLoss < maxLoss) {
    maxLoss = leaderLoss;
  }

  const maxSlippageBps = tighterLimit(
    leader ? parseOptionalSlippageBps(leader.maxSlippageBps, 'leader') : undefined,
    parseOptionalSlippageBps(input.follower.maxSlippageBps, 'follower'),
    'slippage',
  );
  const maxConcurrent = tighterLimit(
    leader ? parseOptionalConcurrent(leader.maxConcurrent, 'leader') : undefined,
    parseOptionalConcurrent(input.follower.maxConcurrent, 'follower'),
    'concurrency',
  );
  const maxDrawdown = tighterLimit(
    leader ? parseOptionalDrawdown(leader.maxDrawdown, 'leader') : undefined,
    parseOptionalDrawdown(input.follower.maxDrawdown, 'follower'),
    'drawdown',
  );

  return {
    maxAllocation: allocation,
    permittedInstruments: instruments,
    maxLoss,
    maxSlippageBps,
    maxConcurrent,
    maxDrawdown,
  };
}

export function followerLimitsFromEnvelope(envelope: CopyEnvelope): CopyFollowerLimitInput {
  return {
    maxAllocation: formatAmount(envelope.maxAggregateExposure),
    permittedInstruments: envelope.permittedMarkets,
    maxLoss: envelope.maxLoss !== undefined ? formatAmount(envelope.maxLoss) : undefined,
    maxSlippageBps: envelope.maxSlippageBps,
    maxConcurrent: envelope.maxConcurrent,
    maxDrawdown: envelope.maxDrawdown !== undefined ? formatAmount(envelope.maxDrawdown) : undefined,
  };
}

export function envelopeWithBoundLimits(envelope: CopyEnvelope, bound: BoundCopyFollowerLimits): CopyEnvelope {
  const maxNotionalPerOrder = envelope.maxNotionalPerOrder > bound.maxAllocation ? bound.maxAllocation : envelope.maxNotionalPerOrder;
  return {
    ...envelope,
    permittedMarkets: bound.permittedInstruments,
    maxAggregateExposure: bound.maxAllocation,
    maxNotionalPerOrder,
    ...(bound.maxLoss !== null ? { maxLoss: bound.maxLoss } : {}),
    ...(bound.maxSlippageBps !== null ? { maxSlippageBps: bound.maxSlippageBps } : {}),
    ...(bound.maxConcurrent !== null ? { maxConcurrent: bound.maxConcurrent } : {}),
    ...(bound.maxDrawdown !== null ? { maxDrawdown: bound.maxDrawdown } : {}),
  };
}

export function bindEnvelopeLimits(envelope: CopyEnvelope, leader?: CopyLeaderLimitSettings | null): CopyEnvelope {
  return envelopeWithBoundLimits(envelope, bindCopyFollowerLimits({ follower: followerLimitsFromEnvelope(envelope), leader }));
}

import { parseAmount, type Amount } from '@intafaced/ledger-client';
import type { EngineDepth } from '../spot/matching-client.js';
import type { DepthNotionalSource, QuotedMarkSource } from './liquidation-tick.js';
import { markSourceFromBook } from './mark-source.js';
import type { MarkPolicy } from './mark-policy.js';

export const DEFAULT_MIN_BEST_LEVEL_NOTIONAL = '100';

const DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL = 100;

const BPS = 10_000n;

export interface DepthQuotePolicy {
  readonly minBestLevelNotional: string;
  readonly minBestLevelBpsOfNotional?: number;
}

export const DEFAULT_DEPTH_QUOTE_POLICY: DepthQuotePolicy = {
  minBestLevelNotional: DEFAULT_MIN_BEST_LEVEL_NOTIONAL,
  minBestLevelBpsOfNotional: DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL,
};

export interface DepthQuoteRequirement {
  readonly minNotional: Amount;
  readonly authorisedSize: Amount | null;
  readonly bpsOfNotional: number;
}

export type DepthSnapshot = EngineDepth & { readonly observedAt?: Date | null };

export type DepthReader = (marketId: string) => Promise<DepthSnapshot | null>;

const SCALE = 10n ** 18n;

function minBestLevelNotional(policy: DepthQuotePolicy = DEFAULT_DEPTH_QUOTE_POLICY): Amount {
  try {
    return parseAmount(policy.minBestLevelNotional);
  } catch {
    return parseAmount(DEFAULT_MIN_BEST_LEVEL_NOTIONAL);
  }
}

function minBestLevelBpsOfNotional(policy: DepthQuotePolicy = DEFAULT_DEPTH_QUOTE_POLICY): number {
  const raw = policy.minBestLevelBpsOfNotional;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) return DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL;
  return raw;
}

/**
 * Resolve a policy and a position size into the requirement a best level faces.
 *
 * `authorisedSize` is the position, in base units, whose payout the resulting
 * mark would authorise — `null` for a read that authorises nothing. It is a
 * REQUIRED argument with no default on purpose: the header's rule is that the
 * unsafe reading must not be the one you get by leaving an argument off, and
 * here the unsafe reading is "no position in scope, absolute floor only". A
 * caller may still choose it; a caller may not fall into it.
 */
export function depthRequirement(
  authorisedSize: Amount | null,
  policy: DepthQuotePolicy = DEFAULT_DEPTH_QUOTE_POLICY,
): DepthQuoteRequirement {
  return {
    minNotional: minBestLevelNotional(policy),
    authorisedSize: authorisedSize != null && authorisedSize > 0n ? authorisedSize : null,
    bpsOfNotional: minBestLevelBpsOfNotional(policy),
  };
}

export function requiredBestLevelSize(requirement: DepthQuoteRequirement): Amount | null {
  const { authorisedSize, bpsOfNotional } = requirement;
  if (authorisedSize == null || authorisedSize <= 0n || bpsOfNotional <= 0) return null;
  const bps = BigInt(bpsOfNotional);
  const product = authorisedSize * bps;
  return product % BPS === 0n ? product / BPS : product / BPS + 1n;
}

export function bestLevelIsQuotable(price: Amount, quantity: Amount, requirement: DepthQuoteRequirement): boolean {
  if (typeof requirement !== 'object' || requirement === null || typeof (requirement as DepthQuoteRequirement).minNotional !== 'bigint') {
    throw new TypeError(
      'bestLevelIsQuotable: third argument must be a DepthQuoteRequirement — build one with depthRequirement(size, policy)',
    );
  }
  if (price <= 0n || quantity <= 0n) return false;
  if ((price * quantity) / SCALE < requirement.minNotional) return false;
  const needed = requiredBestLevelSize(requirement);
  if (needed != null && quantity < needed) return false;
  return true;
}

function parseLevel(level: readonly [string, string] | undefined): readonly [Amount, Amount] | null {
  if (!level) return null;
  const [price, quantity] = level;
  if (price == null || price.length === 0 || quantity == null || quantity.length === 0) return null;
  try {
    return [parseAmount(price), parseAmount(quantity)] as const;
  } catch {
    return null;
  }
}

export function bestFromDepth(
  depth: EngineDepth | null | undefined,
  requirement: DepthQuoteRequirement,
): {
  bestBid: string | null;
  bestAsk: string | null;
} {
  if (!depth) return { bestBid: null, bestAsk: null };

  const side = (level: readonly [string, string] | undefined): string | null => {
    const parsed = parseLevel(level);
    if (parsed == null || !bestLevelIsQuotable(parsed[0], parsed[1], requirement)) return null;
    return level![0]!;
  };

  return { bestBid: side(depth.bids[0]), bestAsk: side(depth.asks[0]) };
}

function sideDepthNotional(
  depth: EngineDepth | null | undefined,
  side: 'long' | 'short',
  policy: DepthQuotePolicy = DEFAULT_DEPTH_QUOTE_POLICY,
): Amount | null {
  if (!depth) return null;
  const levels = side === 'long' ? depth.bids : depth.asks;
  const measuring = depthRequirement(null, policy);

  let total = 0n;
  for (const level of levels) {
    const parsed = parseLevel(level);
    if (parsed == null) continue;
    const [price, quantity] = parsed;
    if (!bestLevelIsQuotable(price, quantity, measuring)) continue;
    total += (price * quantity) / SCALE;
  }

  return total > 0n ? total : null;
}

export function markSourceFromDepth(readDepth: DepthReader, policy?: MarkPolicy, depthPolicy?: DepthQuotePolicy): QuotedMarkSource {
  return markSourceFromBook({
    provenance: 'depth',
    policy,
    async readBook(marketId, authorisesSize) {
      const depth = await readDepth(marketId);
      if (!depth) return null;
      const observedAt = depth.observedAt;
      if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) return null;
      const { bestBid, bestAsk } = bestFromDepth(depth, depthRequirement(authorisesSize, depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY));
      return { bestBid, bestAsk, last: null, observedAt };
    },
  });
}

export function depthNotionalSourceFromDepth(readDepth: DepthReader, depthPolicy?: DepthQuotePolicy): DepthNotionalSource {
  return {
    async depthNotional({ marketId, side }) {
      const depth = await readDepth(marketId);
      return sideDepthNotional(depth, side, depthPolicy ?? DEFAULT_DEPTH_QUOTE_POLICY);
    },
  };
}

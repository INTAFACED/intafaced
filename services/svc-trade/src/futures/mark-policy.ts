import { formatAmount, type Amount } from '@intafaced/ledger-client';

export type MarkQuality =
  | 'mid'
  | 'last'
  | 'index';

export type FuturesMarkProvenance = 'depth' | 'venue';

export interface FuturesQuotedMark {
  readonly marketId: string;
  readonly symbol?: string;
  readonly price: Amount;
  readonly asOf: Date;
  readonly quality: MarkQuality;
  readonly provenance?: FuturesMarkProvenance;
}

export interface MarkPolicy {
  readonly maxAgeSeconds: number;
  /**
   * Additional staleness slack for a MARGIN CALL versus a liquidation.
   * Asymmetric on purpose — see the file header.
   */
  readonly liquidationMaxAgeSeconds: number;
  readonly maxDeviationBps: number;
  readonly liquidationQualities: readonly MarkQuality[];
}

const COMPILED_FUTURES_MARK_FIGURES = {
  maxAgeSeconds: 300,
  liquidationMaxAgeSeconds: 60,
  maxDeviationBps: 2_000,
} as const;

export const DEFAULT_FUTURES_MARK_POLICY: MarkPolicy = {
  maxAgeSeconds: COMPILED_FUTURES_MARK_FIGURES.maxAgeSeconds,
  liquidationMaxAgeSeconds: COMPILED_FUTURES_MARK_FIGURES.liquidationMaxAgeSeconds,
  maxDeviationBps: COMPILED_FUTURES_MARK_FIGURES.maxDeviationBps,
  liquidationQualities: ['index', 'mid'],
};

export interface PublishedLiquidationLimits {
  readonly maxAgeSeconds: number;
  readonly liquidationMaxAgeSeconds: number;
  readonly maxDeviationBps: number;
  readonly liquidationQualities?: readonly MarkQuality[];
}

const LIQUIDATION_LIMIT_UNPUBLISHED =
  'liquidation mark-age or deviation limit is unpublished — compiled maxAgeSeconds 300, liquidationMaxAgeSeconds 60 and maxDeviationBps 2000 are not an owner publication';

export function judgeLiquidationMark(
  mark: FuturesQuotedMark,
  previous: Amount | null,
  now: Date,
  published: PublishedLiquidationLimits | null,
): MarkCheck {
  if (published == null) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason: `${mark.marketId}: ${LIQUIDATION_LIMIT_UNPUBLISHED}`,
    };
  }
  return acceptableForLiquidation(mark, previous, now, {
    maxAgeSeconds: published.maxAgeSeconds,
    liquidationMaxAgeSeconds: published.liquidationMaxAgeSeconds,
    maxDeviationBps: published.maxDeviationBps,
    liquidationQualities: published.liquidationQualities ?? ['index', 'mid'],
  });
}

const MARK_UNUSABLE = 'trade.mark_unusable';
const MARK_MISSING = 'trade.mark_missing';
const MARK_INVALID = 'trade.mark_invalid';

export type MarkErrorCode = typeof MARK_UNUSABLE | typeof MARK_MISSING | typeof MARK_INVALID;

export interface MarkCheck {
  readonly ok: boolean;
  readonly reason?: string;
  readonly code?: MarkErrorCode;
}

const OK: MarkCheck = { ok: true };

export function acceptableForMarking(mark: FuturesQuotedMark, now: Date, policy: MarkPolicy): MarkCheck {
  if (mark.price <= 0n) {
    return { ok: false, code: MARK_INVALID, reason: `${mark.marketId}: non-positive mark ${formatAmount(mark.price)}` };
  }

  const ageSeconds = (now.getTime() - mark.asOf.getTime()) / 1_000;
  if (ageSeconds > policy.maxAgeSeconds) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason: `${mark.marketId}: mark is ${Math.round(ageSeconds)}s old, limit ${policy.maxAgeSeconds}s`,
    };
  }
  if (ageSeconds < -30) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason: `${mark.marketId}: mark is dated ${Math.round(-ageSeconds)}s in the future`,
    };
  }
  return OK;
}

export function acceptableForEntry(mark: FuturesQuotedMark, now: Date, policy: MarkPolicy): MarkCheck {
  const base = acceptableForMarking(mark, now, policy);
  if (!base.ok) return base;

  if (!policy.liquidationQualities.includes(mark.quality)) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason:
        `${mark.marketId}: mark quality "${mark.quality}" is not an entry basis (allowed: ` +
        `${policy.liquidationQualities.join(', ')}) — DIRECTION MVP-1: a position must not open on last-trade`,
    };
  }
  return OK;
}

export function acceptableForLiquidation(mark: FuturesQuotedMark, previous: Amount | null, now: Date, policy: MarkPolicy): MarkCheck {
  const base = acceptableForMarking(mark, now, policy);
  if (!base.ok) return base;

  if (!policy.liquidationQualities.includes(mark.quality)) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason:
        `${mark.marketId}: mark quality "${mark.quality}" is not a liquidation basis (allowed: ` +
        `${policy.liquidationQualities.join(', ')}) — a single print must not close someone's position`,
    };
  }

  const ageSeconds = (now.getTime() - mark.asOf.getTime()) / 1_000;
  if (ageSeconds > policy.liquidationMaxAgeSeconds) {
    return {
      ok: false,
      code: MARK_UNUSABLE,
      reason: `${mark.marketId}: mark is ${Math.round(ageSeconds)}s old, liquidation limit ${policy.liquidationMaxAgeSeconds}s`,
    };
  }

  if (previous !== null && previous > 0n) {
    const delta = mark.price > previous ? mark.price - previous : previous - mark.price;
    const deviationBps = Number((delta * 10_000n + previous - 1n) / previous);
    if (deviationBps > policy.maxDeviationBps) {
      return {
        ok: false,
        code: MARK_UNUSABLE,
        reason:
          `${mark.marketId}: mark moved ${deviationBps}bps from ${formatAmount(previous)} to ${formatAmount(mark.price)}, ` +
          `breaker at ${policy.maxDeviationBps}bps — not liquidating through it`,
      };
    }
  }

  return OK;
}

export function markMissing(marketId: string): MarkCheck {
  return {
    ok: false,
    code: MARK_MISSING,
    reason: `${marketId}: no mark available — refusing to value the position rather than valuing it at nothing`,
  };
}

import { formatAmount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { planFundingSettlement, type FundingLeg, type FundingOpenPosition, type FundingPlanInput } from './funding-settlement.js';

export const FUNDING_SURFACES = ['predict', 'accrue', 'settle', 'correct', 'report'] as const;
export type FundingSurface = (typeof FUNDING_SURFACES)[number];

export const FUNDING_RATE_UNSET = 'trade.funding_rate_unset' as const;
export const FUNDING_RECON_DIVERGED = 'trade.funding_recon_diverged' as const;

type FundingReconRefuseCode = typeof FUNDING_RATE_UNSET | typeof FUNDING_RECON_DIVERGED;

class FundingReconError extends Error {
  readonly code: FundingReconRefuseCode;
  readonly status = 400;
  constructor(code: FundingReconRefuseCode, message: string) {
    super(message);
    this.name = 'FundingReconError';
    this.code = code;
  }
}

export type FundingReconCheck =
  | {
      readonly ok: true;
      readonly rate: string;
      readonly legs: readonly FundingLeg[];
      readonly fingerprint: string;
    }
  | { readonly ok: false; readonly code: FundingReconRefuseCode; readonly reason: string };

export function requireOwnerFundingRate(rate: unknown): string {
  if (rate == null || typeof rate !== 'string' || rate.trim() === '') {
    throw new FundingReconError(
      FUNDING_RATE_UNSET,
      'funding rate is unset — refuse rather than invent a rate for predict/accrue/settle/correct/report',
    );
  }
  return rate.trim();
}

function fingerprintLegs(legs: readonly FundingLeg[]): string {
  return legs.map((l) => `${l.key}:${l.payerPositionId}:${l.payeePositionId}:${formatAmount(l.amount)}`).join('|');
}

export interface FundingReconInput {
  readonly periodId: string;
  readonly marketId: string;
  readonly rate: unknown;
  readonly maxAbsRate: string | null;
  readonly positions: readonly FundingOpenPosition[];
  readonly surfaceRates?: Partial<Record<FundingSurface, unknown>>;
}

function planFromOwnerRate(input: FundingReconInput, rate: string): FundingReconCheck {
  const planInput: FundingPlanInput = {
    periodId: input.periodId,
    marketId: input.marketId,
    rate,
    maxAbsRate: input.maxAbsRate,
    positions: input.positions,
  };
  const legs = planFundingSettlement(planInput);
  return { ok: true, rate, legs, fingerprint: fingerprintLegs(legs) };
}

export function fundingRecipeForSurface(surface: FundingSurface, input: FundingReconInput): FundingReconCheck {
  void surface;
  try {
    const rate = requireOwnerFundingRate(input.rate);
    return planFromOwnerRate(input, rate);
  } catch (err) {
    if (err instanceof FundingReconError) {
      return { ok: false, code: err.code, reason: err.message };
    }
    throw err;
  }
}

export function reconFundingSurfaces(input: FundingReconInput): FundingReconCheck {
  let ownerRate: string;
  try {
    ownerRate = requireOwnerFundingRate(input.rate);
  } catch (err) {
    if (err instanceof FundingReconError) {
      return { ok: false, code: err.code, reason: err.message };
    }
    throw err;
  }

  for (const surface of FUNDING_SURFACES) {
    const extra = input.surfaceRates?.[surface];
    if (extra === undefined) continue;
    let named: string;
    try {
      named = requireOwnerFundingRate(extra);
    } catch (err) {
      if (err instanceof FundingReconError) {
        return {
          ok: false,
          code: FUNDING_RECON_DIVERGED,
          reason: `${surface} funding rate is unset while owner rate is published — refuse a silent default`,
        };
      }
      throw err;
    }
    if (named !== ownerRate) {
      return {
        ok: false,
        code: FUNDING_RECON_DIVERGED,
        reason: `${surface} funding rate ${JSON.stringify(named)} diverges from owner rate ${JSON.stringify(ownerRate)} — refuse rather than let UI/API/ledger disagree`,
      };
    }
  }

  const recipes: FundingReconCheck[] = FUNDING_SURFACES.map((surface) => fundingRecipeForSurface(surface, input));
  const first = recipes[0]!;
  if (!first.ok) return first;
  for (let i = 1; i < recipes.length; i++) {
    const next = recipes[i]!;
    if (!next.ok) return next;
    if (next.fingerprint !== first.fingerprint) {
      return {
        ok: false,
        code: FUNDING_RECON_DIVERGED,
        reason: `${FUNDING_SURFACES[i]} recipe diverges from predict — refuse rather than let UI/API/ledger disagree`,
      };
    }
  }
  return first;
}

export function settleCallsFromRecon(check: Extract<FundingReconCheck, { ok: true }>): readonly PostRecipeCall[] {
  return check.legs.map((l) => l.call);
}

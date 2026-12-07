/**
 * AFFILIATE COMMISSION ACCRUAL — Slice B (TRK-ops.affiliates).
 *
 * Fee event → commission rows as decimal strings. NO payout, NO ledger post.
 * Slice C (Class M) owns payout automation via ledger recipes.
 *
 * Law:
 *   · zero volume / zero fee → zero commission (not invent)
 *   · rates are decimal strings in [0,1]; product may set; never float math
 *   · multi-tier splits along referral ancestors (Slice A tree)
 *   · money fields are always decimal strings
 */

import { formatAmount, mul, MoneyError, parseAmount } from '@intafaced/ledger-client';
import { ancestors, DEFAULT_MAX_REFERRAL_DEPTH } from './referral-tree.js';
import { defaultTierCatalogBoardCard } from './commission-tier-honesty.js';

export type CommissionErrorCode = 'commission.invalid' | 'commission.rate' | 'commission.fee';

export class CommissionError extends Error {
  constructor(
    message: string,
    readonly code: CommissionErrorCode,
  ) {
    super(message);
    this.name = 'CommissionError';
  }
}

/**
 * Which module's houseFees pool the fee landed in (ledger `module` slug).
 *
 * Required on every durable accrual so Slice C payout sweeps the pool that
 * actually holds the fee — not a hardcoded identity default. See payout-engine
 * AFFILIATE_PAYOUT_SOURCE_MODULE residual note (tracker ops.affiliates).
 */
export const AFFILIATE_FEE_SOURCE_MODULE_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/** Fallback only for rows written before source_module existed. Prefer explicit. */
export const DEFAULT_AFFILIATE_FEE_SOURCE_MODULE = 'identity';

/** One fee event that may generate commission (already settled elsewhere). */
export type FeeEvent = {
  readonly feeEventId: string;
  readonly userId: string;
  /** Fee notional as decimal string (quote). */
  readonly feeAmount: string;
  readonly asset: string;
  readonly at: Date;
  /**
   * Module fee pool that received this fee (e.g. "trade", "pay").
   * Omitted → DEFAULT_AFFILIATE_FEE_SOURCE_MODULE (legacy operator path only).
   */
  readonly sourceModule?: string;
};

export type TierRate = {
  /** 0-based hop from the fee payer (0 = direct referrer). */
  readonly hop: number;
  /** Fraction of fee, decimal string in [0,1], e.g. "0.10". */
  readonly rate: string;
};

export type CommissionRow = {
  readonly feeEventId: string;
  readonly beneficiaryId: string;
  readonly payerId: string;
  readonly hop: number;
  readonly rate: string;
  readonly feeAmount: string;
  readonly commissionAmount: string;
  readonly asset: string;
  readonly accruedAt: Date;
  /** Module fee pool to sweep at payout (ledger houseFees module). */
  readonly sourceModule: string;
};

/** Validate + normalise a producer module slug. Never invent a fee pool. */
function assertAffiliateSourceModule(raw: string | null | undefined): string {
  const t = (raw ?? '').trim();
  if (!t) {
    throw new CommissionError('sourceModule is required — name the module fee pool that holds this fee', 'commission.invalid');
  }
  if (!AFFILIATE_FEE_SOURCE_MODULE_RE.test(t)) {
    throw new CommissionError(
      `sourceModule "${t}" must match ${AFFILIATE_FEE_SOURCE_MODULE_RE} (ledger module slug)`,
      'commission.invalid',
    );
  }
  return t;
}

const AMOUNT_RE = /^(0|[1-9]\d*)(\.\d{1,18})?$/;
const RATE_RE = /^(0(\.\d{1,18})?|1(\.0{1,18})?)$/;

function assertAmount(s: string, code: CommissionErrorCode): string {
  const t = s.trim();
  if (!AMOUNT_RE.test(t)) throw new CommissionError(`Invalid amount "${s}"`, code);
  return t;
}

function assertRate(s: string): string {
  const t = s.trim();
  if (!RATE_RE.test(t)) throw new CommissionError(`Invalid rate "${s}"`, 'commission.rate');
  return t;
}

/** Multiply two non-negative decimal strings → decimal string (floor at 18dp, via the shared money module). */
export function decimalMul(a: string, b: string): string {
  const aa = assertAmount(a, 'commission.fee');
  const bb = assertAmount(b, 'commission.rate');
  try {
    return formatAmount(mul(parseAmount(aa), parseAmount(bb), 'floor'));
  } catch (error) {
    // An amount wider than the ledger column is refused with the same typed error as a malformed one.
    if (error instanceof MoneyError) throw new CommissionError(`Amount out of range: ${error.message}`, 'commission.fee');
    throw error;
  }
}

/**
 * Accrue commission rows for one fee event against a referral parent map.
 * Zero fee → empty rows (explicit).
 */
export function accrueCommission(input: {
  fee: FeeEvent;
  parent: ReadonlyMap<string, string>;
  tiers: readonly TierRate[];
  maxDepth?: number;
}): CommissionRow[] {
  const feeAmount = assertAmount(input.fee.feeAmount, 'commission.fee');
  if (feeAmount === '0' || /^0+(\.0+)?$/.test(feeAmount)) {
    return [];
  }
  if (!input.tiers.length) {
    throw new CommissionError('At least one tier rate is required', 'commission.rate');
  }
  // Reachability: commission-tier-honesty boards the live tier list (not a stamp copy).
  // minHop > maxHop is impossible for non-empty real tiers; catch corruption early.
  const board = defaultTierCatalogBoardCard(input.tiers.map((t) => ({ hop: t.hop, rate: t.rate })));
  if (board.tiers > 0 && board.minHop > board.maxHop) {
    throw new CommissionError('tier hop catalog inverted', 'commission.invalid');
  }
  const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;
  const chain = ancestors(input.parent, input.fee.userId, maxDepth);
  // Pool provenance: prefer the fee event's producer module; never invent rates,
  // and never leave the column blank (payout would sweep the wrong pot).
  const sourceModule = assertAffiliateSourceModule(input.fee.sourceModule ?? DEFAULT_AFFILIATE_FEE_SOURCE_MODULE);
  const rows: CommissionRow[] = [];
  for (const tier of input.tiers) {
    if (!Number.isInteger(tier.hop) || tier.hop < 0) {
      throw new CommissionError('hop must be a non-negative integer', 'commission.invalid');
    }
    const rate = assertRate(tier.rate);
    if (rate === '0' || /^0+(\.0+)?$/.test(rate)) continue;
    const beneficiaryId = chain[tier.hop];
    if (!beneficiaryId) continue; // no ancestor at this hop
    const commissionAmount = decimalMul(feeAmount, rate);
    if (commissionAmount === '0' || /^0+(\.0+)?$/.test(commissionAmount)) continue;
    rows.push({
      feeEventId: input.fee.feeEventId,
      beneficiaryId,
      payerId: input.fee.userId,
      hop: tier.hop,
      rate,
      feeAmount,
      commissionAmount,
      asset: input.fee.asset,
      accruedAt: input.fee.at,
      sourceModule,
    });
  }
  return rows;
}

/**
 * REMOVED: DEFAULT_ACCRUAL_TIERS (10% / 5% / 2%).
 *
 * That constant invented DIRECTION §8 fee-share rates and was the production
 * fallback on affiliates.accrue / accrueDryRun and freeze helpers — durable
 * commission rows were written under unpublished product law.
 *
 * Rates resolve only via resolveAccrualTiers (request tiers or owner-published
 * IDENTITY_AFFILIATE_ACCRUAL_TIERS_JSON). See commission-rate-law.ts.
 *
 * Tests that need numbers pass an explicit fixture in the call site.
 */

/**
 * L3 — dry-run summary of accrued rows (no payout). Totals are decimal strings.
 * Empty rows → total "0" (honest zero after zero fee, not invent).
 */
export type CommissionSummary = {
  readonly rowCount: number;
  readonly byBeneficiary: Readonly<Record<string, string>>;
  readonly totalCommission: string;
  readonly asset: string | null;
};

/** Add two non-negative decimal strings (truncate to 18dp). */
export function decimalAdd(a: string, b: string, dp = 18): string {
  const aa = assertAmount(a, 'commission.fee');
  const bb = assertAmount(b, 'commission.fee');
  const [aw, af = ''] = aa.split('.') as [string, string?];
  const [bw, bf = ''] = bb.split('.') as [string, string?];
  const as = BigInt(aw + af.padEnd(dp, '0').slice(0, dp));
  const bs = BigInt(bw + bf.padEnd(dp, '0').slice(0, dp));
  const sum = as + bs;
  const str = sum.toString().padStart(dp + 1, '0');
  const w = str.slice(0, str.length - dp) || '0';
  const f = str.slice(str.length - dp).replace(/0+$/, '');
  return f.length ? `${w}.${f}` : w;
}

/** L3 — commission summary board card (dry-run only). */
function commissionSummaryBoardCard(summary: CommissionSummary): {
  readonly rowCount: number;
  readonly total: string;
  readonly asset: string;
  readonly beneficiaryCount: number;
} {
  return {
    rowCount: summary.rowCount,
    total: summary.totalCommission,
    asset: summary.asset ?? '-',
    beneficiaryCount: Object.keys(summary.byBeneficiary).length,
  };
}

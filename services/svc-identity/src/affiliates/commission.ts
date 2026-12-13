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

export const AFFILIATE_FEE_SOURCE_MODULE_RE = /^[a-z][a-z0-9_-]{0,31}$/;

export const DEFAULT_AFFILIATE_FEE_SOURCE_MODULE = 'identity';

export type FeeEvent = {
  readonly feeEventId: string;
  readonly userId: string;
  readonly feeAmount: string;
  readonly asset: string;
  readonly at: Date;
  readonly sourceModule?: string;
};

export type TierRate = {
  readonly hop: number;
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
  readonly sourceModule: string;
};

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

export function decimalMul(a: string, b: string): string {
  const aa = assertAmount(a, 'commission.fee');
  const bb = assertAmount(b, 'commission.rate');
  try {
    return formatAmount(mul(parseAmount(aa), parseAmount(bb), 'floor'));
  } catch (error) {
    if (error instanceof MoneyError) throw new CommissionError(`Amount out of range: ${error.message}`, 'commission.fee');
    throw error;
  }
}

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
  const board = defaultTierCatalogBoardCard(input.tiers.map((t) => ({ hop: t.hop, rate: t.rate })));
  if (board.tiers > 0 && board.minHop > board.maxHop) {
    throw new CommissionError('tier hop catalog inverted', 'commission.invalid');
  }
  const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;
  const chain = ancestors(input.parent, input.fee.userId, maxDepth);
  const sourceModule = assertAffiliateSourceModule(input.fee.sourceModule ?? DEFAULT_AFFILIATE_FEE_SOURCE_MODULE);
  const rows: CommissionRow[] = [];
  for (const tier of input.tiers) {
    if (!Number.isInteger(tier.hop) || tier.hop < 0) {
      throw new CommissionError('hop must be a non-negative integer', 'commission.invalid');
    }
    const rate = assertRate(tier.rate);
    if (rate === '0' || /^0+(\.0+)?$/.test(rate)) continue;
    const beneficiaryId = chain[tier.hop];
    if (!beneficiaryId) continue;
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

export type CommissionSummary = {
  readonly rowCount: number;
  readonly byBeneficiary: Readonly<Record<string, string>>;
  readonly totalCommission: string;
  readonly asset: string | null;
};

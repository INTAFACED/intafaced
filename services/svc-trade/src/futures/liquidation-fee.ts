import { parseAmount, SCALE, type Amount } from '@intafaced/ledger-client';

export const LIQUIDATION_FEE_UNSET = 'fee_unset' as const;
const LIQUIDATION_FEE_FRACTION_INVALID = 'trade.liquidation_fee_fraction_invalid' as const;
export const LIQUIDATION_FEE_LEDGER_JOB_PENDING = 'ledger_job_pending' as const;

export const LIQUIDATION_FEE_EXPLANATION =
  'Liquidation fee: when a position is liquidated, a fee set by the platform owner is taken from the collateral left after the loss and paid into the insurance fund. It is never more than the collateral left.';

export type FeeFractionResult =
  | { readonly ok: true; readonly fraction: Amount | null }
  | { readonly ok: false; readonly code: typeof LIQUIDATION_FEE_FRACTION_INVALID; readonly message: string };

function parseLiquidationFeeFraction(raw: string | undefined | null): FeeFractionResult {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return { ok: true, fraction: null };
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { ok: false, code: LIQUIDATION_FEE_FRACTION_INVALID, message: 'liquidation fee fraction must be a decimal in [0, 1]' };
  }
  let fraction: Amount;
  try {
    fraction = parseAmount(trimmed);
  } catch {
    return { ok: false, code: LIQUIDATION_FEE_FRACTION_INVALID, message: 'liquidation fee fraction has too many decimals' };
  }
  if (fraction > SCALE) {
    return { ok: false, code: LIQUIDATION_FEE_FRACTION_INVALID, message: 'liquidation fee fraction is above 1' };
  }
  return { ok: true, fraction };
}

export interface PlanLiquidationFeeInput {
  readonly rungId: string;
  readonly fraction: Amount | null;
  readonly notionalClosed: Amount;
  readonly leftoverCollateral: Amount;
}

export type LiquidationFeePlan =
  | { readonly state: typeof LIQUIDATION_FEE_UNSET; readonly fee: 0n; readonly key: null }
  | {
      readonly state: 'planned';
      readonly fee: Amount;
      readonly capped: boolean;
      readonly key: string;
      readonly chargeState: typeof LIQUIDATION_FEE_LEDGER_JOB_PENDING;
    };

function liquidationFeeKey(rungId: string): string {
  if (rungId.trim() === '') throw new Error('liquidation fee key needs a rung id');
  return `${rungId}:fee`;
}

export function planLiquidationFee(input: PlanLiquidationFeeInput): LiquidationFeePlan {
  if (input.notionalClosed < 0n) throw new Error('notional closed cannot be negative');
  if (input.fraction === null) return { state: LIQUIDATION_FEE_UNSET, fee: 0n, key: null };
  const byFraction = (input.fraction * input.notionalClosed) / SCALE;
  const leftover = input.leftoverCollateral > 0n ? input.leftoverCollateral : 0n;
  const capped = byFraction > leftover;
  return {
    state: 'planned',
    fee: capped ? leftover : byFraction,
    capped,
    key: liquidationFeeKey(input.rungId),
    chargeState: LIQUIDATION_FEE_LEDGER_JOB_PENDING,
  };
}

class LiquidationFeeConfigError extends Error {
  readonly code = LIQUIDATION_FEE_FRACTION_INVALID;
  constructor(message: string) {
    super(`${LIQUIDATION_FEE_FRACTION_INVALID}: ${message}`);
    this.name = 'LiquidationFeeConfigError';
  }
}

const LIQUIDATION_FEE_FRACTION_ENV = 'TRADE_FUTURES_LIQUIDATION_FEE_FRACTION' as const;

export function loadLiquidationFeeFraction(env: Readonly<Record<string, string | undefined>>): Amount | null {
  const parsed = parseLiquidationFeeFraction(env[LIQUIDATION_FEE_FRACTION_ENV]);
  if (!parsed.ok) throw new LiquidationFeeConfigError(`${LIQUIDATION_FEE_FRACTION_ENV} ${parsed.message}`);
  return parsed.fraction;
}

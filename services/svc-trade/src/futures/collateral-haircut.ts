import type { Principal } from '@intafaced/auth';
import { FuturesError, PositionService, type OpenPositionInput } from './position-service.js';
import { UNSUPPORTED_COLLATERAL_CLASS, checkCollateralClassForMargin, type MarginModeRefuseCode } from './margin-mode.js';
import { HAIRCUT_CREDIT_SHORT, HAIRCUT_UNSET, readOwnerHaircutBps, requireOwnerHaircutBps } from './haircut-credit.js';

export {
  HAIRCUT_CREDIT_SHORT,
  HAIRCUT_UNSET,
  collateralCredit,
  decideOpenCredit,
  readOwnerHaircutBps,
  requireOwnerHaircutBps,
} from './haircut-credit.js';
export type { OpenCreditDecision } from './haircut-credit.js';

export const MARGIN_IS_NOT_A_LOAN = 'trade.margin_is_not_a_loan' as const;

export type HaircutRefuseCode = typeof HAIRCUT_UNSET | typeof HAIRCUT_CREDIT_SHORT | typeof MARGIN_IS_NOT_A_LOAN | MarginModeRefuseCode;

export type HaircutCheck =
  { readonly ok: true; readonly haircutBps: number } | { readonly ok: false; readonly code: HaircutRefuseCode; readonly reason: string };

function present(raw: unknown): boolean {
  if (raw === undefined || raw === null) return false;
  if (typeof raw === 'string' && raw.trim() === '') return false;
  return true;
}

export interface PostedMarginCollateralInput {
  readonly collateralClass?: unknown;
  readonly haircutBps?: unknown;
  readonly asLoan?: boolean;
}

export function checkPostedMarginCollateral(input: PostedMarginCollateralInput): HaircutCheck {
  if (input.asLoan === true) {
    return {
      ok: false,
      code: MARGIN_IS_NOT_A_LOAN,
      reason: 'posted margin is not a loan — refuse rather than lend against IM',
    };
  }
  const cls = checkCollateralClassForMargin(input.collateralClass);
  if (!cls.ok) return cls;

  const supplied = present(input.haircutBps) ? input.haircutBps : readOwnerHaircutBps();
  if (!present(supplied)) {
    return {
      ok: false,
      code: HAIRCUT_UNSET,
      reason: 'TRADE_COLLATERAL_HAIRCUT_BPS is unset — refuse rather than invent a haircut',
    };
  }
  try {
    return { ok: true, haircutBps: requireOwnerHaircutBps(supplied) };
  } catch {
    return {
      ok: false,
      code: HAIRCUT_UNSET,
      reason: 'TRADE_COLLATERAL_HAIRCUT_BPS is unset or not an owner integer — refuse rather than invent a haircut',
    };
  }
}

type OpenWithCollateral = OpenPositionInput & {
  readonly collateralClass?: unknown;
  readonly haircutBps?: unknown;
  readonly asLoan?: boolean;
};

function refuseOpen(check: { readonly code: HaircutRefuseCode; readonly reason: string }): never {
  throw new FuturesError(check.reason, check.code, 400);
}

export function withCollateralHaircutOpen(Base: typeof PositionService): typeof PositionService {
  return class CollateralHaircutOpen extends Base {
    override async open(input: OpenPositionInput, principal?: Principal): ReturnType<PositionService['open']> {
      const tagged = input as OpenWithCollateral;
      const check = checkPostedMarginCollateral({
        collateralClass: tagged.collateralClass,
        haircutBps: tagged.haircutBps,
        asLoan: tagged.asLoan,
      });
      if (!check.ok) refuseOpen(check);
      return super.open(input, principal);
    }
  };
}

export { UNSUPPORTED_COLLATERAL_CLASS };

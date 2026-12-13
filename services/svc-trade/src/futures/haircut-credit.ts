import type { Amount } from '@intafaced/ledger-client';
import { mulBps } from '@intafaced/ledger-client/money';
import { parseOwnerIntegerEnv } from '../owner-int-env.js';

export const HAIRCUT_UNSET = 'trade.haircut_unset' as const;
export const HAIRCUT_CREDIT_SHORT = 'trade.haircut_credit_short' as const;
export const COLLATERAL_UNREADABLE = 'trade.collateral_unreadable' as const;

export function readOwnerHaircutBps(env: NodeJS.ProcessEnv = process.env): unknown {
  return env.TRADE_COLLATERAL_HAIRCUT_BPS;
}

export function requireOwnerHaircutBps(raw: unknown): number {
  const n = parseOwnerIntegerEnv(typeof raw === 'number' || typeof raw === 'string' ? raw : String(raw));
  if (n == null || n < 0 || n > 10_000) {
    throw Object.assign(new Error('TRADE_COLLATERAL_HAIRCUT_BPS is unset — refuse rather than invent a haircut'), {
      code: HAIRCUT_UNSET,
    });
  }
  return n;
}

export function collateralCredit(postedCash: Amount, haircutBps: number): Amount {
  if (postedCash <= 0n) return 0n as Amount;
  if (!Number.isInteger(haircutBps) || haircutBps <= 0) return postedCash;
  if (haircutBps >= 10_000) return 0n as Amount;
  const cut = mulBps(postedCash, haircutBps, 'ceil');
  const credit = postedCash - cut;
  return (credit < 0n ? 0n : credit) as Amount;
}

export type OpenCreditDecision =
  | { readonly ok: true; readonly credit: Amount; readonly lockAmount: Amount }
  | { readonly ok: false; readonly code: typeof HAIRCUT_CREDIT_SHORT; readonly reason: string; readonly lockAmount: 0n };

export function decideOpenCredit(input: {
  readonly postedCash: Amount;
  readonly initialMargin: Amount;
  readonly haircutBps: number;
}): OpenCreditDecision {
  const credit = collateralCredit(input.postedCash, input.haircutBps);
  if (credit < input.initialMargin) {
    return {
      ok: false,
      code: HAIRCUT_CREDIT_SHORT,
      reason:
        'posted collateral credit is below the initial margin — the haircut does not shrink the lock, so the open is refused and nothing is locked',
      lockAmount: 0n,
    };
  }
  return { ok: true, credit, lockAmount: input.initialMargin };
}

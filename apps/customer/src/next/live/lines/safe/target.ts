/** What must stay safe, by what somebody set and by their bills, and which places it can lie in. Every preview of an order asks it; the other sums of safe money are in `math.ts`. */
import type { Bill, Dec } from '../../../plug.ts';
import type { Where } from '../../../plug/money.ts';
import { parseBillAmount, toImpactBills } from '../../risk/bills.ts';
import { parseDec } from '../../risk/draft-impact.ts';
import type { SafeTargetResult } from './types.ts';

export const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);

const DEC_FORM = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Strict exact decimal parser rejecting >18 decimals, NaN, scientific notation, and negative values when `nonNeg` is true. */
export function parseExactDec(raw: Dec | null | undefined, nonNeg = false): bigint | null {
  if (raw === null || raw === undefined || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!DEC_FORM.test(s)) return null;
  const dot = s.indexOf('.');
  if (dot !== -1 && s.length - dot - 1 > 18) return null;
  const val = parseDec(s);
  if (val === null) return null;
  if (nonNeg && val < 0n) return null;
  return val;
}

/** Where dollars lie that can go to trading at any moment. Everything else goes back by a page of its own, with a limit or a wait of its own. */
export const isFree = (where: Where): where is 'wallet' | 'spending' => where === 'wallet' || where === 'spending';

// ---------------------------------------------------------------- Pillar 1: unified safe money + bills target

/**
 * Resolve the single unified safe-money figure from the person's explicit target and upcoming bills (`live/risk/bills.ts`).
 *
 * - Reuses `toImpactBills` & `parseBillAmount` from `live/risk/bills.ts` (one calculation, zero drift).
 * - Malformed active bills flag `status: 'unknown'` instead of silently dropping them.
 * - When `explicitTarget` is `null` and active bills exist, the figure is pre-filled from `billsTotal`.
 * - When both exist, `effectiveTarget = max(explicitTarget, billsTotal)` so bills are always covered.
 * - Money with a name of its own (`pots`) is never also the money for a bill: with pots, their own figure is at least the bills and the pots together.
 */
export function resolveSafeTarget(
  explicitTargetRaw: Dec | null,
  bills: readonly Bill[],
  now: number,
  pots: readonly { readonly amount: Dec }[] = [],
): SafeTargetResult {
  let explicitTarget: bigint | null = null;
  if (explicitTargetRaw !== null) {
    const parsed = parseExactDec(explicitTargetRaw, true);
    if (parsed === null) {
      return {
        status: 'unknown',
        explicitTarget: null,
        billsTotal: null,
        effectiveTarget: null,
        suggestedFromBills: null,
        extraCushion: 0n,
        reason: 'Your safe-money figure couldn’t be read.',
      };
    }
    explicitTarget = parsed;
  }

  const impactBills = toImpactBills(bills, now);
  let billsTotal = 0n;
  for (const b of impactBills) {
    if (b.locked) continue;
    const amt = parseBillAmount(b.amount);
    if (amt === null) {
      return {
        status: 'unknown',
        explicitTarget,
        billsTotal: null,
        effectiveTarget: null,
        suggestedFromBills: null,
        extraCushion: 0n,
        reason: 'One of your saved bills can’t be read.',
      };
    }
    billsTotal += amt;
  }
  if (explicitTarget !== null && pots.length) {
    let named = 0n;
    for (const { amount } of pots) {
      const one = parseExactDec(amount, true);
      if (one === null)
        return {
          status: 'unknown',
          explicitTarget,
          billsTotal,
          effectiveTarget: null,
          suggestedFromBills: null,
          extraCushion: 0n,
          reason: 'Your safe-money figure couldn’t be read.',
        };
      named += one;
    }
    explicitTarget = maxBig(explicitTarget, billsTotal + named);
  }

  if (explicitTarget === null && billsTotal === 0n) {
    return {
      status: 'unset',
      explicitTarget: null,
      billsTotal: 0n,
      effectiveTarget: null,
      suggestedFromBills: null,
      extraCushion: 0n,
      reason: null,
    };
  }

  if (explicitTarget === null) {
    return {
      status: 'known',
      explicitTarget: null,
      billsTotal,
      effectiveTarget: billsTotal,
      suggestedFromBills: billsTotal,
      extraCushion: 0n,
      reason: null,
    };
  }

  const effectiveTarget = maxBig(explicitTarget, billsTotal);
  return {
    status: 'known',
    explicitTarget,
    billsTotal,
    effectiveTarget,
    suggestedFromBills: billsTotal > 0n ? billsTotal : null,
    extraCushion: effectiveTarget - billsTotal,
    reason: null,
  };
}

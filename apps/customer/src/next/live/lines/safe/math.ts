/**
 * Exact BigInt arithmetic, honest safe-balance accounting, unified safe-money + bills target resolution,
 * and formal forced-close preservation proofs for SAFE MONEY.
 *
 * Every money figure uses 10^-18 scaled BigInt (`SCALE`). Zero floats, zero `Number()` on money,
 * zero duplicate margin formulas (reuses `mmOf` and `singleMarketLiqPrice` from `live/risk/draft-impact.ts`
 * and `parseBillAmount` / `toImpactBills` from `live/risk/bills.ts`).
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { PAR_ASSETS } from '../../../../features/money/screen/standing.ts';
import type { Bill, Dec, Holding } from '../../../plug.ts';
import type { Gap, Place, Where } from '../../../plug/money.ts';
import { parseBillAmount, toImpactBills } from '../../risk/bills.ts';
import { formatDec, mmOf, parseDec, SCALE, singleMarketLiqPrice, type MarginTier } from '../../risk/draft-impact.ts';
import type {
  ExchangeAccountMode,
  MaxSafeWithdrawResult,
  SafeAccountFacts,
  SafeMarketFact,
  SafeOutsideCashResult,
  SafePositionFact,
  SafeTargetResult,
} from './types.ts';

export const CENT = 10n ** 16n; // $0.01
export const VENUE_USDC_STEP = 10n ** 12n; // $0.000001 (6 decimals)
const HOURS_PER_DAY = 24n;
/** 90-day carry horizon (double the 45-day bill/crash horizon) with a 2x rally safety factor for path-dependent positive funding. */
const FUNDING_CARRY_HORIZON_HOURS = 90n * HOURS_PER_DAY;
const FUNDING_RALLY_MULTIPLIER = 2n;
const MAX_CARRY_PLUS_MM_RATE = (9n * SCALE) / 10n;
const MIN_CROSS_BUFFER = CENT; // Keep strictly > sum(cross long notionals + funding reserves) by at least $0.01

// ---------------------------------------------------------------- exact BigInt helpers

export function divCeil(a: bigint, b: bigint): bigint {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

export function divFloor(a: bigint, b: bigint): bigint {
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

export function divHalfUp(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new Error('Division by zero');
  const negative = a < 0n !== b < 0n;
  const n = a < 0n ? -a : a;
  const d = b < 0n ? -b : b;
  const q = n / d;
  const r = n % d;
  const rounded = r * 2n >= d ? q + 1n : q;
  return negative ? -rounded : rounded;
}

export function mulCeil(a: bigint, b: bigint): bigint {
  return divCeil(a * b, SCALE);
}

export function mulFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * b, SCALE);
}

export function roundStepFloor(v: bigint, step: bigint): bigint {
  return divFloor(v, step) * step;
}

export function roundStepCeil(v: bigint, step: bigint): bigint {
  return divCeil(v, step) * step;
}

export function roundStepHalfUp(v: bigint, step: bigint): bigint {
  return divHalfUp(v, step) * step;
}

export const roundCentsFloor = (v: bigint): bigint => roundStepFloor(v, CENT);
export const roundCentsCeil = (v: bigint): bigint => roundStepCeil(v, CENT);
export const roundCentsHalfUp = (v: bigint): bigint => roundStepHalfUp(v, CENT);

export function roundDecimalsFloor(v: bigint, decimals: number): bigint {
  const step = 10n ** BigInt(18 - Math.max(0, Math.min(18, decimals)));
  return roundStepFloor(v, step);
}

export function roundDecimalsCeil(v: bigint, decimals: number): bigint {
  const step = 10n ** BigInt(18 - Math.max(0, Math.min(18, decimals)));
  return roundStepCeil(v, step);
}

export const minBig = (a: bigint, b: bigint): bigint => (a < b ? a : b);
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

/** Format a non-negative scaled bigint as a dollar string with explicit rounding direction (`floor`, `ceil`, or `half-up`). */
export function formatUsd(v: bigint, rounding: 'floor' | 'ceil' | 'half-up'): string {
  const safe = v < 0n ? 0n : v;
  const rounded = rounding === 'ceil' ? roundCentsCeil(safe) : rounding === 'half-up' ? roundCentsHalfUp(safe) : roundCentsFloor(safe);
  const whole = rounded / SCALE;
  const cents = (rounded % SCALE) / CENT;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+$)/g, ',');
  if (cents === 0n) return `$${grouped}`;
  return `$${grouped}.${cents.toString().padStart(2, '0')}`;
}

/** Where dollars lie that can go to trading at any moment. Everything else goes back by a page of its own, with a limit or a wait of its own. */
export const isFree = (where: Where): where is 'wallet' | 'spending' => where === 'wallet' || where === 'spending';

/** Whether a gap makes settled cash outside trading (`wallet` or `spending`) unreadable. */
function blocksOutsideSafeCash(g: Gap): boolean {
  if (g.aside || (g.where !== null && !isFree(g.where))) return false;
  if (g.id === 'spending' || g.id.startsWith('wallet') || g.id.startsWith('leaves-')) return true;
  if (g.asset !== null && PAR_ASSETS.has(coinName(g.asset))) return true;
  return false;
}

// ---------------------------------------------------------------- Pillar 2: honest safe outside cash

/**
 * Compute settled, usable par-dollar cash genuinely outside trading (`wallet` + `spending`).
 *
 * Guarantees:
 * - Money in `trading` (perps, exchange spot / `forCoins`, unified balance, separate HIP-3 DEXs, vaults) ALWAYS contributes 0.
 * - Volatile non-par coins (BTC, ETH, SOL, etc.) and unverified/spoofed tokens (`Other USDC`) ALWAYS contribute 0.
 * - Money `onItsWay` (in transit) NEVER counts as safe yet (reported separately as `inTransitToSafe` for dedup only).
 * - Copied account bystander balances (`aside: true`) NEVER count.
 * - Stale (`!haveFresh` or `place.read !== 'known'`), missing, malformed, or gapped outside places return `status: 'unknown'`
 *   rather than guessing `0`.
 */
export function computeSafeOutsideCash(
  haveFresh: boolean,
  copied: boolean,
  places: readonly Place[] | null,
  holdings: readonly Holding[] | null,
  gaps: readonly Gap[] | null,
): SafeOutsideCashResult {
  if (!haveFresh || places === null || holdings === null || gaps === null) {
    return {
      status: 'unknown',
      amount: null,
      inTransitToSafe: 0n,
      reason: 'Your wallet and Spending balances are still loading or couldn’t be read.',
    };
  }

  const blockingGap = gaps.find(blocksOutsideSafeCash);
  if (blockingGap) {
    return {
      status: 'unknown',
      amount: null,
      inTransitToSafe: 0n,
      reason: blockingGap.words || 'Balances outside trading couldn’t be read.',
    };
  }

  const mayLeaveByWhere = new Map<'wallet' | 'spending', bigint>();
  let sawOutsidePlace = false;
  for (const p of places) {
    if (p.aside || !isFree(p.where)) continue;
    sawOutsidePlace = true;
    if (p.read !== 'known') {
      return {
        status: 'unknown',
        amount: null,
        inTransitToSafe: 0n,
        reason: `${p.name || 'Balances outside trading'} couldn’t be read right now.`,
      };
    }
    const leaves = parseExactDec(p.mayLeave, true);
    if (leaves === null) {
      return {
        status: 'unknown',
        amount: null,
        inTransitToSafe: 0n,
        reason: `What can leave ${p.name || 'your wallet'} couldn’t be read.`,
      };
    }
    mayLeaveByWhere.set(p.where, (mayLeaveByWhere.get(p.where) ?? 0n) + leaves);
  }

  // On a non-copied real account, lacking any outside place means wallet hasn't loaded yet -> unknown, never 0.
  if (!copied && !sawOutsidePlace) {
    return {
      status: 'unknown',
      amount: null,
      inTransitToSafe: 0n,
      reason: 'Your wallet balance couldn’t be read right now.',
    };
  }

  const parByWhere = new Map<'wallet' | 'spending', bigint>();
  let inTransitToSafe = 0n;
  for (const h of holdings) {
    if (h.aside || !isFree(h.where)) continue;
    if (!PAR_ASSETS.has(coinName(h.asset))) continue;
    const val = parseExactDec(h.value, true);
    if (val === null) {
      return {
        status: 'unknown',
        amount: null,
        inTransitToSafe: 0n,
        reason: `Your ${h.asset} balance outside trading couldn’t be read.`,
      };
    }
    if (h.onItsWay) {
      inTransitToSafe += val;
      continue;
    }
    parByWhere.set(h.where, (parByWhere.get(h.where) ?? 0n) + val);
  }

  let total = 0n;
  for (const [where, mayLeave] of mayLeaveByWhere) {
    const par = parByWhere.get(where) ?? 0n;
    const usable = minBig(par, mayLeave);
    if (usable > 0n) total += usable;
  }

  return { status: 'known', amount: total, inTransitToSafe, reason: null };
}

// ---------------------------------------------------------------- Pillar 1: unified safe money + bills target

/**
 * Resolve the single unified safe-money figure from the person's explicit target and upcoming bills (`live/risk/bills.ts`).
 *
 * - Reuses `toImpactBills` & `parseBillAmount` from `live/risk/bills.ts` (one calculation, zero drift).
 * - Malformed active bills flag `status: 'unknown'` instead of silently dropping them.
 * - When `explicitTarget` is `null` and active bills exist, the figure is pre-filled from `billsTotal`.
 * - When both exist, `effectiveTarget = max(explicitTarget, billsTotal)` so bills are always covered.
 */
export function resolveSafeTarget(explicitTargetRaw: Dec | null, bills: readonly Bill[], now: number): SafeTargetResult {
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

// ---------------------------------------------------------------- Pillar 4 & 2: forced-close preservation proof

export function isInMainUsdcPool(mode: ExchangeAccountMode, market: SafeMarketFact): boolean {
  if (mode === 'unified') return market.collateralAsset === 'USDC';
  if (mode === 'standard') return market.kind === 'perp' ? market.dex === '' : market.collateralAsset === 'USDC';
  return true;
}

function validTiers(tiers: readonly MarginTier[] | null): tiers is readonly MarginTier[] {
  if (!tiers || tiers.length === 0) return false;
  for (const t of tiers) {
    const r = parseExactDec(t.maintenanceRate, true);
    const d = parseExactDec(t.maintenanceDeduction, true);
    if (r === null || d === null || r >= SCALE) return false;
  }
  return true;
}

function maxTierMaintenanceRate(tiers: readonly MarginTier[]): bigint {
  let maxRate = 0n;
  for (const t of tiers) {
    const r = parseExactDec(t.maintenanceRate, true);
    if (r !== null && r > maxRate) maxRate = r;
  }
  return maxRate;
}

/**
 * True when an unliquidatable cross long paying positive hourly funding has a bounded 90-day carry rate
 * (including a 2x rally factor for path-dependent funding paid before a crash). Extreme rates are refused.
 */
function crossLongFundingBounded(hourlyFunding: bigint, tiers: readonly MarginTier[]): boolean {
  if (hourlyFunding <= 0n) return true;
  return hourlyFunding * FUNDING_CARRY_HORIZON_HOURS * FUNDING_RALLY_MULTIPLIER + maxTierMaintenanceRate(tiers) <= MAX_CARRY_PLUS_MM_RATE;
}

/**
 * Conservative path-dependent funding reserve for a cross long paying positive hourly funding:
 * `ceil(notional * hourlyFunding * 90d * 2)` so equity stays above 100% of notional even after
 * 90 days of funding paid at up to 2x current notional followed by a 100% crash.
 */
function crossLongFundingReserve(notional: bigint, hourlyFunding: bigint): bigint {
  if (hourlyFunding <= 0n || notional <= 0n) return 0n;
  return mulCeil(notional, hourlyFunding * FUNDING_CARRY_HORIZON_HOURS * FUNDING_RALLY_MULTIPLIER);
}

/**
 * Prove the maximum USDC withdrawal `W_max` out of `trading` (`shared:USDC`) that leaves EVERY open trade
 * at least as far from a forced close as it was across ALL simultaneous price crashes and horizons.
 *
 * Returns `{ known: false, max: null }` whenever safety cannot be mathematically proven (portfolio margin,
 * unknown mode, unread positions/orders/withdrawable/fee, or missing market rules).
 */
export function computeMaxSafeWithdrawal(facts: SafeAccountFacts): MaxSafeWithdrawResult {
  if (facts.mode === 'watching') {
    return { known: false, max: null, why: 'Watched accounts are read-only.' };
  }
  if (facts.tradingStays) {
    return { known: false, max: null, why: 'Money cannot leave this trading account.' };
  }
  if (facts.accountMode !== 'standard' && facts.accountMode !== 'unified') {
    return {
      known: false,
      max: null,
      why:
        facts.accountMode === 'portfolio_margin'
          ? 'Portfolio margin accounts cannot be checked for safe withdrawals yet.'
          : 'Account margin mode is unknown.',
    };
  }
  if (facts.positions === null || facts.orders === null) {
    return { known: false, max: null, why: 'Open positions or orders haven’t loaded yet.' };
  }
  const withdrawable = parseExactDec(facts.tradingWithdrawable, true);
  if (withdrawable === null) {
    return { known: false, max: null, why: 'Withdrawable trading balance couldn’t be read.' };
  }
  const way = facts.withdrawWay;
  if (!way || way.off) {
    return { known: false, max: null, why: 'Withdrawals from trading are not available right now.' };
  }
  const wayFee = parseExactDec(way.fee, true);
  if (wayFee === null) {
    return { known: false, max: null, why: 'Withdrawal fee couldn’t be read.' };
  }
  const wayMost = way.most === null ? withdrawable : parseExactDec(way.most, true);
  if (wayMost === null) {
    return { known: false, max: null, why: 'Maximum withdrawable amount couldn’t be read.' };
  }

  const marketsBySymbol = new Map<string, SafeMarketFact>();
  for (const m of facts.markets) marketsBySymbol.set(m.symbol, m);

  interface ParsedMainCross {
    readonly pos: SafePositionFact;
    readonly market: SafeMarketFact;
    readonly absSize: bigint;
    readonly signedSize: bigint;
    readonly mark: bigint;
    readonly tickSize: bigint;
    readonly tiers: readonly MarginTier[];
    readonly hourlyFundingRate: bigint;
  }

  const mainCross: ParsedMainCross[] = [];
  const isolatedSymbols = new Map<string, { readonly side: 'long' | 'short'; readonly absSize: bigint; readonly leverage: number }>();

  for (const p of facts.positions) {
    const absSize = parseExactDec(p.size, true);
    if (absSize === null) return { known: false, max: null, why: `Position size for ${p.symbol} couldn’t be read.` };
    if (absSize === 0n) continue;
    if (!Number.isInteger(p.leverage) || p.leverage < 1) {
      return { known: false, max: null, why: `Leverage for ${p.symbol} is invalid.` };
    }
    if (p.marginMode === 'isolated') {
      isolatedSymbols.set(p.symbol, { side: p.side, absSize, leverage: p.leverage });
      continue;
    }

    // Cross position: must know market to know which margin pool backs it.
    const m = marketsBySymbol.get(p.symbol) ?? null;
    if (!m) {
      return { known: false, max: null, why: `Market rules for ${p.symbol} couldn’t be read.` };
    }
    if (!isInMainUsdcPool(facts.accountMode, m)) {
      // Separate HIP-3 DEX in standard mode (or non-USDC collateral in unified): untouched by main USDC withdrawal.
      continue;
    }

    // Any short on shared:USDC ALWAYS has a finite liquidation price that moves nearer on any equity reduction.
    if (p.side === 'short') {
      return { known: true, max: 0n, why: `Withdrawing would bring your ${p.symbol} short closer to a forced close.` };
    }
    const mark = parseExactDec(p.markPrice ?? m.mark, true);
    const tickSize = parseExactDec(m.tickSize, true);
    const hourlyFunding = parseExactDec(m.hourlyFundingRate, false);
    if (mark === null || mark <= 0n || tickSize === null || tickSize <= 0n || !validTiers(m.tiers)) {
      return { known: false, max: null, why: `Margin rules or price for ${p.symbol} couldn’t be read.` };
    }
    if (hourlyFunding === null) {
      return { known: false, max: null, why: `Funding rate for ${p.symbol} couldn’t be read.` };
    }
    // Extreme positive funding that could breach 90-day carry solvency -> refuse withdrawal.
    if (!crossLongFundingBounded(hourlyFunding, m.tiers)) {
      return { known: true, max: 0n, why: `Funding on ${p.symbol} drains shared margin over time.` };
    }
    // If exchange reports a finite liquidation price (not 'none'), withdrawing reduces equity and brings it nearer.
    if (p.liquidationPrice.known) {
      return { known: true, max: 0n, why: `Withdrawing would bring your ${p.symbol} forced close nearer.` };
    }
    if (!p.liquidationPrice.none) {
      return { known: false, max: null, why: `Liquidation price for ${p.symbol} couldn’t be read.` };
    }

    mainCross.push({
      pos: p,
      market: m,
      absSize,
      signedSize: absSize,
      mark,
      tickSize,
      tiers: m.tiers,
      hourlyFundingRate: hourlyFunding,
    });
  }

  // Check working orders that could open or expand exposure on shared:USDC during a crash.
  let extraOrderReserve = 0n;
  for (const o of facts.orders) {
    if (o.waitsForEntry || o.reduceOnly) continue;
    const rem = parseExactDec(o.remaining, true);
    const px = parseExactDec(o.price, true);
    if (rem === null || px === null) {
      return { known: false, max: null, why: `Working order ${o.id} couldn’t be read.` };
    }
    if (rem === 0n) continue;
    const m = marketsBySymbol.get(o.symbol) ?? null;
    if (!m) {
      return { known: false, max: null, why: `Market rules for working order ${o.symbol} couldn’t be read.` };
    }
    if (m.kind === 'spot') {
      // In unified mode with open cross perps, a resting spot buy filling in a crash drains shared:USDC pool equity.
      if (facts.accountMode === 'unified' && mainCross.length > 0 && o.side === 'buy' && m.collateralAsset === 'USDC') {
        return { known: true, max: 0n, why: 'An open spot buy order shares your margin balance.' };
      }
      continue;
    }
    if (!isInMainUsdcPool(facts.accountMode, m)) continue;

    // Non-reduce-only perp order on main USDC pool:
    const heldIso = isolatedSymbols.get(o.symbol) ?? null;
    if (!heldIso) {
      // Could open a cross perp position in a crash -> withdrawing shrinks the pool that would back it!
      return { known: true, max: 0n, why: `An open ${o.symbol} entry order could share your margin in a move.` };
    }
    // Isolated symbol: reserve full non-reduce-only opening IM + fill fee beyond lockedMargin (safe even with multiple orders).
    const openQty = rem;
    if (openQty > 0n) {
      const feeRate = parseExactDec(o.kind === 'limit' ? m.makerFeeRate : m.takerFeeRate, true);
      if (feeRate === null) {
        return { known: false, max: null, why: `Fee rate for working order ${o.symbol} couldn’t be read.` };
      }
      const openNtl = mulCeil(openQty, px);
      const im = divCeil(openNtl, BigInt(heldIso.leverage));
      const fee = mulCeil(openNtl, feeRate);
      const locked = o.lockedMargin === null ? 0n : parseExactDec(o.lockedMargin, true);
      if (locked === null) {
        return { known: false, max: null, why: `Locked margin for working order ${o.id} couldn’t be read.` };
      }
      const uncovered = im + fee - locked;
      if (uncovered > 0n) extraOrderReserve += uncovered;
    }
  }

  let cap = minBig(withdrawable, wayMost) - extraOrderReserve;
  if (cap <= 0n) {
    return { known: true, max: 0n, why: null };
  }

  // If unliquidatable cross longs exist in shared:USDC, cap strictly below
  // (E_pool - sum(q_i * mark_i) - sum(fundingReserve_i) - $0.01) so even path-dependent funding cannot create a forced-close price.
  if (mainCross.length > 0) {
    const poolEq = parseExactDec(facts.mainCrossPoolEquity, false);
    if (poolEq === null) {
      return { known: false, max: null, why: 'Shared margin equity couldn’t be read.' };
    }
    let totalLongNotional = 0n;
    let totalFundingReserve = 0n;
    let totalMM = 0n;
    for (const p of mainCross) {
      const ntl = mulCeil(p.absSize, p.mark);
      totalLongNotional += ntl;
      totalMM += mmOf(p.tiers, ntl);
      if (!crossLongFundingBounded(p.hourlyFundingRate, p.tiers)) {
        return { known: true, max: 0n, why: `Funding on ${p.pos.symbol} drains shared margin.` };
      }
      totalFundingReserve += crossLongFundingReserve(ntl, p.hourlyFundingRate);
    }
    const excess = poolEq - totalLongNotional - totalFundingReserve - MIN_CROSS_BUFFER;
    if (excess <= 0n) {
      return { known: true, max: 0n, why: 'Withdrawing would move your cross positions closer to a forced close.' };
    }
    cap = minBig(cap, excess);
    const floored = roundDecimalsFloor(cap, 6);
    if (floored <= 0n) return { known: true, max: 0n, why: null };

    // Explicit formal verification with `singleMarketLiqPrice` before AND after withdrawing `floored` + full funding reserve.
    for (const p of mainCross) {
      const before = singleMarketLiqPrice(p.tiers, p.signedSize, p.mark, p.tickSize, poolEq, totalMM);
      const after = singleMarketLiqPrice(p.tiers, p.signedSize, p.mark, p.tickSize, poolEq - floored - totalFundingReserve, totalMM);
      if (before.is !== 'none' || after.is !== 'none') {
        return { known: true, max: 0n, why: `Withdrawing would create a forced-close price for ${p.pos.symbol}.` };
      }
    }
    return { known: true, max: floored, why: null };
  }

  return { known: true, max: roundDecimalsFloor(cap, 6), why: null };
}

/**
 * Independent verifier asserting that withdrawing `withdrawAmount` out of `shared:USDC` leaves EVERY open position's
 * forced-close distance identical (or strictly unliquidatable `none` both before and after) and never violates `W_max`.
 */
export function verifyWithdrawalPreservesLiquidation(
  facts: SafeAccountFacts,
  withdrawAmount: bigint,
  precomputedBound?: MaxSafeWithdrawResult,
): boolean {
  if (withdrawAmount <= 0n) return true;
  const bound = precomputedBound ?? computeMaxSafeWithdrawal(facts);
  if (!bound.known || bound.max === null || withdrawAmount > bound.max) return false;
  if (facts.positions === null) return false;

  const marketsBySymbol = new Map<string, SafeMarketFact>();
  for (const m of facts.markets) marketsBySymbol.set(m.symbol, m);

  const mainCross: SafePositionFact[] = [];
  for (const p of facts.positions) {
    const sz = parseExactDec(p.size, true);
    if (sz === null || sz === 0n) continue;
    if (p.marginMode === 'isolated') continue;
    const m = marketsBySymbol.get(p.symbol);
    if (!m) return false;
    if (isInMainUsdcPool(facts.accountMode, m)) mainCross.push(p);
  }
  if (mainCross.length === 0) return true;

  const poolEq = parseExactDec(facts.mainCrossPoolEquity, false);
  if (poolEq === null) return false;
  let totalMM = 0n;
  let totalNotional = 0n;
  let totalFundingReserve = 0n;
  for (const p of mainCross) {
    if (p.side !== 'long') return false;
    const m = marketsBySymbol.get(p.symbol)!;
    const sz = parseExactDec(p.size, true)!;
    const mark = parseExactDec(p.markPrice ?? m.mark, true);
    const hourlyFunding = parseExactDec(m.hourlyFundingRate, false);
    if (mark === null || mark <= 0n || !validTiers(m.tiers) || hourlyFunding === null) return false;
    if (!crossLongFundingBounded(hourlyFunding, m.tiers)) return false;
    const ntl = mulCeil(sz, mark);
    totalNotional += ntl;
    totalFundingReserve += crossLongFundingReserve(ntl, hourlyFunding);
    totalMM += mmOf(m.tiers, ntl);
  }
  if (poolEq - withdrawAmount - totalFundingReserve <= totalNotional) return false;

  for (const p of mainCross) {
    const m = marketsBySymbol.get(p.symbol)!;
    const sz = parseExactDec(p.size, true)!;
    const mark = parseExactDec(p.markPrice ?? m.mark, true)!;
    const tick = parseExactDec(m.tickSize, true);
    if (tick === null || tick <= 0n || !validTiers(m.tiers)) return false;
    const before = singleMarketLiqPrice(m.tiers, sz, mark, tick, poolEq, totalMM);
    const after = singleMarketLiqPrice(m.tiers, sz, mark, tick, poolEq - withdrawAmount - totalFundingReserve, totalMM);
    if (before.is !== 'none' || after.is !== 'none') return false;
  }
  return true;
}

export { formatDec, parseDec, SCALE };

/**
 * Pure exact-decimal risk & cost math for server-side closed-app urgent notices.
 *
 * Matches the screen sums in `apps/customer/src/next/base/worst-day.ts`, `base/cover.ts`,
 * `features/trade/screen/futures/exit-figures.ts`, and `live/risk/dangers.ts` using scaled bigint
 * `@intafaced/ledger-client/money` arithmetic (zero floats).
 */
import { NEAR_LIQUIDATION, NEAR_LIQUIDATION_AGAIN, worstDayEnds } from '@intafaced/contracts/no-stop-gate';
import {
  abs,
  add,
  compare,
  div,
  formatAmount,
  min,
  mul,
  neg,
  parseAmount,
  SCALE,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  coverOfStops,
  standsAsExit,
  type UserVenueLoan,
  type UserVenueOrder,
  type UserVenueOwnMove,
  type UserVenuePosition,
  type VenueCandle,
} from '@intafaced/venue-contracts';

const DAY_MS = 86_400_000;
const TWO_DAYS_MS = 2 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;
/** Require at least a week of daily history so a fresh listing never understates a bad day. */
const MIN_DAYS = 7;

const HUNDRED = parseAmount('100');
const TEN = parseAmount('10');
const ONE_CENT = parseAmount('0.01');
const ONE_TENTH_PCT = parseAmount('0.1');
/** Near liquidation threshold: strictly below 10% distance (matches `dangers.ts` `far < TENTH`). */
export const NEAR_LIQUIDATION_THRESHOLD = parseAmount(NEAR_LIQUIDATION[0]);
/** Nearer than these it is told again: nobody should sleep through the way from 10% down to 1%. */
const NEARER = NEAR_LIQUIDATION.slice(1).map((one) => parseAmount(one));
/** How near a forced close is: 1 under 10%, 2 under 5%, 3 under 2%. */
export const nearnessOf = (distance: Amount): number => 1 + NEARER.filter((one) => compare(distance, one) < 0).length;
/** Rearm hysteresis: distance must recover to at least 15% before firing another near-liquidation notice. */
export const NEAR_LIQUIDATION_REARM = parseAmount(NEAR_LIQUIDATION_AGAIN);

export type UrgentDangerBucket = 'forced_close' | 'unprotected';
export type UrgentDangerKind = 'forced_close' | 'no_stop' | 'part_stop' | 'late_stop';
export type UrgentNoticeBasis = 'worst_day' | 'ten_pct' | 'liquidation' | 'unread';

export interface WorstDayMove {
  readonly down: Amount | null;
  readonly up: Amount | null;
}

export const UNKNOWN_WORST_DAY: WorstDayMove = { down: null, up: null };

export type StopCover =
  | { readonly kind: 'whole' }
  | { readonly kind: 'part'; readonly covered: Amount; readonly bare: Amount; readonly coveredShare: string }
  | { readonly kind: 'late' }
  /** A stop stands, and the exchange doesn't say whether the forced close comes before it. */
  | { readonly kind: 'unsure' }
  | { readonly kind: 'none' };

export interface UrgentFinding {
  readonly bucket: UrgentDangerBucket;
  readonly danger: UrgentDangerKind;
  readonly symbol: string;
  readonly coin: string;
  readonly side: 'long' | 'short';
  /** Comma-formatted dollar figure without '$' (e.g. "687" or "4,189.41"), or null when unreadable. */
  readonly cost: string | null;
  /** `cost` is the most the trade can take, so it is said as "up to": closed in the order book, something is left. */
  readonly costIsMost: boolean;
  readonly basis: UrgentNoticeBasis;
  /** Distance to liquidation in percent (e.g. "4.2", and "0" at that price or past it), set only when `danger === 'forced_close'`. */
  readonly distancePct: string | null;
  /** Human-readable covered share (e.g. "40%" or "under 1%"), set only when `danger === 'part_stop'`. */
  readonly coveredShare: string | null;
}

/** Short coin name matching the customer screens ("BTC" from "BTC-PERP" or "NVDA" from "xyz:NVDA-PERP"). */
export function coinOfSymbol(symbol: string): string {
  const afterDex = symbol.split(':').pop() ?? symbol;
  return afterDex.split('-')[0] || afterDex;
}

/** Round a non-negative `Amount` to `places` decimal places (`0` or `2`). */
function roundNonNegative(value: Amount, places: number, mode: 'floor' | 'ceil'): Amount {
  if (value <= ZERO) return ZERO;
  const step = 10n ** BigInt(18 - places);
  if (mode === 'floor') return (value / step) * step;
  return ((value + step - 1n) / step) * step;
}

/** Format a non-negative `Amount` with thousands separators and exact `places` (`0` or `2`). */
function formatUsdNumber(value: Amount, places: 0 | 2): string {
  const withCommas = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (places === 0) return withCommas(value / SCALE);
  const cents = value / (SCALE / 100n);
  const whole = cents / 100n;
  const rem = cents % 100n;
  const frac = rem < 10n ? `0${rem.toString()}` : rem.toString();
  return `${withCommas(whole)}.${frac}`;
}

/** Whether the move costs more than the person can lose, so that the cap is the figure said. */
function isCapped(raw: Amount, cap: Amount | null): cap is Amount {
  return cap !== null && cap > ZERO && raw > cap;
}

/**
 * Format an exact positive dollar cost matching `apps/customer/src/next/base/worst-day.ts` (`formatCappedUsd`):
 * - Strictly never rounds UP past `cap` (what the person can really lose).
 * - Amounts >= $100 render as whole dollars ("687", "2,050") unless exact capping requires cents ("4,189.41").
 */
export function formatCappedUsd(raw: Amount, cap: Amount | null): string {
  if (isCapped(raw, cap)) {
    const floored = roundNonNegative(cap, 2, 'floor');
    const exact = floored > ZERO ? floored : cap;
    const isWhole = exact % SCALE === ZERO;
    return formatUsdNumber(exact, isWhole ? 0 : 2);
  }

  const wholeCandidate = raw >= HUNDRED ? roundNonNegative(raw, 0, 'ceil') : null;
  if (wholeCandidate !== null && (cap === null || wholeCandidate <= cap)) {
    return formatUsdNumber(wholeCandidate, 0);
  }

  const centCandidate = raw < ONE_CENT ? ONE_CENT : roundNonNegative(raw, 2, 'ceil');
  const safe = cap !== null && cap > ZERO && centCandidate > cap ? roundNonNegative(cap, 2, 'floor') : centCandidate;
  const finalCost = safe > ZERO ? safe : cap !== null && cap > ZERO ? cap : centCandidate;
  const isWhole = finalCost % SCALE === ZERO;
  return formatUsdNumber(finalCost, isWhole ? 0 : 2);
}

/** Format a distance ratio (e.g. `0.0423` -> `"4.2"`, `0.08` -> `"8"`), rounded down so distance is never overstated. `"0"`: it is there, or past it. */
export function formatDistancePct(ratio: Amount): string {
  if (ratio <= ZERO) return '0';
  const pct = mul(ratio, HUNDRED, 'floor');
  const tenths = roundNonNegative(pct, 1, 'floor');
  const clamped = tenths < ONE_TENTH_PCT ? ONE_TENTH_PCT : tenths;
  return formatAmount(clamped);
}

/**
 * Compute a coin's worst 24-hour drop (`down`) and rise (`up`) over the past year from daily OHLC candles.
 * Matches `worstDayFromBars` in `apps/customer/src/next/base/worst-day.ts` including overnight gaps (`prevClose` vs `open`).
 */
export function worstDayFromCandles(candles: readonly VenueCandle[], nowMs: number): WorstDayMove {
  const cutoff = nowMs - YEAR_MS;
  const valid: VenueCandle[] = [];
  for (const bar of candles) {
    const t = bar.openAt.getTime();
    if (!Number.isFinite(t) || t < cutoff || t > nowMs) continue;
    if (bar.openPrice <= ZERO || bar.highPrice <= ZERO || bar.lowPrice <= ZERO || bar.closePrice <= ZERO) continue;
    if (bar.highPrice < bar.lowPrice) continue;
    valid.push(bar);
  }
  if (valid.length < MIN_DAYS) return UNKNOWN_WORST_DAY;

  valid.sort((a, b) => a.openAt.getTime() - b.openAt.getTime());

  let maxDown: Amount = ZERO;
  let maxUp: Amount = ZERO;

  for (let i = 0; i < valid.length; i++) {
    const bar = valid[i];
    if (!bar) continue;
    const prev = i > 0 ? (valid[i - 1] ?? null) : null;
    const delta = prev !== null ? bar.openAt.getTime() - prev.openAt.getTime() : 0;
    const consecutive = prev !== null && delta > 0 && delta <= TWO_DAYS_MS;

    const refDown = consecutive && prev.closePrice > bar.openPrice ? prev.closePrice : bar.openPrice;
    if (refDown > bar.lowPrice) {
      const drop = div(sub(refDown, bar.lowPrice), refDown, 'ceil');
      if (drop > maxDown) maxDown = drop;
    }

    const refUp = consecutive && prev.closePrice < bar.openPrice ? prev.closePrice : bar.openPrice;
    if (bar.highPrice > refUp) {
      const rise = div(sub(bar.highPrice, refUp), refUp, 'ceil');
      if (rise > maxUp) maxUp = rise;
    }
  }

  return {
    down: maxDown > ZERO ? maxDown : null,
    up: maxUp > ZERO ? maxUp : null,
  };
}

/** Where the exchange closes it by force. `none`: no price does. Null: it doesn't say. */
const endOf = ({ liquidationPrice: end }: Pick<UserVenuePosition, 'liquidationPrice'>): Amount | 'none' | null =>
  end.known ? end.value : 'none' in end ? 'none' : null;

/** The stops of `position` at the exchange and what each of them closes of it, by the one definition the screens use too (`coverOfStops`). */
export function stopsOf(position: UserVenuePosition, openOrders: readonly UserVenueOrder[]) {
  const { side, size } = position;
  const end = endOf(position);
  const stops = openOrders.flatMap((order) => {
    const lives = order.status === 'open' || order.status === 'partially_filled';
    if (!lives || !order.trigger || order.trigger.price <= ZERO || !standsAsExit(position, order, 'stop_loss')) return [];
    return [{ trigger: order.trigger.price, size: order.remaining, limit: /limit/i.test(order.type) }];
  });
  return coverOfStops({ side, size, end }, stops);
}

/** How much of it they protect. */
export function evaluateStopCover(position: UserVenuePosition, openOrders: readonly UserVenueOrder[]): StopCover {
  if (position.size <= ZERO) return { kind: 'whole' };
  const { size } = position;
  const { kind, covered, bare, weak } = stopsOf(position, openOrders);
  if (kind === 'whole') return { kind };
  if (kind === 'part') {
    const pctWhole = formatAmount(roundNonNegative(mul(div(covered, size, 'floor'), HUNDRED, 'floor'), 0, 'floor'));
    return { kind, covered, bare, coveredShare: pctWhole === '0' ? 'under 1%' : `${pctWhole}%` };
  }
  if (weak.some(({ worth }) => worth === 'late')) return { kind: 'late' };
  return weak.some(({ worth }) => worth === 'unsure') ? { kind: 'unsure' } : { kind };
}

/**
 * What stands behind a trade, which is all that it can take: its own margin and result, or `shared`, what the money it shares is worth now. Null: nobody
 * could read that. The size of the trade is no answer then, because it can be many times what there is.
 */
export function behind(position: UserVenuePosition, shared: Amount | null): Amount | null {
  if (position.marginMode !== 'isolated') return shared !== null && shared > ZERO ? shared : null;
  const own = add(position.margin, position.unrealisedPnl);
  if (own > ZERO) return own;
  return position.margin > ZERO ? position.margin : null;
}

/**
 * Maximum dollar loss the person can really suffer on `bareSize` of `position`: what stands behind it, and for a long never more than `bareSize` is
 * worth, because no price falls below 0. The same rule as `maxRealLossForPosition` in `apps/customer/src/next/base/worst-day.ts`. Null: not known.
 */
export function maxRealLoss(position: UserVenuePosition, bareSize: Amount, shared: Amount | null): Amount | null {
  if (bareSize <= ZERO || position.markPrice <= ZERO) return null;
  const most = behind(position, shared);
  if (most === null) return null;
  return position.side === 'long' ? min(most, mul(bareSize, position.markPrice, 'ceil')) : most;
}

/** Distance from mark to liquidation as a non-negative fraction of mark, or null if unknown/none. */
export function liquidationDistanceRatio(position: UserVenuePosition): Amount | null {
  if (!position.liquidationPrice.known) return null;
  if (position.markPrice <= ZERO || position.liquidationPrice.value <= ZERO) return null;
  const diff =
    position.side === 'long'
      ? sub(position.markPrice, position.liquidationPrice.value)
      : sub(position.liquidationPrice.value, position.markPrice);
  return diff <= ZERO ? ZERO : div(diff, position.markPrice, 'floor');
}

/**
 * Evaluate near-liquidation urgency (`forced_close`, `< 10%` from liquidation).
 * Returns null when distance is unknown, none, or `>= 10%`.
 *
 * What the way to that price costs needs no other answer than the position itself: the exchange works the price out from all that stands behind the trade
 * and what must be left there, so the way to it never costs more than there is. At the price or past it no way is left to count. Then only
 * what stands behind the trade is an answer, and where nobody could read that, no sum is said.
 */
export function evaluateForcedClose(position: UserVenuePosition, shared: Amount | null): UrgentFinding | null {
  if (position.size <= ZERO || position.markPrice <= ZERO) return null;
  const ratio = liquidationDistanceRatio(position);
  if (ratio === null || compare(ratio, NEAR_LIQUIDATION_THRESHOLD) >= 0) return null;

  const coin = coinOfSymbol(position.symbol);
  const liqPrice = position.liquidationPrice.known ? position.liquidationPrice.value : ZERO;
  const moveLoss = ratio > ZERO ? mul(position.size, abs(sub(position.markPrice, liqPrice)), 'ceil') : ZERO;
  const cap = maxRealLoss(position, position.size, shared);
  const cost = moveLoss > ZERO ? formatCappedUsd(moveLoss, cap) : cap !== null ? formatCappedUsd(cap, cap) : null;

  return {
    bucket: 'forced_close',
    danger: 'forced_close',
    symbol: position.symbol,
    coin,
    side: position.side,
    cost,
    // At liquidation there is no move left to count, and the figure said is the cap itself.
    costIsMost: cost !== null && (moveLoss <= ZERO || isCapped(moveLoss, cap)),
    basis: cost === null ? 'unread' : 'liquidation',
    distancePct: formatDistancePct(ratio),
    coveredShare: null,
  };
}

export interface LoanFinding {
  /** The one coin behind it, and the price below which the exchange sells of it, written as Borrow does and never lower than it is. Null: several stand behind it. */
  readonly coin: string | null;
  readonly price: string | null;
  readonly distancePct: string;
}

/**
 * How near a loan is to liquidation, by the exchange's own figure and the same steps as a trade. Null: it is further away than the first of them, or a
 * price is missing (`loan.sells.fall`).
 */
export function evaluateLoan(loan: UserVenueLoan): LoanFinding | null {
  const fall = loan.sells?.fall ?? null;
  if (fall === null || compare(fall, NEAR_LIQUIDATION_THRESHOLD) >= 0) return null;
  const behindIt = loan.coins.filter((one) => one.pledged > ZERO);
  const at = loan.sells?.price ?? null;
  const [only] = behindIt;
  const one = behindIt.length === 1 && only && at !== null ? { coin: only.asset, price: at } : null;
  const places = one !== null && one.price < HUNDRED ? 2 : 0;
  return {
    coin: one?.coin ?? null,
    price: one && formatUsdNumber(roundNonNegative(one.price, places, 'ceil'), places),
    distancePct: formatDistancePct(fall),
  };
}

/** What the exchange sold of the coins behind a loan at one moment, which can be more than one coin. */
export interface LoanSale {
  /** The exchange's own name of the first move in it. */
  readonly id: string;
  readonly at: Date;
  readonly sold: readonly { readonly coin: string; readonly amount: string }[];
  /** What is owed less for it. The coins can have been worth less than that: what they don't cover is dropped. */
  readonly paid: Amount;
  /** What was owed right before it, and right after. */
  readonly before: Amount;
  readonly after: Amount;
}

/**
 * Every forced sale for a loan after `since`, the oldest first, from the list that Activity shows too. `owed` is what is owed now: back from there, past
 * whatever was sold, borrowed or paid back since, stands what was owed at each.
 */
export function loanSales(moves: readonly UserVenueOwnMove[], since: Date, owed: Amount): readonly LoanSale[] {
  const by = new Map<number, UserVenueOwnMove[]>();
  for (const one of moves) {
    // A dollar that goes out for a loan was paid back by the person.
    if (one.with !== 'loan' || one.direction !== 'out' || one.asset === 'USDC' || one.debt === undefined || one.movedAt <= since) continue;
    by.set(one.movedAt.getTime(), [...(by.get(one.movedAt.getTime()) ?? []), one]);
  }
  return [...by]
    .sort(([a], [b]) => a - b)
    .map(([at, all]) => {
      const [id = ''] = all.map((one) => one.moveId).sort();
      const coins = new Map<string, Amount>();
      for (const one of all) coins.set(one.asset, add(coins.get(one.asset) ?? ZERO, one.amount));
      const paid = all.reduce((sum, one) => add(sum, neg(one.debt ?? ZERO)), ZERO),
        later = moves.reduce((sum, one) => (one.with === 'loan' && one.movedAt.getTime() > at ? add(sum, one.debt ?? ZERO) : sum), ZERO),
        left = sub(owed, later),
        after = left > ZERO ? left : ZERO;
      return {
        id,
        at: new Date(at),
        sold: [...coins].map(([coin, amount]) => ({ coin, amount: formatAmount(amount) })),
        paid,
        before: add(after, paid),
        after,
      };
    });
}
/** In dollars and cents. What is still owed is never said smaller than it is. */
export const centsOf = (amount: Amount, way: 'nearest' | 'up'): string =>
  formatUsdNumber(way === 'up' ? roundNonNegative(amount, 2, 'ceil') : roundNonNegative(add(amount, ONE_CENT / 2n), 2, 'floor'), 2);

export interface UnprotectedInput {
  readonly position: UserVenuePosition;
  readonly cover: StopCover;
  /** What the money is worth that a trade with shared margin has behind it. Null: nobody could read it, and then no sum is said. */
  readonly shared: Amount | null;
  readonly worstDay: WorstDayMove | null;
}

/**
 * Evaluate unprotected-trade urgency (`no_stop` / `part_stop` / `late_stop`) using the exact same
 * past-year worst-day (or explicit 10% fallback) math as the screen (`base/worst-day.ts`).
 */
export function evaluateUnprotected({ position, cover, shared, worstDay }: UnprotectedInput): UrgentFinding | null {
  if (position.size <= ZERO || cover.kind === 'whole' || cover.kind === 'unsure') return null;
  const coin = coinOfSymbol(position.symbol);
  const danger: UrgentDangerKind = cover.kind === 'late' ? 'late_stop' : cover.kind === 'part' ? 'part_stop' : 'no_stop';
  const bareSize = cover.kind === 'part' ? cover.bare : position.size;
  const coveredShare = cover.kind === 'part' ? cover.coveredShare : null;

  if (bareSize <= ZERO || position.markPrice <= ZERO) {
    return {
      bucket: 'unprotected',
      danger,
      symbol: position.symbol,
      coin,
      side: position.side,
      cost: null,
      costIsMost: false,
      basis: 'unread',
      distancePct: null,
      coveredShare,
    };
  }

  const bareValue = mul(bareSize, position.markPrice, 'ceil');
  const historyMove = position.side === 'long' ? (worstDay?.down ?? null) : (worstDay?.up ?? null);
  const hasHistory = historyMove !== null && historyMove > ZERO;

  // Shared `no_stop_prod_wd_liq` rule: bare trades without a stop notify ONLY when
  // the coin's worst day this year (or 10% fallback) would force-close the trade, or nobody knows whether it would.
  // Partial stops, late stops, and near forced closes stay unchanged.
  const end = endOf(position);
  const ends =
    danger === 'no_stop'
      ? worstDayEnds({
          side: position.side,
          mark: formatAmount(position.markPrice),
          liquidation: end === null || end === 'none' ? end : formatAmount(end),
          worstDayMove: hasHistory ? formatAmount(historyMove) : null,
        })
      : 'closes';
  if (ends === 'survives') return null;

  const raw = hasHistory ? mul(bareValue, historyMove, 'ceil') : div(bareValue, TEN, 'ceil');
  // Without that price nobody knows what a bad day takes: the move alone could be far too little.
  const cap = ends === 'unknown' ? null : maxRealLoss(position, bareSize, shared);
  const basis: UrgentNoticeBasis = cap === null ? 'unread' : hasHistory ? 'worst_day' : 'ten_pct';

  return {
    bucket: 'unprotected',
    danger,
    symbol: position.symbol,
    coin,
    side: position.side,
    cost: cap === null ? null : formatCappedUsd(raw, cap),
    costIsMost: isCapped(raw, cap),
    basis,
    distancePct: null,
    coveredShare,
  };
}

/** Deterministic fingerprint of an account's open positions to detect new/resized/flipped trades. */
export function positionsFingerprint(positions: readonly UserVenuePosition[]): string {
  const parts = positions
    .filter((p) => p.size > ZERO)
    .map((p) => `${p.symbol}:${p.side}:${formatAmount(p.size)}:${p.marginMode}`)
    .sort();
  return parts.join('|');
}

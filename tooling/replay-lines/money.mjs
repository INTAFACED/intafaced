/**
 * Exact 18-decimal BigInt money and Hyperliquid margin math for the one-line replay ruler.
 * Zero floating-point arithmetic is used for any money, price, size, fee, or margin calculation.
 * Formulas match `@intafaced/ledger-client/money`, `@intafaced/venue-contracts` (`maintenanceMarginOf`),
 * `packages/venue-practice/src/market.ts` (`tiersOf`), and `apps/customer/src/next/base/offer.ts` (`isLarge`).
 */

export const DECIMALS = 18;
export const SCALE = 10n ** 18n;
export const ZERO = 0n;
export const ONE = SCALE;
export const HUNDRED = 100n * SCALE;
export const BPS_SCALE = 10_000n;
const RATE_STEP = 10_000_000_000n; // 1e-8 (0.00000001)
const ONE_AT = Array.from({ length: DECIMALS + 1 }, (_, places) => 10n ** BigInt(DECIMALS - places));

/** Parse a decimal string, integer, or bigint Amount into exact 18-decimal scaled BigInt. */
export function parseDec(raw) {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new Error(`Invalid numeric amount: ${raw}`);
    return parseDec(String(raw));
  }
  if (typeof raw !== 'string') throw new Error(`Amount must be string or bigint, got ${typeof raw}`);
  const text = raw.trim();
  if (!text) throw new Error('Empty amount string');
  const negative = text.startsWith('-');
  const body = negative || text.startsWith('+') ? text.slice(1) : text;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(body)) {
    throw new Error(`Malformed decimal string: "${raw}"`);
  }
  const dot = body.indexOf('.');
  const whole = dot < 0 ? body : body.slice(0, dot) || '0';
  const fracRaw = dot < 0 ? '' : body.slice(dot + 1);
  const frac = fracRaw.length > DECIMALS ? fracRaw.slice(0, DECIMALS) : fracRaw;
  const value = BigInt(whole + frac) * ONE_AT[frac.length];
  return negative && value !== 0n ? -value : value;
}

/** Try parsing a decimal string; returns null on invalid input rather than throwing. */
export function tryParseDec(raw) {
  if (raw === null || raw === undefined) return null;
  try {
    return parseDec(raw);
  } catch {
    return null;
  }
}

/** Format an exact 18-decimal BigInt to a canonical trimmed decimal string. */
export function formatDec(value) {
  if (value === 0n) return '0';
  const sign = value < 0n ? '-' : '';
  const digits = (value < 0n ? -value : value).toString();
  const point = Math.max(0, digits.length - DECIMALS);
  let end = digits.length;
  while (end > point && digits.charCodeAt(end - 1) === 48) end -= 1;
  const whole = sign + (point > 0 ? digits.slice(0, point) : '0');
  return end === point ? whole : `${whole}.${'0'.repeat(Math.max(0, DECIMALS - digits.length))}${digits.slice(point, end)}`;
}

/** Format an exact 18-decimal BigInt as a human-readable USD string rounded half-up to cents (or whole dollars if >= $100). */
export function formatUsd(value, { cents = false } = {}) {
  const neg = value < 0n;
  const a = neg ? -value : value;
  const step = cents ? SCALE / 100n : SCALE;
  const rounded = ((a + step / 2n) / step) * step;
  const whole = (rounded / SCALE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (!cents) return `${neg && rounded > 0n ? '-' : ''}$${whole}`;
  const frac = ((rounded % SCALE) / (SCALE / 100n)).toString().padStart(2, '0');
  return `${neg && rounded > 0n ? '-' : ''}$${whole}.${frac}`;
}

export const add = (a, b) => a + b;
export const sub = (a, b) => a - b;
export const neg = (a) => -a;
export const abs = (a) => (a < 0n ? -a : a);
export const min = (a, b) => (a < b ? a : b);
export const max = (a, b) => (a > b ? a : b);
export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function sum(list) {
  let total = 0n;
  for (let i = 0; i < list.length; i += 1) total += list[i];
  return total;
}

function divideScaled(numerator, denominator, rounding = 'half-up') {
  if (denominator === 0n) throw new Error('Division by zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  const r = n % d;
  if (r !== 0n) {
    if (rounding === 'ceil') {
      if (!negative) q += 1n;
    } else if (rounding === 'floor') {
      if (negative) q += 1n;
    } else if (r * 2n >= d) {
      q += 1n;
    }
  }
  return negative ? -q : q;
}

export function mul(a, b, rounding = 'half-up') {
  return divideScaled(a * b, SCALE, rounding);
}

export function div(a, b, rounding = 'half-up') {
  if (b === 0n) throw new Error('Division by zero');
  return divideScaled(a * SCALE, b, rounding);
}

export function mulBps(amount, bps, rounding = 'ceil') {
  return divideScaled(amount * BigInt(bps), BPS_SCALE, rounding);
}

/** Convert an exact scaled BigInt to a plain JS Number ONLY for non-money summary statistics (quantiles/ratios). */
export function toStatNumber(value) {
  return Number(value) / 1e18;
}

/**
 * Exact Hyperliquid deducted maintenance margin tiers from `marginTiers` + `maxLeverage`.
 * Identical to `packages/venue-practice/src/market.ts` (`tiersOf`).
 */
export function buildMarginTiers(marginTiers, maxLeverage = 20) {
  const safeMax = Number.isFinite(maxLeverage) && maxLeverage >= 1 ? Math.trunc(maxLeverage) : 20;
  const steps = Array.isArray(marginTiers) && marginTiers.length > 0 ? marginTiers : [{ from: '0', maxLeverage: safeMax }];
  let rate = ZERO;
  let deduction = ZERO;
  return steps.map((step) => {
    const from = parseDec(step.from ?? '0');
    const lev = Math.max(1, Math.trunc(step.maxLeverage ?? safeMax));
    const half = div(ONE, parseDec(String(2 * lev)), 'ceil');
    const next = ((half + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    deduction = add(deduction, mul(from, sub(next, rate), 'floor'));
    rate = next;
    return {
      fromNotional: from,
      maxLeverage: lev,
      maintenanceRate: rate,
      maintenanceDeduction: deduction,
    };
  });
}

/**
 * Exact Hyperliquid maintenance margin for a position notional.
 * Identical to `packages/venue-contracts/src/position-liquidation.ts` (`maintenanceMarginOf`).
 */
export function maintenanceMarginOf(tiers, notional) {
  const ntl = abs(notional);
  if (ntl <= ZERO || !tiers || tiers.length === 0) return ZERO;
  let most = ZERO;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const cand = sub(mul(ntl, t.maintenanceRate, 'ceil'), t.maintenanceDeduction);
    if (cand > most) most = cand;
  }
  return most;
}

/** Default fallback tiers when a delisted/exotic coin has no cached margin table (conservative 10x -> 5% MM). */
export const FALLBACK_TIERS = Object.freeze(buildMarginTiers([{ from: '0', maxLeverage: 10 }], 10));

export function tiersForCoin(coin, marketMap) {
  const meta = marketMap?.get(coin);
  if (meta?.tiers && meta.tiers.length > 0) return meta.tiers;
  if (meta?.marginTiers || meta?.maxLeverage) return buildMarginTiers(meta.marginTiers, meta.maxLeverage);
  return FALLBACK_TIERS;
}

/**
 * Compute total maintenance margin and total notional across all open positions at given marks.
 * Each position: `{ coin, size (signed BigInt), mark (BigInt) }`.
 */
export function portfolioMarginState(positions, crossEquity, marketMap) {
  let totalMM = ZERO;
  let totalNotional = ZERO;
  let netSignedNotional = ZERO;
  let longNotional = ZERO;
  let shortNotional = ZERO;
  let anyUnknownTier = false;

  for (let i = 0; i < positions.length; i += 1) {
    const p = positions[i];
    if (p.size === ZERO || p.mark <= ZERO) continue;
    const ntl = mul(abs(p.size), p.mark, 'ceil');
    totalNotional += ntl;
    if (p.size > ZERO) {
      longNotional += ntl;
      netSignedNotional += ntl;
    } else {
      shortNotional += ntl;
      netSignedNotional -= ntl;
    }
    const meta = marketMap?.get(p.coin);
    if (!meta) anyUnknownTier = true;
    const tiers = tiersForCoin(p.coin, marketMap);
    totalMM += maintenanceMarginOf(tiers, ntl);
  }

  return {
    crossEquity,
    totalMM,
    buffer: sub(crossEquity, totalMM),
    totalNotional,
    netSignedNotional,
    longNotional,
    shortNotional,
    anyUnknownTier,
  };
}

/**
 * Exact uniform correlated move fraction `d` (0 < d <= 1 for down, 0 < d <= 2 for up) at which
 * a shared cross-margin portfolio hits `equity(d) <= totalMM(d)`.
 * Mirrors `apps/customer/src/next/live/risk/margin.ts` and `dangers.ts` (`together`).
 */
export function correlatedMoveToLiquidation(positions, crossEquity, marketMap, direction = 'down') {
  const open = positions.filter((p) => p.size !== ZERO && p.mark > ZERO);
  if (open.length === 0) return null;

  const isLiquidatedAt = (moveFrac) => {
    const factor = direction === 'down' ? sub(ONE, moveFrac) : add(ONE, moveFrac);
    if (factor < ZERO) return true;
    let eq = crossEquity;
    let mm = ZERO;
    for (let i = 0; i < open.length; i += 1) {
      const p = open[i];
      const newMark = mul(p.mark, factor, direction === 'down' ? 'floor' : 'ceil');
      const pnlDelta = mul(p.size, sub(newMark, p.mark), 'floor');
      eq += pnlDelta;
      const ntl = mul(abs(p.size), newMark, 'ceil');
      mm += maintenanceMarginOf(tiersForCoin(p.coin, marketMap), ntl);
    }
    return eq <= mm;
  };

  if (isLiquidatedAt(ZERO)) return ZERO;
  const maxMove = direction === 'down' ? ONE : 2n * ONE;
  if (!isLiquidatedAt(maxMove)) return null;

  let lo = ZERO;
  let hi = maxMove;
  for (let iter = 0; iter < 30; iter += 1) {
    const mid = (lo + hi) / 2n;
    if (isLiquidatedAt(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Nearest correlated move (either all-down or all-up) that liquidates the cross portfolio. */
export function nearestCorrelatedLiqMove(positions, crossEquity, marketMap) {
  const down = correlatedMoveToLiquidation(positions, crossEquity, marketMap, 'down');
  const up = correlatedMoveToLiquidation(positions, crossEquity, marketMap, 'up');
  if (down === null && up === null) return null;
  if (down !== null && (up === null || down <= up)) return { move: down, direction: 'down' };
  return { move: up, direction: 'up' };
}

/**
 * Exact single-market adverse move fraction to liquidation for `targetCoin`, holding all other marks constant.
 * Matches `draft-impact.ts` (`calcLiq`) and `packages/venue-contracts` (`liquidationPriceOf`).
 */
export function singleMarketLiqMove(positions, targetCoin, crossEquity, marketMap) {
  const open = positions.filter((p) => p.size !== ZERO && p.mark > ZERO);
  const target = open.find((p) => p.coin === targetCoin);
  if (!target) return null;

  const direction = target.size > ZERO ? 'down' : 'up';
  let otherMM = ZERO;
  for (let i = 0; i < open.length; i += 1) {
    const p = open[i];
    if (p.coin === targetCoin) continue;
    otherMM += maintenanceMarginOf(tiersForCoin(p.coin, marketMap), mul(abs(p.size), p.mark, 'ceil'));
  }
  const targetTiers = tiersForCoin(targetCoin, marketMap);

  const isLiqAt = (moveFrac) => {
    const factor = direction === 'down' ? sub(ONE, moveFrac) : add(ONE, moveFrac);
    if (factor < ZERO) return true;
    const newMark = mul(target.mark, factor, direction === 'down' ? 'floor' : 'ceil');
    const eq = add(crossEquity, mul(target.size, sub(newMark, target.mark), 'floor'));
    const mm = add(otherMM, maintenanceMarginOf(targetTiers, mul(abs(target.size), newMark, 'ceil')));
    return eq <= mm;
  };

  if (isLiqAt(ZERO)) return { move: ZERO, direction, liqPrice: target.mark };
  const maxMove = direction === 'down' ? ONE : 2n * ONE;
  if (!isLiqAt(maxMove)) return null;

  let lo = ZERO;
  let hi = maxMove;
  for (let iter = 0; iter < 30; iter += 1) {
    const mid = (lo + hi) / 2n;
    if (isLiqAt(mid)) hi = mid;
    else lo = mid;
  }
  const factor = direction === 'down' ? sub(ONE, hi) : add(ONE, hi);
  const liqPrice = mul(target.mark, factor, direction === 'down' ? 'ceil' : 'floor');
  return { move: hi, direction, liqPrice };
}

/**
 * BEST CUT solver: chooses which single open position to shrink by `cutFraction` (e.g. 1/3 or 1/2)
 * to gain the largest safety-distance improvement (new correlated liquidation distance).
 * Charges taker fee + slippage against equity conservatively when comparing candidates.
 */
export function pickBestCut(
  positions,
  crossEquity,
  marketMap,
  { cutFraction = parseDec('0.333333333333333333'), takerFeeBps = 5, slippageBps = 0 } = {},
) {
  const open = positions.filter((p) => p.size !== ZERO && p.mark > ZERO);
  if (open.length === 0) return null;

  const before = nearestCorrelatedLiqMove(open, crossEquity, marketMap);
  const beforeMove = before?.move ?? 2n * ONE;
  let best = null;

  for (let i = 0; i < open.length; i += 1) {
    const p = open[i];
    const cutAbs = mul(abs(p.size), cutFraction, 'ceil');
    if (cutAbs <= ZERO) continue;
    const clampedCut = min(cutAbs, abs(p.size));
    const cutNotional = mul(clampedCut, p.mark, 'ceil');
    const cost = mulBps(cutNotional, takerFeeBps + slippageBps, 'ceil');
    const nextEq = sub(crossEquity, cost);
    const remainingSigned = p.size > ZERO ? sub(p.size, clampedCut) : add(p.size, clampedCut);
    const nextPositions = open.map((x) => (x.coin === p.coin ? { ...x, size: remainingSigned } : x)).filter((x) => x.size !== ZERO);
    const after = nearestCorrelatedLiqMove(nextPositions, nextEq, marketMap);
    const afterMove = after === null ? 2n * ONE : after.move;
    const gain = sub(afterMove, beforeMove);

    if (best === null || afterMove > best.afterMove || (afterMove === best.afterMove && cutNotional < best.cutNotional)) {
      best = {
        coin: p.coin,
        side: p.size > ZERO ? 'long' : 'short',
        cutSize: clampedCut,
        cutFraction,
        cutNotional,
        executionCost: cost,
        beforeMove,
        afterMove,
        gain,
      };
    }
  }
  return best;
}

/** Matches `apps/customer/src/next/base/offer.ts`: more than a tenth of equity is a large loss. */
export function isLargeLoss(lossAbs, equity) {
  if (equity <= ZERO) return true;
  return lossAbs * 10n > equity;
}

const OFFER_AWAY = [
  parseDec('0.0015'),
  parseDec('0.005'),
  parseDec('0.01'),
  parseDec('0.02'),
  parseDec('0.03'),
  parseDec('0.05'),
  parseDec('0.08'),
  parseDec('0.12'),
];
const OFFER_LEAVING = parseDec('0.001');
const OFFER_ENOUGH = parseDec('12.5');

/** Matches `apps/customer/src/next/base/offer.ts` (`stopAway`): 3% or closer when large for equity or past half room. */
export function shieldStopAway(usual, { value, equity, room = null }) {
  const fits = (share) =>
    (room === null || share * 2n <= room) &&
    (value <= ZERO || equity <= ZERO || mul(mul(value, add(share, OFFER_LEAVING), 'ceil'), OFFER_ENOUGH, 'ceil') <= equity);
  const allowed = OFFER_AWAY.filter(fits);
  const pool = allowed.length > 0 ? allowed : [OFFER_AWAY[0]];
  for (let i = pool.length - 1; i >= 0; i -= 1) {
    if (pool[i] <= usual) return pool[i];
  }
  return OFFER_AWAY[0];
}

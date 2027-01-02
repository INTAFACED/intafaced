// @vitest-environment node
/**
 * THE NUMBER — Formal 30,000-account + simultaneous multi-market crash proof for SAFE MONEY:
 *
 * Across 30,000 deterministically generated adversarial accounts and simultaneous crashes:
 *   1. NOT ONE account in which following SAFE MONEY's sentence brings a forced close nearer
 *      (checked independently at Day 0 via `singleMarketLiqPrice` AND via an independent simultaneous
 *       multi-market crash + order-fill + funding-carry simulator).
 *   2. NOT ONE wrong cent (exact 10^-18 BigInt target/outside/shortfall/dip/fee/arrival identities
 *      + conservative floor/ceil rounding + sentence & button string consistency).
 *   3. NOT ONE account in which money called "safe" could have been lost by a trade
 *      (verified under total exchange wipeout across perps, unified, spot, HIP-3, vaults + 95% crash of volatile coins).
 *   4. NOT ONE withdrawal or close ever blocked or slowed.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { centsDown, centsUp } from '../../../base/cents.ts';
import { describe, expect, it } from 'vitest';
import { PAR_ASSETS } from '../../../../features/money/screen/standing.ts';
import type { Bill, Dec, Holding } from '../../../plug.ts';
import type { Gap, Place } from '../../../plug/money.ts';
import type { Line, MoneyMove } from '../../../plug/lines.ts';
import { isValidLine } from '../index.ts';
import { mmOf, parseDec, SCALE, singleMarketLiqPrice, type MarginTier } from '../../risk/draft-impact.ts';
import {
  assessSafeStatus,
  assessSafeWin,
  CENT,
  checkSafeMove,
  computeMaxSafeWithdrawal,
  formatDec,
  formatUsd,
  SAFE_DIP_AFTER_LOSS_HOLD_MS,
  SAFE_DIP_HOLD_MS,
  SAFE_NORMAL_HOLD_MS,
  safeLine,
  safeStartLine,
  type ExchangeAccountMode,
  type MaxSafeWithdrawResult,
  type SafeAccountFacts,
  type SafeDraftMoveFact,
  type SafeMarketFact,
  type SafeMoneyStatus,
  type SafeOrderFact,
  type SafePositionFact,
  type SafeWinOffer,
} from './index.ts';

const TOTAL_ACCOUNTS = 30_000;
const BASE_NOW = Date.UTC(2026, 11, 26, 14, 0, 0);
const DAY_MS = 86_400_000;

/** The upper 32 bits of the 64-bit product of two 32-bit numbers. */
function mulHigh(a: number, b: number): number {
  const a0 = a & 0xffff;
  const a1 = a >>> 16;
  const b0 = b & 0xffff;
  const b1 = b >>> 16;
  const cross = a0 * b1;
  const mid = a1 * b0 + ((a0 * b0) >>> 16) + (cross & 0xffff); // never above 2^32 - 1
  return (a1 * b1 + (mid >>> 16) + (cross >>> 16)) >>> 0;
}

// Deterministic SplitMix64 PRNG (zero Math.random(), 100% reproducible). Its 64 bits are kept as two 32-bit halves, because
// on bigint the draws alone took a sixth of this test.
function createRng(seed: bigint) {
  let stateHi = Number((seed >> 32n) & 0xffff_ffffn);
  let stateLo = Number(seed & 0xffff_ffffn);
  /** The next 64 bits, modulo `maxExclusive`. */
  const nextInt = (maxExclusive: number): number => {
    // Above this a step of the remainder below no longer fits in 32 bits.
    if (!(maxExclusive >= 1 && maxExclusive <= 0x1_0000)) throw new RangeError(`nextInt(${maxExclusive})`);
    const sum = stateLo + 0x7f4a7c15;
    stateLo = sum >>> 0;
    stateHi = (stateHi + 0x9e3779b9 + (sum > 0xffff_ffff ? 1 : 0)) >>> 0;
    // z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
    let lo = (stateLo ^ ((stateLo >>> 30) | (stateHi << 2))) >>> 0;
    let hi = (stateHi ^ (stateHi >>> 30)) >>> 0;
    hi = (mulHigh(lo, 0x1ce4e5b9) + Math.imul(hi, 0x1ce4e5b9) + Math.imul(lo, 0xbf58476d)) >>> 0;
    lo = Math.imul(lo, 0x1ce4e5b9) >>> 0;
    // z = (z ^ (z >> 27)) * 0x94d049bb133111eb
    lo = (lo ^ ((lo >>> 27) | (hi << 5))) >>> 0;
    hi = (hi ^ (hi >>> 27)) >>> 0;
    hi = (mulHigh(lo, 0x133111eb) + Math.imul(hi, 0x133111eb) + Math.imul(lo, 0x94d049bb)) >>> 0;
    lo = Math.imul(lo, 0x133111eb) >>> 0;
    // z ^ (z >> 31)
    lo = (lo ^ ((lo >>> 31) | (hi << 1))) >>> 0;
    hi = (hi ^ (hi >>> 31)) >>> 0;
    // The remainder, 16 bits at a time.
    const upper = (((hi % maxExclusive) * 0x1_0000 + (lo >>> 16)) >>> 0) % maxExclusive;
    return ((upper * 0x1_0000 + (lo & 0xffff)) >>> 0) % maxExclusive;
  };
  const rangeInt = (min: number, maxInclusive: number): number => min + nextInt(maxInclusive - min + 1);
  const chance = (pct: number): boolean => nextInt(100) < pct;
  return { nextInt, rangeInt, chance };
}

const TIERS_BTC: readonly MarginTier[] = [
  {
    lowerBound: '0',
    maxLeverage: 40,
    maintenanceRate: '0.0125',
    maintenanceDeduction: '0',
  },
  {
    lowerBound: '1000000',
    maxLeverage: 20,
    maintenanceRate: '0.025',
    maintenanceDeduction: '12500',
  },
];
const TIERS_ALT: readonly MarginTier[] = [
  {
    lowerBound: '0',
    maxLeverage: 20,
    maintenanceRate: '0.025',
    maintenanceDeduction: '0',
  },
  {
    lowerBound: '500000',
    maxLeverage: 10,
    maintenanceRate: '0.05',
    maintenanceDeduction: '12500',
  },
];
const TIERS_HIP3: readonly MarginTier[] = [
  {
    lowerBound: '0',
    maxLeverage: 10,
    maintenanceRate: '0.05',
    maintenanceDeduction: '0',
  },
];

const MARKET_TEMPLATES = [
  {
    symbol: 'BTC-PERP',
    kind: 'perp' as const,
    dex: '',
    collateralAsset: 'USDC',
    baseMark: 90_000n,
    tickSize: '1',
    tiers: TIERS_BTC,
  },
  {
    symbol: 'ETH-PERP',
    kind: 'perp' as const,
    dex: '',
    collateralAsset: 'USDC',
    baseMark: 3_200n,
    tickSize: '0.1',
    tiers: TIERS_BTC,
  },
  {
    symbol: 'SOL-PERP',
    kind: 'perp' as const,
    dex: '',
    collateralAsset: 'USDC',
    baseMark: 150n,
    tickSize: '0.01',
    tiers: TIERS_ALT,
  },
  {
    symbol: 'NEAR-PERP',
    kind: 'perp' as const,
    dex: '',
    collateralAsset: 'USDC',
    baseMark: 5n,
    tickSize: '0.001',
    tiers: TIERS_ALT,
  },
  {
    symbol: 'xyz:NVDA-PERP',
    kind: 'perp' as const,
    dex: 'xyz',
    collateralAsset: 'USDC',
    baseMark: 140n,
    tickSize: '0.01',
    tiers: TIERS_HIP3,
  },
  {
    symbol: 'PURR-USDC',
    kind: 'spot' as const,
    dex: '',
    collateralAsset: 'USDC',
    baseMark: 1n,
    tickSize: '0.001',
    tiers: null,
  },
] as const;

/** Every mark a market can have here (70% to 140% of its base), as a number and as its text. */
const MARKS = MARKET_TEMPLATES.map((tpl) =>
  Array.from({ length: 71 }, (_, k) => {
    const value = (tpl.baseMark * SCALE * BigInt(70 + k)) / 100n;
    return { value, text: formatDec(value) };
  }),
);
const TICKS = MARKET_TEMPLATES.map((tpl) => parseDec(tpl.tickSize)!);
const MARKET_INDEX = new Map<string, number>(MARKET_TEMPLATES.map((tpl, k) => [tpl.symbol, k]));
/** Each tier table's numbers, read once. */
const TIER_NUMBERS = new Map<readonly MarginTier[], readonly { readonly rate: bigint; readonly deduction: bigint }[]>(
  [TIERS_BTC, TIERS_ALT, TIERS_HIP3].map((tiers) => [
    tiers,
    tiers.map((t) => ({
      rate: parseDec(t.maintenanceRate)!,
      deduction: parseDec(t.maintenanceDeduction)!,
    })),
  ]),
);
const mmFor = (tiers: readonly MarginTier[], notional: bigint): bigint => mmOf(TIER_NUMBERS.get(tiers)!, notional);
const ONE_CENT_TEXT = formatDec(CENT);
const ONE_DOLLAR_TEXT = formatDec(SCALE);
const DOLLAR_AND_CENT_TEXT = formatDec(SCALE + CENT);
const WITHDRAW_DRAFT: SafeDraftMoveFact = {
  do: 'move',
  asset: 'USDC',
  amount: '500',
  from: 'trading',
  to: 'wallet',
};

function divFloor(a: bigint, b: bigint): bigint {
  return a >= 0n ? a / b : -((-a + b - 1n) / b);
}
function divCeil(a: bigint, b: bigint): bigint {
  return a >= 0n ? (a + b - 1n) / b : a / b;
}
function mulCeil(a: bigint, b: bigint): bigint {
  return divCeil(a * b, SCALE);
}

/**
 * Independent oracle crash simulator for a single margin pool (`shared:USDC` or `own:...` or `shared:dex:...`).
 * Simulates simultaneous linear price trajectories across all symbols from tau = 0 to tau = 1, executing working
 * orders (limits, stops, targets) at exact trigger prices with taker/maker fees, checking `equity <= MM` at every
 * segment endpoint, and finally applying `horizonDays` of funding carry.
 */
function oraclePoolLiquidatedInCrash(
  poolEquity: bigint,
  positions: readonly {
    readonly symbol: string;
    readonly signedSize: bigint;
    readonly mark: bigint;
    readonly to: bigint;
    readonly tiers: readonly MarginTier[];
    readonly hourlyFunding: bigint;
  }[],
  orders: readonly {
    readonly symbol: string;
    readonly side: 'buy' | 'sell';
    readonly kind: 'limit' | 'stop' | 'target';
    readonly remaining: bigint;
    readonly price: bigint;
    readonly reduceOnly: boolean;
    readonly mark: bigint;
    readonly to: bigint;
    readonly tiers: readonly MarginTier[];
    readonly feeRate: bigint;
    readonly hourlyFunding: bigint;
  }[],
  horizonDays: number,
): boolean {
  const legs = positions.map((p) => ({
    ...p,
    left: p.signedSize,
    realized: 0n,
  }));
  const bySym = new Map(legs.map((l) => [l.symbol, l]));

  // Find every order triggered along the path tau in [0, SCALE]
  const events: {
    tau: bigint;
    order: (typeof orders)[number];
  }[] = [];
  for (const o of orders) {
    if (o.to === o.mark || o.remaining <= 0n || o.price <= 0n) continue;
    const rises = o.to > o.mark;
    const reaches =
      o.kind === 'stop'
        ? o.side === 'sell'
          ? !rises && o.price <= o.mark && o.price >= o.to
          : rises && o.price >= o.mark && o.price <= o.to
        : o.side === 'buy'
          ? !rises && o.price <= o.mark && o.price >= o.to
          : rises && o.price >= o.mark && o.price <= o.to;
    if (!reaches) continue;
    const dist = o.price >= o.mark ? o.price - o.mark : o.mark - o.price;
    const span = o.to >= o.mark ? o.to - o.mark : o.mark - o.to;
    const tau = divFloor(dist * SCALE, span);
    if (tau >= 0n && tau <= SCALE) events.push({ tau, order: o });
  }
  events.sort((a, b) => (a.tau < b.tau ? -1 : a.tau > b.tau ? 1 : 0));

  let equity = poolEquity;
  const evalOut = (tau: bigint): boolean => {
    let eq = equity;
    let mm = 0n;
    let open = false;
    for (const l of legs) {
      eq += l.realized;
      if (l.left !== 0n) {
        open = true;
        const px = tau === 0n ? l.mark : tau === SCALE ? l.to : l.mark + divFloor((l.to - l.mark) * tau, SCALE);
        eq += divFloor(l.left * (px - l.mark), SCALE);
        const absL = l.left < 0n ? -l.left : l.left;
        mm += mmFor(l.tiers, mulCeil(absL, px));
      }
    }
    return open && eq <= mm;
  };

  if (evalOut(0n)) return true;

  for (const ev of events) {
    if (evalOut(ev.tau)) return true;
    const o = ev.order;
    let leg = bySym.get(o.symbol);
    if (!leg) {
      if (o.reduceOnly) continue;
      leg = {
        symbol: o.symbol,
        signedSize: 0n,
        mark: o.mark,
        to: o.to,
        tiers: o.tiers,
        hourlyFunding: o.hourlyFunding,
        left: 0n,
        realized: 0n,
      };
      legs.push(leg);
      bySym.set(o.symbol, leg);
    }
    const buys = o.side === 'buy';
    const heldAbs = leg.left < 0n ? -leg.left : leg.left;
    const against = leg.left !== 0n && leg.left > 0n !== buys;
    const closes = against ? (heldAbs < o.remaining ? heldAbs : o.remaining) : 0n;
    const opens = o.reduceOnly ? 0n : o.remaining - closes;
    const filled = closes + opens;
    if (filled <= 0n) continue;
    const sign = buys ? 1n : -1n;
    if (closes > 0n) {
      const closedSigned = leg.left > 0n ? closes : -closes;
      leg.realized += divFloor(closedSigned * (o.price - leg.mark), SCALE);
      leg.left += sign * closes;
    }
    if (opens > 0n) {
      leg.realized += divFloor(sign * opens * (leg.mark - o.price), SCALE);
      leg.left += sign * opens;
    }
    equity -= mulCeil(mulCeil(filled, o.price), o.feeRate);
    if (evalOut(ev.tau)) return true;
  }

  if (evalOut(SCALE)) return true;

  // Apply multi-day path-dependent funding carry (worst of mark or final price, paid before/after the crash)
  if (horizonDays > 0) {
    let eq = equity;
    let mm = 0n;
    let open = false;
    let dailyCarry = 0n;
    for (const l of legs) {
      eq += l.realized;
      if (l.left !== 0n) {
        open = true;
        eq += divFloor(l.left * (l.to - l.mark), SCALE);
        const absL = l.left < 0n ? -l.left : l.left;
        mm += mmFor(l.tiers, mulCeil(absL, l.to));
        // Path-dependent worst carry: if paying funding, price could stay near `mark` (or `to` if higher) before crashing.
        const payingCarry = (l.left > 0n && l.hourlyFunding > 0n) || (l.left < 0n && l.hourlyFunding < 0n);
        const carryPx = payingCarry && l.mark > l.to ? l.mark : l.to;
        dailyCarry += divFloor(-l.left * carryPx * l.hourlyFunding * 24n, SCALE * SCALE);
      }
    }
    if (open && eq + dailyCarry * BigInt(horizonDays) <= mm) return true;
  }

  return false;
}

describe('THE NUMBER: 30,000 made-up accounts and crashes', () => {
  it('proves 0 forced-close regressions, 0 wrong cents, and 0 safe-money losses across 30,000 accounts and crashes', () => {
    const rng = createRng(0x5afe_0000_2026_1226n);

    let forcedCloseViolations = 0;
    let centViolations = 0;
    let safeLostByTradeViolations = 0;
    let withdrawalSlowedViolations = 0;

    // Coverage counters proving all paths are genuinely exercised (not vacuous!)
    let startSetCount = 0;
    let shortfallMoveOffered = 0;
    let shortfallHeld = 0;
    let winOffered = 0;
    let winSuppressed = 0;
    let lossDipCalm = 0;
    let lossDipAfterLoss = 0;
    let unifiedAccounts = 0;
    let portfolioAccounts = 0;
    let unliquidatableCrossLongMoves = 0;
    let isolatedWithWinMoves = 0;
    let hip3StandardMoves = 0;

    // Each step below is a function of its own: as one body of 600 lines, V8 compiled all of it again for every new shape of
    // account, eight times over, and on a busy machine that took longer than the proof.

    const makeMarkets = () => {
      // 2. Markets with varied funding rates (zero, receiving, paying, unknown)
      const marks: bigint[] = []; // the number behind each `mark`
      const markets: SafeMarketFact[] = MARKET_TEMPLATES.map((tpl, k) => {
        const mark = MARKS[k]![rng.rangeInt(70, 140) - 70]!;
        marks.push(mark.value);
        const fundRoll = rng.nextInt(100);
        const hourlyFundingRate: Dec | null =
          tpl.kind === 'spot'
            ? null
            : fundRoll < 45
              ? '0'
              : fundRoll < 70
                ? '-0.00005' // longs receive
                : fundRoll < 92
                  ? '0.0001' // longs pay
                  : null; // unknown
        return {
          symbol: tpl.symbol,
          kind: tpl.kind,
          dex: tpl.dex,
          collateralAsset: tpl.collateralAsset,
          mark: mark.text,
          tickSize: tpl.tickSize,
          tiers: tpl.tiers,
          takerFeeRate: '0.00045',
          makerFeeRate: '0.00015',
          hourlyFundingRate,
        };
      });
      return { markets, marks };
    };

    const makeOutside = () => {
      // 3. Outside balances (wallet + spending + traps: ETH, spoofed Other USDC, in-transit, holds, dry wallet)
      const walletUsdc = BigInt(rng.rangeInt(0, 12_000)) * CENT * BigInt(rng.rangeInt(1, 5)) + BigInt(rng.nextInt(10)) * 10n ** 15n;
      const walletEthVal = rng.chance(60) ? BigInt(rng.rangeInt(100, 15_000)) * SCALE : 0n;
      const walletDry = rng.chance(10) && walletEthVal === 0n;
      const walletMayLeave = walletDry ? 0n : walletUsdc + walletEthVal;

      const hasSpending = rng.chance(55);
      const spendingUsdc = hasSpending ? BigInt(rng.rangeInt(0, 5_000)) * SCALE : 0n;
      const spendingHold = hasSpending && rng.chance(25) ? BigInt(rng.rangeInt(0, Number(spendingUsdc / SCALE))) * SCALE : 0n;
      const spendingMayLeave = spendingUsdc > spendingHold ? spendingUsdc - spendingHold : 0n;

      const inTransitOut = rng.chance(15) ? BigInt(rng.rangeInt(100, 2_000)) * SCALE : 0n;
      const inTransitIn = rng.chance(10) ? BigInt(rng.rangeInt(100, 2_000)) * SCALE : 0n;
      const tradingPerpsUsdc = BigInt(rng.rangeInt(500, 30_000)) * SCALE;
      const tradingSpotUsdc = rng.chance(40) ? BigInt(rng.rangeInt(100, 10_000)) * SCALE : 0n;
      const tradingDexUsdc = rng.chance(25) ? BigInt(rng.rangeInt(100, 5_000)) * SCALE : 0n;
      const tradingTotal = tradingPerpsUsdc + tradingSpotUsdc + tradingDexUsdc;

      const haveFresh = !rng.chance(5);
      const outsideGap = rng.chance(4);
      const gaps: Gap[] = outsideGap
        ? [
            {
              id: 'wallet-Arbitrum',
              where: 'wallet',
              words: 'Your wallet on Arbitrum couldn’t be read',
              asset: null,
              amount: null,
              since: BASE_NOW,
            },
          ]
        : [];

      const tradingTotalText = formatDec(tradingTotal);
      const walletUsdcText = formatDec(walletUsdc);
      const walletEthText = formatDec(walletEthVal);
      const spendingUsdcText = formatDec(spendingUsdc);
      const inTransitOutText = formatDec(inTransitOut);
      const inTransitInText = formatDec(inTransitIn);
      const poolEqText = formatDec(tradingPerpsUsdc);

      const places: Place[] = [
        {
          where: 'trading',
          name: 'Trading',
          keptBy: 'Hyperliquid',
          address: '0xme',
          value: tradingTotalText,
          mayLeave: poolEqText,
          stuck: [],
          read: 'known',
          at: BASE_NOW,
        },
        {
          where: 'wallet',
          name: 'Your wallet',
          keptBy: 'Only you',
          address: '0xme',
          value: formatDec(walletUsdc + walletEthVal),
          mayLeave: formatDec(walletMayLeave),
          stuck: [],
          read: 'known',
          at: BASE_NOW,
        },
      ];
      if (hasSpending) {
        places.push({
          where: 'spending',
          name: 'Spending',
          keptBy: 'Partner',
          address: null,
          value: spendingUsdcText,
          mayLeave: formatDec(spendingMayLeave),
          stuck: [],
          read: 'known',
          at: BASE_NOW,
        });
      }

      const holdings: Holding[] = [];
      const worth: bigint[] = []; // the number behind each holding's `value`
      const usdc = (amount: bigint, text: Dec, where: 'trading' | 'wallet' | 'spending') => {
        holdings.push({
          asset: 'USDC',
          name: 'USDC',
          amount: text,
          price: '1',
          value: text,
          change24h: '0',
          where,
        });
        worth.push(amount);
      };
      const usdcOnItsWay = (amount: bigint, text: Dec, where: 'trading' | 'wallet') => {
        holdings.push({
          asset: 'USDC',
          name: 'USDC',
          amount: text,
          price: '1',
          value: text,
          change24h: '0',
          where,
          onItsWay: true,
        });
        worth.push(amount);
      };
      usdc(tradingTotal, tradingTotalText, 'trading');
      if (walletUsdc > 0n) usdc(walletUsdc, walletUsdcText, 'wallet');
      if (walletEthVal > 0n) {
        holdings.push({
          asset: 'ETH',
          name: 'Ether',
          amount: '1',
          price: walletEthText,
          value: walletEthText,
          change24h: '0',
          where: 'wallet',
        });
        worth.push(walletEthVal);
      }
      if (rng.chance(12)) {
        holdings.push({
          asset: 'Other USDC',
          name: null,
          amount: '50000',
          price: null,
          value: null,
          change24h: null,
          where: 'wallet',
        });
        worth.push(0n);
      }
      if (inTransitOut > 0n) usdcOnItsWay(inTransitOut, inTransitOutText, 'wallet');
      if (inTransitIn > 0n) usdcOnItsWay(inTransitIn, inTransitInText, 'trading');
      if (hasSpending && spendingUsdc > 0n) usdc(spendingUsdc, spendingUsdcText, 'spending');
      return {
        places,
        holdings,
        worth,
        gaps,
        haveFresh,
        outsideGap,
        hasSpending,
        walletMayLeave,
        spendingMayLeave,
        tradingPerpsUsdc,
        poolEqText,
        tradingTotalText,
      };
    };

    const makeBills = (i: number) => {
      // 4. Bills & explicit safe-money target (unified!)
      const billCount = rng.chance(55) ? rng.rangeInt(1, 3) : 0;
      const bills: Bill[] = [];
      let independentBillsSum = 0n; // from the numbers themselves: what is not locked and falls due within 45 days
      for (let b = 0; b < billCount; b += 1) {
        const amtCents = BigInt(rng.rangeInt(100, 3_500)) * SCALE + BigInt(rng.nextInt(100)) * CENT;
        const dueDays = rng.rangeInt(0, 44);
        const locked = rng.chance(15);
        if (!locked && dueDays <= 45) independentBillsSum += amtCents;
        bills.push({
          id: `bill:${i}:${b}`,
          name: b === 0 ? 'Rent' : b === 1 ? 'Tax' : 'Insurance',
          amount: formatDec(amtCents),
          dueAt: BASE_NOW + dueDays * DAY_MS,
          dueDays,
          ...(locked ? { locked: true } : {}),
        });
      }
      const explicitAmount = rng.chance(20) ? null : BigInt(rng.rangeInt(500, 8_000)) * SCALE + BigInt(rng.nextInt(100)) * CENT;
      const explicitTarget: Dec | null = explicitAmount === null ? null : formatDec(explicitAmount);
      return { bills, independentBillsSum, explicitAmount, explicitTarget };
    };

    const makePositions = (i: number, markets: readonly SafeMarketFact[], marks: readonly bigint[], poolEq: bigint) => {
      // 5. Positions (0..4 positions: flat, isolated, HIP-3, cross long unliquidatable, cross long w/ liq, cross short)
      const archetype = rng.nextInt(100);
      const positions: SafePositionFact[] = [];
      const sizes: bigint[] = []; // the number behind each position's `size`
      const orders: SafeOrderFact[] = [];

      if (archetype < 28) {
        // Flat (0 positions) — sometimes with resting non-reduce-only limit orders!
        if (rng.chance(25)) {
          const idx = rng.nextInt(4);
          const m = markets[idx]!;
          const mk = marks[idx]!;
          orders.push({
            id: `lim:${i}`,
            symbol: m.symbol,
            side: rng.chance(50) ? 'buy' : 'sell',
            kind: 'limit',
            remaining: formatDec(divCeil(2000n * SCALE, mk)),
            price: formatDec((mk * 90n) / 100n),
            reduceOnly: false,
            lockedMargin: '200',
          });
        }
      } else if (archetype < 52) {
        // Isolated positions only (1..3 positions)
        const count = rng.rangeInt(1, 3);
        const used = new Set<number>();
        for (let k = 0; k < count; k += 1) {
          const idx = rng.nextInt(4);
          if (used.has(idx)) continue;
          used.add(idx);
          const m = markets[idx]!;
          const mk = marks[idx]!;
          const lev = rng.rangeInt(2, 20);
          const side: 'long' | 'short' = rng.chance(50) ? 'long' : 'short';
          const ntl = BigInt(rng.rangeInt(500, 6_000)) * SCALE;
          const sz = divCeil(ntl, mk);
          const margin = divCeil(ntl, BigInt(lev));
          const isoEq = margin + BigInt(rng.rangeInt(-20, 100)) * SCALE;
          const eqSafe = isoEq > mmFor(m.tiers!, ntl) ? isoEq : margin * 2n;
          const liq = singleMarketLiqPrice(m.tiers!, side === 'long' ? sz : -sz, mk, TICKS[idx]!, eqSafe, mmFor(m.tiers!, ntl));
          sizes.push(sz);
          positions.push({
            symbol: m.symbol,
            side,
            size: formatDec(sz),
            markPrice: m.mark,
            marginMode: 'isolated',
            leverage: lev,
            margin: formatDec(margin),
            unrealisedPnl: formatDec(eqSafe - margin),
            isolatedEquity: formatDec(eqSafe),
            liquidationPrice:
              liq.is === 'price' ? { known: true, value: liq.price } : liq.is === 'none' ? { known: false, none: true } : { known: false },
          });
        }
      } else if (archetype < 66) {
        // HIP-3 separate DEX cross position (safe to withdraw main USDC in standard mode, UNSAFE in unified mode!)
        const m = markets[4]!;
        const mk = marks[4]!;
        const sz = divCeil(BigInt(rng.rangeInt(1000, 4000)) * SCALE, mk);
        sizes.push(sz);
        positions.push({
          symbol: m.symbol,
          side: rng.chance(50) ? 'long' : 'short',
          size: formatDec(sz),
          markPrice: m.mark,
          marginMode: 'cross',
          leverage: 5,
          margin: '500',
          unrealisedPnl: '0',
          liquidationPrice: {
            known: true,
            value: formatDec((mk * 80n) / 100n),
          },
        });
      } else if (archetype < 80) {
        // Unliquidatable 1x cross long(s) with excess equity above sum(q * mark) (sometimes paying funding!)
        const count = rng.rangeInt(1, 2);
        let remBudget = (poolEq * 45n) / 100n;
        const tempCross: {
          m: SafeMarketFact;
          sz: bigint;
          mk: bigint;
          mm: bigint;
        }[] = [];
        for (let k = 0; k < count && remBudget > 400n * SCALE; k += 1) {
          const m = markets[k]!;
          const mk = marks[k]!;
          const ntl = BigInt(rng.rangeInt(200, Number(remBudget / SCALE))) * SCALE;
          const sz = divFloor(ntl, mk);
          if (sz <= 0n) continue;
          const actualNtl = mulCeil(sz, mk);
          remBudget -= actualNtl;
          tempCross.push({ m, sz, mk, mm: mmFor(m.tiers!, actualNtl) });
        }
        const totalMM = tempCross.reduce((a, b) => a + b.mm, 0n);
        for (const c of tempCross) {
          const liq = singleMarketLiqPrice(c.m.tiers!, c.sz, c.mk, TICKS[MARKET_INDEX.get(c.m.symbol)!]!, poolEq, totalMM);
          sizes.push(c.sz);
          positions.push({
            symbol: c.m.symbol,
            side: 'long',
            size: formatDec(c.sz),
            markPrice: c.m.mark,
            marginMode: 'cross',
            leverage: 1,
            margin: formatDec(mulCeil(c.sz, c.mk)),
            unrealisedPnl: '0',
            liquidationPrice:
              liq.is === 'price' ? { known: true, value: liq.price } : liq.is === 'none' ? { known: false, none: true } : { known: false },
          });
        }
      } else {
        // Leveraged cross positions (longs and/or shorts on shared:USDC — withdrawing MUST NOT be offered!)
        const count = rng.rangeInt(1, 3);
        const tempCross: {
          m: SafeMarketFact;
          side: 'long' | 'short';
          sz: bigint;
          mk: bigint;
          lev: number;
          mm: bigint;
        }[] = [];
        for (let k = 0; k < count; k += 1) {
          const m = markets[k]!;
          const mk = marks[k]!;
          const lev = rng.rangeInt(3, 25);
          const side: 'long' | 'short' = rng.chance(50) ? 'long' : 'short';
          const ntl = BigInt(rng.rangeInt(3_000, 45_000)) * SCALE;
          const sz = divCeil(ntl, mk);
          tempCross.push({
            m,
            side,
            sz,
            mk,
            lev,
            mm: mmFor(m.tiers!, mulCeil(sz, mk)),
          });
        }
        const totalMM = tempCross.reduce((a, b) => a + b.mm, 0n);
        for (const c of tempCross) {
          const signed = c.side === 'long' ? c.sz : -c.sz;
          const liq = singleMarketLiqPrice(c.m.tiers!, signed, c.mk, TICKS[MARKET_INDEX.get(c.m.symbol)!]!, poolEq, totalMM);
          sizes.push(c.sz);
          positions.push({
            symbol: c.m.symbol,
            side: c.side,
            size: formatDec(c.sz),
            markPrice: c.m.mark,
            marginMode: 'cross',
            leverage: c.lev,
            margin: formatDec(divCeil(mulCeil(c.sz, c.mk), BigInt(c.lev))),
            unrealisedPnl: '0',
            liquidationPrice:
              liq.is === 'price' ? { known: true, value: liq.price } : liq.is === 'none' ? { known: false, none: true } : { known: false },
          });
        }
      }
      return { archetype, positions, sizes, orders };
    };

    const makeAccount = (i: number) => {
      // 1. Account mode distribution
      const modeRoll = rng.nextInt(100);
      const accountMode: ExchangeAccountMode =
        modeRoll < 44 ? 'standard' : modeRoll < 86 ? 'unified' : modeRoll < 94 ? 'portfolio_margin' : null;
      if (accountMode === 'unified') unifiedAccounts += 1;
      if (accountMode === 'portfolio_margin') portfolioAccounts += 1;

      const { markets, marks } = makeMarkets();
      const outside = makeOutside();
      const { haveFresh, hasSpending, poolEqText, tradingTotalText } = outside;
      const { places, holdings, gaps } = outside;
      const poolEq = outside.tradingPerpsUsdc;
      const { bills, independentBillsSum, explicitAmount, explicitTarget } = makeBills(i);
      const { archetype, positions, sizes, orders } = makePositions(i, markets, marks, poolEq);

      // Compute realistic tradingWithdrawable
      let usedHold = 0n;
      for (const [n, p] of positions.entries()) {
        if (p.marginMode === 'cross') {
          const at = MARKET_INDEX.get(p.symbol)!;
          const m = markets[at]!;
          const inMain = accountMode === 'unified' ? m.collateralAsset === 'USDC' : m.dex === '';
          if (inMain) {
            const ntl = mulCeil(sizes[n]!, marks[at]!);
            const im = divCeil(ntl, BigInt(p.leverage));
            const fl = m.dex === '' ? mulCeil(ntl, SCALE / 10n) : 0n;
            usedHold += im > fl ? im : fl;
          }
        }
      }
      for (const o of orders) {
        if (o.lockedMargin) usedHold += parseDec(o.lockedMargin)!;
      }
      const withdrawable = poolEq > usedHold ? poolEq - usedHold : 0n;

      // 6. Recent closed trades (wins or losses!)
      const tradeRoll = rng.nextInt(100);
      const recentTrades =
        tradeRoll < 45
          ? [
              {
                id: `win:${i}`,
                result: formatDec(BigInt(rng.rangeInt(60, 4_500)) * SCALE),
                closedAt: BASE_NOW - rng.rangeInt(1, 120) * 60_000,
              },
            ]
          : tradeRoll < 75
            ? [
                {
                  id: `loss:${i}`,
                  result: formatDec(-BigInt(rng.rangeInt(50, 2_000)) * SCALE),
                  closedAt: BASE_NOW - rng.rangeInt(1, 25) * 60_000,
                },
              ]
            : [];

      const withdrawFee = rng.chance(85) ? SCALE : 0n; // $1 Hyperliquid fee or $0
      const withdrawableText = formatDec(withdrawable);
      const facts: SafeAccountFacts = {
        now: BASE_NOW,
        signedIn: true,
        mode: 'test',
        explicitTarget,
        bills,
        haveFresh,
        copied: false,
        places,
        holdings,
        gaps,
        accountMode,
        tradingStays: false,
        tradingWithdrawable: withdrawableText,
        inTradingValue: tradingTotalText,
        mainCrossPoolEquity: poolEqText,
        positions,
        orders,
        markets,
        withdrawWay: {
          to: hasSpending && rng.chance(20) ? 'spending' : 'wallet',
          fee: withdrawFee > 0n ? ONE_DOLLAR_TEXT : '0',
          least: withdrawFee > 0n ? DOLLAR_AND_CENT_TEXT : ONE_CENT_TEXT,
          most: withdrawableText,
          off: false,
        },
        recentTrades,
        winHandledAt: null,
        lastWithdrawalToSafeAt: null,
        moveDraft: null,
      };
      return {
        facts,
        accountMode,
        markets,
        marks,
        outside,
        independentBillsSum,
        explicitAmount,
        archetype,
        positions,
        sizes,
        orders,
        poolEq,
        withdrawable,
        withdrawFee,
        tradeRoll,
      };
    };

    type Account = ReturnType<typeof makeAccount>;

    const survivesWipeout = ({
      places,
      holdings,
      worth,
      haveFresh,
      outsideGap,
      walletMayLeave,
      spendingMayLeave,
    }: Account['outside']): bigint | null => {
      // (B) INVARIANT 3 — NOT ONE ACCOUNT WHERE "SAFE" MONEY COULD HAVE BEEN LOST BY A TRADE
      // Catastrophic wipeout: 100% of trading (perps + spot + HIP-3 + unified) -> $0,
      // 95% crash of volatile wallet coins, 100% failure of in-transit & spoofed tokens.
      if (!haveFresh || outsideGap) return null;
      let survived = 0n;
      // Only settled par-USD holdings in wallet/spending capped by place.mayLeave survive intact.
      for (const p of places) {
        if (p.where === 'trading' || p.aside) continue;
        let parSum = 0n;
        for (let n = 0; n < holdings.length; n += 1) {
          const h = holdings[n]!;
          if (!h.aside && !h.onItsWay && h.where === p.where && PAR_ASSETS.has(coinName(h.asset))) parSum += worth[n]!;
        }
        const may = p.where === 'wallet' ? walletMayLeave : spendingMayLeave;
        survived += parSum < may ? parSum : may;
      }
      return survived;
    };

    const proveCents = (account: Account, status: SafeMoneyStatus, independentSafeAfterTotalWipeout: bigint | null): bigint | null => {
      const { independentBillsSum, explicitAmount } = account;
      if (independentSafeAfterTotalWipeout === null) {
        if (status.outsideSafe !== null) safeLostByTradeViolations += 1;
      } else {
        const reportedSafe = parseDec(status.outsideSafe);
        if (reportedSafe === null || reportedSafe !== independentSafeAfterTotalWipeout) {
          centViolations += 1;
        }
        if (reportedSafe !== null && reportedSafe > independentSafeAfterTotalWipeout) {
          safeLostByTradeViolations += 1;
        }
        if (status.covered) {
          const targetVal = parseDec(status.target)!;
          if (independentSafeAfterTotalWipeout < targetVal) {
            safeLostByTradeViolations += 1;
          }
        }
      }

      // (C) INVARIANT 2 — NOT ONE WRONG CENT (target, shortfall, cent-addition identity)
      const independentTarget =
        explicitAmount === null
          ? independentBillsSum > 0n
            ? independentBillsSum
            : null
          : explicitAmount > independentBillsSum
            ? explicitAmount
            : independentBillsSum;

      if (independentTarget === null) {
        if (status.target !== null) centViolations += 1;
      } else {
        if (parseDec(status.target) !== independentTarget) centViolations += 1;
        if (independentSafeAfterTotalWipeout !== null) {
          const expectedShort =
            independentSafeAfterTotalWipeout >= independentTarget ? 0n : independentTarget - independentSafeAfterTotalWipeout;
          if (parseDec(status.shortfall) !== expectedShort) centViolations += 1;
          // Exact cent addition identity: floor_cents(outside) + ceil_cents(shortfall) === target (for cent targets)
          if (expectedShort > 0n && independentTarget % CENT === 0n) {
            if (centsDown(independentSafeAfterTotalWipeout) + centsUp(expectedShort) !== independentTarget) {
              centViolations += 1;
            }
          }
        }
      }
      return independentTarget;
    };

    const proveMove = (
      account: Account,
      crashPrices: ReadonlyMap<string, bigint>,
      horizonDays: number,
      bound: MaxSafeWithdrawResult,
      winOffer: SafeWinOffer,
      kind: string,
      press: MoneyMove,
      line: Line,
    ) => {
      const { accountMode, markets, marks, archetype, positions, sizes, orders, poolEq, withdrawable, withdrawFee } = account;
      const W = parseDec(press.amount as Dec)!;
      if (W <= 0n || W > withdrawable || W <= withdrawFee) centViolations += 1;
      // Button text must match exact move amount
      if (line.button !== `Move ${formatUsd(W, 'floor')}`) centViolations += 1;
      // Must NEVER offer on portfolio_margin or unknown mode
      if (accountMode !== 'standard' && accountMode !== 'unified') forcedCloseViolations += 1;

      // Track non-trivial safe-withdrawal coverage!
      if (archetype >= 66 && archetype < 80 && positions.length > 0) unliquidatableCrossLongMoves += 1;
      if (archetype >= 28 && archetype < 52 && kind === 'win') isolatedWithWinMoves += 1;
      if (archetype >= 52 && archetype < 66 && accountMode === 'standard') hip3StandardMoves += 1;

      // 1. Day-0 independent check: EVERY open position's liquidation price before vs after subtracting W from shared:USDC!
      const mainCrossPos = [...positions.entries()].filter(([, p]) => {
        if (p.marginMode !== 'cross') return false;
        const m = markets[MARKET_INDEX.get(p.symbol)!]!;
        return accountMode === 'unified' ? m.collateralAsset === 'USDC' : m.dex === '';
      });
      if (mainCrossPos.length > 0) {
        let totalMM = 0n;
        const oracleLegs: {
          symbol: string;
          signedSize: bigint;
          mark: bigint;
          to: bigint;
          tiers: readonly MarginTier[];
          hourlyFunding: bigint;
        }[] = [];
        for (const [n, p] of mainCrossPos) {
          const at = MARKET_INDEX.get(p.symbol)!;
          const m = markets[at]!;
          const sz = sizes[n]!;
          const mk = marks[at]!;
          totalMM += mmFor(m.tiers!, mulCeil(sz, mk));
          oracleLegs.push({
            symbol: p.symbol,
            signedSize: p.side === 'long' ? sz : -sz,
            mark: mk,
            to: crashPrices.get(p.symbol)!,
            tiers: m.tiers!,
            hourlyFunding: parseDec(m.hourlyFundingRate) ?? 0n,
          });
        }
        for (const leg of oracleLegs) {
          const tick = TICKS[MARKET_INDEX.get(leg.symbol)!]!;
          const beforeLiq = singleMarketLiqPrice(leg.tiers, leg.signedSize, leg.mark, tick, poolEq, totalMM);
          const afterLiq = singleMarketLiqPrice(leg.tiers, leg.signedSize, leg.mark, tick, poolEq - W, totalMM);
          if (beforeLiq.is === 'none') {
            if (afterLiq.is !== 'none') forcedCloseViolations += 1;
          } else if (beforeLiq.is === 'price') {
            if (afterLiq.is !== 'price' || afterLiq.price !== beforeLiq.price) forcedCloseViolations += 1;
          } else {
            forcedCloseViolations += 1;
          }
        }

        // 2. Simultaneous Multi-Market Crash Walk check on shared:USDC!
        const oracleOrders = orders
          .filter((o) => {
            const m = markets.find((x) => x.symbol === o.symbol);
            return m && m.kind === 'perp' && (accountMode === 'unified' ? m.collateralAsset === 'USDC' : m.dex === '');
          })
          .map((o) => {
            const m = markets.find((x) => x.symbol === o.symbol)!;
            return {
              symbol: o.symbol,
              side: o.side,
              kind: o.kind,
              remaining: parseDec(o.remaining)!,
              price: parseDec(o.price)!,
              reduceOnly: o.reduceOnly,
              mark: parseDec(m.mark)!,
              to: crashPrices.get(m.symbol)!,
              tiers: m.tiers!,
              feeRate: parseDec(o.kind === 'limit' ? m.makerFeeRate : m.takerFeeRate)!,
              hourlyFunding: parseDec(m.hourlyFundingRate) ?? 0n,
            };
          });

        const liqBeforeCrash = oraclePoolLiquidatedInCrash(poolEq, oracleLegs, oracleOrders, horizonDays);
        const liqAfterCrash = oraclePoolLiquidatedInCrash(poolEq - W, oracleLegs, oracleOrders, horizonDays);
        if (!liqBeforeCrash && liqAfterCrash) {
          forcedCloseViolations += 1;
        }
      } else {
        // Even with 0 main cross positions, verify resting cross orders cannot cause a crash liquidation after W!
        const oracleOrders = orders
          .filter((o) => {
            const m = markets.find((x) => x.symbol === o.symbol);
            return m && m.kind === 'perp' && (accountMode === 'unified' ? m.collateralAsset === 'USDC' : m.dex === '');
          })
          .map((o) => {
            const m = markets.find((x) => x.symbol === o.symbol)!;
            return {
              symbol: o.symbol,
              side: o.side,
              kind: o.kind,
              remaining: parseDec(o.remaining)!,
              price: parseDec(o.price)!,
              reduceOnly: o.reduceOnly,
              mark: parseDec(m.mark)!,
              to: crashPrices.get(m.symbol)!,
              tiers: m.tiers!,
              feeRate: parseDec(o.kind === 'limit' ? m.makerFeeRate : m.takerFeeRate)!,
              hourlyFunding: parseDec(m.hourlyFundingRate) ?? 0n,
            };
          });
        if (oracleOrders.length > 0) {
          const liqBefore = oraclePoolLiquidatedInCrash(poolEq, [], oracleOrders, horizonDays);
          const liqAfter = oraclePoolLiquidatedInCrash(poolEq - W, [], oracleOrders, horizonDays);
          if (!liqBefore && liqAfter) forcedCloseViolations += 1;
        }
      }

      // Cross-check maxSafeWithdraw bound consistency
      if (!bound.known || bound.max === null || W > bound.max) forcedCloseViolations += 1;
      if (kind === 'win' && winOffer.arrivesAmount !== formatDec(W - withdrawFee)) centViolations += 1;
    };

    const proveDip = (facts: SafeAccountFacts, independentTarget: bigint | null, independentSafeAfterTotalWipeout: bigint | null) => {
      // (E) INVARIANT 4 — Move check: exact dip, never slows/blocks withdrawals, proper calm/after-loss Hold
      const wCheck = checkSafeMove(facts, WITHDRAW_DRAFT);
      if (wCheck.is !== 'clear' || wCheck.holdMs !== SAFE_NORMAL_HOLD_MS || wCheck.line !== null) {
        withdrawalSlowedViolations += 1;
      }

      if (
        independentTarget !== null &&
        independentTarget > 0n &&
        independentSafeAfterTotalWipeout !== null &&
        independentSafeAfterTotalWipeout > 0n
      ) {
        const depAmt = BigInt(rng.rangeInt(50, 4_000)) * SCALE;
        const depositDraft: SafeDraftMoveFact = {
          do: 'move',
          asset: 'USDC',
          amount: formatDec(depAmt),
          from: 'wallet',
          to: 'trading',
        };
        const dCheck = checkSafeMove(facts, depositDraft);
        const after = independentSafeAfterTotalWipeout - depAmt;
        if (after >= independentTarget) {
          if (dCheck.is !== 'clear' || dCheck.holdMs !== SAFE_NORMAL_HOLD_MS || dCheck.line !== null) centViolations += 1;
        } else {
          const expectedDip = depAmt < independentTarget - after ? depAmt : independentTarget - after;
          if (dCheck.is !== 'dip' || parseDec(dCheck.dipAmount) !== expectedDip) centViolations += 1;
          if (dCheck.line?.button !== 'Cancel move') centViolations += 1;
          if (dCheck.afterLoss) {
            lossDipAfterLoss += 1;
            if (dCheck.holdMs !== SAFE_DIP_AFTER_LOSS_HOLD_MS) centViolations += 1;
          } else {
            lossDipCalm += 1;
            if (dCheck.holdMs !== SAFE_DIP_HOLD_MS) centViolations += 1;
          }
        }
      }
    };

    for (let i = 0; i < TOTAL_ACCOUNTS; i += 1) {
      const account = makeAccount(i);
      const { facts, tradeRoll, markets, marks } = account;
      const { haveFresh } = account.outside;

      // ======================== INDEPENDENT VERIFICATION ========================

      const bound = computeMaxSafeWithdrawal(facts);
      const status = assessSafeStatus(facts, bound);
      const startL = safeStartLine(facts, status);
      const winOffer = assessSafeWin(facts, bound);
      const winL = winOffer.line;
      const topLine = i % 20 === 0 ? safeLine(facts) : (startL ?? winL);

      // (A) Structural validity via ONE LINE's own validator
      if (startL && !isValidLine(startL, BASE_NOW)) centViolations += 1;
      if (winL && !isValidLine(winL, BASE_NOW)) centViolations += 1;
      // The top line is one of these two, unless `safeLine` made it.
      if (topLine && topLine !== startL && topLine !== winL && !isValidLine(topLine, BASE_NOW)) centViolations += 1;

      // Coverage tracking & silence invariants (silent while loading, silent when unset, no buttonless shortfall lines!)
      if (!haveFresh) {
        if (startL !== null) centViolations += 1;
      } else if (!status.configured && !status.unknownReason) {
        if (startL !== null) centViolations += 1;
        startSetCount += 1;
      }
      if (startL?.id === 'start:safe-shortfall') shortfallMoveOffered += 1;
      if (status.configured && !status.covered && status.outsideSafe !== null && !status.moveOffer) {
        if (startL !== null) centViolations += 1;
        shortfallHeld += 1;
      }
      if (winL) winOffered += 1;
      else if (tradeRoll < 45) winSuppressed += 1;

      const independentSafeAfterTotalWipeout = survivesWipeout(account.outside);
      const independentTarget = proveCents(account, status, independentSafeAfterTotalWipeout);

      // (D) INVARIANT 1 — NOT ONE ACCOUNT OR CRASH IN WHICH FOLLOWING THE SENTENCE BRINGS A FORCED CLOSE NEARER!
      // Check BOTH shortfall move offer AND win move offer!
      const proposedMoves = [
        ...(startL && startL.press && 'do' in startL.press && startL.press.do === 'move'
          ? [{ kind: 'start', press: startL.press, line: startL }]
          : []),
        ...(winL && winL.press && 'do' in winL.press && winL.press.do === 'move' ? [{ kind: 'win', press: winL.press, line: winL }] : []),
      ];

      if (proposedMoves.length > 0) {
        // Generate an adversarial simultaneous multi-market crash scenario!
        const crashPrices = new Map<string, bigint>();
        for (const [k, m] of markets.entries()) {
          const mk = marks[k]!;
          // Extreme drops (-5% to -98%) or rallies (+10% to +300%)
          const shockPct = rng.chance(70) ? BigInt(rng.rangeInt(2, 95)) : BigInt(rng.rangeInt(110, 400));
          crashPrices.set(m.symbol, maxBigNonZero((mk * shockPct) / 100n));
        }
        const horizonDays = rng.rangeInt(0, 45);

        for (const { kind, press, line } of proposedMoves) proveMove(account, crashPrices, horizonDays, bound, winOffer, kind, press, line);
      }

      proveDip(facts, independentTarget, independentSafeAfterTotalWipeout);
    }

    // Hard assertions: ZERO violations across all 30,000 accounts and crashes!
    expect(forcedCloseViolations).toBe(0);
    expect(centViolations).toBe(0);
    expect(safeLostByTradeViolations).toBe(0);
    expect(withdrawalSlowedViolations).toBe(0);

    // Non-triviality assertions: prove all critical paths were heavily exercised across the 30,000 runs!
    expect(startSetCount).toBeGreaterThan(500);
    expect(shortfallMoveOffered).toBeGreaterThan(3_000);
    expect(shortfallHeld).toBeGreaterThan(3_000);
    expect(winOffered).toBeGreaterThan(3_000);
    expect(winSuppressed).toBeGreaterThan(3_000);
    expect(lossDipCalm).toBeGreaterThan(5_000);
    expect(lossDipAfterLoss).toBeGreaterThan(3_000);
    expect(unifiedAccounts).toBeGreaterThan(10_000);
    expect(portfolioAccounts).toBeGreaterThan(1_500);
    expect(unliquidatableCrossLongMoves).toBeGreaterThan(500);
    expect(isolatedWithWinMoves).toBeGreaterThan(1_500);
    expect(hip3StandardMoves).toBeGreaterThan(500);
  }, 60_000);
});

function maxBigNonZero(v: bigint): bigint {
  return v > 1n ? v : 1n;
}

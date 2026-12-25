/**
 * Deterministic crash & account generator + recorded-account fixture loader for BEST CUT verification.
 * Uses pure SplitMix32 PRNG (never `Math.random`) so every seed reproduces the exact same 30,000 crashes.
 */
import { readFileSync } from 'node:fs';
import { HURT_ACCOUNTS, HURT_MARKETS } from '../../../../../features/trade/risk/__fixtures__/hurt-accounts.ts';
import type {
  BookLevel,
  CrashScenario,
  Dec,
  ImpactAccount,
  ImpactMarket,
  ImpactOrder,
  ImpactPosition,
  MarginTier,
} from '../../../risk/draft-impact.ts';
import { formatDec, mmOf, parseDec, SCALE } from '../../../risk/draft-impact.ts';

export interface Prng {
  nextU32(): number;
  nextInt(min: number, max: number): number;
  chance(pct: number): boolean;
  pick<T>(items: readonly T[]): T;
}

export function createPrng(seed: number): Prng {
  let state = seed >>> 0;
  const nextU32 = (): number => {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    return (t ^ (t >>> 16)) >>> 0;
  };
  return {
    nextU32,
    nextInt(min: number, max: number): number {
      return min + (nextU32() % (max - min + 1));
    },
    chance(pct: number): boolean {
      return nextU32() % 100 < pct;
    },
    pick<T>(items: readonly T[]): T {
      return items[nextU32() % items.length]!;
    },
  };
}

const SYMBOLS = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'ARB-PERP', 'DOGE-PERP', 'AVAX-PERP', 'NEAR-PERP', 'SUI-PERP'] as const;

function makeTiers(rng: Prng): readonly MarginTier[] {
  const kind = rng.nextInt(0, 3);
  if (kind === 0) {
    const maxLev = rng.pick([5, 10, 20, 25, 40]);
    return [{ lowerBound: '0', maxLeverage: maxLev, maintenanceRate: formatDec(SCALE / BigInt(2 * maxLev)), maintenanceDeduction: '0' }];
  }
  if (kind === 1) {
    // 2-tier realistic Hyperliquid table
    const lev1 = rng.pick([20, 25, 40]);
    const lev2 = rng.pick([5, 10]);
    const b1 = rng.pick([5_000, 10_000, 20_000, 50_000]);
    const r1 = SCALE / BigInt(2 * lev1);
    const r2 = SCALE / BigInt(2 * lev2);
    const d2 = (BigInt(b1) * SCALE * (r2 - r1)) / SCALE;
    return [
      { lowerBound: '0', maxLeverage: lev1, maintenanceRate: formatDec(r1), maintenanceDeduction: '0' },
      { lowerBound: String(b1), maxLeverage: lev2, maintenanceRate: formatDec(r2), maintenanceDeduction: formatDec(d2) },
    ];
  }
  // 3-tier table
  const b1 = rng.pick([5_000, 10_000, 20_000]);
  const b2 = b1 * rng.pick([3, 5]);
  const r1 = parseDec('0.0125')!;
  const r2 = parseDec('0.025')!;
  const r3 = parseDec('0.05')!;
  const d2 = BigInt(b1) * (r2 - r1);
  const d3 = d2 + BigInt(b2) * (r3 - r2);
  return [
    { lowerBound: '0', maxLeverage: 40, maintenanceRate: formatDec(r1), maintenanceDeduction: '0' },
    { lowerBound: String(b1), maxLeverage: 20, maintenanceRate: formatDec(r2), maintenanceDeduction: formatDec(d2) },
    { lowerBound: String(b2), maxLeverage: 10, maintenanceRate: formatDec(r3), maintenanceDeduction: formatDec(d3) },
  ];
}

function makeBook(rng: Prng, mark: bigint, posAbs: bigint, lot: bigint, thin: boolean): { bids: BookLevel[]; asks: BookLevel[] } {
  const levelsCount = rng.nextInt(2, 6);
  const bids: BookLevel[] = [];
  const asks: BookLevel[] = [];
  // Occasional slight spread inversion (bid > mark by 1-5 bps) to stress fillDelta clamp
  const topBidBps = rng.chance(10) ? -rng.nextInt(1, 5) : rng.nextInt(1, 30);
  const topAskBps = rng.chance(10) ? -rng.nextInt(1, 5) : rng.nextInt(1, 30);

  let bidPx = (mark * BigInt(10_000 - topBidBps)) / 10_000n;
  let askPx = (mark * BigInt(10_000 + topAskBps)) / 10_000n;
  if (bidPx <= 0n) bidPx = 1n;

  const totalLots = posAbs / lot;
  const targetLots = thin
    ? rng.chance(50)
      ? Math.max(1, Math.floor(Number(totalLots) * 0.6))
      : Math.max(2, Number(totalLots) + 5)
    : Number(totalLots) * 3 + 20;

  let remLots = BigInt(targetLots);
  for (let i = 0; i < levelsCount && remLots > 0n; i += 1) {
    const share = i === levelsCount - 1 ? remLots : BigInt(Math.max(1, Math.floor(Number(remLots) / (levelsCount - i))));
    const sz = share * lot;
    remLots -= share;
    bids.push({ price: formatDec(bidPx), size: formatDec(sz) });
    asks.push({ price: formatDec(askPx), size: formatDec(sz) });
    // Steep price cliffs on thin books create genuinely non-monotone survival windows!
    const stepBps = thin ? rng.nextInt(80, 900) : rng.nextInt(5, 60);
    bidPx = (bidPx * BigInt(Math.max(500, 10_000 - stepBps))) / 10_000n;
    if (bidPx <= 0n) bidPx = 1n;
    askPx = (askPx * BigInt(10_000 + stepBps)) / 10_000n;
  }
  return { bids, asks };
}

export interface GeneratedCrashCase {
  readonly id: string;
  readonly account: ImpactAccount;
  readonly scenario: CrashScenario;
  readonly largeSteps: boolean;
}

/**
 * Generate one realistic or adversarial crash case.
 * `largeSteps = false` keeps `totalSteps <= 250` for literal 100% exhaustive brute-force verification.
 * `largeSteps = true` creates `totalSteps` in `3,000..80,000` to stress the piecewise-concave breakpoint solver.
 */
export function generateCrashCase(seed: number, largeSteps = false): GeneratedCrashCase {
  const rng = createPrng(seed);
  const modeRoll = rng.nextInt(0, 99);
  const mode: ImpactAccount['mode'] = modeRoll < 2 ? 'portfolio_margin' : modeRoll < 4 ? null : modeRoll < 52 ? 'standard' : 'unified';

  const posCount = rng.nextInt(1, largeSteps ? 4 : 5);
  const pickedSymbols = SYMBOLS.slice(0, posCount);
  const extraSymbol = SYMBOLS[posCount]!;

  const markets: ImpactMarket[] = [];
  const positions: ImpactPosition[] = [];
  const orders: ImpactOrder[] = [];
  const shockedPrices: Record<string, Dec> = {};

  let totalCrossNotional = 0n;
  let totalCrossMM = 0n;
  let hasCross = false;

  const isHip3Mix = mode === 'standard' && posCount >= 3 && rng.chance(15);

  for (let i = 0; i < pickedSymbols.length; i += 1) {
    const symbol = pickedSymbols[i]!;
    const lotChoices = largeSteps ? ['0.001', '0.01', '0.1'] : ['0.1', '1', '10'];
    const lotStr = rng.pick(lotChoices);
    const lot = parseDec(lotStr)!;
    const markNum = rng.pick([2, 10, 50, 100, 250, 1000, 2500, 50000]);
    const mark = BigInt(markNum) * SCALE;

    const steps = largeSteps ? rng.nextInt(2_500, 40_000) : rng.nextInt(5, 180);
    const absSize = BigInt(steps) * lot;
    const side: 'long' | 'short' = rng.chance(68) ? 'long' : 'short';
    const marginMode: 'cross' | 'isolated' = posCount === 1 && rng.chance(25) ? 'isolated' : rng.chance(15) ? 'isolated' : 'cross';
    const tiers = makeTiers(rng);
    const leverage = rng.pick([3, 5, 10, 20]);
    const dex = isHip3Mix && i === pickedSymbols.length - 1 ? 'xyz' : '';
    const takerChoices = ['0', '0.0002', '0.00045', '0.001', '0.0035', '0.01'];
    const missingFee = rng.chance(1);
    const takerFeeRate = missingFee ? null : rng.pick(takerChoices);
    const makerFeeRate = missingFee ? null : rng.pick(['0', '0.00015', '0.0004']);
    const hasBook = rng.chance(45);
    const thinBook = hasBook && rng.chance(35);
    const book = hasBook ? makeBook(rng, mark, absSize, lot, thinBook) : null;
    const minNotional = rng.chance(40) ? rng.pick(['0', '10', '50', '200']) : null;
    const fundingRate = rng.pick(['-0.0001', '0', '0.0000125', '0.0001', '0.0003']);

    markets.push({
      symbol,
      kind: 'perp',
      dex,
      collateralAsset: 'USDC',
      mark: formatDec(mark),
      tickSize: '0.0001',
      lotSize: lotStr,
      minOrderNotional: minNotional,
      maxLeverage: tiers[0]!.maxLeverage,
      tiers,
      takerFeeRate,
      makerFeeRate,
      hourlyFundingRate: fundingRate,
      crossWithdrawalFloorRate: dex === '' ? '0.1' : '0',
      book,
    });

    const ntl = (absSize * mark) / SCALE;
    const mm = mmOf(tiers, ntl);
    let isoEq: string | null = null;
    if (marginMode === 'isolated') {
      // Isolated equity calibrated near liquidation so crash often triggers isolated danger
      const isoFactorBps = rng.nextInt(500, 2800);
      const eqIso = (ntl * BigInt(isoFactorBps)) / 10_000n;
      isoEq = formatDec(eqIso);
    } else if (dex === '') {
      hasCross = true;
      totalCrossNotional += ntl;
      totalCrossMM += mm;
    }

    positions.push({
      symbol,
      side,
      size: formatDec(absSize),
      entryPrice: formatDec(mark),
      markPrice: formatDec(mark),
      marginMode,
      leverage,
      margin: isoEq ?? formatDec(ntl / BigInt(leverage)),
      unrealisedPnl: '0',
      isolatedEquity: isoEq,
      liquidationPrice: { known: false },
    });

    // Correlated + idiosyncratic crash move (includes occasional 100% crash to 0 on alts!)
    const crashDir = rng.chance(75) ? -1 : 1;
    const moveBps = rng.chance(2) && crashDir === -1 ? 10_000 : rng.nextInt(300, 3500);
    const shockedPx = crashDir === -1 ? (mark * BigInt(10_000 - moveBps)) / 10_000n : (mark * BigInt(10_000 + moveBps)) / 10_000n;
    shockedPrices[symbol] = formatDec(shockedPx);

    // Add realistic stops, targets, or non-reduce-only resting limits (including potential flips!)
    if (rng.chance(30) && shockedPx !== mark) {
      const midFrac = rng.nextInt(20, 80);
      const trigPx = mark + ((shockedPx - mark) * BigInt(midFrac)) / 100n;
      if (trigPx > 0n) {
        const orderRoll = rng.nextInt(0, 3);
        const orderSteps = rng.nextInt(1, Math.max(1, Math.floor(steps * 1.2)));
        const rem = formatDec(BigInt(orderSteps) * lot);
        if (orderRoll === 0) {
          // Exchange market stop
          const adverse = (side === 'long' && shockedPx < mark) || (side === 'short' && shockedPx > mark);
          if (adverse) {
            orders.push({
              id: `stop-${i}`,
              symbol,
              side: side === 'long' ? 'sell' : 'buy',
              kind: 'stop',
              remaining: rng.chance(30) ? '0' : rem,
              price: formatDec(trigPx),
              triggerPrice: formatDec(trigPx),
              reduceOnly: true,
              reliability: rng.chance(80) ? 'exchange_market' : 'exchange_limit',
              lockedMargin: '0',
            });
          }
        } else if (orderRoll === 1) {
          // Resting non-reduce-only limit (can add OR flip position during crash!)
          const limitSide: 'buy' | 'sell' = shockedPx < mark ? 'buy' : 'sell';
          orders.push({
            id: `lim-${i}`,
            symbol,
            side: limitSide,
            kind: 'limit',
            remaining: rem,
            price: formatDec(trigPx),
            triggerPrice: null,
            reduceOnly: false,
            reliability: 'exchange_market',
            lockedMargin: '0',
          });
        } else if (orderRoll === 2) {
          // Target on a winning side
          const favorable = (side === 'long' && shockedPx > mark) || (side === 'short' && shockedPx < mark);
          if (favorable) {
            orders.push({
              id: `tp-${i}`,
              symbol,
              side: side === 'long' ? 'sell' : 'buy',
              kind: 'target',
              remaining: rem,
              price: formatDec(trigPx),
              triggerPrice: formatDec(trigPx),
              reduceOnly: true,
              reliability: 'exchange_market',
              lockedMargin: '0',
            });
          }
        }
      }
    }
  }

  // Optional resting entry order in an unheld market sharing the cross pool
  if (hasCross && rng.chance(15)) {
    const extraMark = 100n * SCALE;
    const extraTo = 85n * SCALE;
    markets.push({
      symbol: extraSymbol,
      kind: 'perp',
      dex: '',
      collateralAsset: 'USDC',
      mark: formatDec(extraMark),
      tickSize: '0.01',
      lotSize: '1',
      minOrderNotional: '10',
      maxLeverage: 10,
      tiers: [{ lowerBound: '0', maxLeverage: 10, maintenanceRate: '0.05', maintenanceDeduction: '0' }],
      takerFeeRate: '0.00045',
      makerFeeRate: '0.00015',
      hourlyFundingRate: '0.0000125',
      crossWithdrawalFloorRate: '0.1',
      book: null,
    });
    shockedPrices[extraSymbol] = formatDec(extraTo);
    orders.push({
      id: 'extra-buy',
      symbol: extraSymbol,
      side: 'buy',
      kind: 'limit',
      remaining: String(rng.nextInt(5, 50)),
      price: '92',
      triggerPrice: null,
      reduceOnly: false,
      reliability: 'exchange_market',
      lockedMargin: '0',
    });
  }

  // Calibrate cross pool equity so ~75% of crashes liquidate the pool and ~25% are calm/safe
  const poolCrossEquity: Record<string, Dec | null> = {};
  if (hasCross) {
    const eqMode = rng.nextInt(0, 99);
    if (eqMode < 2) {
      poolCrossEquity['shared:USDC'] = null; // missing equity -> unknown
    } else {
      const cushionBps = eqMode < 25 ? rng.nextInt(2500, 5000) : rng.nextInt(400, 2200);
      const eq = totalCrossMM + (totalCrossNotional * BigInt(cushionBps)) / 10_000n;
      poolCrossEquity['shared:USDC'] = formatDec(eq);
    }
  }
  if (isHip3Mix) {
    const last = positions[positions.length - 1]!;
    const lastNtl = (parseDec(last.size)! * parseDec(last.markPrice)!) / SCALE;
    poolCrossEquity['shared:dex:xyz'] = formatDec((lastNtl * BigInt(rng.nextInt(700, 2200))) / 10_000n);
  }

  const includeCarry = rng.chance(20);
  const horizonDays = includeCarry ? rng.nextInt(0, 7) : 0;

  return {
    id: `seed-${seed}`,
    account: {
      mode,
      poolCrossEquity,
      tradingWithdrawable: null,
      safeOutsideCash: null,
      cashReserve: '0',
      positions,
      orders,
      markets,
      bills: [],
    },
    scenario: {
      prices: shockedPrices,
      horizonDays,
      includeCarry,
    },
    largeSteps,
  };
}

// ---------------------------------------------------------------- recorded real-account fixtures

interface RecordedHlFixture {
  meta: {
    universe: { szDecimals: number; name: string; maxLeverage: number; marginTableId?: number }[];
    marginTables: [number, { marginTiers: { lowerBound: string; maxLeverage: number }[] }][];
  };
  accounts: {
    userAbstraction: string;
    clearinghouseState: {
      crossMarginSummary: { accountValue: string };
      crossMaintenanceMarginUsed: string;
      assetPositions: {
        position: {
          coin: string;
          szi: string;
          leverage: { type: 'cross' | 'isolated'; value: number; rawUsd?: string };
          entryPx: string;
          positionValue: string;
          unrealizedPnl: string;
          liquidationPx: string | null;
          marginUsed: string;
        };
      }[];
    };
    spotClearinghouseState: {
      tokenToAvailableAfterMaintenance?: [number, string][];
    };
  }[];
}

function buildHlTiers(maxLev: number, table: { lowerBound: string; maxLeverage: number }[] | undefined): readonly MarginTier[] {
  const rows = table && table.length > 0 ? table : [{ lowerBound: '0', maxLeverage: maxLev }];
  const RATE_STEP = 10_000_000_000n; // 1e-8
  let prevRate = 0n;
  let ded = 0n;
  return rows.map((row) => {
    const half = (SCALE + BigInt(2 * row.maxLeverage) - 1n) / BigInt(2 * row.maxLeverage);
    const rate = ((half + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    const lb = parseDec(row.lowerBound) ?? 0n;
    ded += (lb * (rate - prevRate)) / SCALE;
    prevRate = rate;
    return {
      lowerBound: row.lowerBound,
      maxLeverage: row.maxLeverage,
      maintenanceRate: formatDec(rate),
      maintenanceDeduction: formatDec(ded),
    };
  });
}

export interface RecordedAccountCase {
  readonly name: string;
  readonly account: ImpactAccount;
}

/** Load ALL open accounts from `packages/venue-hyperliquid/src/fixtures/liquidation-positions.json` and `hurt-accounts.ts`. */
export function loadAllRecordedOpenAccounts(): readonly RecordedAccountCase[] {
  const out: RecordedAccountCase[] = [];

  // 1. All 6 recorded Hyperliquid accounts from liquidation-positions.json
  const hlPath = new URL('../../../../../../../../packages/venue-hyperliquid/src/fixtures/liquidation-positions.json', import.meta.url);
  const hl = JSON.parse(readFileSync(hlPath, 'utf8')) as RecordedHlFixture;
  const tables = new Map(hl.meta.marginTables.map(([id, def]) => [id, def.marginTiers]));
  const uniByCoin = new Map(hl.meta.universe.map((u) => [u.name, u]));

  hl.accounts.forEach((acc, idx) => {
    const mode: ImpactAccount['mode'] = acc.userAbstraction === 'unifiedAccount' ? 'unified' : 'standard';
    const positions: ImpactPosition[] = [];
    const markets: ImpactMarket[] = [];
    const seen = new Set<string>();

    for (const { position: p } of acc.clearinghouseState.assetPositions) {
      const szi = parseDec(p.szi) ?? 0n;
      if (szi === 0n) continue;
      const absSize = szi < 0n ? -szi : szi;
      const ntl = parseDec(p.positionValue) ?? 0n;
      const mark = ntl > 0n ? (ntl * SCALE) / absSize : (parseDec(p.entryPx) ?? SCALE);
      const u = uniByCoin.get(p.coin);
      const lotSize = u ? formatDec(SCALE / 10n ** BigInt(u.szDecimals)) : '0.01';
      const symbol = `${p.coin}-PERP`;
      if (!seen.has(symbol)) {
        seen.add(symbol);
        markets.push({
          symbol,
          kind: 'perp',
          dex: '',
          collateralAsset: 'USDC',
          mark: formatDec(mark),
          tickSize: '0.0001',
          lotSize,
          minOrderNotional: '10',
          maxLeverage: u?.maxLeverage ?? p.leverage.value,
          tiers: buildHlTiers(u?.maxLeverage ?? p.leverage.value, u?.marginTableId !== undefined ? tables.get(u.marginTableId) : undefined),
          takerFeeRate: '0.00045',
          makerFeeRate: '0.00015',
          hourlyFundingRate: '0.0000125',
          crossWithdrawalFloorRate: '0.1',
          book: null,
        });
      }
      const isIso = p.leverage.type === 'isolated';
      const isoEq = isIso ? formatDec(parseDec(p.marginUsed) ?? 0n) : null;
      positions.push({
        symbol,
        side: szi > 0n ? 'long' : 'short',
        size: formatDec(absSize),
        entryPrice: p.entryPx,
        markPrice: formatDec(mark),
        marginMode: isIso ? 'isolated' : 'cross',
        leverage: p.leverage.value,
        margin: p.marginUsed,
        unrealisedPnl: p.unrealizedPnl,
        isolatedEquity: isoEq,
        liquidationPrice: p.liquidationPx !== null ? { known: true, value: p.liquidationPx } : { known: false, none: true },
      });
    }

    // Reconstruct exact cross pool equity: for unified, spot token 0 availableAfterMaintenance + crossMM; for standard, crossMarginSummary.accountValue.
    let crossEq: Dec;
    if (mode === 'unified') {
      const availEntry = acc.spotClearinghouseState.tokenToAvailableAfterMaintenance?.find(([tok]) => tok === 0);
      const avail = parseDec(availEntry?.[1]) ?? 0n;
      const crossMM = parseDec(acc.clearinghouseState.crossMaintenanceMarginUsed) ?? 0n;
      crossEq = formatDec(avail + crossMM);
    } else {
      crossEq = acc.clearinghouseState.crossMarginSummary.accountValue;
    }

    out.push({
      name: `hl-recorded-${idx}-${acc.userAbstraction}`,
      account: {
        mode,
        poolCrossEquity: { 'shared:USDC': crossEq },
        tradingWithdrawable: null,
        safeOutsideCash: null,
        cashReserve: '0',
        positions,
        orders: [],
        markets,
        bills: [],
      },
    });
  });

  // 2. All 8 recorded test-network accounts from hurt-accounts.ts
  const hurtMktBySym = new Map(HURT_MARKETS.map((m) => [m.symbol, m]));
  for (const [name, raw] of Object.entries(HURT_ACCOUNTS)) {
    const mode: ImpactAccount['mode'] = raw.mode === 'unified' ? 'unified' : 'standard';
    const positions: ImpactPosition[] = [];
    const markets: ImpactMarket[] = [];
    const seen = new Set<string>();
    let mainMM = 0n;
    let hasMainCross = false;

    for (const p of raw.positions) {
      const hm = hurtMktBySym.get(p.symbol)!;
      const isHip3 = hm.listedBy.known && hm.listedBy.value.kind === 'hip3';
      const dex = isHip3 ? hm.listedBy.value.name : '';
      const tiers: MarginTier[] = hm.marginTiers.value.map((t) => ({
        lowerBound: t.fromNotional,
        maxLeverage: Math.max(1, Math.floor(t.maxLeverageBps / 10_000)),
        maintenanceRate: t.maintenanceRate,
        maintenanceDeduction: t.maintenanceDeduction,
      }));
      if (!seen.has(p.symbol)) {
        seen.add(p.symbol);
        markets.push({
          symbol: p.symbol,
          kind: 'perp',
          dex,
          collateralAsset: 'USDC',
          mark: p.markPrice,
          tickSize: hm.tickSize,
          lotSize: '0.001',
          minOrderNotional: '10',
          maxLeverage: tiers[0]!.maxLeverage,
          tiers,
          takerFeeRate: '0.00045',
          makerFeeRate: '0.00015',
          hourlyFundingRate: '0.0000125',
          crossWithdrawalFloorRate: dex === '' ? '0.1' : '0',
          book: null,
        });
      }
      const isMain = mode === 'unified' || dex === '';
      if (p.marginMode === 'cross' && isMain) {
        hasMainCross = true;
        mainMM += mmOf(tiers, (parseDec(p.size)! * parseDec(p.markPrice)! + SCALE - 1n) / SCALE);
      }
      positions.push({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        marginMode: p.marginMode,
        leverage: Math.max(1, Math.floor(p.leverageBps / 10_000)),
        margin: p.margin,
        unrealisedPnl: p.unrealisedPnl,
        isolatedEquity: null,
        liquidationPrice: p.liquidationPrice.known ? { known: true, value: p.liquidationPrice.value } : { known: false, none: true },
      });
    }

    const poolCrossEquity: Record<string, Dec | null> = {};
    if (hasMainCross) {
      poolCrossEquity['shared:USDC'] = formatDec((parseDec(raw.crossAvailable) ?? 0n) + mainMM);
    }

    out.push({
      name: `hurt-recorded-${name}`,
      account: {
        mode,
        poolCrossEquity,
        tradingWithdrawable: null,
        safeOutsideCash: null,
        cashReserve: '0',
        positions,
        orders: [],
        markets,
        bills: [],
      },
    });
  }

  return out;
}

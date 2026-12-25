// CI differential verification harness: 10,000 fresh made-up crashes differential verifier + invariant checker + 50-position latency bench.
// Run 3 consecutive times with distinct seeds (e.g. --seed=101, --seed=202, --seed=303) to prove 0 wrong answers across 30,000 fresh crashes!

import type {
  BookLevel,
  CrashScenario,
  Dec,
  MarginTier,
  OracleAccount,
  OracleBill,
  OracleDraft,
  OracleMarket,
  OracleOrder,
  OraclePosition,
  WhatKillsMeResult,
} from './independent-oracle.ts';

const SCALE = 10n ** 18n;

function parseBig(s: string): bigint {
  const t = s.trim();
  const neg = t.startsWith('-');
  const u = neg ? t.slice(1) : t;
  const [w = '0', f = ''] = u.split('.');
  const frac = f.slice(0, 18).padEnd(18, '0');
  const v = BigInt(w || '0') * SCALE + BigInt(frac || '0');
  return neg ? -v : v;
}

function fmtBig(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / SCALE;
  const f = (a % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg && a !== 0n ? '-' : ''}${w}${f ? '.' + f : ''}`;
}

/** Deterministic xorshift64* PRNG for reproducible fresh crash runs per seed. */
class Rng {
  private s: bigint;
  constructor(seed: number) {
    this.s = BigInt(seed) * 0x9e3779b97f4a7c15n + 0x2545f4914f6cdd1dn;
    this.s &= (1n << 64n) - 1n;
    if (this.s === 0n) this.s = 1n;
  }
  nextU32(): number {
    let x = this.s;
    x ^= x >> 12n;
    x ^= (x << 25n) & ((1n << 64n) - 1n);
    x ^= x >> 27n;
    this.s = x;
    return Number(((x * 0x2545f4914f6cdd1dn) >> 32n) & 0xffffffffn);
  }
  float(): number {
    return this.nextU32() / 0x100000000;
  }
  int(lo: number, hi: number): number {
    return lo + (this.nextU32() % (hi - lo + 1));
  }
  chance(p: number): boolean {
    return this.float() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(0, arr.length - 1)]!;
  }
}

function buildTiers(rng: Rng): { maxLeverage: number; tiers: MarginTier[] } {
  const kind = rng.int(0, 3);
  if (kind === 0) {
    const lev = rng.pick([3, 5, 10, 20, 40]);
    return {
      maxLeverage: lev,
      tiers: [{ lowerBound: '0', maxLeverage: lev, maintenanceRate: fmtBig(SCALE / BigInt(2 * lev)), maintenanceDeduction: '0' }],
    };
  }
  if (kind === 1) {
    // 2-tier like BTC 40x / 20x or ETH 25x / 15x or alt 10x / 5x
    const pairs: [number, number, bigint][] = [
      [40, 20, 500_000n * SCALE],
      [25, 15, 250_000n * SCALE],
      [20, 10, 100_000n * SCALE],
      [10, 5, 50_000n * SCALE],
    ];
    const [l1, l2, lb2] = rng.pick(pairs);
    const r1 = SCALE / BigInt(2 * l1);
    const r2 = SCALE / BigInt(2 * l2);
    const d2 = (lb2 * (r2 - r1)) / SCALE;
    return {
      maxLeverage: l1,
      tiers: [
        { lowerBound: '0', maxLeverage: l1, maintenanceRate: fmtBig(r1), maintenanceDeduction: '0' },
        { lowerBound: fmtBig(lb2), maxLeverage: l2, maintenanceRate: fmtBig(r2), maintenanceDeduction: fmtBig(d2) },
      ],
    };
  }
  // 3-tier
  const r1 = SCALE / 40n; // 20x -> 2.5%
  const r2 = SCALE / 20n; // 10x -> 5%
  const r3 = SCALE / 10n; // 5x -> 10%
  const lb2 = 50_000n * SCALE;
  const lb3 = 200_000n * SCALE;
  const d2 = (lb2 * (r2 - r1)) / SCALE;
  const d3 = d2 + (lb3 * (r3 - r2)) / SCALE;
  return {
    maxLeverage: 20,
    tiers: [
      { lowerBound: '0', maxLeverage: 20, maintenanceRate: fmtBig(r1), maintenanceDeduction: '0' },
      { lowerBound: fmtBig(lb2), maxLeverage: 10, maintenanceRate: fmtBig(r2), maintenanceDeduction: fmtBig(d2) },
      { lowerBound: fmtBig(lb3), maxLeverage: 5, maintenanceRate: fmtBig(r3), maintenanceDeduction: fmtBig(d3) },
    ],
  };
}

function makeBook(rng: Rng, mark: bigint, tick: bigint, lot: bigint, thin: boolean): { bids: BookLevel[]; asks: BookLevel[] } {
  const levels = thin ? 2 : rng.int(3, 8);
  const bids: BookLevel[] = [];
  const asks: BookLevel[] = [];
  for (let i = 0; i < levels; i++) {
    const spreadSteps = BigInt(i + 1) * BigInt(rng.int(1, 5));
    const askPx = mark + spreadSteps * tick;
    const bidPx = mark > spreadSteps * tick ? mark - spreadSteps * tick : tick;
    const szMult = thin ? BigInt(rng.int(1, 5)) : BigInt(rng.int(50, 5000));
    asks.push({ price: fmtBig(askPx), size: fmtBig(szMult * lot) });
    bids.push({ price: fmtBig(bidPx), size: fmtBig(szMult * lot) });
  }
  return { bids, asks };
}

function generateCase(rng: Rng, index: number): {
  account: OracleAccount;
  draft: OracleDraft;
  scenario: CrashScenario | null;
  tag: string;
} {
  // Choose mode (mostly standard/unified, ~6% portfolio_margin or null to test honest unknown!)
  const modeRoll = rng.float();
  const mode: OracleAccount['mode'] =
    modeRoll < 0.48 ? 'standard' : modeRoll < 0.94 ? 'unified' : modeRoll < 0.97 ? 'portfolio_margin' : null;

  // Heavy mix of position counts including 50-position cases (~10% of cases have 50 positions!)
  const heavy50 = index % 10 === 0;
  const numOtherPositions = heavy50 ? 50 : rng.int(1, 14);
  const markets: OracleMarket[] = [];
  const positions: OraclePosition[] = [];
  const orders: OracleOrder[] = [];

  const isSpotDraft = rng.chance(0.12);
  const draftMarketKind: 'perp' | 'spot' = isSpotDraft ? 'spot' : 'perp';
  const draftSymbol = isSpotDraft ? 'BTC-USDC' : 'BTC-PERP';

  // Build draft market (BTC)
  const btcTick = parseBig('0.1');
  const btcLot = parseBig('0.001');
  const btcMark = BigInt(rng.int(30_000, 110_000)) * SCALE;
  const btcTiersInfo = buildTiers(rng);
  const missingDraftTiers = !isSpotDraft && rng.chance(0.015);
  const missingDraftFee = rng.chance(0.015);
  const useBook = rng.chance(0.45);
  const thinBook = useBook && rng.chance(0.05);
  const draftMarket: OracleMarket = {
    symbol: draftSymbol,
    kind: draftMarketKind,
    dex: '',
    collateralAsset: 'USDC',
    mark: rng.chance(0.01) ? null : fmtBig(btcMark),
    tickSize: fmtBig(btcTick),
    lotSize: fmtBig(btcLot),
    minOrderNotional: '10',
    maxLeverage: isSpotDraft ? 1 : btcTiersInfo.maxLeverage,
    tiers: isSpotDraft ? null : missingDraftTiers ? null : btcTiersInfo.tiers,
    takerFeeRate: missingDraftFee ? null : rng.pick(['0.00045', '0.00035', '0.0007', '0']),
    makerFeeRate: missingDraftFee ? null : rng.pick(['0.00015', '0.0001', '0']),
    hourlyFundingRate: isSpotDraft ? null : rng.chance(0.02) ? null : rng.pick(['0.0000125', '-0.00002', '0.00005', '0']),
    crossWithdrawalFloorRate: isSpotDraft ? '0' : '0.1',
    book: useBook ? makeBook(rng, btcMark, btcTick, btcLot, thinBook) : null,
  };
  markets.push(draftMarket);

  // Optionally also add existing BTC-PERP position (so draft adds/reduces/flips!)
  const hasExistingBtc = !isSpotDraft && rng.chance(0.3);

  const poolNotional = new Map<string, bigint>();
  const poolMM = new Map<string, bigint>();
  const poolHold = new Map<string, bigint>();

  const totalSlots = numOtherPositions + (hasExistingBtc ? 1 : 0);
  for (let i = 0; i < totalSlots; i++) {
    const isBtcExisting = hasExistingBtc && i === 0;
    let mkt: OracleMarket;
    if (isBtcExisting) {
      mkt = draftMarket;
    } else {
      const dex = rng.chance(0.8) ? '' : rng.pick(['xyz', 'para']);
      const col = dex === '' ? 'USDC' : rng.chance(0.85) ? 'USDC' : 'USDH';
      const sym = dex === '' ? `COIN${i}-PERP` : `${dex}:STK${i}-PERP`;
      const markInt = rng.pick([1, 5, 25, 100, 500, 2500, 15000]);
      const mark = BigInt(markInt) * SCALE + BigInt(rng.int(0, 99)) * (SCALE / 100n);
      const tick = mark >= 1000n * SCALE ? parseBig('0.1') : mark >= 10n * SCALE ? parseBig('0.01') : parseBig('0.001');
      const lot = mark >= 1000n * SCALE ? parseBig('0.001') : parseBig('0.1');
      const tInfo = buildTiers(rng);
      const missingTiers = rng.chance(0.008);
      mkt = {
        symbol: sym,
        kind: 'perp',
        dex,
        collateralAsset: col,
        mark: fmtBig(mark),
        tickSize: fmtBig(tick),
        lotSize: fmtBig(lot),
        minOrderNotional: '10',
        maxLeverage: tInfo.maxLeverage,
        tiers: missingTiers ? null : tInfo.tiers,
        takerFeeRate: '0.00045',
        makerFeeRate: '0.00015',
        hourlyFundingRate: rng.chance(0.01) ? null : rng.pick(['0.0000125', '-0.000015', '0.00008', '-0.00004', '0']),
        crossWithdrawalFloorRate: dex === '' ? '0.1' : '0',
        book: null,
      };
      markets.push(mkt);
    }

    const mark = parseBig(mkt.mark ?? '50000');
    const lot = parseBig(mkt.lotSize);
    const side: 'long' | 'short' = rng.chance(0.55) ? 'long' : 'short';
    const marginMode: 'cross' | 'isolated' = rng.chance(0.82) ? 'cross' : 'isolated';
    const lev = rng.int(1, Math.min(20, mkt.maxLeverage ?? 5));
    const targetUsd = BigInt(rng.int(500, heavy50 ? 8_000 : 40_000)) * SCALE;
    let steps = (targetUsd * SCALE) / (mark * lot);
    if (steps < 1n) steps = 1n;
    const size = steps * lot;
    const ntl = (size * mark) / SCALE;
    const im = (ntl + BigInt(lev) - 1n) / BigInt(lev);
    const entryOffset = BigInt(rng.int(-8, 8));
    const entry = (mark * (100n + entryOffset)) / 100n;
    const upnl = ((side === 'long' ? size : -size) * (mark - entry)) / SCALE;
    const isoEquity = marginMode === 'isolated' ? im + (BigInt(rng.int(-20, 80)) * im) / 100n : null;

    positions.push({
      symbol: mkt.symbol,
      side,
      size: fmtBig(size),
      entryPrice: fmtBig(entry > 0n ? entry : mark),
      markPrice: fmtBig(mark),
      marginMode,
      leverage: lev,
      margin: fmtBig(im),
      unrealisedPnl: fmtBig(upnl),
      isolatedEquity: isoEquity !== null ? fmtBig(isoEquity) : null,
      liquidationPrice: { known: false }, // let engines compute exact liq from poolCrossEquity!
    });

    if (marginMode === 'cross') {
      const pk = mode === 'unified' ? `shared:${mkt.collateralAsset}` : mkt.dex === '' ? 'shared:USDC' : `shared:dex:${mkt.dex}`;
      poolNotional.set(pk, (poolNotional.get(pk) ?? 0n) + ntl);
      const r0 = mkt.tiers?.[0] ? parseBig(mkt.tiers[0].maintenanceRate) : SCALE / 20n;
      poolMM.set(pk, (poolMM.get(pk) ?? 0n) + (ntl * r0) / SCALE);
      const floorHold = (ntl * parseBig(mkt.crossWithdrawalFloorRate)) / SCALE;
      poolHold.set(pk, (poolHold.get(pk) ?? 0n) + (im > floorHold ? im : floorHold));
    }

    // Add stops / targets / waiting limit orders to test stop invalidation & crash fills!
    if (!isBtcExisting && rng.chance(0.35)) {
      const stopPct = BigInt(rng.int(2, 22));
      const tick = parseBig(mkt.tickSize);
      const rawStop = side === 'long' ? (mark * (100n - stopPct)) / 100n : (mark * (100n + stopPct)) / 100n;
      const stopPx = (rawStop / tick) * tick;
      if (stopPx > 0n && stopPx !== mark) {
        const rel = rng.chance(0.75) ? 'exchange_market' : rng.pick(['exchange_limit', 'server'] as const);
        const partial = rng.chance(0.25);
        const stopSz = partial ? ((steps / 2n || 1n) * lot) : size;
        orders.push({
          id: `stp-${i}`,
          symbol: mkt.symbol,
          side: side === 'long' ? 'sell' : 'buy',
          kind: 'stop',
          remaining: fmtBig(stopSz),
          price: fmtBig(stopPx),
          triggerPrice: fmtBig(stopPx),
          reduceOnly: true,
          reliability: rel,
          lockedMargin: '0',
        });
      }
    }
    if (!isBtcExisting && rng.chance(0.15)) {
      const limPct = BigInt(rng.int(3, 18));
      const tick = parseBig(mkt.tickSize);
      const limSide: 'buy' | 'sell' = rng.chance(0.5) ? 'buy' : 'sell';
      const rawLim = limSide === 'buy' ? (mark * (100n - limPct)) / 100n : (mark * (100n + limPct)) / 100n;
      const limPx = (rawLim / tick) * tick;
      if (limPx > 0n && limPx !== mark) {
        orders.push({
          id: `lim-${i}`,
          symbol: mkt.symbol,
          side: limSide,
          kind: 'limit',
          remaining: fmtBig((steps / 2n || 1n) * lot),
          price: fmtBig(limPx),
          triggerPrice: null,
          reduceOnly: rng.chance(0.4),
          reliability: 'exchange_market',
          lockedMargin: rng.chance(0.2) ? fmtBig(BigInt(rng.int(50, 1500)) * SCALE) : '0',
          waitsForEntry: rng.chance(0.15),
        });
      }
    }
  }

  // Assign pool cross equity so many cases are RIGHT NEAR danger / stop invalidation / bill breach!
  const poolCrossEquity: Record<string, Dec | null> = {};
  const mainPoolKey = 'shared:USDC';
  if (!poolMM.has(mainPoolKey)) {
    poolMM.set(mainPoolKey, 0n);
    poolHold.set(mainPoolKey, 0n);
  }
  for (const [pk, mm] of poolMM.entries()) {
    if (rng.chance(0.015)) {
      poolCrossEquity[pk] = null; // test unknown pool equity!
      continue;
    }
    const hold = poolHold.get(pk) ?? mm;
    // Choose equity multiplier that spans tight, normal, and already-underwater!
    const mult = rng.pick([95n, 110n, 130n, 180n, 260n, 450n, 900n]);
    const base = hold > mm ? hold : mm > 0n ? mm : 5_000n * SCALE;
    const eq = (base * mult) / 100n + BigInt(rng.int(100, 15_000)) * SCALE;
    poolCrossEquity[pk] = fmtBig(eq);
  }

  const mainEq = poolCrossEquity[mainPoolKey] ? parseBig(poolCrossEquity[mainPoolKey]!) : null;
  const mainHold = poolHold.get(mainPoolKey) ?? 0n;
  let tradingWithdrawable: Dec | null = null;
  if (rng.chance(0.02)) {
    tradingWithdrawable = null;
  } else if (mainEq !== null) {
    const rawW = mainEq - mainHold;
    tradingWithdrawable = fmtBig(rawW > 0n ? rawW : 0n);
  }

  // Generate 0..5 upcoming bills over 45 days (including Rent on day 1..7!)
  const numBills = rng.chance(0.1) ? 0 : rng.int(1, 5);
  const bills: OracleBill[] = [];
  const billNames = ['Rent', 'Card auto-pay', 'Quarterly tax', 'Payroll', 'Tuition', 'Insurance'];
  for (let b = 0; b < numBills; b++) {
    const dueDays = b === 0 ? (rng.chance(0.06) ? -rng.int(1, 5) : rng.int(0, 7)) : rng.int(1, 45);
    const amount = BigInt(rng.int(200, 12_000)) * SCALE;
    bills.push({
      id: `b-${b}`,
      name: billNames[b % billNames.length]!,
      amount: fmtBig(amount),
      dueDays,
      locked: rng.chance(0.15),
    });
  }

  const safeOutsideCash: Dec | null = rng.chance(0.03)
    ? null
    : rng.chance(0.55)
      ? '0'
      : fmtBig(BigInt(rng.int(100, 8_000)) * SCALE);
  const cashReserve: Dec = rng.chance(0.6) ? '0' : fmtBig(BigInt(rng.int(250, 3_000)) * SCALE);

  // Build Draft order on BTC
  const draftSide: 'long' | 'short' = isSpotDraft ? (rng.chance(0.85) ? 'long' : 'short') : rng.chance(0.6) ? 'long' : 'short';
  const draftKind: 'market' | 'limit' = rng.chance(0.72) ? 'market' : 'limit';
  const draftMarginMode: 'cross' | 'isolated' = isSpotDraft ? 'cross' : rng.chance(0.8) ? 'cross' : 'isolated';
  const draftLev = isSpotDraft ? 1 : rng.pick([1, 2, 5, 10, 20, Math.min(40, draftMarket.maxLeverage ?? 10)]);
  const draftSteps = rng.chance(0.15) ? BigInt(rng.int(1001, 2500)) : BigInt(rng.int(1, 1000));
  const draftSize = fmtBig(draftSteps * btcLot);
  let limitPrice: Dec | null = null;
  if (draftKind === 'limit') {
    const offset = BigInt(rng.int(-5, 5));
    const lp = ((btcMark * (100n + offset)) / 100n / btcTick) * btcTick;
    limitPrice = fmtBig(lp > 0n ? lp : btcTick);
  }
  const assumeFilled = draftKind === 'market' ? true : rng.chance(0.65);
  let draftStop: Dec | null = null;
  if (!isSpotDraft && rng.chance(0.25)) {
    const stPct = BigInt(rng.int(2, 18));
    const rawSt = draftSide === 'long' ? (btcMark * (100n - stPct)) / 100n : (btcMark * (100n + stPct)) / 100n;
    const stPx = (rawSt / btcTick) * btcTick;
    if (stPx > 0n && stPx !== btcMark) draftStop = fmtBig(stPx);
  }

  const draft: OracleDraft = {
    symbol: draftSymbol,
    side: draftSide,
    size: draftSize,
    kind: draftKind,
    limitPrice,
    leverage: draftLev,
    marginMode: draftMarginMode,
    stop: draftStop,
    assumeFilled,
  };

  // Build Crash Scenario (20% live day-0 / 45d carry, 80% made-up crash!)
  let scenario: CrashScenario | null = null;
  let tag = heavy50 ? '50pos' : 'std';
  if (rng.chance(0.82)) {
    const crashStyle = rng.int(0, 4);
    const prices: Record<string, Dec> = {};
    const baseShockPct = crashStyle === 0 ? -rng.int(5, 55) : crashStyle === 1 ? rng.int(5, 120) : -rng.int(10, 40);
    for (const m of markets) {
      if (!m.mark) continue;
      const mk = parseBig(m.mark);
      let pct = baseShockPct;
      if (crashStyle === 2) {
        // Divergent crash: each market moves independently -75%..+120%
        pct = rng.int(-75, 120);
      } else if (crashStyle === 3) {
        // Correlated beta crash
        pct = Math.max(-92, Math.round(baseShockPct * (0.5 + rng.float() * 1.4)));
      } else if (crashStyle === 4) {
        // Flash crash on 1-2 markets, flat on others
        pct = rng.chance(0.25) ? -rng.int(20, 85) : 0;
      }
      const tick = parseBig(m.tickSize);
      const raw = (mk * BigInt(100 + pct)) / 100n;
      const snapped = raw > tick ? (raw / tick) * tick : tick;
      prices[m.symbol] = fmtBig(snapped);
    }
    scenario = {
      prices,
      horizonDays: rng.int(0, 45),
      includeCarry: rng.chance(0.6),
      checkBillsAtCrashDayOnly: false,
    };
    tag += `:crash${crashStyle}`;
  } else {
    tag += ':live';
  }

  const openOrdersMarginHold: Dec | null = rng.chance(0.15) ? fmtBig(BigInt(rng.int(100, 3000)) * SCALE) : null;

  return {
    tag,
    draft,
    scenario,
    account: {
      mode,
      poolCrossEquity,
      tradingWithdrawable,
      openOrdersMarginHold,
      safeOutsideCash,
      cashReserve,
      positions,
      orders,
      markets,
      bills,
    },
  };
}

function diffResults(a: WhatKillsMeResult, b: WhatKillsMeResult): string[] {
  const errs: string[] = [];
  if (a.status !== b.status) errs.push(`status: ${a.status} vs ${b.status}`);
  if (a.draftFillPrice !== b.draftFillPrice) errs.push(`draftFillPrice: ${a.draftFillPrice} vs ${b.draftFillPrice}`);
  if (a.draftFee !== b.draftFee) errs.push(`draftFee: ${a.draftFee} vs ${b.draftFee}`);
  if (a.draftNotional !== b.draftNotional) errs.push(`draftNotional: ${a.draftNotional} vs ${b.draftNotional}`);
  if (a.withdrawableBefore !== b.withdrawableBefore) errs.push(`wBefore: ${a.withdrawableBefore} vs ${b.withdrawableBefore}`);
  if (a.withdrawableAfter !== b.withdrawableAfter) errs.push(`wAfter: ${a.withdrawableAfter} vs ${b.withdrawableAfter}`);
  if (a.otherTrades.length !== b.otherTrades.length) {
    errs.push(`otherTrades.len: ${a.otherTrades.length} vs ${b.otherTrades.length}`);
  } else {
    for (let i = 0; i < a.otherTrades.length; i++) {
      const ta = a.otherTrades[i]!;
      const tb = b.otherTrades[i]!;
      if (
        ta.symbol !== tb.symbol ||
        JSON.stringify(ta.liqBefore) !== JSON.stringify(tb.liqBefore) ||
        JSON.stringify(ta.liqAfter) !== JSON.stringify(tb.liqAfter) ||
        ta.roomBefore !== tb.roomBefore ||
        ta.roomAfter !== tb.roomAfter ||
        JSON.stringify(ta.reasons) !== JSON.stringify(tb.reasons) ||
        JSON.stringify(ta.preExisting) !== JSON.stringify(tb.preExisting) ||
        ta.putInDanger !== tb.putInDanger ||
        ta.uncertain !== tb.uncertain
      ) {
        errs.push(`trade[${ta.symbol}]: oracle=${JSON.stringify(ta)} engine=${JSON.stringify(tb)}`);
        break;
      }
    }
  }
  if (a.bills.length !== b.bills.length) {
    errs.push(`bills.len: ${a.bills.length} vs ${b.bills.length}`);
  } else {
    for (let i = 0; i < a.bills.length; i++) {
      const ba = a.bills[i]!;
      const bb = b.bills[i]!;
      if (
        ba.id !== bb.id ||
        ba.availableBefore !== bb.availableBefore ||
        ba.availableAfter !== bb.availableAfter ||
        ba.shortfallBefore !== bb.shortfallBefore ||
        ba.shortfallAfter !== bb.shortfallAfter ||
        ba.statusBefore !== bb.statusBefore ||
        ba.statusAfter !== bb.statusAfter ||
        ba.putInDanger !== bb.putInDanger ||
        ba.beforeLiquidation !== bb.beforeLiquidation ||
        ba.uncertain !== bb.uncertain
      ) {
        errs.push(`bill[${ba.id}]: oracle=${JSON.stringify(ba)} engine=${JSON.stringify(bb)}`);
        break;
      }
    }
  }
  if (a.tradesInDanger.length !== b.tradesInDanger.length) {
    errs.push(`tradesInDanger.len: ${a.tradesInDanger.length} vs ${b.tradesInDanger.length}`);
  } else {
    for (let i = 0; i < a.tradesInDanger.length; i++) {
      const ta = a.tradesInDanger[i]!;
      const tb = b.tradesInDanger[i]!;
      if (ta.symbol !== tb.symbol || JSON.stringify(ta.reasons) !== JSON.stringify(tb.reasons)) {
        errs.push(`tradesInDanger[${i}]: oracle=${JSON.stringify([ta.symbol, ta.reasons])} engine=${JSON.stringify([tb.symbol, tb.reasons])}`);
        break;
      }
    }
  }
  if (
    a.smallestCut.is !== b.smallestCut.is ||
    a.smallestCut.maxSafeSize !== b.smallestCut.maxSafeSize ||
    a.smallestCut.minCutBase !== b.smallestCut.minCutBase ||
    a.smallestCut.minCutQuote !== b.smallestCut.minCutQuote ||
    a.smallestCut.belowMinOrder !== b.smallestCut.belowMinOrder
  ) {
    errs.push(`smallestCut: oracle=${JSON.stringify(a.smallestCut)} engine=${JSON.stringify(b.smallestCut)}`);
  }
  return errs;
}


export { Rng, generateCase, diffResults, parseBig, fmtBig };

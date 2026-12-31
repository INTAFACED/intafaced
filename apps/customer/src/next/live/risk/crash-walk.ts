/**
 * What becomes of an account in a crash of several markets at once, with and without the draft (point 3 of `draft-impact.ts`). No page asks this yet, so
 * none downloads it: whoever does hands the walk over with the crash, and `draft-impact.ts` itself only knows its type.
 */
import * as engine from './draft-impact';
import type {
  AccountPrep,
  BaselinePool,
  CrashEvent,
  CrashScenario,
  DraftInCrash,
  ExtraCrashOrder,
  FastCrashSummary,
  FastDraftStopFill,
  FastRestingDraftFill,
  ImpactAccount,
  ImpactDraft,
  ParsedMarket,
  ParsedOrder,
  ParsedPosition,
  PoolCrashOutcome,
  PostDraftCashContext,
  PricedDraft,
  ScenarioPrep,
  SimLeg,
  StaticCrashCheckpoint,
  StaticPoolCrashCache,
  WhatKillsMeResult,
} from './draft-impact';

/** Held here: a crash asks for these tens of thousands of times, and a name of another file is looked up at every call while tests run. */
const {
  MAIN_USDC_POOL,
  SCALE,
  absBig,
  affectsMainUsdcWithdrawable,
  assessDraftImpact,
  dailyCarryOf,
  divCeil,
  divFloor,
  divScaledFloor,
  minBig,
  mmOfParsed,
  mulCeil,
  parseDec,
  poolKeyFor,
  posHoldAt,
} = engine;

function crashFeeRateOf(mkt: ParsedMarket | undefined, kind: 'limit' | 'stop' | 'target'): bigint | null {
  if (!mkt) return null;
  const raw = kind === 'limit' ? mkt.makerFeeRate : mkt.takerFeeRate;
  if (raw === null) return null;
  return raw > 0n ? raw : 0n;
}

function buildCrashEventsForOrders(
  orders: readonly ParsedOrder[],
  extraCrashOrders: readonly ExtraCrashOrder[],
  legsBySymbol: ReadonlyMap<string, SimLeg>,
  marketsBySymbol: ReadonlyMap<string, ParsedMarket>,
  shockedPrices: ReadonlyMap<string, bigint>,
): CrashEvent[] {
  const events: CrashEvent[] = [];
  const pushOrderEvent = (o: ParsedOrder, extra?: ExtraCrashOrder) => {
    if (o.waitsForEntry) return;
    if (o.kind === 'stop' && o.reliability !== 'exchange_market') return;
    const mkt = marketsBySymbol.get(o.symbol);
    if (!mkt) return;
    const leg = legsBySymbol.get(o.symbol);
    const mark = leg ? leg.mark : mkt.mark;
    if (mark === null || mark <= 0n) return;
    const to = shockedPrices.get(o.symbol) ?? mark;
    if (to === mark) return;
    const trigPx = o.kind === 'limit' ? o.price : (o.triggerPrice ?? o.price);
    if (trigPx <= 0n) return;
    const rises = to > mark;
    let reaches = false;
    if (o.kind === 'stop') {
      reaches = o.side === 'sell' ? !rises && trigPx <= mark && trigPx >= to : rises && trigPx >= mark && trigPx <= to;
    } else {
      reaches = o.side === 'buy' ? !rises && trigPx <= mark && trigPx >= to : rises && trigPx >= mark && trigPx <= to;
    }
    if (!reaches) return;
    const tau = divScaledFloor(absBig(trigPx - mark), absBig(to - mark));
    if (tau < 0n || tau > SCALE) return;
    events.push({
      tau,
      symbol: o.symbol,
      id: o.id,
      kind: o.kind,
      price: trigPx,
      buys: o.side === 'buy',
      size: o.remaining,
      origSize: o.remaining,
      lockedMargin: o.lockedMargin !== null && o.lockedMargin > 0n ? o.lockedMargin : 0n,
      reduceOnly: o.reduceOnly,
      ...(extra?.draftLeverage !== undefined ? { draftLeverage: extra.draftLeverage } : {}),
      ...(extra?.isolatedDrainOnly ? { isolatedDrainOnly: true } : {}),
      ...(extra?.isDraftResting ? { isDraftResting: true } : {}),
    });
  };
  for (let i = 0; i < orders.length; i += 1) pushOrderEvent(orders[i]!);
  for (let i = 0; i < extraCrashOrders.length; i += 1) pushOrderEvent(extraCrashOrders[i]!.order, extraCrashOrders[i]!);
  events.sort(compareCrashEvents);
  return events;
}

function compareCrashEvents(a: CrashEvent, b: CrashEvent): number {
  if (a.tau !== b.tau) return a.tau < b.tau ? -1 : 1;
  if (a.symbol !== b.symbol) return a.symbol < b.symbol ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function walkPoolCrash(
  poolKey: string,
  shared: boolean,
  initialEquity: bigint | null,
  initialLegs: readonly SimLeg[],
  poolOrders: readonly ParsedOrder[],
  horizonDays: number,
  includeCarry: boolean,
  marketsBySymbol: ReadonlyMap<string, ParsedMarket>,
  shockedPrices: ReadonlyMap<string, bigint>,
  mode: ImpactAccount['mode'],
  extraCrashOrders: readonly ExtraCrashOrder[] = [],
  prebuiltEvents?: readonly CrashEvent[],
  isoInitialStates?: ReadonlyMap<string, { readonly signedSize: bigint; readonly leverage: number }>,
): PoolCrashOutcome {
  const emptySet = new Set<string>();
  if (initialEquity === null) {
    return {
      liquidatedInMove: false,
      liquidatedSymbols: emptySet,
      survivingSymbols: emptySet,
      equityAtCrashEnd: null,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      holdUnknown: false,
      preExistingHoldReleased: 0n,
      draftHoldReleased: 0n,
      dailyCarry: null,
      hasOpenSurviving: initialLegs.some((l) => l.left !== 0n),
      moveUnknown: true,
      carryUnknown: false,
      liquidatedByHorizon: false,
    };
  }

  // Clone legs for mutation
  const legsBySymbol = new Map<string, SimLeg>();
  const legs: SimLeg[] = initialLegs.map((l) => {
    const copy: SimLeg = { ...l };
    legsBySymbol.set(copy.symbol, copy);
    return copy;
  });

  // Track isolated positions funded by this shared pool so multi-order closes + flips drain exact opens IM!
  const isoLeftBySymbol = new Map<string, { left: bigint; leverage: number }>();
  if (isoInitialStates) {
    for (const [sym, st] of isoInitialStates) {
      isoLeftBySymbol.set(sym, { left: st.signedSize, leverage: st.leverage });
    }
  }

  const events = prebuiltEvents ?? buildCrashEventsForOrders(poolOrders, extraCrashOrders, legsBySymbol, marketsBySymbol, shockedPrices);

  let equity = initialEquity;
  let moveUnknown = false;
  let preExistingHoldReleased = 0n;
  let draftHoldReleased = 0n;

  const priceAtTau = (l: SimLeg, tau: bigint): bigint => {
    if (tau === 0n) return l.mark;
    if (tau === SCALE) return l.to;
    return l.mark + divFloor((l.to - l.mark) * tau, SCALE);
  };

  const evalAtTau = (
    tau: bigint,
    exactSymbol?: string,
    exactPrice?: bigint,
  ): { eq: bigint; mm: bigint; hasOpen: boolean; missingTiers: boolean } => {
    let eq = equity;
    let mm = 0n;
    let hasOpen = false;
    let missingTiers = false;
    for (let i = 0; i < legs.length; i += 1) {
      const l = legs[i]!;
      eq += l.result;
      if (l.left !== 0n) {
        hasOpen = true;
        const px = exactSymbol !== undefined && l.symbol === exactSymbol && exactPrice !== undefined ? exactPrice : priceAtTau(l, tau);
        eq += divFloor(l.left * (px - l.mark), SCALE);
        if (!l.market.tiers || l.market.tiers.length === 0) {
          missingTiers = true;
        } else {
          mm += mmOfParsed(l.market.tiers, mulCeil(absBig(l.left), px));
        }
      }
    }
    return { eq, mm, hasOpen, missingTiers };
  };

  const checkLiquidated = (tau: bigint, exactSymbol?: string, exactPrice?: bigint): boolean => {
    const st = evalAtTau(tau, exactSymbol, exactPrice);
    if (st.missingTiers) {
      moveUnknown = true;
      return false;
    }
    return st.hasOpen && st.eq <= st.mm;
  };

  const liquidatedSymbols = new Set<string>();
  let liquidatedInMove = false;

  // Check start (tau = 0)
  if (checkLiquidated(0n)) {
    liquidatedInMove = true;
    for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
  }

  // Walk event segments (concavity guarantees min on [tau_a, tau_b] is at an endpoint!)
  for (let i = 0; !liquidatedInMove && i < events.length; i += 1) {
    const ev = events[i]!;
    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      liquidatedInMove = true;
      for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
      break;
    }

    const evMkt = marketsBySymbol.get(ev.symbol);

    // Apply fill at ev.tau
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const filledIso = closesIso + opensIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const openNotional = mulCeil(opensIso, ev.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(evMkt, ev.kind);
          if (feeRate === null) moveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          equity -= im + fee;
          st.left += signIso * opensIso;
        }
        if (
          filledIso > 0n &&
          shared &&
          poolKey === MAIN_USDC_POOL &&
          ev.lockedMargin > 0n &&
          ev.origSize > 0n &&
          evMkt &&
          affectsMainUsdcWithdrawable(mode, evMkt)
        ) {
          const rel = divFloor(ev.lockedMargin * minBig(filledIso, ev.origSize), ev.origSize);
          if (ev.isDraftResting) draftHoldReleased += rel;
          else preExistingHoldReleased += rel;
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
      if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
        liquidatedInMove = true;
        for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
        break;
      }
      continue;
    }

    let leg = legsBySymbol.get(ev.symbol);
    if (!leg) {
      if (ev.reduceOnly) continue;
      if (!shared) continue;
      if (!evMkt || evMkt.mark === null || evMkt.mark <= 0n) continue;
      leg = {
        symbol: ev.symbol,
        market: evMkt,
        mark: evMkt.mark,
        to: shockedPrices.get(ev.symbol) ?? evMkt.mark,
        marginMode: 'cross',
        leverage: ev.draftLeverage ?? 1,
        left: 0n,
        result: 0n,
      };
      legs.push(leg);
      legsBySymbol.set(ev.symbol, leg);
    }

    const heldAbs = absBig(leg.left);
    const against = leg.left !== 0n && leg.left > 0n !== ev.buys;
    const reqSize = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
    if (reqSize <= 0n) continue;

    const closes = against ? minBig(heldAbs, reqSize) : 0n;
    const opens = ev.reduceOnly ? 0n : reqSize - closes;
    const filledQty = closes + opens;
    if (filledQty <= 0n) continue;

    const feeRate = crashFeeRateOf(evMkt ?? leg.market, ev.kind);
    const feeQty = shared ? filledQty : closes;
    if (feeQty > 0n && feeRate === null) moveUnknown = true;
    const fillFee = feeQty > 0n && feeRate !== null ? mulCeil(mulCeil(feeQty, ev.price), feeRate) : 0n;

    const sign = ev.buys ? 1n : -1n;

    if (closes > 0n) {
      if (shared) {
        const closedSigned = leg.left > 0n ? closes : -closes;
        leg.result += divFloor(closedSigned * (ev.price - leg.mark), SCALE);
        leg.left += sign * closes;
      } else {
        const remAbs = heldAbs - closes;
        if (remAbs === 0n) {
          equity = 0n;
          leg.result = 0n;
          leg.left = 0n;
        } else {
          equity = divFloor((equity + leg.result) * remAbs, heldAbs);
          leg.result = 0n;
          leg.left += sign * closes;
        }
      }
    }
    if (opens > 0n) {
      if (!shared) {
        const imAdd = divCeil(mulCeil(opens, ev.price), BigInt(Math.max(1, leg.leverage)));
        equity += imAdd;
      }
      if (leg.left === 0n && ev.draftLeverage !== undefined) {
        leg.leverage = ev.draftLeverage;
      }
      leg.result += divFloor(sign * opens * (leg.mark - ev.price), SCALE);
      leg.left += sign * opens;
    }

    if (shared) {
      equity -= fillFee;
    } else if (leg.left !== 0n) {
      equity -= fillFee;
    }

    if (
      shared &&
      poolKey === MAIN_USDC_POOL &&
      ev.lockedMargin > 0n &&
      ev.origSize > 0n &&
      evMkt &&
      affectsMainUsdcWithdrawable(mode, evMkt)
    ) {
      const rel = divFloor(ev.lockedMargin * minBig(filledQty, ev.origSize), ev.origSize);
      if (ev.isDraftResting) draftHoldReleased += rel;
      else preExistingHoldReleased += rel;
    }

    if (checkLiquidated(ev.tau, ev.symbol, ev.price)) {
      liquidatedInMove = true;
      for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
      break;
    }
  }

  // Check end of move (tau = SCALE)
  if (!liquidatedInMove && checkLiquidated(SCALE)) {
    liquidatedInMove = true;
    for (const l of legs) if (l.left !== 0n) liquidatedSymbols.add(l.symbol);
  }

  if (liquidatedInMove) {
    return {
      liquidatedInMove: true,
      liquidatedSymbols,
      survivingSymbols: emptySet,
      equityAtCrashEnd: 0n,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      holdUnknown: false,
      preExistingHoldReleased: 0n,
      draftHoldReleased: 0n,
      dailyCarry: 0n,
      hasOpenSurviving: false,
      moveUnknown: false,
      carryUnknown: false,
      liquidatedByHorizon: true,
    };
  }

  const endState = evalAtTau(SCALE);
  if (endState.missingTiers) moveUnknown = true;

  const survivingSymbols = new Set<string>();
  let holdAtCrashEnd = 0n;
  let holdUnknown = false;
  let dailyCarry: bigint | null = 0n;
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]!;
    if (l.left === 0n) continue;
    survivingSymbols.add(l.symbol);
    if (shared && poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, l.market)) {
      if (l.market.crossWithdrawalFloorRate === null) {
        holdUnknown = true;
      } else {
        holdAtCrashEnd += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
      }
    }
    if (includeCarry) {
      if (l.market.hourlyFundingRate === null) {
        dailyCarry = null;
      } else if (dailyCarry !== null) {
        dailyCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
      }
    }
  }

  const carryUnknown = !moveUnknown && includeCarry && endState.hasOpen && dailyCarry === null;
  let liquidatedByHorizon = false;
  if (!moveUnknown && includeCarry && horizonDays > 0 && endState.hasOpen && dailyCarry !== null) {
    if (endState.eq + dailyCarry * BigInt(horizonDays) <= endState.mm) {
      liquidatedByHorizon = true;
    }
  }

  return {
    liquidatedInMove: false,
    liquidatedSymbols,
    survivingSymbols,
    equityAtCrashEnd: endState.eq,
    mmAtCrashEnd: endState.mm,
    holdAtCrashEnd,
    holdUnknown,
    preExistingHoldReleased,
    draftHoldReleased,
    dailyCarry,
    hasOpenSurviving: endState.hasOpen,
    moveUnknown,
    carryUnknown,
    liquidatedByHorizon,
  };
}

function collectOrdersForPool(
  prep: AccountPrep,
  poolKey: string,
  shared: boolean,
  members: readonly ParsedPosition[],
  extraOrders: readonly ParsedOrder[] = [],
): {
  orders: ParsedOrder[];
  isolatedDrains: ExtraCrashOrder[];
  isoInitialStates: Map<string, { readonly signedSize: bigint; readonly leverage: number }>;
} {
  const orders: ParsedOrder[] = [];
  const isolatedDrains: ExtraCrashOrder[] = [];
  const isoInitialStates = new Map<string, { readonly signedSize: bigint; readonly leverage: number }>();
  if (!shared) {
    const sym = members[0]?.symbol;
    if (!sym) return { orders, isolatedDrains, isoInitialStates };
    for (const o of prep.ordersBySymbol.get(sym) ?? []) orders.push(o);
    for (const o of extraOrders) if (o.symbol === sym) orders.push(o);
    return { orders, isolatedDrains, isoInitialStates };
  }
  const belongsToPool = (sym: string): boolean => {
    const mkt = prep.marketsBySymbol.get(sym);
    if (!mkt || mkt.kind !== 'perp') return false;
    return poolKeyFor(prep.mode, 'cross', sym, 'long', mkt) === poolKey;
  };
  const isoPosBySymbol = new Map<string, ParsedPosition>();
  for (const p of prep.positions) {
    if (p.marginMode === 'isolated') {
      isoPosBySymbol.set(p.symbol, p);
      if (belongsToPool(p.symbol)) {
        isoInitialStates.set(p.symbol, { signedSize: p.signedSize, leverage: p.leverage });
      }
    }
  }
  for (const o of prep.orders) {
    if (!belongsToPool(o.symbol)) continue;
    const isoPos = isoPosBySymbol.get(o.symbol);
    if (isoPos) {
      // Track ALL resting orders (including reduceOnly closes!) on isolated symbols funded by this pool,
      // so sequential closes + flips compute exact opens IM drawn from the shared collateral pool!
      if (!o.waitsForEntry) {
        if (!isoInitialStates.has(o.symbol)) {
          isoInitialStates.set(o.symbol, { signedSize: isoPos.signedSize, leverage: isoPos.leverage });
        }
        isolatedDrains.push({
          order: o,
          draftLeverage: isoPos.leverage,
          isolatedDrainOnly: true,
        });
      }
      continue;
    }
    orders.push(o);
  }
  for (const o of extraOrders) {
    if (!isoPosBySymbol.has(o.symbol) && belongsToPool(o.symbol)) orders.push(o);
  }
  return { orders, isolatedDrains, isoInitialStates };
}

function computeRestingDraftTrigger(
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  held: ParsedPosition | null,
  priced: PricedDraft,
): CrashEvent | null {
  if (draftMarket.kind !== 'perp' || priced.executesNow || draft.kind !== 'limit') return null;
  const lp = priced.fillPrice;
  const m = held?.mark ?? draftMarket.mark;
  if (lp === null || lp <= 0n || m === null || m <= 0n) return null;
  const to = scenPrep.shockedPrices.get(draft.symbol) ?? m;
  if (to === m) return null;
  const rises = to > m;
  const buys = draft.side === 'long';
  const reaches = buys ? !rises && lp <= m && lp >= to : rises && lp >= m && lp <= to;
  if (!reaches) return null;
  const tau = divScaledFloor(absBig(lp - m), absBig(to - m));
  if (tau < 0n || tau > SCALE) return null;
  return {
    tau,
    symbol: draft.symbol,
    id: '__draft_limit__',
    kind: 'limit',
    price: lp,
    buys,
    size: 0n,
    origSize: 0n,
    lockedMargin: 0n,
    reduceOnly: false,
    isDraftResting: true,
  };
}

function computeDraftStopTrigger(
  scenPrep: ScenarioPrep,
  draftMarket: ParsedMarket,
  draft: ImpactDraft,
  held: ParsedPosition | null,
): CrashEvent | null {
  if (draftMarket.kind !== 'perp' || draft.marginMode !== 'cross') return null;
  const stopPx = parseDec(draft.stop);
  if (stopPx === null || stopPx <= 0n) return null;
  const m = held?.mark ?? draftMarket.mark;
  if (m === null || m <= 0n) return null;
  const to = scenPrep.shockedPrices.get(draft.symbol) ?? m;
  if (to === m) return null;
  const rises = to > m;
  const reachesSell = !rises && stopPx <= m && stopPx >= to;
  const reachesBuy = rises && stopPx >= m && stopPx <= to;
  if (!reachesSell && !reachesBuy) return null;
  const tau = divScaledFloor(absBig(stopPx - m), absBig(to - m));
  if (tau < 0n || tau > SCALE) return null;
  return {
    tau,
    symbol: draft.symbol,
    id: '__draft_stop__',
    kind: 'stop',
    price: stopPx,
    buys: reachesBuy,
    size: 0n,
    origSize: 0n,
    lockedMargin: 0n,
    reduceOnly: true,
    isDraftStop: true,
  };
}

function buildStaticPoolCrashCache(
  prep: AccountPrep,
  scenPrep: ScenarioPrep,
  poolKey: string,
  draftSymbol: string,
  draftRestingTrigger: CrashEvent | null = null,
  draftStopTrigger: CrashEvent | null = null,
): StaticPoolCrashCache | null {
  const pool = prep.pools.get(poolKey);
  if (!pool || !pool.shared || pool.unknownEquity) return null;
  const baseCrash = scenPrep.baselinePoolCrashes.get(poolKey) ?? null;

  // Build static legs (every member in pool EXCEPT draftSymbol)
  const legs: SimLeg[] = [];
  const legsBySymbol = new Map<string, SimLeg>();
  for (const m of pool.members) {
    if (m.symbol === draftSymbol) continue;
    if (!m.market || m.mark === null || m.mark <= 0n) return null;
    const leg: SimLeg = {
      symbol: m.symbol,
      market: m.market,
      mark: m.mark,
      to: scenPrep.shockedPrices.get(m.symbol) ?? m.mark,
      marginMode: m.marginMode,
      leverage: m.leverage,
      left: m.signedSize,
      result: 0n,
    };
    legs.push(leg);
    legsBySymbol.set(leg.symbol, leg);
  }

  const { orders: allPoolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, poolKey, true, pool.members);
  const isoLeftBySymbol = new Map<string, { left: bigint; leverage: number }>();
  for (const [sym, st] of isoInitialStates) isoLeftBySymbol.set(sym, { left: st.signedSize, leverage: st.leverage });
  const dynamicOrders: ParsedOrder[] = [];
  const staticOrders: ParsedOrder[] = [];
  for (const o of allPoolOrders) {
    if (o.symbol === draftSymbol) dynamicOrders.push(o);
    else staticOrders.push(o);
  }
  const hasIsoBaseOrders = isolatedDrains.some((d) => d.order.symbol === draftSymbol);
  const staticIsoDrains = isolatedDrains.filter((d) => d.order.symbol !== draftSymbol);

  // Build dynamic events for draftSymbol (pre-existing cross orders + optional resting draft limit + optional draft stop)
  const heldDraft = prep.posBySymbol.get(draftSymbol) ?? null;
  const draftLegsLookup = new Map<string, SimLeg>();
  if (heldDraft && heldDraft.market && heldDraft.mark !== null && heldDraft.mark > 0n) {
    draftLegsLookup.set(draftSymbol, {
      symbol: draftSymbol,
      market: heldDraft.market,
      mark: heldDraft.mark,
      to: scenPrep.shockedPrices.get(draftSymbol) ?? heldDraft.mark,
      marginMode: heldDraft.marginMode,
      leverage: heldDraft.leverage,
      left: heldDraft.signedSize,
      result: 0n,
    });
  }
  const dynamicEvents: CrashEvent[] = buildCrashEventsForOrders(
    dynamicOrders,
    [],
    draftLegsLookup,
    prep.marketsBySymbol,
    scenPrep.shockedPrices,
  );
  if (draftRestingTrigger) dynamicEvents.push(draftRestingTrigger);
  if (draftStopTrigger) dynamicEvents.push(draftStopTrigger);
  dynamicEvents.sort(compareCrashEvents);

  const staticEvents = buildCrashEventsForOrders(staticOrders, staticIsoDrains, legsBySymbol, prep.marketsBySymbol, scenPrep.shockedPrices);

  let equityDelta = 0n;
  let staticMoveUnknown = false;
  let endPreExistingHoldReleased = 0n;
  const priceAtTau = (l: SimLeg, tau: bigint): bigint =>
    tau === 0n ? l.mark : tau === SCALE ? l.to : l.mark + divFloor((l.to - l.mark) * tau, SCALE);

  const snapAt = (tau: bigint, exactSymbol?: string, exactPrice?: bigint) => {
    let deltaEq = equityDelta;
    let mm = 0n;
    let hasOpen = false;
    let missingTiers = false;
    let hasNonBaseLiq = false;
    for (let i = 0; i < legs.length; i += 1) {
      const l = legs[i]!;
      deltaEq += l.result;
      if (l.left !== 0n) {
        hasOpen = true;
        const px = exactSymbol !== undefined && l.symbol === exactSymbol && exactPrice !== undefined ? exactPrice : priceAtTau(l, tau);
        deltaEq += divFloor(l.left * (px - l.mark), SCALE);
        if (!l.market.tiers || l.market.tiers.length === 0) missingTiers = true;
        else mm += mmOfParsed(l.market.tiers, mulCeil(absBig(l.left), px));
        if (!hasNonBaseLiq) {
          const wasLiq =
            baseCrash !== null &&
            (baseCrash.liquidatedSymbols.has(l.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(l.symbol)));
          if (!wasLiq) hasNonBaseLiq = true;
        }
      }
    }
    return { deltaEq, mm, hasOpen, missingTiers, hasNonBaseLiq };
  };

  const start = snapAt(0n);
  const checkpoints: StaticCrashCheckpoint[] = [];
  let dynIdx = 0;

  const pushDynamicCheckpoint = (ev: CrashEvent) => {
    const snap = snapAt(ev.tau);
    checkpoints.push({
      tau: ev.tau,
      beforeDeltaEq: snap.deltaEq,
      beforeMM: snap.mm,
      beforeHasOpen: snap.hasOpen,
      beforeMissingTiers: snap.missingTiers,
      beforeHasNonBaseLiq: snap.hasNonBaseLiq,
      afterDeltaEq: snap.deltaEq,
      afterMM: snap.mm,
      afterHasOpen: snap.hasOpen,
      afterMissingTiers: snap.missingTiers,
      afterHasNonBaseLiq: snap.hasNonBaseLiq,
      dynamicEvent: ev,
    });
  };

  for (let i = 0; i < staticEvents.length; i += 1) {
    const ev = staticEvents[i]!;
    while (dynIdx < dynamicEvents.length && compareCrashEvents(dynamicEvents[dynIdx]!, ev) < 0) {
      pushDynamicCheckpoint(dynamicEvents[dynIdx]!);
      dynIdx += 1;
    }
    const bef = snapAt(ev.tau, ev.symbol, ev.price);
    const evMkt = prep.marketsBySymbol.get(ev.symbol);
    if (ev.isolatedDrainOnly) {
      const st = isoLeftBySymbol.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.draftLeverage ?? 1) };
      const heldAbsIso = absBig(st.left);
      const againstIso = st.left !== 0n && st.left > 0n !== ev.buys;
      const reqIso = ev.size === 0n && ev.reduceOnly ? heldAbsIso : ev.size;
      if (reqIso > 0n) {
        const closesIso = againstIso ? minBig(heldAbsIso, reqIso) : 0n;
        const opensIso = ev.reduceOnly ? 0n : reqIso - closesIso;
        const filledIso = closesIso + opensIso;
        const signIso = ev.buys ? 1n : -1n;
        if (closesIso > 0n) st.left += signIso * closesIso;
        if (opensIso > 0n) {
          if (st.left === 0n && ev.draftLeverage !== undefined) st.leverage = Math.max(1, ev.draftLeverage);
          const lev = Math.max(1, st.leverage);
          const openNotional = mulCeil(opensIso, ev.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(evMkt, ev.kind);
          if (feeRate === null) staticMoveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          equityDelta -= im + fee;
          st.left += signIso * opensIso;
        }
        if (
          filledIso > 0n &&
          poolKey === MAIN_USDC_POOL &&
          ev.lockedMargin > 0n &&
          ev.origSize > 0n &&
          evMkt &&
          affectsMainUsdcWithdrawable(prep.mode, evMkt)
        ) {
          endPreExistingHoldReleased += divFloor(ev.lockedMargin * minBig(filledIso, ev.origSize), ev.origSize);
        }
        isoLeftBySymbol.set(ev.symbol, st);
      }
    } else {
      let leg = legsBySymbol.get(ev.symbol);
      if (!leg && !ev.reduceOnly) {
        if (evMkt && evMkt.mark !== null && evMkt.mark > 0n) {
          leg = {
            symbol: ev.symbol,
            market: evMkt,
            mark: evMkt.mark,
            to: scenPrep.shockedPrices.get(ev.symbol) ?? evMkt.mark,
            marginMode: 'cross',
            leverage: 1,
            left: 0n,
            result: 0n,
          };
          legs.push(leg);
          legsBySymbol.set(ev.symbol, leg);
        }
      }
      if (leg) {
        const heldAbs = absBig(leg.left);
        const against = leg.left !== 0n && leg.left > 0n !== ev.buys;
        const reqSize = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
        if (reqSize > 0n) {
          const closes = against ? minBig(heldAbs, reqSize) : 0n;
          const opens = ev.reduceOnly ? 0n : reqSize - closes;
          const filledQty = closes + opens;
          if (filledQty > 0n) {
            const feeRate = crashFeeRateOf(evMkt ?? leg.market, ev.kind);
            if (feeRate === null) staticMoveUnknown = true;
            const fillFee = feeRate !== null ? mulCeil(mulCeil(filledQty, ev.price), feeRate) : 0n;
            const sign = ev.buys ? 1n : -1n;
            if (closes > 0n) {
              const closedSigned = leg.left > 0n ? closes : -closes;
              leg.result += divFloor(closedSigned * (ev.price - leg.mark), SCALE);
              leg.left += sign * closes;
            }
            if (opens > 0n) {
              leg.result += divFloor(sign * opens * (leg.mark - ev.price), SCALE);
              leg.left += sign * opens;
            }
            equityDelta -= fillFee;
            if (
              poolKey === MAIN_USDC_POOL &&
              ev.lockedMargin > 0n &&
              ev.origSize > 0n &&
              evMkt &&
              affectsMainUsdcWithdrawable(prep.mode, evMkt)
            ) {
              endPreExistingHoldReleased += divFloor(ev.lockedMargin * minBig(filledQty, ev.origSize), ev.origSize);
            }
          }
        }
      }
    }
    const aft = snapAt(ev.tau, ev.symbol, ev.price);
    checkpoints.push({
      tau: ev.tau,
      beforeDeltaEq: bef.deltaEq,
      beforeMM: bef.mm,
      beforeHasOpen: bef.hasOpen,
      beforeMissingTiers: bef.missingTiers,
      beforeHasNonBaseLiq: bef.hasNonBaseLiq,
      afterDeltaEq: aft.deltaEq,
      afterMM: aft.mm,
      afterHasOpen: aft.hasOpen,
      afterMissingTiers: aft.missingTiers,
      afterHasNonBaseLiq: aft.hasNonBaseLiq,
      dynamicEvent: null,
    });
  }
  while (dynIdx < dynamicEvents.length) {
    pushDynamicCheckpoint(dynamicEvents[dynIdx]!);
    dynIdx += 1;
  }

  const end = snapAt(SCALE);
  let endHold = 0n;
  let endHoldUnknown = false;
  let endDailyCarry: bigint | null = 0n;
  let endHasNonBaseSurviving = false;
  let endAnyOpenSurviving = false;
  for (let i = 0; i < legs.length; i += 1) {
    const l = legs[i]!;
    if (l.left === 0n) continue;
    endAnyOpenSurviving = true;
    const wasLiq =
      baseCrash !== null &&
      (baseCrash.liquidatedSymbols.has(l.symbol) || (baseCrash.liquidatedByHorizon && baseCrash.survivingSymbols.has(l.symbol)));
    if (!wasLiq) endHasNonBaseSurviving = true;
    if (poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(prep.mode, l.market)) {
      if (l.market.crossWithdrawalFloorRate === null) endHoldUnknown = true;
      else endHold += posHoldAt(absBig(l.left), l.to, l.leverage, l.market.crossWithdrawalFloorRate);
    }
    if (scenPrep.includeCarry) {
      if (l.market.hourlyFundingRate === null) endDailyCarry = null;
      else if (endDailyCarry !== null) endDailyCarry += dailyCarryOf(l.left, l.to, l.market.hourlyFundingRate);
    }
  }

  return {
    poolKey,
    hasIsoBaseOrders,
    hasDynamicDraftEvents: dynamicEvents.length > 0,
    staticMoveUnknown,
    draftTriggerTau: draftRestingTrigger ? draftRestingTrigger.tau : null,
    draftStopTau: draftStopTrigger ? draftStopTrigger.tau : null,
    startDeltaEq: start.deltaEq,
    startMM: start.mm,
    startHasOpen: start.hasOpen,
    startMissingTiers: start.missingTiers,
    startHasNonBaseLiq: start.hasNonBaseLiq,
    checkpoints,
    endDeltaEq: end.deltaEq,
    endMM: end.mm,
    endHasOpen: end.hasOpen,
    endMissingTiers: end.missingTiers,
    endHasNonBaseLiq: end.hasNonBaseLiq,
    endHold,
    endHoldUnknown,
    endPreExistingHoldReleased,
    endDailyCarry,
    endHasNonBaseSurviving,
    endAnyOpenSurviving,
  };
}

function evalFastStaticCrash(
  sc: StaticPoolCrashCache,
  initialEquity: bigint,
  draftMarket: ParsedMarket,
  draftMark: bigint,
  draftTo: bigint,
  draftLeg: { signedSize: bigint; absSize: bigint; leverage: number } | null,
  horizonDays: number,
  includeCarry: boolean,
  mode: ImpactAccount['mode'],
  restingFill: FastRestingDraftFill | null = null,
  draftStopFill: FastDraftStopFill | null = null,
): FastCrashSummary {
  let curLeft = draftLeg ? draftLeg.signedSize : 0n;
  let curAbs = curLeft < 0n ? -curLeft : curLeft;
  let curResult = 0n;
  let curLev = draftLeg ? draftLeg.leverage : (restingFill?.draftLeverage ?? 1);
  let eqOffset = 0n;
  let dynamicPreHoldReleased = 0n;
  let dynamicDraftHoldReleased = 0n;
  const dMarket = draftMarket;
  const dMark = draftMark;
  const dTo = draftTo;
  const dMove = dTo - dMark;
  const dTiers = dMarket.tiers && dMarket.tiers.length > 0 ? dMarket.tiers : null;
  const touchesMain = sc.poolKey === MAIN_USDC_POOL && affectsMainUsdcWithdrawable(mode, dMarket);

  let moveUnknown = sc.staticMoveUnknown;

  const deadReturn = (causedOther: boolean): FastCrashSummary => ({
    liquidatedInMove: true,
    causedOtherTradeCrashLiq: causedOther,
    equityAtCrashEnd: 0n,
    mmAtCrashEnd: 0n,
    holdAtCrashEnd: 0n,
    holdUnknown: false,
    preExistingHoldReleased: 0n,
    draftHoldReleased: 0n,
    dailyCarry: 0n,
    hasOpenSurviving: false,
    moveUnknown: false,
    carryUnknownForOther: false,
  });

  // 1. Check tau = 0n first (O(1))
  const hasD0 = curLeft !== 0n;
  const dMiss0 = hasD0 && dTiers === null;
  const dMM0 = hasD0 && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, dMark)) : 0n;
  if (sc.startMissingTiers || dMiss0) {
    moveUnknown = true;
  } else if ((sc.startHasOpen || hasD0) && initialEquity + sc.startDeltaEq <= sc.startMM + dMM0) {
    return deadReturn(sc.startHasNonBaseLiq);
  }

  // 2. Checkpoints: static other-position events + dynamic draftSymbol events (pre-existing, resting limit, draft stop)
  for (let i = 0; i < sc.checkpoints.length; i += 1) {
    const cp = sc.checkpoints[i]!;
    const dyn = cp.dynamicEvent;
    if (dyn !== null) {
      if (dyn.isDraftResting && restingFill === null) continue;
      if (dyn.isDraftStop) {
        if (draftStopFill === null || draftStopFill.buys !== dyn.buys) continue;
      }

      const evPrice = dyn.isDraftResting ? restingFill!.price : dyn.isDraftStop ? draftStopFill!.price : dyn.price;
      const hasBef = curLeft !== 0n;
      const missBef = hasBef && dTiers === null;
      const dPnlBef = hasBef ? divFloor(curLeft * (evPrice - dMark), SCALE) : 0n;
      const dMMBef = hasBef && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, evPrice)) : 0n;
      if (cp.beforeMissingTiers || missBef) {
        moveUnknown = true;
      } else if (
        (cp.beforeHasOpen || hasBef) &&
        initialEquity + eqOffset + curResult + dPnlBef + cp.beforeDeltaEq <= cp.beforeMM + dMMBef
      ) {
        return deadReturn(cp.beforeHasNonBaseLiq);
      }

      if (dyn.isDraftResting && restingFill!.isolatedDrainOnly) {
        const stLeft = restingFill!.heldIsoLeft;
        const heldAbsIso = absBig(stLeft);
        const againstIso = stLeft !== 0n && stLeft > 0n !== restingFill!.buys;
        const closesIso = againstIso ? minBig(heldAbsIso, restingFill!.size) : 0n;
        const opensIso = restingFill!.size - closesIso;
        const filledIso = closesIso + opensIso;
        if (opensIso > 0n) {
          const lev =
            stLeft !== 0n && closesIso < heldAbsIso ? Math.max(1, restingFill!.heldIsoLev) : Math.max(1, restingFill!.draftLeverage);
          const openNotional = mulCeil(opensIso, restingFill!.price);
          const im = divCeil(openNotional, BigInt(lev));
          const feeRate = crashFeeRateOf(dMarket, 'limit');
          if (feeRate === null) moveUnknown = true;
          const fee = feeRate !== null ? mulCeil(openNotional, feeRate) : 0n;
          eqOffset -= im + fee;
        }
        if (filledIso > 0n && touchesMain && restingFill!.lockedMargin > 0n && restingFill!.size > 0n) {
          dynamicDraftHoldReleased += divFloor(restingFill!.lockedMargin * minBig(filledIso, restingFill!.size), restingFill!.size);
        }
      } else {
        const evBuys = dyn.isDraftResting ? restingFill!.buys : dyn.isDraftStop ? draftStopFill!.buys : dyn.buys;
        const evReduceOnly = dyn.isDraftResting ? false : dyn.isDraftStop ? true : dyn.reduceOnly;
        const evKind = dyn.isDraftResting ? 'limit' : dyn.isDraftStop ? 'stop' : dyn.kind;
        const evSize = dyn.isDraftResting ? restingFill!.size : dyn.isDraftStop ? draftStopFill!.size : dyn.size;
        const evOrigSize = dyn.isDraftResting ? restingFill!.size : dyn.isDraftStop ? draftStopFill!.size : dyn.origSize;
        const evLocked = dyn.isDraftResting ? restingFill!.lockedMargin : dyn.isDraftStop ? 0n : dyn.lockedMargin;
        const evDraftLev = dyn.isDraftResting ? restingFill!.draftLeverage : 1;

        const heldAbs = curAbs;
        const against = curLeft !== 0n && curLeft > 0n !== evBuys;
        const reqSize = evSize === 0n && evReduceOnly ? heldAbs : evSize;
        if (reqSize > 0n) {
          const closes = against ? minBig(heldAbs, reqSize) : 0n;
          const opens = evReduceOnly ? 0n : reqSize - closes;
          const filledQty = closes + opens;
          if (filledQty > 0n) {
            const feeRate = crashFeeRateOf(dMarket, evKind);
            if (feeRate === null) moveUnknown = true;
            const fillFee = feeRate !== null ? mulCeil(mulCeil(filledQty, evPrice), feeRate) : 0n;
            const sign = evBuys ? 1n : -1n;
            if (closes > 0n) {
              const closedSigned = curLeft > 0n ? closes : -closes;
              curResult += divFloor(closedSigned * (evPrice - dMark), SCALE);
              curLeft += sign * closes;
            }
            if (opens > 0n) {
              if (curLeft === 0n) curLev = evDraftLev;
              curResult += divFloor(sign * opens * (dMark - evPrice), SCALE);
              curLeft += sign * opens;
            }
            curAbs = curLeft < 0n ? -curLeft : curLeft;
            eqOffset -= fillFee;
            if (touchesMain && evLocked > 0n && evOrigSize > 0n) {
              const rel = divFloor(evLocked * minBig(filledQty, evOrigSize), evOrigSize);
              if (dyn.isDraftResting) dynamicDraftHoldReleased += rel;
              else dynamicPreHoldReleased += rel;
            }
          }
        }
      }

      const hasAft = curLeft !== 0n;
      const missAft = hasAft && dTiers === null;
      const dPnlAft = hasAft ? divFloor(curLeft * (evPrice - dMark), SCALE) : 0n;
      const dMMAft = hasAft && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, evPrice)) : 0n;
      if (cp.afterMissingTiers || missAft) {
        moveUnknown = true;
      } else if ((cp.afterHasOpen || hasAft) && initialEquity + eqOffset + curResult + dPnlAft + cp.afterDeltaEq <= cp.afterMM + dMMAft) {
        return deadReturn(cp.afterHasNonBaseLiq);
      }
      continue;
    }

    const hasD = curLeft !== 0n;
    const dMiss = hasD && dTiers === null;
    let dPnl = 0n;
    let dMM = 0n;
    if (hasD) {
      const px = cp.tau === 0n ? dMark : cp.tau === SCALE ? dTo : dMark + divFloor(dMove * cp.tau, SCALE);
      dPnl = divFloor(curLeft * (px - dMark), SCALE);
      if (dTiers) dMM = mmOfParsed(dTiers, mulCeil(curAbs, px));
    }
    const baseEq = initialEquity + eqOffset + curResult + dPnl;
    if (cp.beforeMissingTiers || dMiss) {
      moveUnknown = true;
    } else if ((cp.beforeHasOpen || hasD) && baseEq + cp.beforeDeltaEq <= cp.beforeMM + dMM) {
      return deadReturn(cp.beforeHasNonBaseLiq);
    }
    if (cp.afterMissingTiers || dMiss) {
      moveUnknown = true;
    } else if ((cp.afterHasOpen || hasD) && baseEq + cp.afterDeltaEq <= cp.afterMM + dMM) {
      return deadReturn(cp.afterHasNonBaseLiq);
    }
  }

  // 3. Check tau = SCALE
  const hasDEnd = curLeft !== 0n;
  const dMissEnd = hasDEnd && dTiers === null;
  const dPnlEnd = hasDEnd ? divFloor(curLeft * dMove, SCALE) : 0n;
  const dMMEnd = hasDEnd && dTiers ? mmOfParsed(dTiers, mulCeil(curAbs, dTo)) : 0n;
  if (sc.endMissingTiers || dMissEnd) {
    moveUnknown = true;
  } else if ((sc.endHasOpen || hasDEnd) && initialEquity + eqOffset + curResult + sc.endDeltaEq + dPnlEnd <= sc.endMM + dMMEnd) {
    return deadReturn(sc.endHasNonBaseLiq);
  }

  const eqEnd = initialEquity + eqOffset + curResult + sc.endDeltaEq + dPnlEnd;
  const mmEnd = sc.endMM + dMMEnd;
  const hasOpenSurviving = sc.endAnyOpenSurviving || hasDEnd;

  let holdEnd = sc.endHold;
  let holdUnknown = sc.endHoldUnknown;
  if (hasDEnd && touchesMain) {
    if (dMarket.crossWithdrawalFloorRate === null) holdUnknown = true;
    else holdEnd += posHoldAt(curAbs, dTo, curLev, dMarket.crossWithdrawalFloorRate);
  }

  let dailyCarry: bigint | null = sc.endDailyCarry;
  if (includeCarry && hasDEnd) {
    if (dMarket.hourlyFundingRate === null) dailyCarry = null;
    else if (dailyCarry !== null) dailyCarry += dailyCarryOf(curLeft, dTo, dMarket.hourlyFundingRate);
  }

  const carryUnknownForOther = !moveUnknown && includeCarry && horizonDays > 0 && sc.endAnyOpenSurviving && dailyCarry === null;
  const liquidatedByHorizon =
    !moveUnknown &&
    includeCarry &&
    horizonDays > 0 &&
    hasOpenSurviving &&
    dailyCarry !== null &&
    eqEnd + dailyCarry * BigInt(horizonDays) <= mmEnd;

  return {
    liquidatedInMove: false,
    causedOtherTradeCrashLiq: liquidatedByHorizon && sc.endHasNonBaseSurviving,
    equityAtCrashEnd: eqEnd,
    mmAtCrashEnd: mmEnd,
    holdAtCrashEnd: holdEnd,
    holdUnknown,
    preExistingHoldReleased: sc.endPreExistingHoldReleased + dynamicPreHoldReleased,
    draftHoldReleased: dynamicDraftHoldReleased,
    dailyCarry,
    hasOpenSurviving,
    moveUnknown,
    carryUnknownForOther,
  };
}

/** Every pool as the crash leaves it without the draft. */
function baseline(
  prep: AccountPrep,
  horizonDays: number,
  includeCarry: boolean,
  shockedPrices: ReadonlyMap<string, bigint>,
): Map<string, PoolCrashOutcome> {
  const baselinePoolCrashes = new Map<string, PoolCrashOutcome>();
  const poolsToWalk = new Map<string, BaselinePool>(prep.pools);
  if (!poolsToWalk.has(MAIN_USDC_POOL)) {
    poolsToWalk.set(MAIN_USDC_POOL, {
      key: MAIN_USDC_POOL,
      shared: true,
      members: [],
      equity: null,
      explicitEquity: null,
      missingDataCount: 0,
      totalMM: 0n,
      unknownEquity: true,
    });
  }
  for (const [key, pool] of poolsToWalk) {
    const { orders: poolOrders, isolatedDrains, isoInitialStates } = collectOrdersForPool(prep, key, pool.shared, pool.members);
    // An empty cross pool with no positions, no cross orders, and no draining/locked isolated orders has zero crash exposure!
    if (
      pool.members.length === 0 &&
      poolOrders.length === 0 &&
      !isolatedDrains.some((d) => !d.order.reduceOnly || (d.order.lockedMargin !== null && d.order.lockedMargin > 0n))
    ) {
      continue;
    }
    const legs: SimLeg[] = [];
    let badData = false;
    for (const m of pool.members) {
      if (!m.market || m.mark === null || m.mark <= 0n) {
        badData = true;
        break;
      }
      legs.push({
        symbol: m.symbol,
        market: m.market,
        mark: m.mark,
        to: shockedPrices.get(m.symbol) ?? m.mark,
        marginMode: m.marginMode,
        leverage: m.leverage,
        left: m.signedSize,
        result: 0n,
      });
    }
    if (badData) {
      baselinePoolCrashes.set(key, {
        liquidatedInMove: false,
        liquidatedSymbols: new Set(),
        survivingSymbols: new Set(),
        equityAtCrashEnd: null,
        mmAtCrashEnd: 0n,
        holdAtCrashEnd: 0n,
        holdUnknown: false,
        preExistingHoldReleased: 0n,
        draftHoldReleased: 0n,
        dailyCarry: null,
        hasOpenSurviving: pool.members.length > 0,
        moveUnknown: true,
        carryUnknown: false,
        liquidatedByHorizon: false,
      });
      continue;
    }
    const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
    const emptyDeltaOnly = pool.shared && pool.members.length === 0 && (pool.unknownEquity || !modeSupported);
    const walked = walkPoolCrash(
      key,
      pool.shared,
      emptyDeltaOnly ? 0n : pool.unknownEquity ? null : pool.equity,
      legs,
      poolOrders,
      horizonDays,
      includeCarry,
      prep.marketsBySymbol,
      shockedPrices,
      prep.mode,
      isolatedDrains,
      undefined,
      isoInitialStates,
    );
    if (emptyDeltaOnly && (walked.hasOpenSurviving || walked.liquidatedInMove)) {
      // A resting cross order opened a cross position into an unknown-equity/unsupported-mode pool -> moveUnknown!
      baselinePoolCrashes.set(key, {
        ...walked,
        liquidatedInMove: false,
        liquidatedSymbols: new Set(),
        equityAtCrashEnd: null,
        moveUnknown: true,
      });
    } else {
      baselinePoolCrashes.set(key, emptyDeltaOnly ? { ...walked, deltaOnly: true } : walked);
    }
  }
  return baselinePoolCrashes;
}

function withdrawableBefore(
  prep: AccountPrep,
  poolCrashes: ReadonlyMap<string, PoolCrashOutcome>,
  includeCarry: boolean,
  day: number,
): bigint | null {
  const modeSupported = prep.mode === 'standard' || prep.mode === 'unified';
  const mainCrash = poolCrashes.get(MAIN_USDC_POOL);
  if (mainCrash && !mainCrash.deltaOnly && modeSupported) {
    if (mainCrash.liquidatedInMove) return 0n;
    if (!mainCrash.moveUnknown && mainCrash.equityAtCrashEnd !== null && mainCrash.hasOpenSurviving) {
      if (mainCrash.equityAtCrashEnd <= mainCrash.mmAtCrashEnd) return 0n;
      if (includeCarry && day > 0 && mainCrash.dailyCarry !== null) {
        if (mainCrash.equityAtCrashEnd + mainCrash.dailyCarry * BigInt(day) <= mainCrash.mmAtCrashEnd) return 0n;
      }
    }
  }
  if (!prep.wBase.known) return null;
  if (!mainCrash) {
    return prep.wBase.w0;
  }
  if (mainCrash.deltaOnly) {
    if (mainCrash.moveUnknown || mainCrash.equityAtCrashEnd === null) return null;
    const released = minBig(prep.wBase.orderHold, mainCrash.preExistingHoldReleased);
    const raw = prep.wBase.w0 + mainCrash.equityAtCrashEnd + released;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  if (!modeSupported) {
    // Unknown/portfolio margin cross behavior during a crash cannot be modeled
    return null;
  }
  if (mainCrash.liquidatedInMove) return 0n;
  if (mainCrash.moveUnknown || mainCrash.holdUnknown || mainCrash.equityAtCrashEnd === null) return null;
  let carryAtDay = 0n;
  if (includeCarry && day > 0 && mainCrash.hasOpenSurviving) {
    if (mainCrash.dailyCarry === null) return null;
    carryAtDay = mainCrash.dailyCarry * BigInt(day);
  }
  const eqAtDay = mainCrash.equityAtCrashEnd + carryAtDay;
  if (mainCrash.hasOpenSurviving && eqAtDay <= mainCrash.mmAtCrashEnd) return 0n;
  if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
    const released = minBig(prep.wBase.orderHold, mainCrash.preExistingHoldReleased);
    const effOrderHold = prep.wBase.orderHold - released;
    const raw = eqAtDay - mainCrash.holdAtCrashEnd - effOrderHold - prep.wBase.extraHold;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  return null;
}

function withdrawableAfter(ctx: PostDraftCashContext, day: number): bigint | null {
  const { prep, scenPrep } = ctx;
  const mc = ctx.mainCrashAfter;
  if (mc && !mc.deltaOnly && ctx.modeSupported) {
    if (mc.liquidatedInMove) return 0n;
    if (!mc.moveUnknown && mc.equityAtCrashEnd !== null && mc.hasOpenSurviving) {
      if (mc.equityAtCrashEnd <= mc.mmAtCrashEnd) return 0n;
      if (scenPrep.includeCarry && day > 0 && mc.dailyCarry !== null) {
        if (mc.equityAtCrashEnd + mc.dailyCarry * BigInt(day) <= mc.mmAtCrashEnd) return 0n;
      }
    }
  }
  if (!prep.wBase.known || (!ctx.modeSupported && ctx.q > 0n && ctx.draftTouchesMainUsdc)) {
    return null;
  }
  if (!mc) return ctx.wAfter;
  if (mc.deltaOnly) {
    if (mc.moveUnknown || mc.equityAtCrashEnd === null) return null;
    const preRel = minBig(prep.wBase.orderHold, mc.preExistingHoldReleased);
    const draftLock = ctx.draftTouchesMainUsdc ? ctx.restingImLock : 0n;
    const draftRel = minBig(draftLock, mc.draftHoldReleased);
    const raw = (ctx.wAfter ?? prep.wBase.w0) + mc.equityAtCrashEnd + preRel + draftRel;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  if (!ctx.modeSupported) return null;
  if (mc.liquidatedInMove) return 0n;
  if (mc.moveUnknown || mc.holdUnknown || mc.equityAtCrashEnd === null) return null;
  let carryAtDay = 0n;
  if (scenPrep.includeCarry && day > 0 && mc.hasOpenSurviving) {
    if (mc.dailyCarry === null) return null;
    carryAtDay = mc.dailyCarry * BigInt(day);
  }
  const eqAtDay = mc.equityAtCrashEnd + carryAtDay;
  if (mc.hasOpenSurviving && eqAtDay <= mc.mmAtCrashEnd) return 0n;
  if (prep.wBase.eqBefore !== null && !prep.wBase.hasUnknownMarkInPool) {
    const spotAdj = ctx.isSpot && prep.mode === 'standard' && ctx.draftTouchesMainUsdc ? ctx.directCashDeltaMain : 0n;
    const preRel = minBig(prep.wBase.orderHold, mc.preExistingHoldReleased);
    const draftLock = ctx.draftTouchesMainUsdc ? ctx.restingImLock : 0n;
    const draftRel = minBig(draftLock, mc.draftHoldReleased);
    const effOrderHold = prep.wBase.orderHold - preRel + (draftLock - draftRel);
    const raw = eqAtDay + spotAdj - mc.holdAtCrashEnd - effOrderHold - prep.wBase.extraHold;
    if (prep.wBase.cappedAtZeroUnexplained && raw > 0n) return 0n;
    return raw > 0n ? raw : 0n;
  }
  return null;
}

/** The one shared pool that the draft changes, walked again with it. */
function after({
  prep,
  scenPrep,
  draftMarket,
  draft,
  affectedCrossPoolKey,
  affectedPoolUnknown,
  affectedPoolEquityAfter,
  newDraftPos,
  draftStopOrder,
  draftOrderResting,
  priced,
}: DraftInCrash): PoolCrashOutcome {
  const basePool = prep.pools.get(affectedCrossPoolKey);
  const members = basePool?.members ?? [];
  let badData = affectedPoolUnknown || affectedPoolEquityAfter === null;
  const legs: SimLeg[] = [];
  for (const m of members) {
    if (m.symbol === draft.symbol && newDraftPos && newDraftPos.isCross) continue; // replaced below
    if (!m.market || m.mark === null || m.mark <= 0n) {
      badData = true;
      break;
    }
    legs.push({
      symbol: m.symbol,
      market: m.market,
      mark: m.mark,
      to: scenPrep.shockedPrices.get(m.symbol) ?? m.mark,
      marginMode: m.marginMode,
      leverage: m.leverage,
      left: m.signedSize,
      result: 0n,
    });
  }
  if (newDraftPos && newDraftPos.isCross && newDraftPos.absSize > 0n) {
    legs.push({
      symbol: draft.symbol,
      market: draftMarket,
      mark: newDraftPos.mark,
      to: scenPrep.shockedPrices.get(draft.symbol) ?? newDraftPos.mark,
      marginMode: 'cross',
      leverage: newDraftPos.leverage,
      left: newDraftPos.signedSize,
      result: 0n,
    });
  }
  if (badData) {
    return {
      liquidatedInMove: false,
      liquidatedSymbols: new Set(),
      survivingSymbols: new Set(),
      equityAtCrashEnd: null,
      mmAtCrashEnd: 0n,
      holdAtCrashEnd: 0n,
      holdUnknown: false,
      preExistingHoldReleased: 0n,
      draftHoldReleased: 0n,
      dailyCarry: null,
      hasOpenSurviving: legs.length > 0,
      moveUnknown: true,
      carryUnknown: false,
      liquidatedByHorizon: false,
    };
  } else {
    const extraOrders: ParsedOrder[] = [];
    if (draftStopOrder && (newDraftPos?.isCross || (!priced.executesNow && draft.marginMode === 'cross'))) extraOrders.push(draftStopOrder);
    const {
      orders: poolOrders,
      isolatedDrains,
      isoInitialStates,
    } = collectOrdersForPool(prep, affectedCrossPoolKey, true, members, extraOrders);
    const extraCrashOrders: ExtraCrashOrder[] = [...isolatedDrains];
    if (draftOrderResting) extraCrashOrders.push(draftOrderResting);
    return walkPoolCrash(
      affectedCrossPoolKey,
      true,
      affectedPoolEquityAfter,
      legs,
      poolOrders,
      scenPrep.horizonDays,
      scenPrep.includeCarry,
      prep.marketsBySymbol,
      scenPrep.shockedPrices,
      prep.mode,
      extraCrashOrders,
      undefined,
      isoInitialStates,
    );
  }
}

const walk = {
  baseline,
  withdrawableBefore,
  withdrawableAfter,
  after,
  restingTrigger: computeRestingDraftTrigger,
  stopTrigger: computeDraftStopTrigger,
  staticCache: buildStaticPoolCrashCache,
  fast: evalFastStaticCrash,
};
export type CrashWalk = typeof walk;

/** `assessDraftImpact`, also in a crash. */
export const assessInCrash = (account: ImpactAccount, draft: ImpactDraft, scenario: CrashScenario | null = null): WhatKillsMeResult =>
  assessDraftImpact(account, draft, scenario && { ...scenario, walk });

/**
 * Clean-room independent brute-force oracle for BEST CUT verification.
 *
 * Imports ZERO math or simulation code from `draft-impact.ts`, `margin.ts`, `hurt.ts`, or `solver.ts` —
 * only pure data types. Literally enumerates EVERY SINGLE VALID LOT COUNT on EVERY open position
 * (and every basis-point uniform share when no single trade suffices) from first principles.
 */
import type {
  CrashScenario,
  Dec,
  ImpactAccount,
  ImpactMarket,
  ImpactOrder,
  ImpactPosition,
  MarginTier,
} from '../../../risk/draft-impact.ts';

const S = 10n ** 18n;
const HOURS_PER_DAY = 24n;
const MAX_DAYS = 45;

function parseD(raw: Dec | null | undefined): bigint | null {
  if (raw === null || raw === undefined || typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return null;
  const neg = t.startsWith('-');
  const u = neg ? t.slice(1) : t.startsWith('+') ? t.slice(1) : t;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(u)) return null;
  const dot = u.indexOf('.');
  const w = dot === -1 ? u : u.slice(0, dot) || '0';
  const f = dot === -1 ? '' : u.slice(dot + 1);
  const scaled = BigInt(w) * S + BigInt(f.slice(0, 18).padEnd(18, '0'));
  return neg && scaled !== 0n ? -scaled : scaled;
}

function fmtD(v: bigint): Dec {
  if (v === 0n) return '0';
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / S;
  const r = a % S;
  if (r === 0n) return `${neg ? '-' : ''}${w}`;
  return `${neg ? '-' : ''}${w}.${r.toString().padStart(18, '0').replace(/0+$/, '')}`;
}

const absB = (v: bigint): bigint => (v < 0n ? -v : v);
const minB = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const divF = (a: bigint, b: bigint): bigint => (a >= 0n ? a / b : -((-a + b - 1n) / b));
const divC = (a: bigint, b: bigint): bigint => (a >= 0n ? (a + b - 1n) / b : a / b);
const mulC = (a: bigint, b: bigint): bigint => divC(a * b, S);
const divSF = (a: bigint, b: bigint): bigint => divF(a * S, b);

function oracleMM(tiers: readonly MarginTier[], notional: bigint): bigint {
  if (notional <= 0n || tiers.length === 0) return 0n;
  let best = 0n;
  for (const t of tiers) {
    const r = parseD(t.maintenanceRate)!;
    const d = parseD(t.maintenanceDeduction)!;
    const val = mulC(notional, r) - d;
    if (val > best) best = val;
  }
  return best;
}

function oraclePoolKey(mode: ImpactAccount['mode'], pos: ImpactPosition, mkt: ImpactMarket | undefined): string {
  if (pos.marginMode === 'isolated') return `own:${pos.symbol}:${pos.side}`;
  if (mode === 'standard') {
    const dex = mkt?.dex ?? '';
    return dex === '' ? 'shared:USDC' : `shared:dex:${dex}`;
  }
  return `shared:${mkt?.collateralAsset ?? 'USDC'}`;
}

function oraclePriceClose(
  mkt: ImpactMarket,
  pos: ImpactPosition,
  q: bigint,
): { ok: boolean; depthExceeded: boolean; fillPrice: bigint; fee: bigint; exitCost: bigint; cutNotional: bigint } | null {
  const mark = parseD(pos.markPrice) ?? parseD(mkt.mark);
  const taker = parseD(mkt.takerFeeRate);
  if (mark === null || mark <= 0n || taker === null) return null;
  const buys = pos.side === 'short';

  let fillPrice: bigint;
  if (mkt.book !== null && mkt.book !== undefined) {
    const levels = buys ? mkt.book.asks : mkt.book.bids;
    if (!levels || levels.length === 0) return null;
    for (const lv of [...mkt.book.bids, ...mkt.book.asks]) {
      const p = parseD(lv.price);
      const s = parseD(lv.size);
      if (p === null || p <= 0n || s === null || s <= 0n) return null;
    }
    let rem = q;
    let quoteSum = 0n;
    for (const lv of levels) {
      if (rem <= 0n) break;
      const p = parseD(lv.price)!;
      const s = parseD(lv.size)!;
      const take = s < rem ? s : rem;
      quoteSum += take * p;
      rem -= take;
    }
    if (rem > 0n) {
      return { ok: false, depthExceeded: true, fillPrice: 0n, fee: 0n, exitCost: 0n, cutNotional: mulC(q, mark) };
    }
    fillPrice = buys ? divC(quoteSum, q) : divF(quoteSum, q);
  } else {
    fillPrice = mark;
  }

  const notional = mulC(q, fillPrice);
  const fee = mulC(notional, taker);
  const ds = buys ? q : -q;
  const rawFillPnl = divF(ds * (mark - fillPrice), S);
  const fillDelta = rawFillPnl < 0n ? rawFillPnl : 0n;
  return {
    ok: true,
    depthExceeded: false,
    fillPrice,
    fee,
    exitCost: fee - fillDelta,
    cutNotional: mulC(q, mark),
  };
}

interface SimLeg {
  symbol: string;
  mkt: ImpactMarket;
  mark: bigint;
  to: bigint;
  leverage: number;
  left: bigint;
  result: bigint;
}

interface SimEvent {
  tau: bigint;
  symbol: string;
  id: string;
  kind: ImpactOrder['kind'];
  price: bigint;
  buys: boolean;
  size: bigint;
  reduceOnly: boolean;
  isoDrain: boolean;
  isoLev?: number;
}

function oracleWalkPool(
  account: ImpactAccount,
  scenario: CrashScenario,
  poolKey: string,
  shared: boolean,
  initialEquity: bigint,
  members: readonly ImpactPosition[],
  cuts: ReadonlyMap<string, bigint>,
): {
  ok: boolean;
  depthExceeded: boolean;
  survives: boolean;
  equityEnd: bigint;
  mmEnd: bigint;
  totalExitCost: bigint;
  totalCutNotional: bigint;
} {
  const mktBySym = new Map(account.markets.map((m) => [m.symbol, m]));
  const shocked = new Map<string, bigint>();
  for (const [sym, px] of Object.entries(scenario.prices)) {
    const v = parseD(px);
    if (v === null || v < 0n) {
      return { ok: false, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost: 0n, totalCutNotional: 0n };
    }
    shocked.set(sym, v);
  }

  let eq = initialEquity;
  let totalExitCost = 0n;
  let totalCutNotional = 0n;
  const legs: SimLeg[] = [];
  const legBySym = new Map<string, SimLeg>();

  for (const p of members) {
    const mkt = mktBySym.get(p.symbol);
    const sz = parseD(p.size);
    const mark = parseD(p.markPrice) ?? parseD(mkt?.mark);
    if (!mkt || sz === null || sz <= 0n || mark === null || mark <= 0n || !mkt.tiers || mkt.tiers.length === 0) {
      return { ok: false, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost: 0n, totalCutNotional: 0n };
    }
    const q = cuts.get(p.symbol) ?? 0n;
    let remAbs = sz;
    if (q > 0n) {
      const priced = oraclePriceClose(mkt, p, q);
      if (!priced || !priced.ok) {
        return {
          ok: false,
          depthExceeded: priced?.depthExceeded === true,
          survives: false,
          equityEnd: 0n,
          mmEnd: 0n,
          totalExitCost: 0n,
          totalCutNotional: 0n,
        };
      }
      totalExitCost += priced.exitCost;
      totalCutNotional += priced.cutNotional;
      remAbs = sz - q;
      if (shared) eq -= priced.exitCost;
      else eq = remAbs === 0n ? 0n : divF(eq * remAbs, sz);
    }
    const leg: SimLeg = {
      symbol: p.symbol,
      mkt,
      mark,
      to: shocked.get(p.symbol) ?? mark,
      leverage: p.leverage,
      left: remAbs === 0n ? 0n : p.side === 'long' ? remAbs : -remAbs,
      result: 0n,
    };
    legs.push(leg);
    legBySym.set(leg.symbol, leg);
  }

  // Collect reaching orders for this pool (independent clean-room implementation)
  const isoPosBySym = new Map<string, ImpactPosition>();
  const isoState = new Map<string, { left: bigint; leverage: number }>();
  if (shared) {
    for (const p of account.positions) {
      if (p.marginMode !== 'isolated') continue;
      const mkt = mktBySym.get(p.symbol);
      if (!mkt || mkt.kind !== 'perp') continue;
      const crossKey =
        account.mode === 'standard' ? (mkt.dex === '' ? 'shared:USDC' : `shared:dex:${mkt.dex}`) : `shared:${mkt.collateralAsset}`;
      if (crossKey === poolKey) {
        isoPosBySym.set(p.symbol, p);
        const s = parseD(p.size) ?? 0n;
        isoState.set(p.symbol, { left: p.side === 'long' ? s : -s, leverage: p.leverage });
      }
    }
  }

  const events: SimEvent[] = [];
  for (const o of account.orders) {
    if (o.waitsForEntry) continue;
    if (o.kind === 'stop' && o.reliability !== 'exchange_market') continue;
    const mkt = mktBySym.get(o.symbol);
    if (!mkt) continue;

    let isoDrain = false;
    let isoLev: number | undefined;
    if (!shared) {
      if (o.symbol !== members[0]?.symbol) continue;
    } else {
      if (mkt.kind !== 'perp') continue;
      const crossKey =
        account.mode === 'standard' ? (mkt.dex === '' ? 'shared:USDC' : `shared:dex:${mkt.dex}`) : `shared:${mkt.collateralAsset}`;
      if (crossKey !== poolKey) continue;
      const isoPos = isoPosBySym.get(o.symbol);
      if (isoPos) {
        isoDrain = true;
        isoLev = isoPos.leverage;
      }
    }

    const leg = legBySym.get(o.symbol);
    const mark = leg ? leg.mark : parseD(mkt.mark);
    if (mark === null || mark <= 0n) continue;
    const to = shocked.get(o.symbol) ?? mark;
    if (to === mark) continue;
    const trig = parseD(o.kind === 'limit' ? o.price : (o.triggerPrice ?? o.price));
    const rem = parseD(o.remaining);
    if (trig === null || trig <= 0n || rem === null || rem < 0n) continue;
    const rises = to > mark;
    const reaches =
      o.kind === 'stop'
        ? o.side === 'sell'
          ? !rises && trig <= mark && trig >= to
          : rises && trig >= mark && trig <= to
        : o.side === 'buy'
          ? !rises && trig <= mark && trig >= to
          : rises && trig >= mark && trig <= to;
    if (!reaches) continue;
    const tau = divSF(absB(trig - mark), absB(to - mark));
    if (tau < 0n || tau > S) continue;
    events.push({
      tau,
      symbol: o.symbol,
      id: o.id,
      kind: o.kind,
      price: trig,
      buys: o.side === 'buy',
      size: rem,
      reduceOnly: o.reduceOnly,
      isoDrain,
      ...(isoLev !== undefined ? { isoLev } : {}),
    });
  }
  events.sort((a, b) =>
    a.tau !== b.tau
      ? a.tau < b.tau
        ? -1
        : 1
      : a.symbol !== b.symbol
        ? a.symbol < b.symbol
          ? -1
          : 1
        : a.id < b.id
          ? -1
          : a.id > b.id
            ? 1
            : 0,
  );

  const pxAt = (l: SimLeg, tau: bigint): bigint => (tau === 0n ? l.mark : tau === S ? l.to : l.mark + divF((l.to - l.mark) * tau, S));
  let unknown = false;

  const evalTau = (tau: bigint, exactSym?: string, exactPx?: bigint) => {
    let curEq = eq;
    let curMM = 0n;
    let open = false;
    for (const l of legs) {
      curEq += l.result;
      if (l.left !== 0n) {
        open = true;
        const px = exactSym === l.symbol && exactPx !== undefined ? exactPx : pxAt(l, tau);
        curEq += divF(l.left * (px - l.mark), S);
        if (!l.mkt.tiers || l.mkt.tiers.length === 0) unknown = true;
        else curMM += oracleMM(l.mkt.tiers, mulC(absB(l.left), px));
      }
    }
    return { eq: curEq, mm: curMM, open };
  };

  const isLiq = (tau: bigint, exactSym?: string, exactPx?: bigint): boolean => {
    const st = evalTau(tau, exactSym, exactPx);
    if (unknown) return false;
    return st.open && st.eq <= st.mm;
  };

  if (isLiq(0n)) {
    return { ok: !unknown, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost, totalCutNotional };
  }

  for (const ev of events) {
    if (isLiq(ev.tau, ev.symbol, ev.price)) {
      return { ok: !unknown, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost, totalCutNotional };
    }
    const evMkt = mktBySym.get(ev.symbol);
    const feeRateRaw = evMkt ? parseD(ev.kind === 'limit' ? evMkt.makerFeeRate : evMkt.takerFeeRate) : null;
    const feeRate = feeRateRaw === null ? null : feeRateRaw > 0n ? feeRateRaw : 0n;

    if (ev.isoDrain) {
      const st = isoState.get(ev.symbol) ?? { left: 0n, leverage: Math.max(1, ev.isoLev ?? 1) };
      const heldAbs = absB(st.left);
      const against = st.left !== 0n && st.left > 0n !== ev.buys;
      const req = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
      if (req > 0n) {
        const closes = against ? minB(heldAbs, req) : 0n;
        const opens = ev.reduceOnly ? 0n : req - closes;
        const sign = ev.buys ? 1n : -1n;
        if (closes > 0n) st.left += sign * closes;
        if (opens > 0n) {
          const ntl = mulC(opens, ev.price);
          const im = divC(ntl, BigInt(Math.max(1, st.leverage)));
          if (feeRate === null) unknown = true;
          const fee = feeRate !== null ? mulC(ntl, feeRate) : 0n;
          eq -= im + fee;
          st.left += sign * opens;
        }
        isoState.set(ev.symbol, st);
      }
      if (isLiq(ev.tau, ev.symbol, ev.price)) {
        return { ok: !unknown, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost, totalCutNotional };
      }
      continue;
    }

    let leg = legBySym.get(ev.symbol);
    if (!leg) {
      if (ev.reduceOnly || !shared || !evMkt) continue;
      const mk = parseD(evMkt.mark);
      if (mk === null || mk <= 0n) continue;
      leg = { symbol: ev.symbol, mkt: evMkt, mark: mk, to: shocked.get(ev.symbol) ?? mk, leverage: 1, left: 0n, result: 0n };
      legs.push(leg);
      legBySym.set(leg.symbol, leg);
    }

    const heldAbs = absB(leg.left);
    const against = leg.left !== 0n && leg.left > 0n !== ev.buys;
    const req = ev.size === 0n && ev.reduceOnly ? heldAbs : ev.size;
    if (req <= 0n) continue;
    const closes = against ? minB(heldAbs, req) : 0n;
    const opens = ev.reduceOnly ? 0n : req - closes;
    const filled = closes + opens;
    if (filled <= 0n) continue;
    const feeQty = shared ? filled : closes;
    if (feeQty > 0n && feeRate === null) unknown = true;
    const fillFee = feeQty > 0n && feeRate !== null ? mulC(mulC(feeQty, ev.price), feeRate) : 0n;
    const sign = ev.buys ? 1n : -1n;

    if (closes > 0n) {
      if (shared) {
        const closedSigned = leg.left > 0n ? closes : -closes;
        leg.result += divF(closedSigned * (ev.price - leg.mark), S);
        leg.left += sign * closes;
      } else {
        const remAbs = heldAbs - closes;
        if (remAbs === 0n) {
          eq = 0n;
          leg.result = 0n;
          leg.left = 0n;
        } else {
          eq = divF((eq + leg.result) * remAbs, heldAbs);
          leg.result = 0n;
          leg.left += sign * closes;
        }
      }
    }
    if (opens > 0n) {
      if (!shared) eq += divC(mulC(opens, ev.price), BigInt(Math.max(1, leg.leverage)));
      leg.result += divF(sign * opens * (leg.mark - ev.price), S);
      leg.left += sign * opens;
    }
    if (shared || leg.left !== 0n) eq -= fillFee;

    if (isLiq(ev.tau, ev.symbol, ev.price)) {
      return { ok: !unknown, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost, totalCutNotional };
    }
  }

  if (isLiq(S)) {
    return { ok: !unknown, depthExceeded: false, survives: false, equityEnd: 0n, mmEnd: 0n, totalExitCost, totalCutNotional };
  }

  const end = evalTau(S);
  const horizonDays = Math.max(0, Math.min(MAX_DAYS, Math.trunc(scenario.horizonDays)));
  if (!unknown && scenario.includeCarry === true && end.open) {
    let dailyCarry = 0n;
    for (const l of legs) {
      if (l.left === 0n) continue;
      const fr = parseD(l.mkt.hourlyFundingRate);
      if (fr === null) {
        unknown = true;
        break;
      }
      dailyCarry += divF(-l.left * l.to * fr * HOURS_PER_DAY, S * S);
    }
    if (!unknown && horizonDays > 0 && end.eq + dailyCarry * BigInt(horizonDays) <= end.mm) {
      return { ok: true, depthExceeded: false, survives: false, equityEnd: end.eq, mmEnd: end.mm, totalExitCost, totalCutNotional };
    }
  }

  return { ok: !unknown, depthExceeded: false, survives: !unknown, equityEnd: end.eq, mmEnd: end.mm, totalExitCost, totalCutNotional };
}

export interface BruteOracleSingle {
  readonly kind: 'single';
  readonly poolKey: string;
  readonly symbol: string;
  readonly cutBase: Dec;
  readonly exitCost: Dec;
  readonly cutNotional: Dec;
  readonly equityAfterFall: Dec;
  readonly mmAfterFall: Dec;
  readonly stake: Dec;
}

export interface BruteOraclePool {
  readonly kind: 'pool';
  readonly poolKey: string;
  readonly share: Dec;
  readonly totalExitCost: Dec;
  readonly totalCutNotional: Dec;
  readonly equityAfterFall: Dec;
  readonly mmAfterFall: Dec;
  readonly stake: Dec;
}

export type BruteOracleResult =
  | { readonly status: 'safe' }
  | { readonly status: 'unknown' }
  | { readonly status: 'cannot_survive' }
  | { readonly status: 'cut'; readonly best: BruteOracleSingle | BruteOraclePool };

function resolvePoolEquity(account: ImpactAccount, key: string, shared: boolean, members: readonly ImpactPosition[]): bigint | null {
  const mktBySym = new Map(account.markets.map((m) => [m.symbol, m]));
  if (!shared) {
    const p = members[0]!;
    if (p.isolatedEquity !== undefined && p.isolatedEquity !== null) return parseD(p.isolatedEquity);
    const m = parseD(p.margin);
    const u = parseD(p.unrealisedPnl);
    return m !== null && u !== null ? m + u : null;
  }
  const explicit = key in account.poolCrossEquity ? parseD(account.poolCrossEquity[key]) : null;
  if (explicit !== null) return explicit;

  // Fallback implied from exchange liquidationPrice (matching Hyperliquid formula)
  let totalMM = 0n;
  const cands: { spare: bigint; coarse: bigint }[] = [];
  for (const p of members) {
    const mkt = mktBySym.get(p.symbol);
    const sz = parseD(p.size);
    const mk = parseD(p.markPrice) ?? parseD(mkt?.mark);
    const tick = parseD(mkt?.tickSize);
    if (!mkt?.tiers?.length || sz === null || sz <= 0n || mk === null || mk <= 0n || tick === null || tick <= 0n) return null;
    const mmSelf = oracleMM(mkt.tiers, mulC(sz, mk));
    totalMM += mmSelf;
    if (p.liquidationPrice.known) {
      const liq = parseD(p.liquidationPrice.value);
      if (liq !== null) {
        const signed = p.side === 'long' ? sz : -sz;
        const mmAt = oracleMM(mkt.tiers, mulC(sz, liq));
        const pnl = divF(signed * (liq - mk), S);
        cands.push({ spare: mmAt - pnl - mmSelf, coarse: sz * tick });
      }
    }
  }
  cands.sort((a, b) => (a.coarse < b.coarse ? -1 : a.coarse > b.coarse ? 1 : 0));
  if (cands.length === 0) return null;
  const trialEq = cands[0]!.spare + totalMM;
  // Cross-check consistency with every member's reported venue liquidation price (within 0.5%)
  for (const p of members) {
    const mkt = mktBySym.get(p.symbol)!;
    const sz = parseD(p.size)!;
    const mk = parseD(p.markPrice) ?? parseD(mkt.mark)!;
    const tick = parseD(mkt.tickSize)!;
    const signed = p.side === 'long' ? sz : -sz;
    const mmSelf = oracleMM(mkt.tiers!, mulC(sz, mk));
    const spare = trialEq - totalMM;
    const liqPx = oracleSingleLiq(mkt.tiers!, signed, mk, tick, trialEq, totalMM, spare, mmSelf);
    if (p.liquidationPrice.known) {
      const rep = parseD(p.liquidationPrice.value);
      if (rep === null) continue;
      if (liqPx === null) return null;
      const most = rep > mk ? rep : mk;
      if (absB(liqPx - rep) * 200n > most) return null;
    } else if (p.liquidationPrice.none === true) {
      if (liqPx !== null) return null;
    }
  }
  return trialEq;
}

function oracleSingleLiq(
  tiers: readonly MarginTier[],
  signed: bigint,
  mark: bigint,
  tick: bigint,
  eq: bigint,
  totalMM: bigint,
  spare: bigint,
  mmSelf: bigint,
): bigint | null {
  const abs = absB(signed);
  const otherMM = totalMM - mmSelf;
  const eqAt = (px: bigint): bigint => eq + divF(signed * (px - mark), S);
  const mmAt = (px: bigint): bigint => otherMM + oracleMM(tiers, mulC(abs, px));
  const okAt = (px: bigint): boolean => eqAt(px) > mmAt(px);
  if (spare <= 0n || !okAt(mark)) return mark;
  if (signed > 0n) {
    if (okAt(0n)) return null;
    let lo = 0n;
    let hi = mark;
    for (let i = 0; i < 80 && hi - lo > 1n; i += 1) {
      const mid = (lo + hi) / 2n;
      if (okAt(mid)) hi = mid;
      else lo = mid;
    }
    const ticks = divC(hi, tick);
    return ticks * tick;
  }
  let lo = mark;
  let hi = mark * 2n;
  for (let i = 0; i < 60 && okAt(hi); i += 1) hi *= 2n;
  if (okAt(hi)) return null;
  for (let i = 0; i < 80 && hi - lo > 1n; i += 1) {
    const mid = (lo + hi) / 2n;
    if (okAt(mid)) lo = mid;
    else hi = mid;
  }
  const ticks = divF(lo, tick);
  return ticks * tick;
}

export interface BruteOracleOptions {
  /** Near-full-close snap share (defaults to `'0.85'`, matching solver default). Pass `null` or `'1'` to disable. */
  readonly fullCloseSnapShare?: Dec | null;
}

/**
 * Literal exhaustive brute-force oracle: tries EVERY SINGLE VALID LOT COUNT on EVERY open position
 * in every endangered pool (and all 10,000 bps uniform shares when no single trade suffices),
 * with the exact same near-full-close snap rule as the solver.
 */
export function bruteForceBestCut(account: ImpactAccount, scenario: CrashScenario, options: BruteOracleOptions = {}): BruteOracleResult {
  if (account.positions.length === 0) return { status: 'safe' };
  if (account.mode !== 'standard' && account.mode !== 'unified') return { status: 'unknown' };

  const snapRaw = options.fullCloseSnapShare === undefined ? '0.85' : options.fullCloseSnapShare;
  const snapParsed = snapRaw === null ? null : parseD(snapRaw);
  const snapShare = snapParsed !== null && snapParsed > 0n && snapParsed < S ? snapParsed : null;

  const mktBySym = new Map(account.markets.map((m) => [m.symbol, m]));
  for (const px of Object.values(scenario.prices)) {
    const v = parseD(px);
    if (v === null || v < 0n) return { status: 'unknown' };
  }

  const byPool = new Map<string, ImpactPosition[]>();
  for (const p of account.positions) {
    const sz = parseD(p.size);
    if (sz === null || sz < 0n) return { status: 'unknown' };
    if (sz === 0n) continue;
    const key = oraclePoolKey(account.mode, p, mktBySym.get(p.symbol));
    const list = byPool.get(key) ?? [];
    list.push(p);
    byPool.set(key, list);
  }

  let bestGlobal: ((BruteOracleSingle | BruteOraclePool) & { stakeBig: bigint }) | null = null;
  let anyUnknown = false;
  let anyImpossible = false;

  for (const [poolKey, members] of byPool) {
    const shared = !poolKey.startsWith('own:');
    const eq = resolvePoolEquity(account, poolKey, shared, members);
    if (eq === null) {
      anyUnknown = true;
      continue;
    }

    const base = oracleWalkPool(account, scenario, poolKey, shared, eq, members, new Map());
    if (!base.ok) {
      anyUnknown = true;
      continue;
    }
    if (base.survives) continue;

    let fallbackNtl = 0n;
    for (const p of members) {
      const mkt = mktBySym.get(p.symbol);
      const mk = parseD(p.markPrice) ?? parseD(mkt?.mark) ?? 0n;
      const sz = parseD(p.size) ?? 0n;
      fallbackNtl += mulC(sz, mk);
    }
    const stakeBig = eq > 0n ? eq : fallbackNtl > 0n ? fallbackNtl : 1n;

    // Exhaustively enumerate EVERY valid lot on EVERY member position
    let poolBestSingle: {
      symbol: string;
      q: bigint;
      shareScaled: bigint;
      exitCost: bigint;
      cutNotional: bigint;
      equityEnd: bigint;
      mmEnd: bigint;
    } | null = null;
    let poolRuleUnknown = false;
    let poolDepthHit = false;

    for (const p of members) {
      const mkt = mktBySym.get(p.symbol);
      const lot = parseD(mkt?.lotSize);
      const absSize = parseD(p.size);
      const mark = parseD(p.markPrice) ?? parseD(mkt?.mark);
      const taker = parseD(mkt?.takerFeeRate);
      if (!mkt || lot === null || lot <= 0n || absSize === null || absSize <= 0n || mark === null || mark <= 0n || taker === null) {
        poolRuleUnknown = true;
        continue;
      }
      if (mkt.book !== null && mkt.book !== undefined) {
        const levels = p.side === 'short' ? mkt.book.asks : mkt.book.bids;
        if (!levels || levels.length === 0) {
          poolRuleUnknown = true;
          continue;
        }
        let badBook = false;
        for (const lv of [...mkt.book.bids, ...mkt.book.asks]) {
          const lp = parseD(lv.price);
          const ls = parseD(lv.size);
          if (lp === null || lp <= 0n || ls === null || ls <= 0n) badBook = true;
        }
        if (badBook) {
          poolRuleUnknown = true;
          continue;
        }
      }

      const minNtl = parseD(mkt.minOrderNotional);
      const maxPartialStep = absSize > 1n ? (absSize - 1n) / lot : 0n;
      let minPartialStep = 1n;
      if (minNtl !== null && minNtl > 0n) {
        const needed = divC(minNtl * S, lot * mark);
        if (needed > minPartialStep) minPartialStep = needed;
      }

      const evalCandidateList = (
        qs: readonly bigint[],
      ): {
        symbol: string;
        q: bigint;
        shareScaled: bigint;
        exitCost: bigint;
        cutNotional: bigint;
        equityEnd: bigint;
        mmEnd: bigint;
      } | null => {
        let bestForPos: {
          symbol: string;
          q: bigint;
          shareScaled: bigint;
          exitCost: bigint;
          cutNotional: bigint;
          equityEnd: bigint;
          mmEnd: bigint;
        } | null = null;
        for (const q of qs) {
          const res = oracleWalkPool(account, scenario, poolKey, shared, eq, members, new Map([[p.symbol, q]]));
          if (!res.ok) {
            if (res.depthExceeded) {
              poolDepthHit = true;
              break; // deeper q also exceeds book depth
            }
            poolRuleUnknown = true;
            continue;
          }
          if (!res.survives) continue;
          const shareScaled = q >= absSize ? S : divC(q * S, absSize);
          const cand = {
            symbol: p.symbol,
            q,
            shareScaled,
            exitCost: res.totalExitCost,
            cutNotional: res.totalCutNotional,
            equityEnd: res.equityEnd,
            mmEnd: res.mmEnd,
          };
          if (
            bestForPos === null ||
            cand.exitCost < bestForPos.exitCost ||
            (cand.exitCost === bestForPos.exitCost &&
              (cand.cutNotional < bestForPos.cutNotional ||
                (cand.cutNotional === bestForPos.cutNotional && cand.shareScaled < bestForPos.shareScaled)))
          ) {
            bestForPos = cand;
          }
        }
        return bestForPos;
      };

      let posWinner: ReturnType<typeof evalCandidateList> = null;
      if (snapShare !== null) {
        const cleanQs: bigint[] = [];
        const residualQs: bigint[] = [];
        for (let k = minPartialStep; k <= maxPartialStep; k += 1n) {
          const q = k * lot;
          const belowShare = q * S < absSize * snapShare;
          const aboveDust = minNtl === null || minNtl <= 0n || ((absSize - q) * mark) / S >= minNtl;
          if (belowShare && aboveDust) cleanQs.push(q);
          else residualQs.push(q);
        }
        // Phase 1: clean partials
        posWinner = evalCandidateList(cleanQs);
        // Phase 2: full close when surviving requires >= snapShare or leaves untradeable dust
        if (posWinner === null) posWinner = evalCandidateList([absSize]);
        // Phase 3: residual near-full partials only if full close failed (e.g. thin book or broken hedge)
        if (posWinner === null) posWinner = evalCandidateList(residualQs);
      } else {
        const allQs: bigint[] = [];
        for (let k = minPartialStep; k <= maxPartialStep; k += 1n) allQs.push(k * lot);
        allQs.push(absSize);
        posWinner = evalCandidateList(allQs);
      }

      if (posWinner !== null) {
        if (
          poolBestSingle === null ||
          posWinner.exitCost < poolBestSingle.exitCost ||
          (posWinner.exitCost === poolBestSingle.exitCost &&
            (posWinner.cutNotional < poolBestSingle.cutNotional ||
              (posWinner.cutNotional === poolBestSingle.cutNotional &&
                (posWinner.shareScaled < poolBestSingle.shareScaled ||
                  (posWinner.shareScaled === poolBestSingle.shareScaled && posWinner.symbol < poolBestSingle.symbol)))))
        ) {
          poolBestSingle = posWinner;
        }
      }
    }

    if (poolBestSingle !== null) {
      if (poolRuleUnknown) {
        anyUnknown = true;
        continue;
      }
      const entry: BruteOracleSingle & { stakeBig: bigint } = {
        kind: 'single',
        poolKey,
        symbol: poolBestSingle.symbol,
        cutBase: fmtD(poolBestSingle.q),
        exitCost: fmtD(poolBestSingle.exitCost),
        cutNotional: fmtD(poolBestSingle.cutNotional),
        equityAfterFall: fmtD(poolBestSingle.equityEnd),
        mmAfterFall: fmtD(poolBestSingle.mmEnd),
        stake: fmtD(stakeBig),
        stakeBig,
      };
      if (
        bestGlobal === null ||
        entry.stakeBig > bestGlobal.stakeBig ||
        (entry.stakeBig === bestGlobal.stakeBig && entry.poolKey < bestGlobal.poolKey)
      ) {
        bestGlobal = entry;
      }
      continue;
    }

    if (poolRuleUnknown) {
      anyUnknown = true;
      continue;
    }

    // Brute force all 10,000 bps uniform shares when no single trade suffices
    // (skipping consecutive bps whose rounded lot vector is identical — 100% equivalent to evaluating all 10,000)
    let poolBestMulti: (BruteOraclePool & { stakeBig: bigint }) | null = null;
    let multiUnknown = false;
    if (members.length >= 2) {
      let prevSig = '';
      for (let bps = 1n; bps <= 10_000n; bps += 1n) {
        const shareScaled = bps === 10_000n ? S : (bps * S) / 10_000n;
        const cuts = new Map<string, bigint>();
        let sig = '';
        for (const p of members) {
          const mkt = mktBySym.get(p.symbol)!;
          const lot = parseD(mkt.lotSize)!;
          const absSize = parseD(p.size)!;
          const mark = parseD(p.markPrice) ?? parseD(mkt.mark)!;
          const minNtl = parseD(mkt.minOrderNotional);
          let q: bigint;
          if (bps === 10_000n) q = absSize;
          else {
            const raw = (absSize * shareScaled) / S;
            q = (raw / lot) * lot;
            if (q <= 0n) continue;
            if (q < absSize && minNtl !== null && minNtl > 0n && (q * mark) / S < minNtl) continue;
          }
          if (q > 0n) {
            cuts.set(p.symbol, q);
            sig += `${p.symbol}=${q};`;
          }
        }
        if (cuts.size === 0 || sig === prevSig) continue;
        prevSig = sig;
        const res = oracleWalkPool(account, scenario, poolKey, shared, eq, members, cuts);
        if (!res.ok) {
          multiUnknown = true;
          continue;
        }
        if (res.survives) {
          let chosenBps = bps;
          let chosenRes = res;
          if (snapShare !== null && bps < 10_000n) {
            const snapBps = divC(snapShare * 10_000n, S);
            if (bps >= snapBps) {
              const fullCuts = new Map<string, bigint>();
              for (const p of members) {
                const absSize = parseD(p.size)!;
                if (absSize > 0n) fullCuts.set(p.symbol, absSize);
              }
              const fullRes = oracleWalkPool(account, scenario, poolKey, shared, eq, members, fullCuts);
              if (fullRes.ok && fullRes.survives) {
                chosenBps = 10_000n;
                chosenRes = fullRes;
              }
            }
          }
          poolBestMulti = {
            kind: 'pool',
            poolKey,
            share: chosenBps === 10_000n ? '1' : fmtD((chosenBps * S) / 10_000n),
            totalExitCost: fmtD(chosenRes.totalExitCost),
            totalCutNotional: fmtD(chosenRes.totalCutNotional),
            equityAfterFall: fmtD(chosenRes.equityEnd),
            mmAfterFall: fmtD(chosenRes.mmEnd),
            stake: fmtD(stakeBig),
            stakeBig,
          };
          break;
        }
      }
    }

    if (poolBestMulti !== null) {
      if (
        bestGlobal === null ||
        poolBestMulti.stakeBig > bestGlobal.stakeBig ||
        (poolBestMulti.stakeBig === bestGlobal.stakeBig && poolBestMulti.poolKey < bestGlobal.poolKey)
      ) {
        bestGlobal = poolBestMulti;
      }
    } else if (poolDepthHit || multiUnknown) {
      anyUnknown = true;
    } else {
      anyImpossible = true;
    }
  }

  if (bestGlobal !== null) {
    const { stakeBig: _s, ...clean } = bestGlobal;
    return { status: 'cut', best: clean };
  }
  if (anyUnknown) return { status: 'unknown' };
  if (anyImpossible) return { status: 'cannot_survive' };
  return { status: 'safe' };
}

/** Independent survival verifier for ANY proposed cut plan (also works for huge `totalSteps` > 2,500!). */
export function oracleVerifySingleCut(
  account: ImpactAccount,
  scenario: CrashScenario,
  poolKey: string,
  symbol: string,
  cutBase: Dec,
): { ok: boolean; survives: boolean; exitCost: Dec; cutNotional: Dec; equityAfterFall: Dec; mmAfterFall: Dec } {
  const mktBySym = new Map(account.markets.map((m) => [m.symbol, m]));
  const shared = !poolKey.startsWith('own:');
  const members = account.positions.filter((p) => oraclePoolKey(account.mode, p, mktBySym.get(p.symbol)) === poolKey);
  const eq = resolvePoolEquity(account, poolKey, shared, members);
  const q = parseD(cutBase);
  if (eq === null || q === null) {
    return { ok: false, survives: false, exitCost: '0', cutNotional: '0', equityAfterFall: '0', mmAfterFall: '0' };
  }
  const res = oracleWalkPool(account, scenario, poolKey, shared, eq, members, new Map([[symbol, q]]));
  return {
    ok: res.ok,
    survives: res.survives,
    exitCost: fmtD(res.totalExitCost),
    cutNotional: fmtD(res.totalCutNotional),
    equityAfterFall: fmtD(res.equityEnd),
    mmAfterFall: fmtD(res.mmEnd),
  };
}

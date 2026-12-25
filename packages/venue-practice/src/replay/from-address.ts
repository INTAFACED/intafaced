import { abs, add, compare, div, formatAmount, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { AddressReader, AddressReaderError, type RealAccount, type RealFill, type RealRecord } from '@intafaced/address-reader';
import type { ReplayAddressFailure, ReplayCandle, ReplayEvent, ReplayMarketCandles } from '@intafaced/venue-contracts';
import type { RealHistory } from '../engine.js';
import { hourOf, HOUR_MS } from '../account.js';
import { firstSetting, practiceMarket, symbolOf, type ListedCoin } from '../market.js';
import {
  buildStepsFromCandles,
  downToStep,
  MINUTE_MS,
  TEN_MINUTES_MS,
  type ReplayFundingRate,
  type ReplayInitialPosition,
  type ReplayScenarioInternal,
} from './types.js';

export type ReplayAddressReads = Pick<AddressReader, 'account' | 'fills' | 'record' | 'role' | 'volume'>;

const LEAD_MINUTES = 60;
const DAY_MS = 24 * HOUR_MS;
/** Hyperliquid keeps up to 5,000 1-minute candles (~83.3h). Stay safely inside with lead bars. */
const CANDLE_REACH_MS = 4_800 * MINUTE_MS;
const MIN_LOSS_USDC = parseAmount('1');
const MAX_REPLAY_MARKETS = 4;

interface CandidateWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly loss: Amount; // negative amount (more negative = more expensive)
  readonly primaryCoin: string;
  readonly kind: 'realised' | 'drawdown';
  readonly usedFills: readonly RealFill[];
}

const floorMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatUtcMoment(ms: number): string {
  const d = new Date(ms);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

/** Finds the 10-minute window with the largest realized loss (closedPnl - fees) across listed perp fills. */
function findWorstRealisedWindow(args: {
  readonly fills: readonly RealFill[];
  readonly listedCoins: ReadonlySet<string>;
  readonly minStartMs: number;
  readonly maxEndMs: number;
}): CandidateWindow | null {
  const { fills, listedCoins, minStartMs, maxEndMs } = args;
  const eligible = fills.filter(
    (f) => listedCoins.has(f.coin) && f.feeCoin === 'USDC' && f.made !== null && f.atMs >= minStartMs && f.atMs <= maxEndMs,
  );
  if (eligible.length === 0) return null;

  let best: CandidateWindow | null = null;
  for (let i = 0; i < eligible.length; i += 1) {
    const first = eligible[i];
    if (!first) continue;
    // Anchor T0 one minute before the first losing fill when possible so the position is visibly open before the hit.
    const rawStart = floorMinute(first.atMs);
    const startMs = rawStart - MINUTE_MS >= minStartMs ? rawStart - MINUTE_MS : rawStart;
    const endMs = startMs + TEN_MINUTES_MS;
    if (endMs > maxEndMs) continue;

    let net = ZERO;
    const byCoin = new Map<string, Amount>();
    const inWin: RealFill[] = [];
    for (let j = i; j < eligible.length; j += 1) {
      const f = eligible[j];
      if (!f || f.atMs >= endMs) break;
      const pnl = sub(f.made ?? ZERO, f.fee);
      net = add(net, pnl);
      byCoin.set(f.coin, add(byCoin.get(f.coin) ?? ZERO, pnl));
      inWin.push(f);
    }
    if (compare(net, -MIN_LOSS_USDC) > 0) continue;
    if (!best || compare(net, best.loss) < 0) {
      const primaryCoin = [...byCoin.entries()].sort((a, b) => compare(a[1], b[1]))[0]?.[0] ?? first.coin;
      best = { startMs, endMs, loss: net, primaryCoin, kind: 'realised', usedFills: inWin };
    }
  }
  return best;
}

/**
 * For a trader with open perp positions (e.g. active borrowed accounts or unrealized drawdowns),
 * scans their top 1-2 open positions over the last 24h of real 1m candles for the worst 10-minute move against them.
 */
async function findWorstOpenDrawdown(args: {
  readonly real: RealAccount | null;
  readonly fills: readonly RealFill[];
  readonly listedByCoin: ReadonlyMap<string, ListedCoin>;
  readonly history: RealHistory;
  readonly nowMs: number;
}): Promise<CandidateWindow | null> {
  const { real, fills, listedByCoin, history, nowMs } = args;
  if (!real) return null;
  const open = real.lists
    .filter((l) => l.token === 0)
    .flatMap((l) => l.positions)
    .filter((p) => p.size !== ZERO && listedByCoin.has(p.coin))
    .sort((a, b) => compare(abs(b.value), abs(a.value)))
    .slice(0, 2);
  if (open.length === 0) return null;

  const endBound = floorMinute(nowMs) - MINUTE_MS;
  const dayStart = endBound - DAY_MS;
  let best: CandidateWindow | null = null;

  for (const pos of open) {
    // Only scan after the most recent time this position was flat (from fills), if visible in fills.
    let heldSince = dayStart;
    const coinFills = fills.filter((f) => f.coin === pos.coin);
    for (let i = coinFills.length - 1; i >= 0; i -= 1) {
      const f = coinFills[i];
      if (!f) continue;
      const after = f.side === 'buy' ? add(f.before, f.size) : sub(f.before, f.size);
      if (f.before === ZERO && after !== ZERO && after > ZERO === pos.size > ZERO) {
        heldSince = Math.max(dayStart, floorMinute(f.atMs) + MINUTE_MS);
        break;
      }
    }
    if (endBound - heldSince < TEN_MINUTES_MS) continue;
    let bars;
    try {
      bars = await history.candles({ coin: pos.coin, interval: '1m', startMs: heldSince, endMs: endBound, turn: 'person' });
    } catch {
      continue;
    }
    for (let i = 0; i + 10 <= bars.length; i += 1) {
      const openBar = bars[i];
      const closeBar = bars[i + 9];
      if (!openBar || !closeBar) continue;
      if (closeBar.openMs - openBar.openMs !== 9 * MINUTE_MS) continue;
      const startPrice = parseAmount(openBar.open);
      let worstPrice = parseAmount(closeBar.close);
      for (let k = 0; k < 10; k += 1) {
        const b = bars[i + k];
        if (!b) continue;
        const extreme = pos.size > ZERO ? parseAmount(b.low) : parseAmount(b.high);
        if (pos.size > ZERO ? compare(extreme, worstPrice) < 0 : compare(extreme, worstPrice) > 0) worstPrice = extreme;
      }
      const move = mul(pos.size, sub(worstPrice, startPrice));
      if (compare(move, -MIN_LOSS_USDC) > 0) continue;
      if (!best || compare(move, best.loss) < 0) {
        best = {
          startMs: openBar.openMs,
          endMs: openBar.openMs + TEN_MINUTES_MS,
          loss: move,
          primaryCoin: pos.coin,
          kind: 'drawdown',
          usedFills: [],
        };
      }
    }
  }
  return best;
}

/**
 * Reconstructs exact position size and average entry at T0 for a coin using Hyperliquid's recorded fill history.
 * Hyperliquid fills carry `before` (startPosition), so the first fill at or after T0 gives the exact position at T0.
 */
function reconstructPositionAtT0(args: {
  readonly coin: string;
  readonly t0Ms: number;
  readonly fills: readonly RealFill[];
  readonly currentPos: {
    readonly size: Amount;
    readonly value: Amount;
    readonly profit: Amount;
    readonly leverage: number;
    readonly isolated: boolean;
  } | null;
  readonly t0OpenPrice: Amount;
}): { readonly size: Amount; readonly cost: Amount; readonly entryEstimated: boolean } | null {
  const { coin, t0Ms, fills, currentPos, t0OpenPrice } = args;
  const coinFills = fills.filter((f) => f.coin === coin).sort((a, b) => a.atMs - b.atMs);
  const firstAtOrAfter = coinFills.find((f) => f.atMs >= t0Ms);
  let sizeAtT0: Amount;
  if (firstAtOrAfter) {
    sizeAtT0 = firstAtOrAfter.before;
  } else if (currentPos && currentPos.size !== ZERO) {
    sizeAtT0 = currentPos.size;
  } else {
    const lastBefore = coinFills.at(-1);
    if (!lastBefore) return null;
    sizeAtT0 = lastBefore.side === 'buy' ? add(lastBefore.before, lastBefore.size) : sub(lastBefore.before, lastBefore.size);
  }
  if (sizeAtT0 === ZERO) return null;

  // Walk fills strictly before T0 to compute exact average entry cost when the opening is within the 2,000-fill window.
  const beforeFills = coinFills.filter((f) => f.atMs < t0Ms);
  let trackedSize = ZERO;
  let trackedCost = ZERO;
  let openedCleanly = false;
  for (const f of beforeFills) {
    if (f.before === ZERO) {
      trackedSize = ZERO;
      trackedCost = ZERO;
      openedCleanly = true;
    }
    if (!openedCleanly) continue;
    const bought = f.side === 'buy';
    const held = abs(trackedSize);
    const closes = trackedSize !== ZERO && trackedSize > ZERO !== bought ? (compare(held, f.size) <= 0 ? held : f.size) : ZERO;
    const opens = sub(f.size, closes);
    if (closes > ZERO) {
      const remaining = sub(held, closes);
      trackedCost = remaining === ZERO ? ZERO : div(mul(trackedCost, remaining), held);
      trackedSize = trackedSize > ZERO ? sub(trackedSize, closes) : add(trackedSize, closes);
    }
    if (opens > ZERO) {
      const val = mul(opens, f.price);
      trackedSize = bought ? add(trackedSize, opens) : sub(trackedSize, opens);
      trackedCost = bought ? add(trackedCost, val) : sub(trackedCost, val);
    }
  }

  if (openedCleanly && trackedSize === sizeAtT0) {
    return { size: sizeAtT0, cost: trackedCost, entryEstimated: false };
  }
  // If position stayed unchanged from T0 to now and matches current account snapshot, use exact current cost!
  if (!firstAtOrAfter && currentPos && currentPos.size === sizeAtT0) {
    return { size: sizeAtT0, cost: sub(currentPos.value, currentPos.profit), entryEstimated: false };
  }
  // Position opened before the 2,000-fill horizon: anchor honestly at T0's real 1-minute open price.
  return { size: sizeAtT0, cost: mul(sizeAtT0, t0OpenPrice), entryEstimated: true };
}

/** Nearest historical equity point from Hyperliquid's portfolio record, or null if unavailable. */
function equityNearT0(record: RealRecord | null, t0Ms: number): { readonly worth: Amount; readonly ageHours: number } | null {
  const first = record?.points[0];
  if (!record || !first) return null;
  let best = first;
  let bestDist = Math.abs(best.atMs - t0Ms);
  for (const pt of record.points) {
    const dist = Math.abs(pt.atMs - t0Ms);
    if (dist < bestDist) {
      best = pt;
      bestDist = dist;
    }
  }
  if (best.worth <= ZERO) return null;
  return { worth: best.worth, ageHours: Math.round(bestDist / HOUR_MS) };
}

export type BuiltAddressScenario =
  | { readonly ok: true; readonly scenario: ReplayScenarioInternal }
  | { readonly ok: false; readonly failure: ReplayAddressFailure; readonly words: string };

/**
 * Builds a complete isolated 10-minute replay scenario from any public Hyperliquid address (or borrowed active trader).
 * Reuses AddressReader + MarketReader without inventing missing history: every gap is listed explicitly in `gaps`.
 */
export async function buildScenarioFromAddress(args: {
  readonly rawAddress: string;
  readonly shown: boolean;
  readonly id: string;
  readonly nowMs: number;
  readonly listedCoins: readonly ListedCoin[];
  readonly reads: ReplayAddressReads;
  readonly history: RealHistory;
}): Promise<BuiltAddressScenario> {
  const { shown, id, nowMs, listedCoins, reads, history } = args;
  const listedByCoin = new Map(listedCoins.map((c) => [c.coin, c]));
  const listedSet = new Set(listedByCoin.keys());

  let address = args.rawAddress;
  let fillsResult;
  let realAccount: RealAccount | null = null;
  let record: RealRecord | null = null;
  let volumeMap: ReadonlyMap<string, Amount> | null = null;

  try {
    fillsResult = await reads.fills(address, 'person');
    if (fillsResult.lines.length === 0) {
      const role = await reads.role(address).catch(() => ({ is: 'account' as const }));
      if (role.is === 'trading key') {
        address = role.of;
        fillsResult = await reads.fills(address, 'person');
      }
    }
    const [accRes, recRes, volRes] = await Promise.allSettled([
      reads.account(address),
      reads.record(address, 'person'),
      reads.volume(address),
    ]);
    if (accRes.status === 'fulfilled') realAccount = accRes.value;
    if (recRes.status === 'fulfilled') record = recRes.value;
    if (volRes.status === 'fulfilled') volumeMap = volRes.value;
  } catch (error) {
    const code: ReplayAddressFailure = error instanceof AddressReaderError && error.code === 'unreadable' ? 'unreadable' : 'no_answer';
    return {
      ok: false,
      failure: code,
      words:
        code === 'unreadable'
          ? 'Hyperliquid returned data in a shape we could not read.'
          : 'Hyperliquid did not answer in time. Try again in a moment.',
    };
  }

  const fills = fillsResult.lines;
  const currentPositions = new Map(
    (realAccount?.lists ?? [])
      .filter((l) => l.token === 0)
      .flatMap((l) => l.positions)
      .filter((p) => p.size !== ZERO)
      .map((p) => [p.coin, p]),
  );

  if (fills.length === 0 && currentPositions.size === 0) {
    return {
      ok: false,
      failure: 'nothing_there',
      words: 'Hyperliquid shows no public perp fills or open positions for this address.',
    };
  }

  const maxEndMs = floorMinute(nowMs);
  const reachStartMs = maxEndMs - CANDLE_REACH_MS;
  const dayStartMs = maxEndMs - DAY_MS;

  // Prefer the last 24 hours ("a trader's day"); widen to ~3 days (Hyperliquid's 1m candle reach) if needed.
  let window = findWorstRealisedWindow({ fills, listedCoins: listedSet, minStartMs: dayStartMs, maxEndMs });
  let widened = false;
  if (!window) {
    const drawdown = await findWorstOpenDrawdown({ real: realAccount, fills, listedByCoin, history, nowMs });
    if (drawdown) window = drawdown;
  }
  if (!window) {
    window = findWorstRealisedWindow({ fills, listedCoins: listedSet, minStartMs: reachStartMs, maxEndMs });
    widened = window !== null;
  }

  if (!window) {
    const anyOlderLoss = fills.some((f) => listedSet.has(f.coin) && f.made !== null && compare(sub(f.made, f.fee), -MIN_LOSS_USDC) <= 0);
    return {
      ok: false,
      failure: anyOlderLoss ? 'too_old' : 'no_window',
      words: anyOlderLoss
        ? 'Hyperliquid only publishes 1-minute candles for the last 3 days, and this address has no recorded losing window inside that reach.'
        : 'No losing ten-minute perp window was found in this address’s recent public fills or open positions.',
    };
  }

  const { startMs, endMs, primaryCoin } = window;
  // Determine which listed perp markets had open positions at T0 (up to MAX_REPLAY_MARKETS, always keeping primaryCoin).
  const candidateCoins = new Set<string>([primaryCoin]);
  for (const f of fills) {
    if (f.atMs >= startMs && listedSet.has(f.coin) && candidateCoins.size < MAX_REPLAY_MARKETS) candidateCoins.add(f.coin);
  }
  for (const coin of currentPositions.keys()) {
    if (listedSet.has(coin) && candidateCoins.size < MAX_REPLAY_MARKETS) candidateCoins.add(coin);
  }
  const replayCoins: ListedCoin[] = [];
  for (const c of candidateCoins) {
    const found = listedByCoin.get(c);
    if (found) replayCoins.push(found);
  }

  // Fetch real 1m candles covering [startMs - 60m, endMs) for every coin in the replay!
  const leadFromMs = startMs - LEAD_MINUTES * MINUTE_MS;
  const candleFetch = await Promise.allSettled(
    replayCoins.map(async (coinSpec) => {
      const bars = await history.candles({
        coin: coinSpec.coin,
        interval: '1m',
        startMs: leadFromMs,
        endMs: endMs - 1,
        turn: 'person',
      });
      return { coinSpec, bars };
    }),
  );

  const leadCandles: ReplayMarketCandles[] = [];
  const revealedCandles: ReplayMarketCandles[] = [];
  const validCoins: ListedCoin[] = [];
  const t0OpenByCoin = new Map<string, Amount>();

  for (const res of candleFetch) {
    if (res.status !== 'fulfilled') continue;
    const { coinSpec, bars } = res.value;
    const parsed: ReplayCandle[] = bars.map((b) => ({
      openMs: b.openMs,
      openPrice: parseAmount(b.open),
      highPrice: parseAmount(b.high),
      lowPrice: parseAmount(b.low),
      closePrice: parseAmount(b.close),
      baseVolume: parseAmount(b.volume),
    }));
    const ten = parsed.filter((b) => b.openMs >= startMs && b.openMs < endMs);
    const firstTen = ten[0];
    if (!firstTen) continue;
    const lead = parsed.filter((b) => b.openMs < startMs);
    const sym = symbolOf(coinSpec.coin);
    validCoins.push(coinSpec);
    leadCandles.push({ symbol: sym, candles: lead });
    revealedCandles.push({ symbol: sym, candles: ten });
    t0OpenByCoin.set(coinSpec.coin, firstTen.openPrice);
  }

  if (!t0OpenByCoin.has(primaryCoin) || validCoins.length === 0) {
    return {
      ok: false,
      failure: 'no_answer',
      words: 'Could not read Hyperliquid’s 1-minute candles for that ten-minute window. Try again in a moment.',
    };
  }

  // Fetch hourly funding rates only if [startMs, endMs] crosses an hour boundary.
  const fundingRates: ReplayFundingRate[] = [];
  if (hourOf(endMs - 1) > hourOf(startMs)) {
    const rateReads = await Promise.allSettled(
      validCoins.map(async (coinSpec) => {
        const rows = await history.fundingHistory({ coin: coinSpec.coin, startMs: hourOf(startMs), endMs, turn: 'person' });
        return rows.map((r) => ({ coin: coinSpec.coin, timeMs: r.timeMs, rate: parseAmount(r.rate) }));
      }),
    );
    for (const r of rateReads) if (r.status === 'fulfilled') fundingRates.push(...r.value);
  }

  // Reconstruct positions at T0.
  const gaps: string[] = [
    'Historical order book depth and tick-by-tick trades aren’t published by Hyperliquid. Both futures step through Hyperliquid’s real 1-minute candles (open, high, low and close).',
    'Unfilled stops and limit orders that stood at that minute aren’t in Hyperliquid’s public history.',
  ];
  if (widened) {
    gaps.push(`No losing window was found in the last 24 hours; showing the costliest ten minutes from ${formatUtcMoment(startMs)}.`);
  }

  let anyEntryEstimated = false;
  let anyLeverageEstimated = false;
  const initialPositions: ReplayInitialPosition[] = [];
  let totalUnrealisedAtT0 = ZERO;
  let totalMinMarginNeeded = ZERO;

  for (const coinSpec of validCoins) {
    const t0Open = t0OpenByCoin.get(coinSpec.coin);
    if (t0Open === undefined) continue;
    const currentPos = currentPositions.get(coinSpec.coin) ?? null;
    const recon = reconstructPositionAtT0({ coin: coinSpec.coin, t0Ms: startMs, fills, currentPos, t0OpenPrice: t0Open });
    if (!recon) continue;
    if (recon.entryEstimated) anyEntryEstimated = true;

    const pm = practiceMarket(coinSpec);
    const def = firstSetting(pm);
    const leverage = currentPos?.leverage ?? def.x;
    const marginMode: 'cross' | 'isolated' = currentPos ? (currentPos.isolated ? 'isolated' : 'cross') : def.mode;
    if (!currentPos) anyLeverageEstimated = true;

    const valueAtT0 = mul(recon.size, t0Open);
    const unrealised = sub(valueAtT0, recon.cost);
    const needed = div(abs(valueAtT0), parseAmount(String(leverage)), 'ceil');
    const isoMargin = marginMode === 'isolated' ? max(needed, sub(needed, unrealised)) : ZERO;

    initialPositions.push({
      symbol: pm.symbol,
      size: recon.size,
      cost: recon.cost,
      margin: isoMargin,
      leverage,
      marginMode,
    });
    totalUnrealisedAtT0 = add(totalUnrealisedAtT0, unrealised);
    totalMinMarginNeeded = add(totalMinMarginNeeded, max(needed, isoMargin));
  }

  // If the trader opened their losing trade inside [startMs, endMs] rather than holding into startMs,
  // re-anchor startMs right after the opening fill so the desk starts with the position open before the loss!
  const firstLoss = window.usedFills[0];
  if (initialPositions.length === 0 && firstLoss) {
    const listedFirst = listedByCoin.get(firstLoss.coin);
    const t0Open = t0OpenByCoin.get(firstLoss.coin);
    if (listedFirst && t0Open !== undefined) {
      const pm = practiceMarket(listedFirst);
      const def = firstSetting(pm);
      const sz = firstLoss.before !== ZERO ? firstLoss.before : firstLoss.side === 'sell' ? firstLoss.size : -firstLoss.size;
      const needed = div(mul(abs(sz), t0Open), parseAmount(String(def.x)), 'ceil');
      initialPositions.push({
        symbol: pm.symbol,
        size: sz,
        cost: mul(sz, t0Open),
        margin: def.mode === 'isolated' ? needed : ZERO,
        leverage: def.x,
        marginMode: def.mode,
      });
      totalMinMarginNeeded = needed;
      anyEntryEstimated = true;
      anyLeverageEstimated = true;
    }
  }

  if (initialPositions.length === 0) {
    return {
      ok: false,
      failure: 'no_window',
      words: 'Could not reconstruct an open perp position at the start of that ten-minute window.',
    };
  }

  if (anyEntryEstimated) {
    gaps.push('One or more positions opened before the last 2,000 public fills, so entry price is anchored to the starting minute’s open.');
  }
  if (anyLeverageEstimated) {
    gaps.push(
      'Hyperliquid’s public history doesn’t record past leverage or margin mode for closed positions; default exchange leverage is used.',
    );
  }

  // Reconstruct starting cash at T0 from Hyperliquid's portfolio equity record if available; never invent below margin floor.
  const eq = equityNearT0(record, startMs);
  const isolatedSum = initialPositions.reduce((s, p) => add(s, p.margin), ZERO);
  const minSafeEquity = add(totalMinMarginNeeded, div(totalMinMarginNeeded, parseAmount('4'), 'ceil'));
  let targetEquity: Amount;
  if (eq && compare(eq.worth, minSafeEquity) >= 0) {
    targetEquity = downToStep(eq.worth, parseAmount('0.000001'));
    if (eq.ageHours > 2) {
      gaps.push(`Starting account equity comes from Hyperliquid’s nearest public portfolio snapshot (~${eq.ageHours}h away).`);
    }
  } else {
    targetEquity = downToStep(max(minSafeEquity, parseAmount('1000')), parseAmount('0.000001'));
    gaps.push(
      'Exact free cash at that minute isn’t in Hyperliquid’s public portfolio points; starting equity is set to cover initial margin plus a 25% buffer.',
    );
  }
  const initialCash = downToStep(sub(sub(targetEquity, totalUnrealisedAtT0), isolatedSum), parseAmount('0.000001'));

  const volume14d = volumeMap ? [...volumeMap.values()].reduce(add, ZERO) : ZERO;
  const actualEvents: ReplayEvent[] = fills
    .filter((f) => f.atMs >= startMs && f.atMs < endMs && listedSet.has(f.coin))
    .map((f) => ({
      atMs: f.atMs,
      symbol: symbolOf(f.coin),
      what: f.liquidates ? 'liquidation' : 'fill',
      side: f.side,
      size: f.size,
      price: f.price,
      fee: f.fee,
      realisedPnl: f.made,
      words: `${f.liquidates ? 'Liquidated' : f.side === 'buy' ? 'Bought' : 'Sold'} ${formatAmount(f.size)} ${f.coin} at $${formatAmount(f.price)}`,
    }));

  const steps = buildStepsFromCandles({ coins: validCoins, tenMinCandles: revealedCandles, startMs, endMs });
  const who = shown ? shortAddress(address) : 'Public trader';
  return {
    ok: true,
    scenario: {
      id,
      title: `${who} · ${primaryCoin} ten minutes`,
      subtitle: `${formatUtcMoment(startMs)} · Real Hyperliquid 1m candles`,
      source: shown ? 'address' : 'borrowed',
      address: shown ? address : null,
      startMs,
      endMs,
      primaryMarket: symbolOf(primaryCoin),
      listedCoins: validCoins,
      leadCandles,
      revealedCandles,
      steps,
      fundingRates,
      initialCash,
      initialPositions,
      initialOrders: [],
      volume14d,
      actualEvents,
      gaps,
    },
  };
}

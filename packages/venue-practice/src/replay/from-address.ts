import { abs, add, compare, div, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { MarketReaderError } from '@intafaced/market-reader';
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
// Bound upstream requests, never truncate a portfolio to fit the budget.
const MAX_MARKETS = 16;
type Tape = { spec: ListedCoin; bars: Map<number, ReplayCandle>; fills: readonly RealFill[]; current: Amount };
type CandidateWindow = { startMs: number; endMs: number; loss: Amount; primaryCoin: string; held: Tape[] };

const floorMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatUtcMoment(ms: number): string {
  const d = new Date(ms);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

const signed = (f: RealFill) => (f.side === 'buy' ? f.size : -f.size);

/** Compare only complete windows with an existing position to manage. For each fill,
 * buying changes exposure by +size and cash by -size*price (selling reverses both).
 * This includes every fill in [start,end) and excludes all P&L from before the first mark.
 */
export function worstWindow(tapes: Tape[], from: number, until: number) {
  let best: CandidateWindow | null = null;
  let compared = 0;
  const states = tapes.map((tape) => ({ tape, index: 0 }));
  windowLoop: for (let startMs = from; startMs + TEN_MINUTES_MS <= until; startMs += MINUTE_MS) {
    const endMs = startMs + TEN_MINUTES_MS;
    const held: Tape[] = [];
    let primaryCoin = '';
    let largest: Amount | null = null;
    let loss = ZERO;
    for (const state of states) {
      const { tape } = state;
      const { fills, bars, spec } = tape;
      while ((fills[state.index]?.atMs ?? startMs) < startMs) state.index++;
      const first = fills[state.index];
      let size = first?.before ?? tape.current;
      if (size === ZERO && (!first || first.atMs >= endMs)) continue;
      const start = bars.get(startMs),
        end = bars.get(endMs - MINUTE_MS);
      if (!start || !end) continue windowLoop;
      for (let t = startMs + MINUTE_MS; t < endMs - MINUTE_MS; t += MINUTE_MS) if (!bars.has(t)) continue windowLoop;
      const open = size !== ZERO;
      let net = mul(size, sub(end.closePrice, start.openPrice), 'half-up');
      for (let j = state.index; j < fills.length; j++) {
        const f = fills[j];
        if (!f || f.atMs >= endMs) break;
        if (size !== f.before || f.feeCoin !== 'USDC') continue windowLoop;
        const delta = signed(f);
        net = add(net, sub(mul(delta, sub(end.closePrice, f.price), 'half-up'), f.fee));
        size = add(size, delta);
      }
      loss = add(loss, net);
      if (open) {
        held.push(tape);
        if (largest === null || net < largest) {
          largest = net;
          primaryCoin = spec.coin;
        }
      }
    }
    if (!primaryCoin) continue;
    compared++;
    if (loss <= -MIN_LOSS_USDC && (!best || loss < best.loss)) best = { startMs, endMs, primaryCoin, held, loss };
  }
  return { best, compared };
}

/**
 * Reconstructs position size and cost at T0. An inferred entry is always flagged.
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
}): { readonly size: Amount; readonly cost: Amount; readonly entryEstimated: boolean } | null {
  const { coin, t0Ms, fills, currentPos } = args;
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

  // Walk fills strictly before T0 when the opening is within public history.
  const beforeFills = coinFills.filter((f) => f.atMs < t0Ms);
  let trackedSize = ZERO;
  let trackedCost = ZERO;
  let openedCleanly = false;
  for (const f of beforeFills) {
    const after = add(f.before, signed(f));
    if (f.before === ZERO || (after !== ZERO && after > ZERO !== f.before > ZERO)) {
      // A reversal opens the new side at the fill price, even if the old entry is missing.
      trackedSize = after;
      trackedCost = mul(after, f.price, 'half-up');
      openedCleanly = true;
      continue;
    }
    if (!openedCleanly) continue;
    if (trackedSize !== f.before) {
      openedCleanly = false;
      continue;
    }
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
  // When the opening was clipped, the first reduction reveals the blended basis.
  // Back out intervening additions at their own fill prices. A reversal only
  // realizes the old size. Reported profit can be rounded, so flag the inference.
  let size = sizeAtT0;
  let addedCost = ZERO;
  for (const f of coinFills) {
    if (f.atMs < t0Ms) continue;
    if (f.before !== size || f.size <= ZERO) return null;
    if ((f.side === 'buy') === size > ZERO) {
      const delta = signed(f);
      addedCost = add(addedCost, mul(delta, f.price, 'half-up'));
      size = add(size, delta);
      continue;
    }
    if (f.made === null) return null;
    const closed = min(abs(size), f.size);
    const movement = div(f.made, closed, 'half-up');
    const entry = size > ZERO ? sub(f.price, movement) : add(f.price, movement);
    const cost = sub(mul(size, entry, 'half-up'), addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: true };
  }
  if (currentPos && currentPos.size === size) {
    const cost = sub(sub(currentPos.value, currentPos.profit), addedCost);
    if (cost === ZERO || cost > ZERO !== sizeAtT0 > ZERO) return null;
    return { size: sizeAtT0, cost, entryEstimated: addedCost !== ZERO };
  }
  return null;
}

export type BuiltAddressScenario =
  | { readonly ok: true; readonly scenario: ReplayScenarioInternal }
  | { readonly ok: false; readonly failure: ReplayAddressFailure; readonly words: string; readonly cancelled?: true };

const CANCELLED: BuiltAddressScenario = { ok: false, failure: 'no_answer', words: 'Lookup was cancelled.', cancelled: true };

const isCancelledError = (error: unknown, signal?: AbortSignal): boolean =>
  signal?.aborted === true ||
  (error instanceof AddressReaderError && error.code === 'aborted') ||
  (error instanceof MarketReaderError && error.code === 'aborted');

/**
 * Builds a complete isolated 10-minute replay scenario from any public Hyperliquid address (or borrowed active trader).
 * Reuses AddressReader + MarketReader without inventing missing history: every gap is listed explicitly in `gaps`.
 * Every upstream read runs on the dedicated low-priority `'replay'` turn and checks `signal` so live traffic is never delayed.
 */
export async function buildScenarioFromAddress(args: {
  readonly rawAddress: string;
  readonly shown: boolean;
  readonly id: string;
  readonly nowMs: number;
  readonly listedCoins: readonly ListedCoin[];
  readonly reads: ReplayAddressReads;
  readonly history: RealHistory;
  readonly signal?: AbortSignal;
}): Promise<BuiltAddressScenario> {
  const { shown, id, nowMs, listedCoins, reads, history, signal } = args;
  if (signal?.aborted) return CANCELLED;
  const readOpts = signal ? { signal } : undefined;
  const listedByCoin = new Map(listedCoins.map((c) => [c.coin, c]));
  const listedSet = new Set(listedByCoin.keys());

  let address = args.rawAddress;
  let fillsResult;
  let realAccount: RealAccount | null = null;
  let record: RealRecord | null = null;
  let volumeMap: ReadonlyMap<string, Amount> | null = null;

  try {
    fillsResult = await reads.fills(address, 'replay', readOpts);
    if (signal?.aborted) return CANCELLED;
    if (fillsResult.lines.length === 0) {
      const role = await reads.role(address, 'replay', readOpts).catch((err: unknown) => {
        if (isCancelledError(err, signal)) throw err;
        return { is: 'account' as const };
      });
      if (signal?.aborted) return CANCELLED;
      if (role.is === 'trading key') {
        address = role.of;
        fillsResult = await reads.fills(address, 'replay', readOpts);
      }
    }
    if (signal?.aborted) return CANCELLED;
    const [accRes, recRes, volRes] = await Promise.allSettled([
      reads.account(address, readOpts),
      reads.record(address, 'replay', readOpts),
      reads.volume(address, 'replay', readOpts),
    ]);
    if (signal?.aborted) return CANCELLED;
    if (accRes.status === 'fulfilled') realAccount = accRes.value;
    if (recRes.status === 'fulfilled') record = recRes.value;
    if (volRes.status === 'fulfilled') volumeMap = volRes.value;
  } catch (error) {
    if (isCancelledError(error, signal)) return CANCELLED;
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
  if (!realAccount || !realAccount.steady)
    return { ok: false, failure: 'no_answer', words: 'Could not verify the current open positions. Try again in a moment.' };
  if (realAccount.lists.some((l) => l.token !== 0 && l.positions.some((p) => p.size !== ZERO)))
    return { ok: false, failure: 'no_window', words: 'An open position settles outside USDC. Its effect on this portfolio is unknown.' };
  const currentPositions = new Map(
    realAccount.lists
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

  const unavailable = (words: string): BuiltAddressScenario => ({ ok: false, failure: 'no_window', words });
  const maxEndMs = floorMinute(nowMs);
  const dayStartMs = maxEndMs - DAY_MS;
  const reachStartMs = maxEndMs - CANDLE_REACH_MS;
  const earliest = record?.points.reduce((t, p) => Math.min(t, p.atMs), maxEndMs) ?? maxEndMs;
  const from = Math.ceil(Math.max(reachStartMs, fillsResult.fromMs ?? 0, earliest) / MINUTE_MS) * MINUTE_MS;
  if (from + TEN_MINUTES_MS > maxEndMs)
    return unavailable('No complete ten minutes with a prior public equity snapshot. Historical equity is unknown.');
  // Fetch a day first. Only reach back through older trades if the day has no eligible loss.
  let since = Math.max(from, dayStartMs);
  let pricedUntil = maxEndMs;
  let selection: ReturnType<typeof worstWindow>;
  for (;;) {
    const coins = new Set(currentPositions.keys());
    for (const f of fills) if (f.atMs >= since && listedSet.has(f.coin)) coins.add(f.coin);
    const unsupported = [...coins].filter((c) => !listedSet.has(c));
    if (unsupported.length) return unavailable(`The replay cannot price ${unsupported.join(', ')}. The portfolio would be incomplete.`);
    if (coins.size > MAX_MARKETS)
      return unavailable(
        `This history spans ${coins.size} markets. The replay supports up to ${MAX_MARKETS} together. No positions were dropped.`,
      );
    const tapes: Tape[] = [];
    const names = [...coins].sort();
    for (let i = 0; i < names.length; i += 3) {
      if (signal?.aborted) return CANCELLED;
      const batch = await Promise.allSettled(
        names.slice(i, i + 3).map(async (coin) => {
          const spec = listedByCoin.get(coin);
          if (!spec) throw new Error('Unlisted replay market');
          const bars = new Map<number, ReplayCandle>();
          const want = {
            coin,
            interval: '1m',
            startMs: since - LEAD_MINUTES * MINUTE_MS,
            endMs: maxEndMs - 1,
            turn: 'replay',
            ...(signal ? { signal } : {}),
          } as const;
          // A chart being refreshed can already have an entire day of closed candles.
          // Keep the same cutoff across markets and never include the unfinished minute.
          const rows = await history.candles(want).catch(async (err: unknown) => {
            if (!(err instanceof MarketReaderError) || err.code !== 'busy') throw err;
            const held = await history.candlesSoFar({ ...want, patienceMs: 1000 });
            const whole = floorMinute(held.wholeToMs + 1);
            if (whole < maxEndMs - 3 * MINUTE_MS) throw err;
            pricedUntil = Math.min(pricedUntil, whole);
            return held.rows;
          });
          for (const b of rows) {
            const candle = {
              openMs: b.openMs,
              openPrice: parseAmount(b.open),
              highPrice: parseAmount(b.high),
              lowPrice: parseAmount(b.low),
              closePrice: parseAmount(b.close),
              baseVolume: parseAmount(b.volume),
            };
            if (
              candle.lowPrice > ZERO &&
              candle.lowPrice <= min(candle.openPrice, candle.closePrice) &&
              candle.highPrice >= max(candle.openPrice, candle.closePrice)
            )
              bars.set(b.openMs, candle);
          }
          return {
            spec,
            bars,
            fills: fills.filter((f) => f.coin === coin),
            current: currentPositions.get(coin)?.size ?? ZERO,
          };
        }),
      );
      if (signal?.aborted) return CANCELLED;
      for (const item of batch) {
        if (item.status === 'rejected') {
          if (isCancelledError(item.reason, signal)) return CANCELLED;
          return { ok: false, failure: 'no_answer', words: 'One or more markets did not return prices. Try again in a moment.' };
        }
        tapes.push(item.value);
      }
    }
    selection = worstWindow(tapes, since, pricedUntil);
    if (selection.best || since === from) break;
    since = from;
  }
  if (!selection.best) {
    const old = fills.some(
      (f) => f.atMs < reachStartMs && listedSet.has(f.coin) && f.made !== null && sub(f.made, f.fee) <= -MIN_LOSS_USDC,
    );
    return {
      ok: false,
      failure: old ? 'too_old' : 'no_window',
      words: old
        ? 'The losses visible in public history are older than the available minute candles.'
        : 'No complete losing ten minutes with an open position and enough public history were found.',
    };
  }
  const { startMs, endMs, primaryCoin, held, loss } = selection.best;
  const snapshot = record?.points.filter((pt) => pt.atMs <= startMs).sort((a, b) => b.atMs - a.atMs)[0];
  if (!snapshot || snapshot.worth <= ZERO)
    return unavailable('Starting equity is unknown. No usable public portfolio point precedes this window.');
  const leadFromMs = startMs - LEAD_MINUTES * MINUTE_MS;
  const leadCandles: ReplayMarketCandles[] = [];
  const revealedCandles: ReplayMarketCandles[] = [];
  const validCoins: ListedCoin[] = [];
  const t0OpenByCoin = new Map<string, Amount>();
  for (const { spec, bars } of held) {
    const candles = [...bars.values()].sort((a, b) => a.openMs - b.openMs);
    const symbol = symbolOf(spec.coin);
    validCoins.push(spec);
    leadCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= leadFromMs && c.openMs < startMs) });
    revealedCandles.push({ symbol, candles: candles.filter((c) => c.openMs >= startMs && c.openMs < endMs) });
    const start = bars.get(startMs);
    if (!start) return unavailable('Opening prices are incomplete.');
    t0OpenByCoin.set(spec.coin, start.openPrice);
  }

  // Fetch hourly funding rates only if [startMs, endMs] crosses an hour boundary.
  const fundingRates: ReplayFundingRate[] = [];
  if (hourOf(endMs - 1) > hourOf(startMs)) {
    if (signal?.aborted) return CANCELLED;
    const rateReads = await Promise.allSettled(
      validCoins.map(async (coinSpec) => {
        const rows = await history.fundingHistory({
          coin: coinSpec.coin,
          startMs: hourOf(startMs),
          endMs,
          turn: 'replay',
          ...(signal ? { signal } : {}),
        });
        return rows.map((r) => ({ coin: coinSpec.coin, timeMs: r.timeMs, rate: parseAmount(r.rate) }));
      }),
    );
    if (signal?.aborted) return CANCELLED;
    for (const r of rateReads) {
      if (r.status === 'rejected' && isCancelledError(r.reason, signal)) return CANCELLED;
      if (r.status !== 'fulfilled' || !r.value.some((rate) => rate.timeMs > startMs && rate.timeMs < endMs))
        return unavailable('The ten minutes cross a funding payment with no public rate. Its cost is unknown.');
      fundingRates.push(...r.value);
    }
  }

  // Reconstruct positions at T0.
  const gaps: string[] = [
    'Historical order book depth and tick-by-tick trades aren’t published by Hyperliquid. Both futures step through Hyperliquid’s real 1-minute candles (open, high, low and close).',
    'Unfilled stops and limit orders that stood at that minute aren’t in Hyperliquid’s public history.',
  ];
  gaps.push(
    `Compared ${selection.compared} complete ten-minute windows with an open position from ${formatUtcMoment(since)} to ${formatUtcMoment(pricedUntil)}. Ranked by opening to closing price changes with all listed perp fills and USDC fees, before funding.`,
    `Starting equity uses the preceding portfolio point at ${formatUtcMoment(snapshot.atMs)}. Free cash, leverage, liquidation and margin are modeled. The replay uses current settings where available.`,
    'Unfilled orders, other collateral and transfers are excluded. Simulated fills assume unlimited depth at the bid or ask. Candle extremes are ordered low then high for up minutes and high then low for down minutes.',
  );
  if (pricedUntil < maxEndMs)
    gaps.push(`New prices are still arriving. All markets use complete minutes through ${formatUtcMoment(pricedUntil)}.`);
  let anyEntryEstimated = false;
  let anyLeverageEstimated = false;
  const initialPositions: ReplayInitialPosition[] = [];
  let totalUnrealisedAtT0 = ZERO;
  let totalMinMarginNeeded = ZERO;

  for (const coinSpec of validCoins) {
    const t0Open = t0OpenByCoin.get(coinSpec.coin);
    if (t0Open === undefined) continue;
    const currentPos = currentPositions.get(coinSpec.coin) ?? null;
    const recon = reconstructPositionAtT0({ coin: coinSpec.coin, t0Ms: startMs, fills, currentPos });
    if (!recon)
      return unavailable(`${coinSpec.coin} entry and open profit are unknown. Public fills cannot reconstruct the starting position.`);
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

  if (initialPositions.length === 0) {
    return {
      ok: false,
      failure: 'no_window',
      words: 'Could not reconstruct an open perp position at the start of that ten-minute window.',
    };
  }

  if (anyEntryEstimated) {
    gaps.push('Some entries and open profits are estimated from reported profit and fill prices. Later additions are backed out.');
  }
  if (anyLeverageEstimated) {
    gaps.push(
      'Hyperliquid’s public history doesn’t record past leverage or margin mode for closed positions. Default exchange leverage is used.',
    );
  }

  const isolatedSum = initialPositions.reduce((sum, pos) => add(sum, pos.margin), ZERO);
  const targetEquity = downToStep(snapshot.worth, parseAmount('0.000001'));
  if (targetEquity < totalMinMarginNeeded)
    return unavailable('The public equity point cannot support the reconstructed margin. Historical free cash is unknown.');
  if (!volumeMap) gaps.push('Historical trading volume is unavailable. Fees use the base simulation tier.');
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
      subtitle: `${formatUtcMoment(startMs)} · Estimated from ${formatUtcMoment(snapshot.atMs)} equity`,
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
      selectionNote: `This was the largest ten-minute drop across ${selection.compared} eligible windows, including public trades and USDC fees before funding. A and B start from those holdings and make their own decisions.`,
      traderChangeBeforeFunding: loss,
      gaps,
    },
  };
}

/**
 * Event-by-event historical account reconstruction for public Hyperliquid accounts.
 *
 * Reconstructs:
 *   1. Exact closed trades (`facts`, matching `apps/customer/src/next/live/reading/facts.ts`)
 *   2. Exact order groups (grouping partial fills by `orderId` so order counts are honest)
 *   3. Exact open position states and equity trajectory at every fill, funding, move, and candle bar
 *   4. Multi-resolution candle lookup (`1m` -> `5m` -> `15m` -> `1h` -> `1d`) with intra-bar
 *      deterministic ordering (`open -> firstExtreme -> secondExtreme -> close`, matching
 *      `packages/venue-practice/src/replay/types.ts`).
 *   5. Explicit `unknowns` ledger (never treats missing candles, truncated fills, unknown margin
 *      mode, or unobservable cancelled stops as known/success).
 */
import { abs, add, div, max, min, mul, ONE, parseDec, sub, ZERO } from './money.mjs';

const BEHIND_SHARE = parseDec('0.003'); // 0.3% matching `live/reading/facts.ts`
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export const INTERVAL_MS = Object.freeze({
  '1m': MINUTE_MS,
  '5m': 5 * MINUTE_MS,
  '15m': 15 * MINUTE_MS,
  '1h': HOUR_MS,
  '4h': 4 * HOUR_MS,
  '1d': DAY_MS,
});

const RESOLUTION_ORDER = ['1m', '5m', '15m', '1h', '4h', '1d'];

/** Parse raw candle rows (tuple or object) into sorted exact BigInt bars. */
export function normalizeCandles(rawByCoin) {
  const byCoin = new Map();
  if (!rawByCoin) return byCoin;
  const entries = rawByCoin instanceof Map ? [...rawByCoin.entries()] : Object.entries(rawByCoin);
  for (const [coin, intervals] of entries) {
    const resMap = new Map();
    const ivEntries = intervals instanceof Map ? [...intervals.entries()] : Object.entries(intervals ?? {});
    for (const [iv, rows] of ivEntries) {
      if (!Array.isArray(rows) || rows.length === 0) continue;
      const parsed = rows
        .map((r) => {
          if (Array.isArray(r)) {
            return {
              openMs: Number(r[0]),
              open: parseDec(r[1]),
              high: parseDec(r[2]),
              low: parseDec(r[3]),
              close: parseDec(r[4]),
            };
          }
          return {
            openMs: Number(r.openMs),
            open: parseDec(r.open),
            high: parseDec(r.high),
            low: parseDec(r.low),
            close: parseDec(r.close),
          };
        })
        .filter((b) => Number.isFinite(b.openMs) && b.low > ZERO && b.high >= b.low)
        .sort((a, b) => a.openMs - b.openMs);
      resMap.set(iv, parsed);
    }
    byCoin.set(coin, resMap);
  }
  return byCoin;
}

/** Binary search for the last candle with openMs <= atMs. */
function findBarAtOrBefore(bars, atMs) {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].openMs <= atMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** Binary search for the first candle with openMs >= startMs. */
function findFirstBarAtOrAfter(bars, startMs) {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = bars.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].openMs >= startMs) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

/**
 * Look up the finest available candle mark price for `coin` at `atMs`.
 * Returns `{ price, resolution } | null`.
 */
export function lookupPriceAt(candlesByCoin, coin, atMs, fallbackMarks) {
  const resMap = candlesByCoin?.get(coin);
  if (resMap) {
    for (let r = 0; r < RESOLUTION_ORDER.length; r += 1) {
      const iv = RESOLUTION_ORDER[r];
      const bars = resMap.get(iv);
      if (!bars || bars.length === 0) continue;
      const idx = findBarAtOrBefore(bars, atMs);
      if (idx >= 0) {
        const bar = bars[idx];
        const span = INTERVAL_MS[iv];
        if (atMs <= bar.openMs + span * 2) {
          return { price: atMs === bar.openMs ? bar.open : bar.close, resolution: iv };
        }
      }
    }
  }
  const fb = fallbackMarks?.get(coin);
  return fb ? { price: fb, resolution: 'last_fill' } : null;
}

/**
 * Collect finest-available candle bars covering `(fromMs, toMs)` for a set of open coins.
 * Returns synchronized time checkpoints (each with `atMs`, `resolution`, `bars: Map<coin, bar>`).
 * Uses the finest resolution that covers the interval for the held coins, avoiding missing gaps.
 */
export function collectWindowBars(candlesByCoin, coins, fromMs, toMs) {
  if (toMs <= fromMs || coins.length === 0) return { resolution: 'none', bars: [] };
  // Choose finest resolution that actually has bars in [fromMs, toMs] for at least the primary coin
  for (let r = 0; r < RESOLUTION_ORDER.length; r += 1) {
    const iv = RESOLUTION_ORDER[r];
    const stepMs = INTERVAL_MS[iv];
    // Avoid generating millions of 1m bars over multi-week gaps where 1m doesn't exist anyway
    const primaryCoin = coins[0];
    const primaryBars = candlesByCoin?.get(primaryCoin)?.get(iv);
    if (!primaryBars || primaryBars.length === 0) continue;
    const first = primaryBars[0].openMs;
    const last = primaryBars[primaryBars.length - 1].openMs + stepMs;
    if (toMs < first || fromMs > last) continue;

    // Collect timestamps across all open coins at this resolution inside (fromMs, toMs)
    const timeSet = new Set();
    const coinBarLookup = new Map();
    for (let c = 0; c < coins.length; c += 1) {
      const coin = coins[c];
      const bars = candlesByCoin?.get(coin)?.get(iv);
      if (!bars || bars.length === 0) continue;
      const idx = findFirstBarAtOrAfter(bars, fromMs - stepMs);
      const map = new Map();
      for (let j = idx; j < bars.length; j += 1) {
        const b = bars[j];
        if (b.openMs >= toMs) break;
        if (b.openMs + stepMs > fromMs) {
          timeSet.add(b.openMs);
          map.set(b.openMs, b);
        }
      }
      coinBarLookup.set(coin, map);
    }
    if (timeSet.size === 0) continue;
    const times = [...timeSet].sort((a, b) => a - b);
    const synced = times.map((openMs) => {
      const byCoin = new Map();
      for (let c = 0; c < coins.length; c += 1) {
        const coin = coins[c];
        const b = coinBarLookup.get(coin)?.get(openMs);
        if (b) byCoin.set(coin, b);
      }
      return { openMs, closeMs: openMs + stepMs, resolution: iv, byCoin };
    });
    return { resolution: iv, bars: synced };
  }
  return { resolution: 'missing', bars: [] };
}

/** Expand a candle bar into 4 deterministic OHLC sub-points matching `packages/venue-practice/src/replay/types.ts`. */
export function expandBarSubPoints(bar) {
  const bullish = bar.close >= bar.open;
  return [
    { phase: 'open', price: bar.open, withinCandle: false },
    { phase: bullish ? 'low' : 'high', price: bullish ? bar.low : bar.high, withinCandle: true },
    { phase: bullish ? 'high' : 'low', price: bullish ? bar.high : bar.low, withinCandle: true },
    { phase: 'close', price: bar.close, withinCandle: true },
  ];
}

/**
 * Estimate the entry price of a position that was already open before the first visible fill
 * (clipped open at the 2,000-fill cutoff) using exact realized `f.made` on a reducing/closing fill.
 * Shared single source of truth across baseline, Guardian, Plain Stop, and S2–S7 evaluators.
 */
export function inferClippedEntry(f) {
  if (f && f.made !== null && f.made !== undefined && f.size > ZERO && f.before !== ZERO) {
    const reducing = f.before > ZERO !== (f.side === 'buy');
    if (reducing) {
      const closedAmt = min(abs(f.before), f.size);
      if (closedAmt > ZERO) {
        const move = div(f.made, closedAmt, 'half-up');
        const est = f.before > ZERO ? sub(f.price, move) : add(f.price, move);
        if (est > ZERO) return est;
      }
    }
  }
  return f?.price ?? ZERO;
}

/**
 * Scan chronological fills to infer all positions that were already open before the first visible fill.
 * Looks ahead to the first reducing fill before any add to recover the exact pre-history entry price.
 */
function inferInitialOpenPositions(fills) {
  const byCoin = new Map();
  for (let i = 0; i < fills.length; i += 1) {
    const f = fills[i];
    if (!byCoin.has(f.coin)) byCoin.set(f.coin, []);
    byCoin.get(f.coin).push(f);
  }
  const initial = [];
  for (const [coin, list] of byCoin) {
    const first = list[0];
    if (!first || first.before === ZERO) continue;
    let entry = first.price;
    const initialSign = first.before > ZERO;
    // Check first fill, and if it wasn't a reducing fill, scan until the first reducing fill before any add
    for (let i = 0; i < list.length; i += 1) {
      const f = list[i];
      if (f.before === ZERO) break;
      const reducing = f.before > ZERO !== (f.side === 'buy');
      if (reducing && f.made !== null && f.size > ZERO) {
        entry = inferClippedEntry(f);
        break;
      }
      // Once an add changes the average entry price, stop looking further ahead
      if (f.before > ZERO === initialSign && (f.side === 'buy') === initialSign) {
        break;
      }
    }
    initial.push({
      coin,
      size: first.before,
      entry: entry > ZERO ? entry : first.price,
      lastMark: first.price,
    });
  }
  return initial;
}

/**
 * Seed `positions` and `marks` with all pre-held positions so baseline and every strategy start
 * with identical pre-history exposure and entry prices.
 */
export function seedInitialPositions(account, positions, marks, makePos) {
  const init = account.initialOpenPositions ?? [];
  for (let i = 0; i < init.length; i += 1) {
    const item = init[i];
    marks.set(item.coin, item.lastMark);
    positions.set(item.coin, makePos(item));
  }
}

/**
 * Compute exact simulated funding cash flow matching baseline whenever a strategy has NOT
 * altered, stopped out, or skipped the position on `fundingRow.coin`.
 */
export function resolveFundingCash(positions, fundingRow) {
  const p = positions.get(fundingRow.coin);
  if (!p) {
    return fundingRow.amount;
  }
  if (p.skipped || p.stoppedOut || p.scale === ZERO) {
    return ZERO;
  }
  if (p.size === ZERO) {
    return fundingRow.amount;
  }
  const scale = p.scale ?? ONE;
  return scale === ONE ? fundingRow.amount : mul(fundingRow.amount, scale, 'floor');
}

/**
 * Reconstruct exact closed trades (`facts`) from chronologically sorted perp fills.
 * Mirrors `apps/customer/src/next/live/reading/facts.ts` + `trades-of.ts`.
 */
export function buildTradeFacts(perpFills) {
  const openByCoin = new Map();
  const facts = [];
  let tradeSeq = 0;

  for (let i = 0; i < perpFills.length; i += 1) {
    const f = perpFills[i];
    const signedDelta = f.side === 'buy' ? f.size : -f.size;
    const after = add(f.before, signedDelta);
    const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;

    let active = openByCoin.get(f.coin);
    // Start a new tracked trade if flat before fill, or if previous tracked state is out of sync with `f.before`
    if (f.before === ZERO && after !== ZERO) {
      tradeSeq += 1;
      const notional = mul(abs(after), f.price, 'half-up');
      active = {
        id: `t_${tradeSeq}`,
        coin: f.coin,
        side: after > ZERO ? 'long' : 'short',
        from: f.atMs,
        held: abs(after),
        entry: f.price,
        peak: notional,
        behind: ZERO,
        closedPnl: ZERO,
        fees: feeUsdc,
        tookValue: f.taker ? notional : ZERO,
        tookFees: f.taker ? feeUsdc : ZERO,
        waitedValue: f.taker ? ZERO : notional,
        waitedFees: f.taker ? ZERO : feeUsdc,
        ended: 'normal',
        orderIds: new Set([f.orderId]),
        fills: [f],
        cleanOpen: true,
      };
      openByCoin.set(f.coin, active);
      continue;
    }

    if (!active) {
      // Position was already open before public history started (clipped open). Create partial tracker.
      tradeSeq += 1;
      const heldBefore = abs(f.before);
      const estEntry =
        f.made !== null && f.size > ZERO
          ? (() => {
              const closedAmt = min(heldBefore, f.size);
              const move = div(f.made, closedAmt, 'half-up');
              return f.before > ZERO ? sub(f.price, move) : add(f.price, move);
            })()
          : f.price;
      const safeEntry = estEntry > ZERO ? estEntry : f.price;
      active = {
        id: `t_${tradeSeq}`,
        coin: f.coin,
        side: f.before > ZERO ? 'long' : 'short',
        from: f.atMs,
        held: heldBefore,
        entry: safeEntry,
        peak: mul(heldBefore, safeEntry, 'half-up'),
        behind: ZERO,
        closedPnl: ZERO,
        fees: ZERO,
        tookValue: ZERO,
        tookFees: ZERO,
        waitedValue: ZERO,
        waitedFees: ZERO,
        ended: 'normal',
        orderIds: new Set(),
        fills: [],
        cleanOpen: false,
      };
      openByCoin.set(f.coin, active);
    }

    active.orderIds.add(f.orderId);
    active.fills.push(f);

    const sameDir = (active.side === 'long' && f.side === 'buy') || (active.side === 'short' && f.side === 'sell');
    if (sameDir) {
      const addVal = mul(f.size, f.price, 'half-up');
      const worse = active.side === 'long' ? sub(active.entry, f.price) : sub(f.price, active.entry);
      if (active.held > ZERO && worse > mul(active.entry, BEHIND_SHARE, 'half-up')) {
        active.behind = add(active.behind, addVal);
      }
      const newHeld = add(active.held, f.size);
      active.entry = newHeld > ZERO ? div(add(mul(active.held, active.entry, 'half-up'), addVal), newHeld, 'half-up') : f.price;
      active.held = newHeld;
      const worth = mul(active.held, active.entry, 'half-up');
      if (worth > active.peak) active.peak = worth;
      active.fees = add(active.fees, feeUsdc);
      if (f.taker) {
        active.tookValue = add(active.tookValue, addVal);
        active.tookFees = add(active.tookFees, feeUsdc);
      } else {
        active.waitedValue = add(active.waitedValue, addVal);
        active.waitedFees = add(active.waitedFees, feeUsdc);
      }
    } else {
      // Reducing, closing, or flipping
      const closedAmt = min(active.held, f.size);
      const flipAmt = sub(f.size, closedAmt);
      const closeFeeShare = f.size > ZERO ? div(mul(feeUsdc, closedAmt, 'half-up'), f.size, 'half-up') : feeUsdc;
      const flipFeeShare = sub(feeUsdc, closeFeeShare);

      active.closedPnl = add(active.closedPnl, f.made ?? ZERO);
      active.fees = add(active.fees, closeFeeShare);
      active.held = sub(active.held, closedAmt);
      if (f.liquidates) active.ended = 'liquidation';

      if (active.held <= ZERO) {
        const result = sub(active.closedPnl, active.fees);
        const behindRatio = active.peak > ZERO ? Number(div(active.behind, active.peak, 'half-up')) / 1e18 : 0;
        facts.push({
          id: active.id,
          coin: active.coin,
          side: active.side,
          ended: active.ended,
          from: active.from,
          to: f.atMs,
          entryPrice: active.entry,
          exitPrice: f.price,
          peak: active.peak,
          closed: active.closedPnl,
          fees: active.fees,
          result,
          behind: behindRatio,
          took: { value: active.tookValue, fees: active.tookFees },
          waited: { value: active.waitedValue, fees: active.waitedFees },
          orderCount: active.orderIds.size,
          cleanOpen: active.cleanOpen,
          fills: active.fills,
        });
        openByCoin.delete(f.coin);

        if (flipAmt > ZERO) {
          tradeSeq += 1;
          const flipNotional = mul(flipAmt, f.price, 'half-up');
          openByCoin.set(f.coin, {
            id: `t_${tradeSeq}`,
            coin: f.coin,
            side: after > ZERO ? 'long' : 'short',
            from: f.atMs,
            held: flipAmt,
            entry: f.price,
            peak: flipNotional,
            behind: ZERO,
            closedPnl: ZERO,
            fees: flipFeeShare,
            tookValue: f.taker ? flipNotional : ZERO,
            tookFees: f.taker ? flipFeeShare : ZERO,
            waitedValue: f.taker ? ZERO : flipNotional,
            waitedFees: f.taker ? ZERO : flipFeeShare,
            ended: 'normal',
            orderIds: new Set([f.orderId]),
            fills: [f],
            cleanOpen: true,
          });
        }
      }
    }
  }

  return {
    facts: facts.sort((a, b) => a.to - b.to || a.from - b.from),
    stillOpen: [...openByCoin.values()],
  };
}

/**
 * Reconstruct the full normalized account timeline ready for sentence, Guardian, Last Year, and 100-ideas replays.
 */
export function reconstructAccount(rawAccount, { candlesByCoin, marketMap }) {
  const rawFills = (rawAccount.fills ?? [])
    .filter((f) => !f.coin.startsWith('@') && !f.coin.includes('/'))
    .map((f, idx) => ({
      orderId: String(f.orderId ?? `${f.coin}:${f.atMs}`),
      coin: f.coin,
      side: f.side,
      price: parseDec(f.price),
      size: parseDec(f.size),
      before: parseDec(f.before),
      made: f.made === null || f.made === undefined ? null : parseDec(f.made),
      taker: Boolean(f.taker),
      fee: parseDec(f.fee),
      feeCoin: f.feeCoin ?? 'USDC',
      liquidates: Boolean(f.liquidates),
      atMs: Number(f.atMs),
      _origIdx: idx,
    }))
    .sort((a, b) => a.atMs - b.atMs || a._origIdx - b._origIdx);

  // Chain-order multiple fills sharing the exact same (coin, atMs) so `prev.after === next.before`
  const fills = [];
  const runningByCoin = new Map();
  for (let i = 0; i < rawFills.length;) {
    let j = i + 1;
    while (j < rawFills.length && rawFills[j].atMs === rawFills[i].atMs) j += 1;
    if (j - i === 1) {
      const f = rawFills[i];
      fills.push(f);
      runningByCoin.set(f.coin, add(f.before, f.side === 'buy' ? f.size : -f.size));
    } else {
      // Group this millisecond by coin while preserving inter-coin order
      const byCoin = new Map();
      const coinOrder = [];
      for (let k = i; k < j; k += 1) {
        const f = rawFills[k];
        if (!byCoin.has(f.coin)) {
          byCoin.set(f.coin, []);
          coinOrder.push(f.coin);
        }
        byCoin.get(f.coin).push(f);
      }
      for (const coin of coinOrder) {
        const group = byCoin.get(coin);
        if (group.length === 1) {
          const f = group[0];
          fills.push(f);
          runningByCoin.set(coin, add(f.before, f.side === 'buy' ? f.size : -f.size));
          continue;
        }
        const remaining = [...group];
        let expected = runningByCoin.has(coin) ? runningByCoin.get(coin) : null;
        if (expected === null) {
          // Pick the chain head whose `before` is not produced as any other fill's `after` in this millisecond
          const afterSet = new Set(remaining.map((x) => add(x.before, x.side === 'buy' ? x.size : -x.size)));
          const head = remaining.find((x) => !afterSet.has(x.before));
          if (head) expected = head.before;
        }
        while (remaining.length > 0) {
          let pickIdx = expected !== null ? remaining.findIndex((x) => x.before === expected) : 0;
          if (pickIdx < 0) pickIdx = 0;
          const [picked] = remaining.splice(pickIdx, 1);
          fills.push(picked);
          expected = add(picked.before, picked.side === 'buy' ? picked.size : -picked.size);
        }
        runningByCoin.set(coin, expected);
      }
    }
    i = j;
  }

  const funding = (rawAccount.funding ?? [])
    .map((r) => ({
      coin: r.coin,
      size: parseDec(r.size),
      rate: parseDec(r.rate),
      amount: parseDec(r.amount),
      atMs: Number(r.atMs),
      samples: r.samples ?? 1,
    }))
    .sort((a, b) => a.atMs - b.atMs);

  const moves = (rawAccount.moves ?? [])
    .map((m) => ({
      what: m.what,
      coin: m.coin ?? 'USDC',
      amount: parseDec(m.amount),
      fee: parseDec(m.fee ?? '0'),
      worth: parseDec(m.worth ?? m.amount),
      atMs: Number(m.atMs),
    }))
    .sort((a, b) => a.atMs - b.atMs);

  const recordPoints = (rawAccount.recordPoints ?? [])
    .map((p) => ({
      atMs: Number(p.atMs),
      worth: parseDec(p.worth),
      made: parseDec(p.made ?? '0'),
    }))
    .sort((a, b) => a.atMs - b.atMs);

  const { facts, stillOpen } = buildTradeFacts(fills);
  const initialOpenPositions = inferInitialOpenPositions(fills);
  const initialOpenSet = new Set(initialOpenPositions.map((p) => p.coin));

  // Group fills into distinct orders for accurate speaking-rate denominators (1 in 20 orders)
  const distinctOrderKeys = new Set();
  for (let i = 0; i < fills.length; i += 1) {
    distinctOrderKeys.add(`${fills[i].coin}:${fills[i].orderId}`);
  }
  const totalOrders = distinctOrderKeys.size;

  // Determine exact starting cash/equity anchor at the first fill timestamp
  const firstEventMs = fills.length > 0 ? fills[0].atMs : moves.length > 0 ? moves[0].atMs : 0;
  const lastEventMs = max(
    BigInt(fills.length > 0 ? fills[fills.length - 1].atMs : 0),
    BigInt(moves.length > 0 ? moves[moves.length - 1].atMs : 0),
  );

  // Anchor equity: prefer the latest portfolio snapshot at or just before firstEventMs;
  // otherwise back-solve from the earliest positive snapshot after firstEventMs by subtracting
  // realized PnL + funding + net moves in between (or from final snapshot if needed).
  let equityAnchorKnown = false;
  let initialCash = ZERO;
  const priorSnap = recordPoints.filter((p) => p.atMs <= firstEventMs && p.worth > ZERO).at(-1);
  if (priorSnap) {
    initialCash = priorSnap.worth;
    equityAnchorKnown = true;
  } else if (recordPoints.length > 0) {
    // Use earliest portfolio snapshot after firstEventMs and back-solve booked cash flows
    const snap = recordPoints.find((p) => p.worth > ZERO) ?? recordPoints[recordPoints.length - 1];
    let bookedDelta = ZERO;
    for (let i = 0; i < fills.length; i += 1) {
      const f = fills[i];
      if (f.atMs > snap.atMs) break;
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      bookedDelta += sub(f.made ?? ZERO, feeUsdc);
    }
    for (let i = 0; i < funding.length; i += 1) {
      const r = funding[i];
      if (r.atMs < firstEventMs || r.atMs > snap.atMs) continue;
      bookedDelta += r.amount;
    }
    for (let i = 0; i < moves.length; i += 1) {
      const m = moves[i];
      if (m.atMs < firstEventMs || m.atMs > snap.atMs) continue;
      bookedDelta += m.worth;
    }
    const solved = sub(snap.worth, bookedDelta);
    // Floor at positive minimum initial deposit if back-solve went negative due to open uPnL at snap
    initialCash = solved > ZERO ? solved : max(snap.worth, parseDec('1'));
    equityAnchorKnown = solved > ZERO;
  } else {
    // No portfolio points at all (e.g., synthetic planted account with explicit initialCash)
    initialCash = rawAccount.initialCash !== undefined ? parseDec(rawAccount.initialCash) : ZERO;
    equityAnchorKnown = rawAccount.initialCash !== undefined;
  }

  // Precompute baseline position timeline per coin to attribute 00:00 UTC daily funding rollups accurately
  const fillsByCoin = new Map();
  for (let i = 0; i < fills.length; i += 1) {
    const f = fills[i];
    if (!fillsByCoin.has(f.coin)) fillsByCoin.set(f.coin, []);
    fillsByCoin.get(f.coin).push(f);
  }
  const baselineSizeAt = (coin, atMs) => {
    let sz = initialOpenPositions.find((p) => p.coin === coin)?.size ?? ZERO;
    const list = fillsByCoin.get(coin) ?? [];
    for (let i = 0; i < list.length; i += 1) {
      const f = list[i];
      if (f.atMs > atMs) break;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      sz = add(f.before, signedDelta);
    }
    return sz;
  };
  const firstDayStartMs = Math.floor(firstEventMs / DAY_MS) * DAY_MS;

  // Merge all chronological events: moves, funding, fills (ordered deterministically at ties: move -> funding -> fill -> attributed daily funding)
  const events = [];
  for (let i = 0; i < moves.length; i += 1) {
    if (moves[i].atMs >= firstEventMs - DAY_MS) {
      events.push({ kind: 'move', atMs: moves[i].atMs, order: 0, seq: i, data: moves[i] });
    }
  }
  for (let i = 0; i < funding.length; i += 1) {
    const r = funding[i];
    if (r.atMs < firstDayStartMs) continue;
    const isDailyRollup = (r.samples ?? 1) > 1 || r.atMs % DAY_MS === 0;
    let eventAtMs = r.atMs;
    let eventOrder = 1;
    let matchedOpeningDay = false;
    if (isDailyRollup && baselineSizeAt(r.coin, r.atMs) === ZERO) {
      // Hyperliquid stamps older daily-aggregated funding at 00:00 UTC even when the position opened later that day.
      // Attribute it immediately after that coin's first same-day opening fill so strategies see it while the position is open!
      const list = fillsByCoin.get(r.coin) ?? [];
      const dayEndMs = r.atMs + DAY_MS;
      for (let j = 0; j < list.length; j += 1) {
        const f = list[j];
        if (f.atMs < r.atMs) continue;
        if (f.atMs >= dayEndMs) break;
        const after = add(f.before, f.side === 'buy' ? f.size : -f.size);
        if (after !== ZERO) {
          eventAtMs = f.atMs;
          eventOrder = 3; // strictly after the opening fill (order 2), before any later close!
          matchedOpeningDay = true;
          break;
        }
      }
    }
    if (r.atMs >= firstEventMs || matchedOpeningDay || initialOpenSet.has(r.coin)) {
      events.push({ kind: 'funding', atMs: eventAtMs, order: eventOrder, seq: i, data: r });
    }
  }
  for (let i = 0; i < fills.length; i += 1) {
    events.push({ kind: 'fill', atMs: fills[i].atMs, order: 2, seq: i, data: fills[i] });
  }
  events.sort((a, b) => a.atMs - b.atMs || a.order - b.order || a.seq - b.seq);

  // Compute observed taker fee rate for this account (median over USDC taker fills, fallback 4.5 bps)
  const takerRates = [];
  const makerRates = [];
  for (let i = 0; i < fills.length; i += 1) {
    const f = fills[i];
    if (f.feeCoin !== 'USDC' || f.size <= ZERO || f.price <= ZERO) continue;
    const ntl = mul(f.size, f.price, 'half-up');
    if (ntl <= ZERO) continue;
    const bps = Number((f.fee * 10_000n) / ntl);
    if (!Number.isFinite(bps) || bps < 0 || bps > 50) continue;
    if (f.taker) takerRates.push(bps);
    else makerRates.push(bps);
  }
  takerRates.sort((a, b) => a - b);
  makerRates.sort((a, b) => a - b);
  const medianTakerBps = takerRates.length > 0 ? Math.max(1, Math.round(takerRates[Math.floor(takerRates.length / 2)])) : 5;
  const medianMakerBps = makerRates.length > 0 ? Math.max(0, Math.round(makerRates[Math.floor(makerRates.length / 2)])) : 2;

  // Live open-orders stop empirical snapshot (if fetched via AddressReader.account)
  const liveSnapshot = rawAccount.liveSnapshot ?? null;

  return {
    id: rawAccount.id,
    fillsFromMs: rawAccount.fillsFromMs ?? null,
    fillsTruncated: rawAccount.fillsFromMs !== null && rawAccount.fillsFromMs !== undefined,
    fills,
    funding,
    moves,
    recordPoints,
    facts,
    stillOpen,
    initialOpenPositions,
    events,
    totalOrders,
    initialCash,
    equityAnchorKnown,
    firstEventMs,
    lastEventMs: Number(lastEventMs),
    medianTakerBps,
    medianMakerBps,
    liveSnapshot,
    marketMap,
    candlesByCoin,
    // Explicit record of what public Hyperliquid history can never observe
    unobservables: {
      cancelledOrUnfilledStops: true,
      historicalMarginModeCrossVsIsolated: true,
      historicalOrderBookDepth: true,
      offExchangeBillsAndOutsideCash: true,
      fillsCappedAt2000: rawAccount.fillsFromMs !== null && rawAccount.fillsFromMs !== undefined,
    },
  };
}

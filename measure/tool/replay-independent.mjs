// Standalone, offline perp replay. No app imports, no fill IDs, no exchange
// answers in the calculation. All money exposed to callers is scaled by 10^18.
const SCALE = 10n ** 18n;
const MICRO = 10n ** 12n; // one millionth of the quote currency at SCALE

// Called in position order per market. The offset refers to the input array,
// never an exchange identifier. A gap invalidates the old leg of a flip only.

function counts() {
  return { seen: 0, checked: 0, mismatched: 0, unresolved: 0 };
}

function report() {
  return {
    verdict: 'incomplete',
    total: 0,
    mismatched: 0,
    maxDiffUsd: 0n,
    samples: [],
    seen: 0,
    unresolved: 0,
    reasons: {},
    closes: counts(),
    closeReasons: {},
    byKind: {
      open: counts(),
      add: counts(),
      partial: counts(),
      close: counts(),
      flip: counts(),
      unknown: counts(),
    },
    spots: 0,
    gaps: 0,
    initialPositions: 0,
    sameTimeGroups: 0,
    orderedGroups: 0,
    missingFeeds: 0,
    cappedFeeds: 0,
  };
}

function row(value) {
  return value !== null && typeof value === 'object' ? value : {};
}

function amount(value) {
  if (typeof value !== 'string' || value.length > 128 || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  if (/[1-9]/.test(fraction.slice(18))) return null; // never truncate a nonzero digit
  const magnitude = BigInt(whole.replace(/^-/, '')) * SCALE + BigInt(fraction.slice(0, 18).padEnd(18, '0'));
  return value.startsWith('-') ? -magnitude : magnitude;
}

function abs(n) {
  return n < 0n ? -n : n;
}

// Exact rational rounded to 53 significant binary bits, nearest, ties to
// even. Inputs are positive. Bit lengths only set shifts, never money values.
function round53(n, d) {
  if (n === 0n) return [0n, 1n];
  let exponent = BigInt(n.toString(2).length - d.toString(2).length);
  if (exponent >= 0n ? n < d << exponent : n << -exponent < d) exponent--;
  const shift = 52n - exponent;
  const up = shift > 0n ? 1n << shift : 1n;
  const down = shift < 0n ? 1n << -shift : 1n;
  const numerator = n * up;
  const denominator = d * down;
  let q = numerator / denominator;
  const twice = 2n * (numerator % denominator);
  if (twice > denominator || (twice === denominator && q % 2n !== 0n)) q++;
  return [q * down, up];
}

// Empirical venue rule on partial closes. Round the remaining fraction,
// then its product with entry notional, then floor to quote micros. Omitting
// the intermediate rounding loses a tick even for some constant-price trades.
// For instance, 100 lots at 1, reduced to 29, retain 28_999_999 micros.
function remainingBasis(basis, left, before) {
  const [a, b] = round53(left, before);
  const [c, d] = round53(basis * a, b);
  return c / d;
}

function direction(kind, before, after) {
  if (kind === 'open' || kind === 'add') return after > 0n ? 'Open Long' : 'Open Short';
  if (kind === 'flip') return before > 0n ? 'Long > Short' : 'Short > Long';
  return before > 0n ? 'Close Long' : 'Close Short';
}

function decode(f, offset, lot) {
  const before = amount(f.startPosition);
  const size = amount(f.sz);
  if (before === null || size === null || size <= 0n || (f.side !== 'A' && f.side !== 'B')) return null;
  const after = before + (f.side === 'B' ? size : -size);
  const kind =
    before === 0n ? 'open' : after === 0n ? 'close' : before < 0n !== after < 0n ? 'flip' : abs(after) < abs(before) ? 'partial' : 'add';
  const closed = kind === 'flip' ? abs(before) : kind === 'close' || kind === 'partial' ? size : 0n;
  const opened = size - closed;
  const price = amount(f.px);
  // Liquidation labels may also describe the other side of the fill. The
  // participant receiving inventory can open or add during that event.
  const special =
    (closed > 0n && (f.dir === 'Auto-Deleveraging' || f.dir === 'Settlement')) ||
    (f.liquidation != null && typeof f.dir === 'string' && /^Liquidated (Cross|Isolated) (Long|Short)$/.test(f.dir));
  let issue = null;
  if (price === null || price <= 0n) issue = 'bad_fill';
  else if (lot === null) issue = 'missing_market';
  else if (before % lot !== 0n || size % lot !== 0n || (price * lot) % (SCALE * MICRO) !== 0n) issue = 'off_grid';
  else if (f.dir !== undefined && f.dir !== direction(kind, before, after) && !special) issue = 'direction_conflict';
  return { offset, before, after, kind, closed, opened, price: price ?? 0n, issue };
}

// A millisecond is a directed multigraph of position changes. Find both
// lexicographic extremes of its Euler trails (Hierholzer, opposite edge
// orders). Different extremes imply at least two possible executions.
// A balanced cycle needs a known incoming position to fix its rotation.
function order(group, incoming) {
  if (group.length === 1) return group;
  const degree = new Map();
  for (const e of group) {
    degree.set(e.before, (degree.get(e.before) ?? 0) + 1);
    degree.set(e.after, (degree.get(e.after) ?? 0) - 1);
  }
  let start = null;
  for (const [position, diff] of degree) {
    if (Math.abs(diff) > 1 || (diff === 1 && start !== null)) return 'disconnected_time';
    if (diff === 1) start = position;
  }
  if (start === null) {
    if (incoming === null || !degree.has(incoming)) return 'ambiguous_time';
    start = incoming;
  }
  function walk(root, reverse) {
    const exits = new Map();
    for (const e of group) {
      const list = exits.get(e.before) ?? [];
      list.push(e);
      exits.set(e.before, list);
    }
    if (reverse) for (const list of exits.values()) list.reverse();
    const path = [];
    const output = [];
    let position = root;
    for (;;) {
      const e = exits.get(position)?.pop();
      if (e) {
        path.push(e);
        position = e.after;
      } else {
        const back = path.pop();
        if (!back) break;
        output.push(back);
        position = back.before;
      }
    }
    output.reverse();
    if (output.length !== group.length) return null;
    position = root;
    for (const e of output) {
      if (e.before !== position) return null;
      position = e.after;
    }
    return output;
  }
  const first = walk(start, false);
  const last = walk(start, true);
  if (!first || !last) return 'disconnected_time';
  return first.some((e, i) => e !== last[i]) ? 'ambiguous_time' : first;
}

function timestamp(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Supply one continuous capture per call, before deduplication. Never join
// non-overlapping pages just because the boundary positions happen to match.
export function replayIndependent(fills, perps, visit, window = {}) {
  const out = report();
  out.missingFeeds = window.missingFeeds ?? 0;
  out.cappedFeeds = window.cappedFeeds ?? 0;

  // The sole exchange-answer read. No result from this comparison feeds back
  // into the position, cost basis, market precision or tie order.
  function record(offset, e, reset, expected, reason) {
    const kind = e?.kind ?? 'unknown';
    const closing = e !== null && e.closed > 0n;
    const counters = out.byKind[kind];
    const actual = amount(row(fills[offset]).closedPnl);
    if (actual === null && reason === null) reason = 'missing_answer';
    out.seen++;
    counters.seen++;
    if (closing) out.closes.seen++;
    let result = 'unresolved';
    if (reason !== null || expected === null || actual === null) {
      reason ??= 'bad_fill';
      out.unresolved++;
      counters.unresolved++;
      out.reasons[reason] = (out.reasons[reason] ?? 0) + 1;
      if (closing) {
        out.closes.unresolved++;
        out.closeReasons[reason] = (out.closeReasons[reason] ?? 0) + 1;
      }
    } else {
      out.total++;
      counters.checked++;
      if (closing) out.closes.checked++;
      // On sums above a hundred thousand the exchange's own answer carries a float's tail (-108376.6307949999 for -108376.630795).
      result = abs(expected - actual) < MICRO / 1000n ? 'match' : 'mismatch';
      if (result === 'mismatch') {
        out.mismatched++;
        counters.mismatched++;
        if (closing) out.closes.mismatched++;
        const diff = abs(actual - expected);
        if (diff > out.maxDiffUsd) out.maxDiffUsd = diff;
      }
    }
    visit?.(offset, {
      kind,
      reset,
      expected,
      closedSize: e?.closed ?? null,
      openedSize: e?.opened ?? null,
      reason,
      result,
    });
  }

  const markets = new Map();
  const unplaced = new Set();
  for (let i = 0; i < fills.length; i++) {
    const f = row(fills[i]);
    const coin = f.coin;
    if (typeof coin !== 'string' || !coin.trim()) {
      record(i, null, true, null, 'bad_fill');
      continue;
    }
    if (/^[@#]|\//.test(coin)) {
      out.spots++;
      continue;
    }
    const time = timestamp(f.time);
    if (time === null) unplaced.add(coin); // could fall anywhere in this market
    const groups = markets.get(coin) ?? new Map();
    const offsets = groups.get(time ?? -1) ?? [];
    offsets.push(i);
    groups.set(time ?? -1, offsets);
    markets.set(coin, groups);
  }

  for (const [coin, groups] of markets) {
    const dp = perps.get(coin)?.szDecimals;
    const lot = dp !== undefined && Number.isInteger(dp) && dp >= 0 && dp <= 6 ? 10n ** BigInt(18 - dp) : null;
    let position = null;
    let basis = null; // positive entry notional in native quote micros
    let lost = 'initial_position';
    for (const [time, offsets] of [...groups].sort(([a], [b]) => a - b)) {
      const edges = offsets.map((i) => decode(row(fills[i]), i, lot));
      const tied = offsets.length > 1;
      if (tied) out.sameTimeGroups++;
      const outside =
        out.missingFeeds > 0 ||
        (window.from !== undefined && time < window.from) ||
        (window.through !== undefined && time > window.through);
      const issue = unplaced.has(coin)
        ? 'bad_fill'
        : outside
          ? 'missing_window'
          : edges.some((e) => e === null)
            ? 'bad_fill'
            : edges.find((e) => e?.issue)?.issue;
      const ordered = issue ?? order(edges, position);
      if (typeof ordered === 'string' || lot === null) {
        lost = typeof ordered === 'string' ? ordered : 'missing_market';
        for (let i = 0; i < offsets.length; i++) record(offsets[i], edges[i], true, null, lost);
        basis = null;
        position = null;
        continue;
      }
      if (tied) out.orderedGroups++;
      for (const e of ordered) {
        const reset = position !== e.before;
        if (reset) {
          if (position !== null) {
            out.gaps++;
            lost = 'position_gap';
          } else if (e.before !== 0n && lost === 'initial_position') {
            out.initialPositions++;
          }
          basis = null;
        }
        const priceTicks = (e.price * lot) / (SCALE * MICRO);
        const beforeLots = abs(e.before) / lot;
        const afterLots = abs(e.after) / lot;
        let expected = null;
        if (e.before === 0n) {
          expected = 0n;
        } else if (basis !== null) {
          // The displayed entry tick is floored. Retain full notional for
          // later adds/reductions, never multiply that tick back into basis.
          const entryTicks = basis / beforeLots;
          const sign = e.before < 0n ? -1n : 1n;
          expected = sign * (priceTicks - entryTicks) * (e.closed / lot) * MICRO;
        }

        // A flip is one close and one new open. Even when the incoming leg
        // cannot be priced, the outgoing leg has an independent, known basis.
        if (e.kind === 'open' || e.kind === 'flip') {
          basis = priceTicks * afterLots;
        } else if (e.kind === 'close') {
          basis = null;
        } else if (basis !== null) {
          basis = e.kind === 'add' ? basis + priceTicks * (e.opened / lot) : remainingBasis(basis, afterLots, beforeLots);
        }
        position = e.after;
        record(e.offset, e, reset, expected, expected === null ? lost : null);
      }
    }
  }
  if (out.mismatched) out.verdict = 'mismatch';
  else if (out.closes.checked && !out.unresolved && !out.gaps && !out.initialPositions && !out.missingFeeds && !out.cappedFeeds)
    out.verdict = 'verified';
  return out;
}

// Same source selection as the collector's oracle, directly from raw payloads.
// A full rolling feed cannot establish what preceded its oldest row. The
// single capped ByTime page also cannot establish what followed its last row.
// Restrict both feeds to their common window, including spot rows when
// deriving page bounds. No stitching across a missing REST-to-WS interval.
export function replayCapture(capture, perps, visit) {
  const raw = row(capture);
  const rest = row(raw.rest);
  const ws = row(raw.ws);
  const window = { missingFeeds: 0, cappedFeeds: 0 };
  function feed(received, snapshot, field, byTime) {
    const viaRest = Array.isArray(received);
    const wsMessage = row(snapshot);
    const data = viaRest ? received : wsMessage[field];
    if (!Array.isArray(data) || (!viaRest && wsMessage.isSnapshot === false)) {
      window.missingFeeds = (window.missingFeeds ?? 0) + 1;
      return [];
    }
    const fills = byTime ? data : data.map((x) => row(x).fill ?? x);
    if (fills.length >= (viaRest ? 2000 : 30)) {
      window.cappedFeeds = (window.cappedFeeds ?? 0) + 1;
      let first = Infinity;
      let last = -Infinity;
      for (const fill of fills) {
        const t = timestamp(row(fill).time);
        if (t === null) {
          window.missingFeeds = (window.missingFeeds ?? 0) + 1;
          return fills;
        }
        first = Math.min(first, t);
        last = Math.max(last, t);
      }
      window.from = Math.max(window.from ?? first, first);
      if (viaRest && byTime) window.through = last;
    }
    return fills;
  }
  const base = feed(rest.userFillsByTime, ws.userFills, 'fills', true);
  const slices = feed(rest.userTwapSliceFills, ws.userTwapSliceFills, 'twapSliceFills', false);
  return replayIndependent([...base, ...slices], perps, visit, window);
}

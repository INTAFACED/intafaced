import { SCALE, mul, parseDec } from './money.mjs';
import { normalizeCandles } from './reconstruct.mjs';

const H = 3_600_000;
const QUARTER = H / 4;
const CENT_PRODUCT = (SCALE * SCALE) / 100n;
const MICRO = SCALE / 1_000_000n;
const floorTime = (time, unit) => time - (time % unit);

// Compare the *same* quantity. The entry, fees on entry and prior funding cancel.
// Signed costs: positive fee = paid, positive funding = received by continuing to hold.
// Carry the full product to the final floor, including across partial fills.
export function differenceCents({ side, fills, price, fee, funding }) {
  if (
    (side !== 'long' && side !== 'short') ||
    !fills.length ||
    price <= 0n ||
    typeof price !== 'bigint' ||
    typeof fee !== 'bigint' ||
    typeof funding !== 'bigint'
  )
    return null;
  let sum = (fee - funding) * SCALE;
  for (const f of fills) {
    if (typeof f.price !== 'bigint' || typeof f.size !== 'bigint' || typeof f.fee !== 'bigint' || f.price <= 0n || f.size <= 0n)
      return null;
    sum += f.size * (side === 'long' ? f.price - price : price - f.price) - f.fee * SCALE;
  }
  return sum >= 0n ? sum / CENT_PRODUCT : (sum - CENT_PRODUCT + 1n) / CENT_PRODUCT;
}

export function referencePrices(candles, rates) {
  const markets = new Map();
  for (const [coin, bars] of normalizeCandles(candles)) {
    const quarters = new Map(bars.get('15m')?.map((b) => [b.openMs + QUARTER, b.close]));
    const opens = new Map(bars.get('1h')?.map((b) => [b.openMs, b.open]));
    const perHour = new Map();
    for (const row of rates[coin] ?? []) {
      const at = Math.round(row.timeMs / H) * H;
      if (Math.abs(row.timeMs - at) > 60_000 || perHour.has(at)) {
        perHour.set(at, null);
        continue;
      }
      perHour.set(at, parseDec(row.rate));
    }
    markets.set(coin, { quarters, opens, perHour });
  }
  return markets;
}

// Historical sensitivity only. Use completed bars, never a later close, stale fallback or
// a fictitious second execution. As in practice, approximate the hourly index with the
// hour's opening trade and truncate funding toward zero to a USDC micro-unit per payment.
export function observation(market, fills, hours, asOf) {
  const end = fills.at(-1).atMs;
  if (end + hours * H > asOf || !market) return null;
  const price = market.quarters.get(floorTime(end + hours * H, QUARTER));
  if (!price) return null;
  const side = fills[0].side === 'sell' ? 'long' : 'short';
  let funding = 0n;
  const size = fills.reduce((n, f) => n + f.size, 0n);
  for (let at = floorTime(end, H) + H; at <= end + hours * H; at += H) {
    const rate = market.perHour.get(at),
      open = market.opens.get(at);
    if (rate == null || !open) return null;
    const due = (mul(mul(size, open), rate) / MICRO) * MICRO;
    funding += side === 'long' ? -due : due;
  }
  return differenceCents({ side, fills, price, fee: 0n, funding });
}

const reductionsOnly = (fills) =>
  fills.every((f) => f.size > 0n && !f.liquidates && (f.side === 'sell' ? f.before >= f.size : f.before <= -f.size));

export function totals() {
  return {
    accounts: 0,
    orders: 0,
    reductions: 0,
    matched: 0,
    stops: 0,
    accountsWithStop: 0,
    incomplete: 0,
    immature: 0,
    missing: 0,
    comparable: 0,
    ahead: 0,
    behind: 0,
    flat: 0,
    reentered: 0,
    offered: 0,
    accountsOffered: 0,
    eligibleOrders: 0,
    consistent: 0,
    consistent8: 0,
    consistentPositive8: 0,
    consistentAtLeast8: 0,
    at7: 0,
    positive7: 0,
    atLeast7: 0,
    at8: 0,
    positive8: 0,
    atLeast8: 0,
    noReturn8: 0,
    stillPositive8: 0,
    hourChecks: 0,
    hourAhead: 0,
    hourWeek: 0,
    hourStill: 0,
  };
}

// One record per distinct order in the current account, immediately folded into counts.
// Never infer stops from a loss, a price path, a trigger alone or an order that opened risk.
export function countAccount({ fills, history, markets, from, asOf }) {
  const out = totals();
  out.accounts = 1;
  const known = new Map(history.map((o) => [o.id, o]));
  const groups = Map.groupBy(
    fills.filter((f) => markets.has(f.coin) && f.atMs <= asOf),
    (f) => f.orderId,
  );
  for (const [id, rows] of groups) {
    const last = rows.at(-1);
    if (last.atMs < from) continue;
    out.orders++;
    if (last.atMs + 24 * H <= asOf) out.eligibleOrders++;
    if (!reductionsOnly(rows)) continue;
    out.reductions++;
    const order = known.get(id);
    if (!order || rows.some((f) => f.coin !== order.coin || f.side !== order.side)) continue;
    out.matched++;
    if (!order.stop) continue;
    out.stops++;
    if (
      rows.some((f) => f.feeCoin !== 'USDC' || f.price <= 0n || floorTime(f.atMs, H) !== floorTime(last.atMs, H)) ||
      rows.reduce((s, f) => s + f.size, 0n) !== order.size ||
      new Set(rows.map((f) => f.id)).size !== rows.length
    ) {
      out.incomplete++;
      continue;
    }
    const market = markets.get(last.coin);
    const compare = (hours) => observation(market, rows, hours, asOf);
    const tradedAgain = (hours) =>
      fills.some((f) => f.coin === last.coin && f.orderId !== id && f.atMs >= rows[0].atMs && f.atMs <= last.atMs + hours * H);
    // Secondary comparison: end of this hour's final completed quarter before the next
    // funding boundary. No funding is owed during that interval. Exclude immediate re-entry.
    const checkpoint = floorTime(last.atMs, H) + 3 * QUARTER;
    const px = market.quarters.get(checkpoint);
    if (px && last.atMs < checkpoint && checkpoint <= asOf && !tradedAgain((checkpoint - last.atMs) / H)) {
      out.hourChecks++;
      const delta = differenceCents({ side: last.side === 'sell' ? 'long' : 'short', fills: rows, price: px, fee: 0n, funding: 0n });
      if (delta > 0n) {
        out.hourAhead++;
        const week = compare(168);
        if (week != null) {
          out.hourWeek++;
          if (week > 0n) out.hourStill++;
        }
      }
    }
    if (last.atMs + 24 * H > asOf) {
      out.immature++;
      continue;
    }
    const day = compare(24);
    if (day === null) {
      out.missing++;
      continue;
    }
    out.comparable++;
    if (day <= 0n) {
      if (day < 0n) out.behind++;
      else out.flat++;
      continue;
    }
    out.ahead++;
    if (tradedAgain(24)) {
      out.reentered++;
      continue;
    }
    out.offered++;
    // Sensitivity check. Would requiring the direction to agree at 6, 12 and 24 hours help?
    const consistent = compare(6) > 0n && compare(12) > 0n;
    if (consistent) out.consistent++;
    for (const [days, hours] of [
      [7, 168],
      [8, 192],
    ]) {
      const week = compare(hours);
      if (week === null) continue;
      out['at' + days]++;
      if (week > 0n) out['positive' + days]++;
      if (week >= day) out['atLeast' + days]++;
      if (days === 8 && consistent) {
        out.consistent8++;
        if (week > 0n) out.consistentPositive8++;
        if (week >= day) out.consistentAtLeast8++;
      }
      if (days === 8 && !tradedAgain(hours)) {
        out.noReturn8++;
        if (week > 0n) out.stillPositive8++;
      }
    }
  }
  out.accountsWithStop = out.stops > 0 ? 1 : 0;
  out.accountsOffered = out.offered > 0 ? 1 : 0;
  return out;
}

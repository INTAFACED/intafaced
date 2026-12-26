/**
 * Account classification, anti-bot/vault filtering, size stratification, fate tagging,
 * and strict public-repo anonymization guardrails.
 *
 * Ensures our 1,000-account cohort consists of real hand-traded accounts across all sizes,
 * explicitly including accounts that were force-closed or left — never bots, market makers,
 * vaults, or leaderboard survivors alone.
 */
import { createHash, randomBytes } from 'node:crypto';
import { abs, max, parseDec, ZERO } from './money.mjs';

const DAY_MS = 86_400_000;
const HEX_ADDRESS_RE = /\b0x[0-9a-fA-F]{40}\b/;
const HEX_TXHASH_RE = /\b0x[0-9a-fA-F]{64}\b/;

/** Size buckets based on INITIAL / median active equity (never final equity, preventing survivor bias). */
export function sizeBucketOf(equity) {
  if (equity < parseDec('500')) return 'micro (<$500)';
  if (equity < parseDec('5000')) return 'small ($500-$5k)';
  if (equity < parseDec('50000')) return 'mid ($5k-$50k)';
  return 'large ($50k+)';
}

/**
 * Cryptographically random per-row ID completely independent of any wallet address.
 * Mathematically impossible to reverse to a wallet address.
 */
export function randomRowId() {
  return `row_${randomBytes(12).toString('hex')}`;
}

/**
 * Deterministic in-memory shard owner assignment (`1..shardTotal`) so parallel shards process
 * 100% disjoint wallet sets without ever needing to write a cross-shard address hash to disk.
 */
export function shardForAddress(address, shardTotal) {
  const n = Math.max(1, Math.trunc(shardTotal));
  const digest = createHash('sha256').update(address.toLowerCase()).digest();
  return (digest.readUInt32BE(0) % n) + 1;
}

/**
 * Recursively verify an object slated for artifact/report output contains ZERO wallet addresses
 * or transaction hashes before it can ever be written to disk in a public repository.
 */
export function assertAnonymizedForPublicRepo(value, trail = '$') {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (HEX_ADDRESS_RE.test(value)) {
      throw new Error(`Public-repo privacy violation: raw address found at ${trail}`);
    }
    if (HEX_TXHASH_RE.test(value)) {
      throw new Error(`Public-repo privacy violation: raw tx hash found at ${trail}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertAnonymizedForPublicRepo(value[i], `${trail}[${i}]`);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'address' || k === 'rawAddress' || k === 'other' || k === 'txHash' || k === 'hash') {
        if (typeof v === 'string' && v.length > 0) {
          throw new Error(`Public-repo privacy violation: forbidden key "${k}" populated at ${trail}.${k}`);
        }
      }
      assertAnonymizedForPublicRepo(v, `${trail}.${k}`);
    }
  }
}

/**
 * Classify a public Hyperliquid account into `human`, `bot`, `vault`, or `insufficient`.
 * Uses order-grouped timestamps (never raw partial-fill bursts!) so a human market order that
 * matches 8 resting limit levels is never misclassified as a bot.
 */
export function classifyAccount({ fills, moves = [], recordPoints = [], fillsFromMs = null, nowMs, openPositionCount = 0 }) {
  const perpFills = fills.filter((f) => !f.coin.startsWith('@') && !f.coin.includes('/'));
  if (perpFills.length === 0) {
    return { kind: 'insufficient', reasons: ['no_perp_fills'], metrics: { perpFills: 0, orders: 0 } };
  }

  // Group fills by orderId (or timestamp+coin+side fallback) so partial fills of 1 order count once.
  const orderMap = new Map();
  for (let i = 0; i < perpFills.length; i += 1) {
    const f = perpFills[i];
    const key = f.orderId ? `${f.coin}:${f.orderId}` : `${f.coin}:${f.side}:${f.atMs}`;
    const existing = orderMap.get(key);
    if (!existing) {
      orderMap.set(key, {
        atMs: f.atMs,
        coin: f.coin,
        side: f.side,
        taker: f.taker,
        liquidates: f.liquidates,
        notional: abs(f.price * f.size),
      });
    } else {
      if (f.atMs < existing.atMs) existing.atMs = f.atMs;
      existing.taker = existing.taker || f.taker;
      existing.liquidates = existing.liquidates || f.liquidates;
    }
  }

  const orders = [...orderMap.values()].sort((a, b) => a.atMs - b.atMs);
  const orderCount = orders.length;
  const liqCount = perpFills.filter((f) => f.liquidates).length;

  if (orderCount < 5 && liqCount === 0) {
    return { kind: 'insufficient', reasons: ['fewer_than_5_orders'], metrics: { perpFills: perpFills.length, orders: orderCount } };
  }

  const firstMs = orders[0].atMs;
  const lastMs = orders[orders.length - 1].atMs;
  const spanDays = Math.max(1 / 24, (lastMs - firstMs) / DAY_MS);
  const ordersPerDay = orderCount / spanDays;
  const fillsPerDay = perpFills.length / spanDays;

  // Distinct inter-order gaps
  const gapsSec = [];
  let sub3SecGaps = 0;
  let twoSidedFlipCount = 0;
  for (let i = 1; i < orders.length; i += 1) {
    const prev = orders[i - 1];
    const cur = orders[i];
    const gapSec = (cur.atMs - prev.atMs) / 1000;
    gapsSec.push(gapSec);
    if (gapSec <= 3 && !cur.liquidates && !prev.liquidates) sub3SecGaps += 1;
    if (cur.coin === prev.coin && cur.side !== prev.side && gapSec <= 15 && !cur.liquidates) {
      twoSidedFlipCount += 1;
    }
  }
  gapsSec.sort((a, b) => a - b);
  const medianGapSec = gapsSec.length > 0 ? gapsSec[Math.floor(gapsSec.length / 2)] : 86_400;
  const sub3SecShare = gapsSec.length > 0 ? sub3SecGaps / gapsSec.length : 0;
  const twoSidedShare = gapsSec.length > 0 ? twoSidedFlipCount / gapsSec.length : 0;

  const makerOrders = orders.filter((o) => !o.taker).length;
  const makerShare = orderCount > 0 ? makerOrders / orderCount : 0;

  // 24-hour UTC distribution entropy: humans sleep (normalized entropy < 0.965 or quiet hours exist); 24/7 bots don't.
  const hourCounts = Array.from({ length: 24 }, () => 0);
  for (let i = 0; i < orders.length; i += 1) {
    hourCounts[new Date(orders[i].atMs).getUTCHours()] += 1;
  }
  let entropy = 0;
  let minHourShare = 1;
  for (let h = 0; h < 24; h += 1) {
    const p = hourCounts[h] / orderCount;
    if (p < minHourShare) minHourShare = p;
    if (p > 0) entropy -= p * Math.log(p);
  }
  const normalizedHourEntropy = entropy / Math.log(24);

  const botReasons = [];
  // 1. Truncated 2,000-fill cap exhausted in under 10 days (> 200 fills/day sustained) -> automated/HFT
  if (fillsFromMs !== null && perpFills.length >= 1_800 && spanDays < 10) {
    botReasons.push('hft_cap_exhausted_under_10d');
  }
  // 2. Sustained extreme order rate (> 60 distinct orders/day over >= 2 days)
  if (orderCount >= 80 && spanDays >= 1 && ordersPerDay > 60) {
    botReasons.push('sustained_orders_over_60_per_day');
  }
  // 3. Burst automation: > 35% of distinct orders fire within 3 seconds of the previous order (with >= 30 orders)
  if (orderCount >= 30 && sub3SecShare > 0.35) {
    botReasons.push('sub_3s_automated_burst');
  }
  // 4. Market-maker signature: >= 80% maker with >= 60 orders and rapid quoting (median gap < 180s)
  if (orderCount >= 60 && makerShare >= 0.8 && medianGapSec < 180) {
    botReasons.push('market_maker_quoting');
  }
  // 5. Two-sided rapid quoting on same coin
  if (orderCount >= 40 && twoSidedShare > 0.15) {
    botReasons.push('two_sided_rapid_quoting');
  }
  // 6. True 24/7 machine cadence (humans have a sleep trough; bots with >= 150 orders across >= 7d don't)
  if (orderCount >= 150 && spanDays >= 7 && normalizedHourEntropy > 0.968 && minHourShare >= 0.018) {
    botReasons.push('flat_24x7_no_sleep_cadence');
  }

  // Vault / institutional detection: huge equity (> $25M) or vault-self move truncation with mechanical cadence
  let peakEquity = ZERO;
  for (let i = 0; i < recordPoints.length; i += 1) {
    const w = parseDec(recordPoints[i].worth);
    if (w > peakEquity) peakEquity = w;
  }
  const hasVaultSelfOnly = moves.length === 0 && peakEquity >= parseDec('25000000');
  if (hasVaultSelfOnly) {
    return {
      kind: 'vault',
      reasons: ['equity_over_25m_no_personal_moves'],
      metrics: { perpFills: perpFills.length, orders: orderCount, spanDays, ordersPerDay, fillsPerDay, makerShare },
    };
  }

  if (botReasons.length > 0) {
    return {
      kind: 'bot',
      reasons: botReasons,
      metrics: {
        perpFills: perpFills.length,
        orders: orderCount,
        spanDays: Number(spanDays.toFixed(2)),
        ordersPerDay: Number(ordersPerDay.toFixed(2)),
        medianGapSec: Number(medianGapSec.toFixed(1)),
        sub3SecShare: Number(sub3SecShare.toFixed(3)),
        makerShare: Number(makerShare.toFixed(3)),
        normalizedHourEntropy: Number(normalizedHourEntropy.toFixed(4)),
      },
    };
  }

  // Fate classification (captures survivors, liquidated accounts, and dormant/left accounts explicitly)
  const daysSinceLastFill = Math.max(0, (nowMs - lastMs) / DAY_MS);
  const currentWorth = recordPoints.length > 0 ? parseDec(recordPoints[recordPoints.length - 1].worth) : ZERO;
  const wipedOut = peakEquity >= parseDec('100') && currentWorth * 10n <= peakEquity && openPositionCount === 0;
  let fate;
  if (liqCount > 0 && (daysSinceLastFill >= 14 || wipedOut)) {
    fate = 'liquidated_and_left';
  } else if (liqCount > 0) {
    fate = 'liquidated_active';
  } else if (daysSinceLastFill >= 14 && openPositionCount === 0) {
    fate = 'dormant_left';
  } else {
    fate = 'active_surviving';
  }

  // Starting/characteristic equity for stratification (never final equity alone)
  const positivePoints = recordPoints.map((p) => parseDec(p.worth)).filter((w) => w > ZERO);
  positivePoints.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const medianEquity = positivePoints.length > 0 ? positivePoints[Math.floor(positivePoints.length / 2)] : ZERO;
  const initialEquity = positivePoints.length > 0 ? max(parseDec(recordPoints[0].worth), medianEquity) : ZERO;

  return {
    kind: 'human',
    reasons: [],
    fate,
    sizeBucket: sizeBucketOf(initialEquity),
    metrics: {
      perpFills: perpFills.length,
      orders: orderCount,
      liquidations: liqCount,
      spanDays: Number(spanDays.toFixed(2)),
      ordersPerDay: Number(ordersPerDay.toFixed(2)),
      medianGapSec: Number(medianGapSec.toFixed(1)),
      sub3SecShare: Number(sub3SecShare.toFixed(3)),
      makerShare: Number(makerShare.toFixed(3)),
      normalizedHourEntropy: Number(normalizedHourEntropy.toFixed(4)),
      daysSinceLastFill: Number(daysSinceLastFill.toFixed(1)),
      fillsTruncated: fillsFromMs !== null,
    },
  };
}

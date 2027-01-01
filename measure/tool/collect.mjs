// Collects 1,000+ of the strangest real Hyperliquid Mainnet accounts strictly read-only,
// strictly under half of exchange rate limits (REST <= 450/1200 weight/min, WS <= 700/2000 msgs/min).
// Stores snapshots ONLY in scratch/accounts/<sha256-16>.json (NEVER inside the public git repo).
// Never logs raw addresses to stdout.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const SCRATCH = path.resolve(process.argv[2]);
const ACCOUNTS_DIR = path.join(SCRATCH, 'accounts');
const INDEX_PATH = path.join(ACCOUNTS_DIR, 'index.jsonl');
const STATS_PATH = path.join(SCRATCH, 'collector-stats.json');
const INFO_URL = 'https://api.hyperliquid.xyz/info';
const WS_URL = 'wss://api.hyperliquid.xyz/ws';

const hashAddr = (addr) => crypto.createHash('sha256').update(addr.toLowerCase()).digest('hex').slice(0, 16);
const TARGET_ACCOUNTS = Number(process.env.TARGET_ACCOUNTS || 1050);
const MAX_REST_WEIGHT_PER_MIN = Number(process.env.COLLECT_PER_MIN || 200); // a sixth of the 1,200 one internet address may spend: the beta shares it
// PART=2/14: only the accounts of that part, by their name alone, so that parts on machines of their own never read the same one.
const [PART, PARTS] = (process.env.PART || '0/1').split('/').map(Number);
const isOurs = (addr) => Number.parseInt(hashAddr(addr).slice(0, 8), 16) % PARTS === PART;
const MAX_WS_MSGS_PER_MIN = 400; // a fifth of 2,000
const WS_CONCURRENCY = 2;
const connects = [];

fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });

// Sliding-window rate limiters
const restSpent = [];
const wsSpent = [];
let totalRestWeight = 0;
let totalRest429 = 0;
let holdUntilMs = 0;

async function waitRestBudget(w) {
  for (;;) {
    const now = Date.now();
    if (now < holdUntilMs) {
      await sleep(Math.min(holdUntilMs - now, 2000));
      continue;
    }
    while (restSpent.length > 0 && now - restSpent[0].at >= 61_000) restSpent.shift();
    const used = restSpent.reduce((s, e) => s + e.w, 0);
    if (used + w <= MAX_REST_WEIGHT_PER_MIN) {
      const mine = { at: now, w };
      restSpent.push(mine);
      totalRestWeight += w;
      return mine;
    }
    const wait = Math.max(100, 61_000 - (now - restSpent[0].at) + 100);
    await sleep(Math.min(wait, 2000));
  }
}

async function waitWsBudget(msgs) {
  for (;;) {
    const now = Date.now();
    while (wsSpent.length > 0 && now - wsSpent[0].at >= 61_000) wsSpent.shift();
    const used = wsSpent.reduce((s, e) => s + e.w, 0);
    if (used + msgs <= MAX_WS_MSGS_PER_MIN) {
      wsSpent.push({ at: now, w: msgs });
      return;
    }
    const wait = Math.max(100, 61_000 - (now - wsSpent[0].at) + 100);
    await sleep(Math.min(wait, 1500));
  }
}

const LIGHT_TYPES = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
const PER_ITEM_TYPES = new Set([
  'recentTrades',
  'historicalOrders',
  'userFills',
  'userFillsByTime',
  'userTwapSliceFills',
  'userTwapSliceFillsByTime',
  'twapHistory',
  'fundingHistory',
  'userFunding',
  'userNonFundingLedgerUpdates',
]);

function baseWeightOf(type) {
  if (type === 'userRole') return 60;
  if (LIGHT_TYPES.has(type)) return 2;
  return 20;
}

async function restInfo(body, retries = 2) {
  const type = String(body.type);
  const bw = baseWeightOf(type);
  // Kept free for the longest answer until it is there. Then it counts what the exchange counts: one more for every twenty rows.
  const mine = await waitRestBudget(bw + (PER_ITEM_TYPES.has(type) ? 100 : 0));
  try {
    const res = await fetch(INFO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    if (res.status === 429) {
      totalRest429 += 1;
      const ra = Number(res.headers.get('retry-after') || '0');
      const backoff = Math.max(20_000, ra * 1000);
      holdUntilMs = Math.max(holdUntilMs, Date.now() + backoff);
      if (retries > 0) {
        await sleep(backoff);
        return restInfo(body, retries - 1);
      }
      return { __error: 'http_429' };
    }
    if (!res.ok) return { __error: `http_${res.status}` };
    const data = await res.json();
    if (PER_ITEM_TYPES.has(type) && Array.isArray(data)) {
      totalRestWeight += bw + Math.ceil(data.length / 20) - mine.w;
      mine.w = bw + Math.ceil(data.length / 20);
    }
    return data;
  } catch (err) {
    if (retries > 0) {
      await sleep(1500);
      return restInfo(body, retries - 1);
    }
    return { __error: err instanceof Error ? err.message : String(err) };
  }
}

// Persistent single WS client for low-overhead account snapshots
class HlWsPool {
  constructor() {
    this.ws = null;
    this.openPromise = null;
    this.listeners = new Set();
  }
  async ensureOpen() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.openPromise) return this.openPromise;
    this.openPromise = new Promise((resolve, reject) => {
      const now = Date.now();
      while (connects[0] <= now - 62000) connects.shift();
      if (connects.length >= 10) {
        setTimeout(() => {
          this.openPromise = null;
          reject(new Error('reconnect backoff'));
        }, 6500);
        return;
      }
      connects.push(now);
      const ws = new WebSocket(WS_URL);
      this.ws = ws;
      const timer = setTimeout(() => {
        this.openPromise = null;
        try {
          ws.close();
        } catch {}
        reject(new Error('ws open timeout'));
      }, 10_000);
      ws.onopen = () => {
        clearTimeout(timer);
        this.openPromise = null;
        resolve();
      };
      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        for (const fn of this.listeners) fn(msg);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        this.openPromise = null;
        if (this.ws === ws) this.ws = null;
        reject(new Error('closed'));
      };
      ws.onerror = () => {};
    });
    return this.openPromise;
  }
  async send(obj) {
    await this.ensureOpen();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }
  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}

async function harvestLiveTraders(meta, durationMs = 55_000) {
  const coins = new Set([
    'BTC',
    'ETH',
    'SOL',
    'HYPE',
    'kPEPE',
    'kSHIB',
    'kBONK',
    'FARTCOIN',
    'PUMP',
    'DOGE',
    'XRP',
    'SUI',
    'AAVE',
    'AVAX',
    'LINK',
    'ZEC',
    'TRUMP',
    'PURR',
    '@107',
    'PURR/USDC',
  ]);
  // Add top active HIP-3 markets from every dex
  for (const [dex, both] of Object.entries(meta.metaAndAssetCtxs || {})) {
    if (!dex || !Array.isArray(both)) continue;
    const univ = both[0]?.universe || [];
    const ctxs = both[1] || [];
    const ranked = univ
      .map((u, i) => ({
        name: u.name,
        vlm: Number(ctxs[i]?.dayNtlVlm || 0),
        oi: Number(ctxs[i]?.openInterest || 0),
      }))
      .filter((x) => x.vlm > 0 || x.oi > 0)
      .sort((a, b) => b.vlm - a.vlm);
    for (const r of ranked.slice(0, 3)) coins.add(r.name);
  }
  // Add top active spot pairs including non-USDC & prediction markets
  const spotCtxs = meta.spotMetaAndAssetCtxs?.[1] || [];
  const spotRanked = spotCtxs
    .map((c) => ({ coin: c.coin, vlm: Number(c.dayNtlVlm || 0) }))
    .filter((x) => x.vlm > 0)
    .sort((a, b) => b.vlm - a.vlm);
  for (const s of spotRanked.slice(0, 12)) coins.add(s.coin);
  const predRanked = spotRanked.filter((x) => x.coin.startsWith('#')).slice(0, 8);
  for (const p of predRanked) coins.add(p.coin);

  const list = [...coins].slice(0, 60);
  const found = new Map(); // addr -> Set(sources)
  const ws = new WebSocket(WS_URL);
  await new Promise((resolve) => {
    const t = setTimeout(resolve, durationMs);
    ws.onopen = () => {
      for (const coin of list) {
        ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } }));
      }
    };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(String(ev.data));
        if (m.channel !== 'trades' || !Array.isArray(m.data)) return;
        for (const tr of m.data) {
          const coin = String(tr.coin || '');
          const tag = coin.includes(':')
            ? `hip3:${coin.split(':')[0]}`
            : coin.startsWith('#')
              ? 'pred'
              : coin.startsWith('@') || coin.includes('/')
                ? 'spot'
                : 'perp';
          if (Array.isArray(tr.users)) {
            for (const u of tr.users) {
              if (typeof u === 'string' && /^0x[0-9a-f]{40}$/i.test(u)) {
                const a = u.toLowerCase();
                if (!found.has(a)) found.set(a, new Set());
                found.get(a).add(tag);
              }
            }
          }
        }
      } catch {}
    };
    ws.onclose = () => {
      clearTimeout(t);
      resolve();
    };
    ws.onerror = () => {};
  });
  try {
    ws.close();
  } catch {}
  return found;
}

function buildInitialCandidates(liveTraders) {
  const lb = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'leaderboard.json'), 'utf8'));
  const vaults = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'vaults.json'), 'utf8'));
  const queue = [];
  const seen = new Set();
  const push = (addr, source, priority = 50) => {
    if (typeof addr !== 'string') return;
    const a = addr.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a) || seen.has(a) || !isOurs(a)) return;
    seen.add(a);
    queue.push({ addr: a, source, priority });
  };

  // 1. Live HIP-3, prediction, spot traders first (highest hit rate for dexAbstraction, unified, portfolioMargin, tiny coins, TWAP)
  for (const [addr, tags] of liveTraders) {
    const tagList = [...tags];
    const p = tagList.some((t) => t.startsWith('hip3:') || t === 'pred') ? 100 : tagList.includes('spot') ? 90 : 75;
    push(addr, `live:${tagList.join(',')}`, p);
  }

  // 2. Vaults & vault leaders
  const activeVaults = vaults.filter((v) => !v.summary?.isClosed).sort((a, b) => Number(b.summary?.tvl || 0) - Number(a.summary?.tvl || 0));
  const closedVaults = vaults
    .filter((v) => v.summary?.isClosed)
    .sort((a, b) => Number(b.summary?.createTimeMillis || 0) - Number(a.summary?.createTimeMillis || 0));
  for (const v of activeVaults.slice(0, 60)) {
    push(v.summary?.vaultAddress, 'vault:active', 85);
    push(v.summary?.leader, 'vault:leader', 88);
  }
  for (const v of activeVaults.slice(60, 140)) {
    push(v.summary?.leader, 'vault:leader', 70);
  }
  for (const v of closedVaults.slice(0, 35)) {
    push(v.summary?.vaultAddress, 'vault:closed', 65);
    push(v.summary?.leader, 'vault:closed_leader', 72);
  }

  // 3. Leaderboard extremes
  const rows = lb.leaderboardRows || [];
  const winOf = (r, name) => {
    const w = (r.windowPerformances || []).find(([k]) => k === name)?.[1];
    return { pnl: Number(w?.pnl || 0), roi: Number(w?.roi || 0), vlm: Number(w?.vlm || 0) };
  };
  const enriched = rows.map((r) => ({
    addr: r.ethAddress,
    av: Number(r.accountValue || 0),
    all: winOf(r, 'allTime'),
    month: winOf(r, 'month'),
    week: winOf(r, 'week'),
    day: winOf(r, 'day'),
  }));

  // Whales (huge sums)
  [...enriched]
    .sort((a, b) => b.av - a.av)
    .slice(0, 260)
    .forEach((r) => push(r.addr, 'lb:whale', 86));
  // Highest allTime volume (partial fills, rebates, TWAPs, >2000 fills)
  [...enriched]
    .sort((a, b) => b.all.vlm - a.all.vlm)
    .slice(0, 220)
    .forEach((r) => push(r.addr, 'lb:top_vlm', 84));
  // Biggest allTime losers (liquidations, massive negative PnL)
  [...enriched]
    .sort((a, b) => a.all.pnl - b.all.pnl)
    .slice(0, 220)
    .forEach((r) => push(r.addr, 'lb:big_loser', 85));
  // Biggest allTime winners (long funding, huge sums)
  [...enriched]
    .sort((a, b) => b.all.pnl - a.all.pnl)
    .slice(0, 180)
    .forEach((r) => push(r.addr, 'lb:big_winner', 80));
  // Biggest recent 24h volume / PnL movers (active half-closed trades, flips)
  [...enriched]
    .sort((a, b) => b.day.vlm - a.day.vlm)
    .slice(0, 200)
    .forEach((r) => push(r.addr, 'lb:day_active', 82));
  [...enriched]
    .sort((a, b) => a.day.pnl - b.day.pnl)
    .slice(0, 150)
    .forEach((r) => push(r.addr, 'lb:day_loser', 83));
  // High leverage / extreme ROI accounts
  [...enriched]
    .filter((r) => r.av > 10 && r.av < 100000)
    .sort((a, b) => Math.abs(b.week.roi) - Math.abs(a.week.roi))
    .slice(0, 180)
    .forEach((r) => push(r.addr, 'lb:extreme_roi', 76));
  // Small & tiny accounts ($0.01 to $5,000) — retail dust, isolated positions
  const small = enriched.filter((r) => r.av > 0 && r.av < 5000 && r.month.vlm > 0);
  for (let i = 0; i < small.length && i < 250; i += Math.max(1, Math.floor(small.length / 250))) {
    push(small[i].addr, 'lb:small', 68);
  }
  // Tiny / near-zero active accounts
  const tiny = enriched.filter((r) => r.av > 0 && r.av < 25 && r.all.vlm > 1000);
  for (let i = 0; i < tiny.length && i < 150; i += Math.max(1, Math.floor(tiny.length / 150))) {
    push(tiny[i].addr, 'lb:tiny_dust', 74);
  }

  // Sort by priority descending (interleaved slightly by deterministic hash so diverse sources appear in Wave 1!)
  queue.sort((a, b) => b.priority - a.priority || (hashAddr(a.addr) < hashAddr(b.addr) ? -1 : 1));
  return { queue, seen };
}

async function wsSnapshot(pool, addr) {
  await waitWsBudget(20);
  const subs = [
    { type: 'webData3', user: addr },
    { type: 'allDexsClearinghouseState', user: addr },
    { type: 'spotState', user: addr },
    { type: 'openOrders', user: addr, dex: 'ALL_DEXS' },
    { type: 'twapStates', user: addr, dex: 'ALL_DEXS' },
    { type: 'userFills', user: addr },
    { type: 'userFundings', user: addr },
    { type: 'userNonFundingLedgerUpdates', user: addr },
    { type: 'userTwapSliceFills', user: addr },
  ];
  const wanted = new Set([
    'webData3',
    'allDexsClearinghouseState',
    'spotState',
    'openOrders',
    'twapStates',
    'userFills',
    'userFundings',
    'userNonFundingLedgerUpdates',
    'userTwapSliceFills',
  ]);
  const got = {};
  const startedAtMs = Date.now();
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 2600);
    const handler = (m) => {
      if (!wanted.has(m.channel)) return;
      const d = m.data;
      const who = (d?.userState?.user || d?.user || '').toLowerCase();
      if (who !== addr) return;
      if (!got[m.channel]) got[m.channel] = d;
      if (Object.keys(got).length >= wanted.size) {
        clearTimeout(timer);
        pool.listeners.delete(handler);
        resolve();
      }
    };
    pool.listeners.add(handler);
    (async () => {
      for (const s of subs) await pool.send({ method: 'subscribe', subscription: s });
    })().catch(() => {});
    setTimeout(() => pool.listeners.delete(handler), 2700);
  });

  // Also grab activeAssetData over WS for up to 1 active perp coin (0 REST weight!)
  const activeCoins = [];
  const dexStates = got.allDexsClearinghouseState?.clearinghouseStates || [];
  for (const [, st] of dexStates) {
    for (const ap of st?.assetPositions || []) {
      const p = ap?.position;
      if (p && Number(p.szi) !== 0 && !activeCoins.includes(p.coin)) activeCoins.push(p.coin);
    }
  }
  const aadCoins = activeCoins.slice(0, 1);
  const activeAssetData = {};
  if (aadCoins.length > 0) {
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 1400);
      const handler = (m) => {
        if (m.channel !== 'activeAssetData') return;
        const d = m.data;
        if ((d?.user || '').toLowerCase() !== addr) return;
        if (typeof d?.coin === 'string') activeAssetData[d.coin] = d;
        if (Object.keys(activeAssetData).length >= aadCoins.length) {
          clearTimeout(timer);
          pool.listeners.delete(handler);
          resolve();
        }
      };
      pool.listeners.add(handler);
      (async () => {
        for (const coin of aadCoins) await pool.send({ method: 'subscribe', subscription: { type: 'activeAssetData', user: addr, coin } });
      })().catch(() => {});
      setTimeout(() => pool.listeners.delete(handler), 1500);
    });
    for (const coin of aadCoins) {
      await pool.send({ method: 'unsubscribe', subscription: { type: 'activeAssetData', user: addr, coin } }).catch(() => {});
    }
  }

  for (const s of subs) {
    await pool.send({ method: 'unsubscribe', subscription: s }).catch(() => {});
  }
  return { startedAtMs, finishedAtMs: Date.now(), ws: got, activeAssetData };
}

/** The running orders in small pieces, as the exchange's live line names them at this moment. Null: no answer. */
async function liveTwaps(pool, addr) {
  await waitWsBudget(2);
  const subscription = { type: 'twapStates', user: addr, dex: 'ALL_DEXS' };
  let handler;
  const states = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 4000);
    handler = (m) => {
      if (m.channel !== 'twapStates' || (m.data?.user || '').toLowerCase() !== addr) return;
      clearTimeout(timer);
      resolve(m.data.states ?? null);
    };
    pool.listeners.add(handler);
    pool.send({ method: 'subscribe', subscription }).catch(() => resolve(null));
  });
  pool.listeners.delete(handler);
  await pool.send({ method: 'unsubscribe', subscription }).catch(() => {});
  return states;
}
const MOST_PIECES = 6;
/**
 * Orders in small pieces: what the app asks for (`twapHistory`, and the pieces since the oldest running one began) between two looks at the live line.
 * A piece goes out every half minute, so it is asked anew until both looks say the same, three times at most.
 */
async function twapSnapshot(pool, addr) {
  let got = null;
  for (let turn = 0; turn < 3; turn++) {
    const before = await liveTwaps(pool, addr);
    // The list of pieces comes a moment behind the live line.
    if (before?.length > 0) await sleep(2_000);
    const history = await restInfo({ type: 'twapHistory', user: addr });
    if (!before || !Array.isArray(history)) return { before, history, pieces: [], after: null, whole: false };
    const over = new Set(
      history.filter((one) => /^(?:finished|terminated|error|stopped)$/.test(one.status?.status)).map((one) => one.twapId),
    );
    const begun = [
      ...before.map(([, one]) => one.timestamp),
      ...history.filter((one) => one.status?.status === 'activated' && !over.has(one.twapId)).map((one) => one.state.timestamp),
    ];
    if (!begun.length) return { before, history, pieces: [], after: before, whole: true };
    const pieces = new Map();
    let [from, whole] = [Math.min(...begun), false];
    for (let page = 0; page < MOST_PIECES && !whole; page++) {
      const rows = await restInfo({ type: 'userTwapSliceFillsByTime', user: addr, startTime: from });
      if (!Array.isArray(rows)) break;
      for (const one of rows) pieces.set(`${one.fill.time}:${one.fill.coin}:${one.fill.tid}`, one);
      whole = rows.length < 2000;
      const last = Math.max(...rows.map((one) => one.fill.time));
      if (!whole && last <= from) break;
      from = last;
    }
    const after = await liveTwaps(pool, addr);
    got = { before, history, pieces: [...pieces.values()], after, whole };
    if (JSON.stringify(before) === JSON.stringify(after)) break;
  }
  return got;
}

function classifyAccount(wsData) {
  const tags = new Set();
  const dexStates = wsData.allDexsClearinghouseState?.clearinghouseStates || [];
  let posCount = 0;
  let nonEmptyDexes = 0;
  let hasHip3Pos = false;
  let hasNonUsdcDex = false;
  let hasIso = false;
  let hasNegIsoPosted = false;
  let maxAbsVal = 0;
  let hasNoLiq = false;
  let hasLiqPx = false;
  const nonUsdcDexNames = new Set(['flx', 'vntl', 'hyna', 'km', 'cash']);

  for (const [dex, st] of dexStates) {
    const av = Number(st?.marginSummary?.accountValue || 0);
    maxAbsVal = Math.max(maxAbsVal, Math.abs(av));
    const aps = (st?.assetPositions || []).filter((a) => Number(a?.position?.szi || 0) !== 0);
    if (aps.length > 0 || Math.abs(av) > 0) {
      nonEmptyDexes += 1;
      if (dex && nonUsdcDexNames.has(dex)) hasNonUsdcDex = true;
    }
    if (dex && aps.length > 0) hasHip3Pos = true;
    posCount += aps.length;
    for (const a of aps) {
      const p = a.position;
      if (p.leverage?.type === 'isolated') {
        hasIso = true;
        if (Number(p.marginUsed) - Number(p.unrealizedPnl) < 0) hasNegIsoPosted = true;
      }
      if (p.liquidationPx == null) hasNoLiq = true;
      else hasLiqPx = true;
    }
  }

  const mode = wsData.webData3?.userState?.abstraction || 'unknown_ws';
  tags.add(`mode:${mode}`);
  if (wsData.webData3?.userState?.isVault) tags.add('is_vault');
  if (posCount >= 10) tags.add('pos_10+');
  if (posCount >= 25) tags.add('pos_25+');
  if (posCount >= 50) tags.add('pos_50+');
  if (posCount === 0) tags.add('pos_0');
  if (nonEmptyDexes >= 2) tags.add('multi_dex');
  if (hasHip3Pos) tags.add('hip3_pos');
  if (hasNonUsdcDex) tags.add('non_usdc_dex');
  if (hasIso) tags.add('isolated');
  if (hasNegIsoPosted) tags.add('neg_iso_posted');
  if (hasNoLiq && posCount > 0) tags.add('no_liq_px');
  if (hasLiqPx) tags.add('has_liq_px');

  const spotBals = (wsData.spotState?.spotState?.balances || []).filter((b) => Number(b.total) !== 0);
  if (spotBals.length >= 5) tags.add('many_spot');
  if (spotBals.some((b) => Number(b.total) < 0)) tags.add('neg_spot_loan');
  if (spotBals.some((b) => /^[#+]/.test(String(b.coin || '')) || b.token == null)) tags.add('prediction_coin');
  if (spotBals.some((b) => Math.abs(Number(b.total)) > 0 && Math.abs(Number(b.total)) < 0.001)) tags.add('tiny_spot_dust');
  if (spotBals.some((b) => ['USDE', 'USDT0', 'USDH'].includes(String(b.coin || '')))) tags.add('other_dollar_spot');

  const orders = wsData.openOrders?.orders || [];
  if (orders.length >= 20) tags.add('orders_20+');
  if (orders.some((o) => Array.isArray(o.children) && o.children.length > 0)) tags.add('children_orders');
  if (orders.some((o) => o.isPositionTpsl === true)) tags.add('pos_tpsl');
  if (orders.some((o) => o.isTrigger === true)) tags.add('trigger_orders');
  if (orders.some((o) => String(o.coin || '').startsWith('@') || String(o.coin || '').includes('/'))) tags.add('spot_orders');

  const twaps = wsData.twapStates?.states || [];
  const twapFills = wsData.userTwapSliceFills?.twapSliceFills || [];
  if (twaps.length > 0) tags.add('active_twap');
  if (twapFills.length > 0) tags.add('twap_fills');

  const fills = wsData.userFills?.fills || [];
  if (fills.some((f) => f.liquidation != null)) tags.add('has_liquidation');
  if (fills.some((f) => Number(f.fee) < 0)) tags.add('maker_rebate');
  if (fills.some((f) => f.builderFee != null && Number(f.builderFee) > 0)) tags.add('builder_fee');
  if (fills.some((f) => f.feeToken && f.feeToken !== 'USDC')) tags.add('non_usdc_fee');
  if (fills.some((f) => String(f.dir || '').includes('>'))) tags.add('position_flip');
  if (
    fills.some(
      (f) =>
        Number(f.closedPnl || 0) !== 0 && Number(f.startPosition || 0) !== 0 && Math.abs(Number(f.sz)) < Math.abs(Number(f.startPosition)),
    )
  )
    tags.add('half_closed');

  const fundings = wsData.userFundings?.fundings || [];
  if (fundings.length >= 100) tags.add('funding_100+');
  if (fundings.length >= 2) {
    const spanDays = (Number(fundings[fundings.length - 1]?.time || 0) - Number(fundings[0]?.time || 0)) / 86400_000;
    if (Math.abs(spanDays) >= 14) tags.add('funding_months');
  }

  const moves = wsData.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates || [];
  const moveTypes = new Set(moves.map((m) => m?.delta?.type).filter(Boolean));
  for (const mt of [
    'vaultDeposit',
    'vaultWithdraw',
    'vaultCreate',
    'vaultDistribution',
    'cStakingTransfer',
    'subAccountTransfer',
    'internalTransfer',
    'spotTransfer',
    'send',
    'spotGenesis',
    'rewardsClaim',
    'borrowLend',
    'liquidation',
  ]) {
    if (moveTypes.has(mt)) tags.add(`move:${mt}`);
  }
  if (maxAbsVal >= 1_000_000) tags.add('whale_1m+');
  if (maxAbsVal > 0 && maxAbsVal < 50) tags.add('tiny_av');

  let totalPerpAv = 0;
  for (const [, st] of dexStates) totalPerpAv += Number(st?.marginSummary?.accountValue || 0);
  const spotUsdc = Number(spotBals.find((b) => b.coin === 'USDC')?.total || 0);
  const spotEntrySum = spotBals.reduce((s, b) => s + (b.coin === 'USDC' ? 0 : Math.abs(Number(b.entryNtl || 0))), 0);
  const estTradingWorth =
    mode === 'unifiedAccount' || mode === 'portfolioMargin' ? spotUsdc + spotEntrySum : totalPerpAv + spotUsdc + spotEntrySum;

  return {
    tags: [...tags],
    posCount,
    ordersCount: orders.length,
    spotCount: spotBals.length,
    fillsCount: fills.length,
    fundingsCount: fundings.length,
    movesCount: moves.length,
    twapCount: twaps.length,
    twapFillsCount: twapFills.length,
    maxAbsVal,
    estTradingWorth,
    mode,
  };
}

async function main() {
  const meta = JSON.parse(fs.readFileSync(path.join(SCRATCH, 'meta', 'market-meta.json'), 'utf8'));

  // Load already collected hashes and bucket counts to support clean resume
  const collected = new Set();
  const bucketCounts = {};
  const incBucket = (t) => {
    bucketCounts[t] = (bucketCounts[t] || 0) + 1;
  };
  let deepHistoryCount = 0;
  if (fs.existsSync(INDEX_PATH)) {
    for (const line of fs.readFileSync(INDEX_PATH, 'utf8').split('\n').filter(Boolean)) {
      try {
        const row = JSON.parse(line);
        if (row.id) {
          collected.add(row.id);
          for (const t of row.tags || []) incBucket(t);
          if (row.summary?.restFills != null || row.summary?.restFundings != null) deepHistoryCount += 1;
        }
      } catch {}
    }
  }
  console.log(`Resuming with ${collected.size} already collected accounts (deep=${deepHistoryCount}). Target: ${TARGET_ACCOUNTS}`);

  const liveCachePath = path.join(SCRATCH, 'live-traders.json');
  let liveTraders;
  if (fs.existsSync(liveCachePath) && Date.now() - fs.statSync(liveCachePath).mtimeMs < 43_200_000) {
    const cached = JSON.parse(fs.readFileSync(liveCachePath, 'utf8'));
    liveTraders = new Map(cached.map(([a, tags]) => [a, new Set(tags)]));
    console.log(`Loaded ${liveTraders.size} cached live traders from live-traders.json.`);
  } else {
    console.log('Harvesting live traders from WS trades across 11 dexes + spot + prediction markets (35s)...');
    liveTraders = await harvestLiveTraders(meta, 35_000);
    fs.writeFileSync(liveCachePath, JSON.stringify([...liveTraders].map(([a, s]) => [a, [...s]])));
    console.log(`Harvested ${liveTraders.size} unique live trader addresses from WS trades.`);
  }

  const before = new Set((process.argv[3] ? fs.readdirSync(process.argv[3]) : []).map((f) => f.replace('.json', '')));
  for (const id of before) collected.add(id);
  const { queue, seen } = buildInitialCandidates(liveTraders);
  console.log(`Initial candidate queue: ${queue.length} unique addresses.`);

  // Stratify across sources instead of letting the largest cohort take every place.
  const groups = new Map();
  for (const item of queue) {
    const group = item.source.startsWith('live:') ? 'live' : item.source;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  queue.length = 0;
  while ([...groups.values()].some((a) => a.length)) {
    for (const a of groups.values()) if (a.length) queue.push(a.shift());
  }
  const pool = new HlWsPool();
  let processed = 0;
  let saved = collected.size - before.size;
  const initialCount = saved;
  let discoveredLiqs = 0;
  let discoveredAgents = 0;

  const enqueueDynamic = (addr, source, priority) => {
    if (typeof addr !== 'string') return;
    const a = addr.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(a) || seen.has(a) || !isOurs(a)) return;
    seen.add(a);
    queue.unshift({ addr: a, source, priority });
  };

  async function processOne() {
    while (saved < TARGET_ACCOUNTS && queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      const id = hashAddr(item.addr);
      if (collected.has(id)) continue;
      collected.add(id); // reserve immediately so concurrent workers don't duplicate

      processed += 1;
      let snap;
      try {
        snap = await wsSnapshot(pool, item.addr);
      } catch {
        continue;
      }
      if (
        !snap.ws.allDexsClearinghouseState ||
        !snap.ws.spotState ||
        !snap.ws.webData3 ||
        !snap.ws.userFills ||
        !snap.ws.userFundings ||
        !snap.ws.userNonFundingLedgerUpdates ||
        !snap.ws.userTwapSliceFills ||
        !snap.ws.openOrders
      ) {
        if (processed > 14 && saved === initialCount) throw Error('no complete WS snapshots');
        continue;
      }

      const info = classifyAccount(snap.ws);

      for (const f of snap.ws.userFills?.fills || []) {
        const lu = f?.liquidation?.liquidatedUser;
        if (typeof lu === 'string' && lu.toLowerCase() !== item.addr && discoveredLiqs < 120) {
          discoveredLiqs += 1;
          enqueueDynamic(lu, 'discovered:liquidated', 99);
        }
      }
      const ag = null;
      if (typeof ag === 'string' && ag !== '0x0000000000000000000000000000000000000000' && discoveredAgents < 10) {
        discoveredAgents += 1;
        enqueueDynamic(ag, 'discovered:agent', 92);
      }

      const isEmptyBoring =
        info.posCount === 0 &&
        info.spotCount === 0 &&
        info.ordersCount === 0 &&
        info.fillsCount === 0 &&
        info.movesCount === 0 &&
        (info.mode === 'disabled' || info.mode === 'default') &&
        !item.source.startsWith('discovered:agent');
      if (!info.posCount && !info.spotCount && !info.fillsCount && !info.ordersCount && !info.twapFillsCount) continue;
      if (isEmptyBoring) incBucket('empty_boring');

      const rest = {};
      // 1. Core lightweight REST (weight 2 + 2 = 4)
      rest.clearinghouseState = await restInfo({ type: 'clearinghouseState', user: item.addr });
      rest.spotClearinghouseState = await restInfo({ type: 'spotClearinghouseState', user: item.addr });
      // 2. Abstraction ONLY if WS didn't report it
      if (!snap.ws.webData3?.userState?.abstraction) {
        rest.userAbstraction = await restInfo({ type: 'userAbstraction', user: item.addr });
      }
      const resolvedMode =
        (typeof rest.userAbstraction === 'string' ? rest.userAbstraction : null) || snap.ws.webData3?.userState?.abstraction || 'unknown';
      if (resolvedMode !== info.mode) info.tags.push(`rest_mode:${resolvedMode}`);

      // 3. What the account was worth on every day the exchange recorded (weight 20): each past day in the app is held to it.
      rest.portfolio = await restInfo({ type: 'portfolio', user: item.addr });

      // What lies beside the balances and counts in that record all the same: staked coins, and parts of vaults.
      rest.delegatorSummary = await restInfo({ type: 'delegatorSummary', user: item.addr });
      rest.userVaultEquities = await restInfo({ type: 'userVaultEquities', user: item.addr });

      // Of every account. Asked only where one of the newest moves named a loan, 2 of 1,064 accounts stood short of what they lent and owed.
      rest.borrowLendUserState = await restInfo({ type: 'borrowLendUserState', user: item.addr });
      const isLoan = (one) => one?.delta?.type === 'borrowLend';
      const open = (rest.borrowLendUserState?.tokenToState ?? []).some(
        ([, one]) => Number(one?.supply?.value) !== 0 || Number(one?.borrow?.value) !== 0,
      );
      if (open && !(snap.ws.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates ?? []).some(isLoan)) {
        // The app reads the whole list of moves and the saved one ends after the newest hundred. So its first loan is looked for.
        rest.loanMoves = [];
        for (let page = 0, startTime = 0; page < 8 && rest.loanMoves.length === 0; page += 1) {
          const rows = await restInfo({ type: 'userNonFundingLedgerUpdates', user: item.addr, startTime });
          if (!Array.isArray(rows) || rows.length === 0) break;
          rest.loanMoves = rows.filter(isLoan).slice(0, 1);
          const last = rows.at(-1).time;
          if (last === startTime) break;
          startTime = last;
        }
      }
      // 4. Orders the exchange carries out in small pieces. Of every account: the app may not name one where none runs either.
      rest.twap = await twapSnapshot(pool, item.addr);
      if (resolvedMode === 'unknown' || saved >= TARGET_ACCOUNTS) continue;
      const record = {
        id,
        address: item.addr,
        source: item.source,
        capturedAtMs: Date.now(),
        wsStartedAtMs: snap.startedAtMs,
        wsFinishedAtMs: snap.finishedAtMs,
        tags: info.tags,
        summary: {
          mode: resolvedMode,
          posCount: info.posCount,
          ordersCount: info.ordersCount,
          spotCount: info.spotCount,
          wsFills: info.fillsCount,
          restFills: Array.isArray(rest.userFillsByTime) ? rest.userFillsByTime.length : null,
          wsFundings: info.fundingsCount,
          restFundings: Array.isArray(rest.userFunding) ? rest.userFunding.length : null,
          wsMoves: info.movesCount,
          restMoves: Array.isArray(rest.userNonFundingLedgerUpdates) ? rest.userNonFundingLedgerUpdates.length : null,
          twapCount: info.twapCount,
          twapFills: info.twapFillsCount,
          maxAbsVal: info.maxAbsVal,
        },
        ws: snap.ws,
        activeAssetData: snap.activeAssetData,
        rest,
      };
      fs.writeFileSync(path.join(ACCOUNTS_DIR, `${id}.json`), JSON.stringify(record));
      fs.appendFileSync(
        INDEX_PATH,
        JSON.stringify({ id, source: item.source, capturedAtMs: record.capturedAtMs, tags: record.tags, summary: record.summary }) + '\n',
      );
      saved += 1;
      for (const t of info.tags) incBucket(t);

      if (saved % 25 === 0 || saved === 50 || saved === 100 || saved >= TARGET_ACCOUNTS) {
        const stats = {
          saved,
          processed,
          queueRemaining: queue.length,
          deepHistoryCount,
          totalRestWeight,
          totalRest429,
          bucketCounts,
          updatedAt: new Date().toISOString(),
        };
        fs.writeFileSync(STATS_PATH, JSON.stringify(stats, null, 2));
        console.log(
          `[progress] saved=${saved}/${TARGET_ACCOUNTS} processed=${processed} deep=${deepHistoryCount} restWeight=${totalRestWeight} 429s=${totalRest429} modes=${JSON.stringify(
            {
              disabled: bucketCounts['mode:disabled'] || 0,
              default: bucketCounts['mode:default'] || 0,
              dexAbs: bucketCounts['mode:dexAbstraction'] || 0,
              unified: bucketCounts['mode:unifiedAccount'] || 0,
              pm: bucketCounts['mode:portfolioMargin'] || 0,
            },
          )}`,
        );
      }
    }
  }

  await Promise.all(Array.from({ length: WS_CONCURRENCY }, () => processOne()));

  pool.close();
  console.log(`Collection complete! saved=${saved}, totalRestWeight=${totalRestWeight}, 429s=${totalRest429}`);
}

main().catch((e) => {
  console.error('collector stopped', e?.name);
  process.exit(1);
});

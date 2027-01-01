// INDEPENDENT DUAL ORACLE (ZERO SHARED CODE WITH INTAFACED REPO)
// Oracle 1: Hyperliquid's own direct ground truth from raw WS + REST JSON.
// Oracle 2: Independent raw-trades accounting calculator from fills, TWAP slices, funding, moves, and margin tables.
// Uses its own standalone 1e18 BigInt decimal arithmetic — imports NOTHING from the repo.

export const DEC = 18n;
export const UNIT = 10n ** DEC; // 1e18
export const ZERO = 0n;

export function parseDec(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    raw = raw.toString();
  }
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (s === '') return null;
  // Support scientific notation too (e.g. "1.5e-8", "-2.3e+5")
  let neg = false;
  if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  const expIdx = s.search(/[eE]/);
  let exp = 0;
  if (expIdx !== -1) {
    exp = Number(s.slice(expIdx + 1));
    if (!Number.isSafeInteger(exp)) return null;
    s = s.slice(0, expIdx);
  }
  const parts = s.split('.');
  if (parts.length > 2) return null;
  const intPart = parts[0] || '0';
  const fracPart = parts[1] || '';
  if (!/^\d+$/.test(intPart) || (fracPart !== '' && !/^\d+$/.test(fracPart))) return null;
  const digits = intPart + fracPart;
  const shift = exp - fracPart.length + 18;
  let val;
  if (shift >= 0) {
    val = BigInt(digits) * 10n ** BigInt(shift);
  } else {
    // Truncate past 18 decimals toward 0
    val = BigInt(digits) / 10n ** BigInt(-shift);
  }
  return neg ? -val : val;
}

export function mustDec(raw, label) {
  const v = parseDec(raw);
  if (v === null) throw new Error(`Oracle parseDec failed for ${label}: ${JSON.stringify(raw)}`);
  return v;
}

export const absB = (a) => (a < 0n ? -a : a);
export const maxB = (a, b) => (a > b ? a : b);
export const minB = (a, b) => (a < b ? a : b);

export function mulB(a, b, mode = 'half-up') {
  const prod = a * b;
  const q = prod / UNIT;
  const r = prod % UNIT;
  if (r === 0n || mode === 'trunc') return q;
  if (mode === 'ceil') return prod > 0n ? q + 1n : q;
  if (mode === 'floor') return prod < 0n ? q - 1n : q;
  // half-up away from zero
  const half = UNIT / 2n;
  if (prod > 0n) return r >= half ? q + 1n : q;
  return -r >= half ? q - 1n : q;
}

export function divB(a, b, mode = 'half-up') {
  if (b === 0n) throw new Error('Oracle division by zero');
  const num = a * UNIT;
  const q = num / b;
  const r = num % b;
  if (r === 0n || mode === 'trunc') return q;
  const pos = num > 0n === b > 0n;
  if (mode === 'ceil') return pos ? q + 1n : q;
  if (mode === 'floor') return !pos ? q - 1n : q;
  const absR = absB(r);
  const absBVal = absB(b);
  if (absR * 2n >= absBVal) return pos ? q + 1n : q - 1n;
  return q;
}

export function fmtDec(v, maxDecimals = 18) {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const i = a / UNIT;
  const f = (a % UNIT).toString().padStart(18, '0').slice(0, maxDecimals).replace(/0+$/, '');
  return `${neg && (i !== 0n || f !== '') ? '-' : ''}${i}${f ? '.' + f : ''}`;
}

export function roundToDp(v, dp, mode = 'half-up') {
  const step = 10n ** BigInt(18 - dp);
  const q = v / step;
  const r = v % step;
  if (r === 0n || mode === 'trunc') return q * step;
  if (mode === 'ceil') return v > 0n ? (q + 1n) * step : q * step;
  if (mode === 'floor') return v < 0n ? (q - 1n) * step : q * step;
  if (absB(r) * 2n >= step) return v > 0n ? (q + 1n) * step : (q - 1n) * step;
  return q * step;
}

export function fmtUsdCents(v, mode = 'half-up') {
  const r = roundToDp(v, 2, mode);
  const neg = r < 0n;
  const a = neg ? -r : r;
  const cents = a / 10n ** 16n;
  const dollars = cents / 100n;
  const rem = (cents % 100n).toString().padStart(2, '0');
  return `${neg && cents !== 0n ? '-' : ''}$${dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${rem}`;
}

export function buildMetaIndex(raw) {
  const tokens = new Map();
  const tokenByName = new Map();
  const spotPairs = new Map();

  const spotMarks = new Map();
  const spotCtxs = Array.isArray(raw.spotMetaAndAssetCtxs?.[1]) ? raw.spotMetaAndAssetCtxs[1] : [];
  for (const ctx of spotCtxs) {
    if (ctx && typeof ctx.coin === 'string' && typeof ctx.markPx === 'string') {
      const p = parseDec(ctx.markPx);
      // External: a prediction market starts at a half, and while nobody ordered or traded there the exchange's record of an account counts a side of
      // it as nothing: 318.96 for that many dollars and 26,042 such sides (1 January 2027).
      const untraded = ctx.coin[0] === '#' && ctx.midPx === null && p === UNIT / 2n && !parseDec(ctx.prevDayPx) && !parseDec(ctx.dayNtlVlm);
      if (p !== null) spotMarks.set(ctx.coin, untraded ? 0n : p);
    }
  }

  for (const t of raw.spotMeta?.tokens || []) {
    const idx = Number(t.index);
    const name = String(t.name);
    tokens.set(idx, { index: idx, name, priceUsd: idx === 0 ? UNIT : null });
    tokenByName.set(name, tokenByName.has(name) ? null : idx);
  }
  // Prediction tokens (#N -> token 100_000_000 + N, always paid in USDC)
  for (const [coin, mark] of spotMarks) {
    const m = /^#(\d{1,12})$/.exec(coin);
    if (!m) continue;
    const tokIdx = 100_000_000 + Number(m[1]);
    tokens.set(tokIdx, { index: tokIdx, name: `+${m[1]}`, priceUsd: mark });
    tokenByName.set(`+${m[1]}`, tokIdx);
    spotPairs.set(coin, { baseToken: tokIdx, quoteToken: 0, baseName: `+${m[1]}`, quoteName: 'USDC', markPx: mark });
  }
  for (const u of raw.spotMeta?.universe || []) {
    const [bIdx, qIdx] = u.tokens || [];
    const base = tokens.get(Number(bIdx));
    const quote = tokens.get(Number(qIdx));
    const mark = spotMarks.get(u.name) ?? null;
    if (base && quote) {
      spotPairs.set(u.name, { baseToken: base.index, quoteToken: quote.index, baseName: base.name, quoteName: quote.name, markPx: mark });
      if (quote.index === 0 && mark !== null && base.priceUsd === null) {
        base.priceUsd = mark;
      }
    }
  }
  // Second pass: price tokens quoted in priced stablecoins (e.g. USDT0/USDE/USDH)
  for (const p of spotPairs.values()) {
    const base = tokens.get(p.baseToken);
    const quote = tokens.get(p.quoteToken);
    if (base && base.priceUsd === null && quote && quote.priceUsd !== null && p.markPx !== null) {
      base.priceUsd = mulB(p.markPx, quote.priceUsd);
    }
  }

  const dexCollateral = new Map();
  const perps = new Map();

  for (const [dexName, both] of Object.entries(raw.metaAndAssetCtxs || {})) {
    if (!Array.isArray(both) || !both[0]) continue;
    const meta = both[0];
    const ctxs = Array.isArray(both[1]) ? both[1] : [];
    const colIdx = Number(meta.collateralToken ?? 0);
    const colTok = tokens.get(colIdx);
    const colName = colTok?.name ?? `token_${colIdx}`;
    const colPrice = colTok?.priceUsd ?? UNIT;
    dexCollateral.set(dexName, { tokenIndex: colIdx, tokenName: colName, priceUsd: colPrice });

    const tables = new Map();
    for (const row of meta.marginTables || []) {
      const [id, t] = row;
      tables.set(
        Number(id),
        (t.marginTiers || []).map((mt) => ({ lowerBound: mustDec(mt.lowerBound, 'lowerBound'), maxLeverage: Number(mt.maxLeverage) })),
      );
    }

    (meta.universe || []).forEach((u, i) => {
      const ctx = ctxs[i] || {};
      const mtId = Number(u.marginTableId ?? u.maxLeverage ?? 1);
      const tiers = tables.get(mtId) ?? [{ lowerBound: 0n, maxLeverage: Number(u.maxLeverage ?? mtId) }];
      perps.set(String(u.name), {
        coin: String(u.name),
        dex: dexName,
        collateralName: colName,
        collateralIndex: colIdx,
        szDecimals: Number(u.szDecimals),
        maxLeverage: Number(u.maxLeverage),
        onlyIsolated: u.onlyIsolated === true,
        markPx: typeof ctx.markPx === 'string' ? parseDec(ctx.markPx) : null,
        oraclePx: typeof ctx.oraclePx === 'string' ? parseDec(ctx.oraclePx) : null,
        marginTiers: tiers,
        deployerFeeScale: typeof u.deployerFeeScale === 'string' ? parseDec(u.deployerFeeScale) : null,
        growthMode: typeof u.growthMode === 'string' ? u.growthMode : null,
      });
    });
  }

  return { tokens, tokenByName, dexCollateral, perps, spotPairs };
}

/** Independent Hyperliquid tiered maintenance margin computation from first principles. */
export function calcMaintenanceMargin(tiers, notional) {
  let prevRate = 0n;
  let deduction = 0n;
  let best = 0n;
  const RATE_STEP = 10n ** 10n; // 1e-8 in 1e18 scale
  for (const t of tiers) {
    const rawRate = divB(UNIT, BigInt(2 * t.maxLeverage) * UNIT, 'ceil');
    const rate = ((rawRate + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    deduction += mulB(t.lowerBound, rate - prevRate, 'floor');
    prevRate = rate;
    if (notional >= t.lowerBound) {
      const m = mulB(notional, rate, 'ceil') - deduction;
      if (m > best) best = m;
    }
  }
  return maxB(0n, best);
}

/** Independent Hyperliquid isolated liquidation price calculation from first principles. */
export function calcIsolatedLiqPx(tiers, szi, isolatedRawUsd) {
  if (szi === 0n) return null;
  const isLong = szi > 0n;
  const sz = absB(szi);
  const RATE_STEP = 10n ** 10n;
  let prevRate = 0n;
  let deduction = 0n;
  let bestPx = null;
  for (const t of tiers) {
    const rawRate = divB(UNIT, BigInt(2 * t.maxLeverage) * UNIT, 'ceil');
    const rate = ((rawRate + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    deduction += mulB(t.lowerBound, rate - prevRate, 'floor');
    prevRate = rate;
    // Isolated equity = rawUsd + szi * px. Liquidated when rawUsd + szi * px = |szi| * px * rate - deduction
    // Long: rawUsd + sz * px = sz * px * rate - deduction  => px * sz * (1 - rate) = -(rawUsd + deduction)
    // Short: rawUsd - sz * px = sz * px * rate - deduction => px * sz * (1 + rate) = (rawUsd + deduction)
    const num = isLong ? -(isolatedRawUsd + deduction) : isolatedRawUsd + deduction;
    const denom = mulB(sz, isLong ? UNIT - rate : UNIT + rate, 'half-up');
    if (denom === 0n) continue;
    const px = divB(num, denom, isLong ? 'ceil' : 'floor');
    if (px <= 0n) continue;
    const ntl = mulB(sz, px, 'half-up');
    if (ntl >= t.lowerBound) {
      if (bestPx === null || (isLong ? px > bestPx : px < bestPx)) bestPx = px;
    }
  }
  return bestPx;
}

export function buildOracle(record, meta) {
  const addr = String(record.address).toLowerCase();
  const mode =
    (typeof record.rest?.userAbstraction === 'string' ? record.rest.userAbstraction : null) ||
    (typeof record.ws?.webData3?.userState?.abstraction === 'string' ? record.ws.webData3.userState.abstraction : null) ||
    'disabled';
  const isUnifiedLike = mode === 'unifiedAccount' || mode === 'portfolioMargin';
  const isDexAbstraction = mode === 'dexAbstraction';
  const isVault = record.ws?.webData3?.userState?.isVault === true;

  // 1. Parse all dexes from allDexsClearinghouseState (preferring REST main clearinghouseState when comparing with venue-hyperliquid)
  const wsDexes = record.ws?.allDexsClearinghouseState?.clearinghouseStates || [];
  const dexes = [];
  const positions = [];
  let mainPerpAccountValue = 0n;
  let allPerpAccountValueUsd = 0n;
  let hip3PerpAccountValueUsd = 0n;
  let totalOpenProfitUsd = 0n;

  for (const [dexName, st] of wsDexes) {
    const col = meta.dexCollateral.get(dexName) ?? { tokenIndex: 0, tokenName: 'USDC', priceUsd: UNIT };
    const ms = st?.marginSummary || {};
    const cms = st?.crossMarginSummary || ms;
    const av = parseDec(ms.accountValue) ?? 0n;
    const cav = parseDec(cms.accountValue) ?? 0n;
    const wd = parseDec(st?.withdrawable) ?? 0n;
    const tmu = parseDec(ms.totalMarginUsed) ?? 0n;
    const cmu = parseDec(cms.totalMarginUsed) ?? 0n;
    const cmm = parseDec(st?.crossMaintenanceMarginUsed) ?? 0n;
    const rawUsd = parseDec(ms.totalRawUsd) ?? 0n;
    const ntl = parseDec(ms.totalNtlPos) ?? 0n;

    const avUsd = mulB(av, col.priceUsd);
    if (dexName === '') mainPerpAccountValue = av;
    else hip3PerpAccountValueUsd += avUsd;
    allPerpAccountValueUsd += avUsd;

    let posCount = 0;
    for (const ap of st?.assetPositions || []) {
      const p = ap?.position;
      if (!p) continue;
      const szi = parseDec(p.szi) ?? 0n;
      if (szi === 0n) continue;
      posCount += 1;
      const coin = String(p.coin);
      const size = absB(szi);
      const side = szi > 0n ? 'long' : 'short';
      const entryPx = parseDec(p.entryPx) ?? 0n;
      const posVal = absB(parseDec(p.positionValue) ?? 0n);
      const markFromValue = size > 0n ? divB(posVal, size, 'half-up') : 0n;
      const uPnl = parseDec(p.unrealizedPnl) ?? 0n;
      const marginUsed = parseDec(p.marginUsed) ?? 0n;
      const isolated = p.leverage?.type === 'isolated';
      const levVal = Number(p.leverage?.value ?? 1);
      const isolatedRawUsd = isolated && p.leverage?.rawUsd !== undefined ? parseDec(p.leverage.rawUsd) : null;
      const liqPx = p.liquidationPx != null ? parseDec(p.liquidationPx) : null;
      const perpMeta = meta.perps.get(coin);
      const cfSinceOpen = p.cumFunding?.sinceOpen !== undefined ? parseDec(p.cumFunding.sinceOpen) : null;
      const cfAllTime = p.cumFunding?.allTime !== undefined ? parseDec(p.cumFunding.allTime) : null;
      const dirSign = side === 'long' ? 1n : -1n;
      const calcUPnl = mulB((markFromValue - entryPx) * dirSign, size, 'half-up');
      const calcMaint = perpMeta ? calcMaintenanceMargin(perpMeta.marginTiers, posVal) : null;
      const calcLiq = isolated && isolatedRawUsd !== null && perpMeta ? calcIsolatedLiqPx(perpMeta.marginTiers, szi, isolatedRawUsd) : null;

      totalOpenProfitUsd += mulB(uPnl, col.priceUsd);
      positions.push({
        coin,
        dex: dexName,
        collateralName: col.tokenName,
        collateralPriceUsd: col.priceUsd,
        side,
        szi,
        size,
        entryPx,
        positionValue: posVal,
        markFromValue,
        metaMarkPx: perpMeta?.markPx ?? null,
        unrealizedPnl: uPnl,
        marginUsed,
        isolated,
        isolatedRawUsd,
        leverage: levVal,
        liquidationPx: liqPx,
        cumFundingSinceOpen: cfSinceOpen,
        cumFundingAllTime: cfAllTime,
        calcUnrealizedPnlAtValueMark: calcUPnl,
        calcMaintenanceMargin: calcMaint,
        calcLiquidationPx: calcLiq,
      });
    }

    dexes.push({
      dex: dexName,
      collateralName: col.tokenName,
      collateralPriceUsd: col.priceUsd,
      accountValue: av,
      crossAccountValue: cav,
      withdrawable: wd,
      totalMarginUsed: tmu,
      crossMarginUsed: cmu,
      crossMaintenanceMarginUsed: cmm,
      totalRawUsd: rawUsd,
      totalNtlPos: ntl,
      positionsCount: posCount,
    });
  }

  // 2. Spot balances (prefer REST spotClearinghouseState if valid, else WS spotState)
  const restSpot =
    record.rest?.spotClearinghouseState && !record.rest.spotClearinghouseState.__error ? record.rest.spotClearinghouseState : null;
  const spotObj = restSpot ?? record.ws?.spotState?.spotState ?? { balances: [] };
  const spotBalances = [];
  let spotUsdcTotal = 0n;
  let spotUsdcFree = 0n;
  let spotAllValueUsd = 0n;
  let spotNonUsdcValueUsd = 0n;
  let hasUnpricedSpot = false;

  for (const b of spotObj.balances || []) {
    const coin = String(b.coin);
    const total = parseDec(b.total) ?? 0n;
    const hold = parseDec(b.hold) ?? 0n;
    const free = total - hold;
    if (total === 0n && hold === 0n) continue;
    const predMatch = /^[#+](\d{1,12})$/.exec(coin);
    const isPrediction = predMatch !== null;
    const token = b.token != null ? Number(b.token) : predMatch ? 100_000_000 + Number(predMatch[1]) : null;
    const tokMeta = token !== null ? meta.tokens.get(token) : undefined;
    const priceUsd = coin === 'USDC' && (token === 0 || token === null) ? UNIT : (tokMeta?.priceUsd ?? null);
    const valueUsd = priceUsd !== null ? mulB(total, priceUsd) : null;
    if (valueUsd === null && total !== 0n) hasUnpricedSpot = true;
    if (valueUsd !== null) spotAllValueUsd += valueUsd;
    if (coin === 'USDC' && (token === 0 || token === null)) {
      spotUsdcTotal += total;
      spotUsdcFree += free;
    } else if (valueUsd !== null) {
      spotNonUsdcValueUsd += valueUsd;
    }
    spotBalances.push({ coin, token, total, hold, free, priceUsd, valueUsd, isPrediction });
  }

  // Also compute WS-only trading equity (same instant as WS allDexsClearinghouseState, for address-reader / venue-practice comparison!)
  let wsSpotAllValueUsd = 0n;
  for (const b of record.ws?.spotState?.spotState?.balances || []) {
    const coin = String(b.coin);
    const total = parseDec(b.total) ?? 0n;
    if (total === 0n) continue;
    const predMatch = /^[#+](\d{1,12})$/.exec(coin);
    const token = b.token != null ? Number(b.token) : predMatch ? 100_000_000 + Number(predMatch[1]) : null;
    const tokMeta = token !== null ? meta.tokens.get(token) : undefined;
    const priceUsd = coin === 'USDC' && (token === 0 || token === null) ? UNIT : (tokMeta?.priceUsd ?? null);
    if (priceUsd !== null) wsSpotAllValueUsd += mulB(total, priceUsd);
  }
  const wsExchangeTradingEquityUsd = isUnifiedLike ? wsSpotAllValueUsd : wsSpotAllValueUsd + allPerpAccountValueUsd;

  // tokenToAvailableAfterMaintenance (from REST spotClearinghouseState in unified mode)
  const tokenAvailableAfterMaint = new Map();
  if (Array.isArray(restSpot?.tokenToAvailableAfterMaintenance)) {
    for (const [idx, val] of restSpot.tokenToAvailableAfterMaintenance) {
      const p = parseDec(val);
      if (p !== null) tokenAvailableAfterMaint.set(Number(idx), p);
    }
  }

  // 3. Vault equities & Staking & Borrows
  let vaultEquityUsd = null;
  if (Array.isArray(record.rest?.userVaultEquities)) {
    vaultEquityUsd = 0n;
    for (const ve of record.rest.userVaultEquities) {
      vaultEquityUsd += parseDec(ve?.equity) ?? 0n;
    }
  }
  let stakingEquityUsd = null;
  if (record.rest?.delegatorSummary && !record.rest.delegatorSummary.__error) {
    const ds = record.rest.delegatorSummary;
    const hypeTok = meta.tokens.get(150);
    const hypePx = hypeTok?.priceUsd ?? null;
    if (hypePx !== null) {
      const totalHype = (parseDec(ds.delegated) ?? 0n) + (parseDec(ds.undelegated) ?? 0n) + (parseDec(ds.totalPendingWithdrawal) ?? 0n);
      stakingEquityUsd = mulB(totalHype, hypePx);
    }
  }

  let borrowTotalRaw = null;
  let hasBorrows = false;
  if (record.rest?.borrowLendUserState && !record.rest.borrowLendUserState.__error) {
    borrowTotalRaw = 0n;
    for (const [, st] of record.rest.borrowLendUserState.tokenToState || []) {
      const bv = parseDec(st?.borrow?.value) ?? 0n;
      borrowTotalRaw += bv;
      if (bv > 0n) hasBorrows = true;
    }
  }

  const hadLoans = [
    ...(record.ws?.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates ?? []),
    ...(Array.isArray(record.rest?.userNonFundingLedgerUpdates) ? record.rest.userNonFundingLedgerUpdates : []),
  ].some((one) => one?.delta?.type === 'borrowLend');
  let loansUsd = 0n;
  if (mode !== 'portfolioMargin' && (borrowTotalRaw !== null || hadLoans)) {
    loansUsd = borrowTotalRaw === null ? null : 0n;
    for (const [token, st] of record.rest?.borrowLendUserState?.tokenToState ?? []) {
      const net = (parseDec(st?.supply?.value) ?? 0n) - (parseDec(st?.borrow?.value) ?? 0n);
      const price = Number(token) === 0 ? UNIT : (meta.tokens.get(Number(token))?.priceUsd ?? null);
      if (net === 0n || loansUsd === null) continue;
      loansUsd = price === null ? null : loansUsd + mulB(net, price);
    }
  }

  // 4. Portfolio ground truth
  let portfolioDayWorthUsd = null;
  let portfolioPerpAllTimePnl = null;
  if (Array.isArray(record.rest?.portfolio)) {
    const day = record.rest.portfolio.find(([k]) => k === 'day')?.[1];
    const avh = day?.accountValueHistory;
    if (Array.isArray(avh) && avh.length > 0) portfolioDayWorthUsd = parseDec(avh[avh.length - 1][1]);
    const pat = record.rest.portfolio.find(([k]) => k === 'perpAllTime')?.[1];
    const ph = pat?.pnlHistory;
    if (Array.isArray(ph) && ph.length > 0) portfolioPerpAllTimePnl = parseDec(ph[ph.length - 1][1]);
  }

  // Reconciled Exchange Trading Equity (in USD):
  // In unifiedAccount & portfolioMargin: perp equity is INSIDE spot balances -> trading equity = spotAllValueUsd!
  // In standard (disabled/default) & dexAbstraction: perp dex accountValues are separate from spot -> trading equity = spotAllValueUsd + allPerpAccountValueUsd!
  // (We will also empirically check dexAbstraction against portfolioDayWorthUsd!)
  const exchangeTradingEquityUsd = isUnifiedLike ? spotAllValueUsd : spotAllValueUsd + allPerpAccountValueUsd;
  const oracleVsPortfolioDiffUsd =
    portfolioDayWorthUsd !== null && vaultEquityUsd !== null && stakingEquityUsd !== null && loansUsd !== null
      ? exchangeTradingEquityUsd + loansUsd + vaultEquityUsd + stakingEquityUsd - portfolioDayWorthUsd
      : null;

  // 5. Open Orders (walking children to identify waiting unarmed exits!)
  const rawOrders = record.ws?.openOrders?.orders || [];
  const childParents = new Map();
  const walkChildren = (o) => {
    const parentId = String(o.oid);
    for (const c of o.children || []) {
      if (c && c.oid !== undefined && String(c.oid) !== parentId) {
        childParents.set(String(c.oid), parentId);
      }
      walkChildren(c);
    }
  };
  for (const o of rawOrders) walkChildren(o);

  const ordersMap = new Map();
  const addOrder = (o, parentOid) => {
    const oid = String(o.oid);
    const coin = String(o.coin);
    const dex = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
    const isChild = parentOid !== null || childParents.has(oid);
    const rec = {
      oid,
      coin,
      dex,
      side: o.side === 'B' ? 'buy' : 'sell',
      sz: parseDec(o.sz) ?? 0n,
      origSz: parseDec(o.origSz ?? o.sz) ?? 0n,
      limitPx: parseDec(o.limitPx) ?? 0n,
      isTrigger: o.isTrigger === true,
      triggerPx: o.isTrigger === true ? parseDec(o.triggerPx) : null,
      orderType: String(o.orderType || 'Limit'),
      isPositionTpsl: o.isPositionTpsl === true,
      reduceOnly: o.reduceOnly === true || o.isPositionTpsl === true,
      isWaitingChild: isChild,
      parentOid: parentOid ?? childParents.get(oid) ?? null,
      timestamp: Number(o.timestamp || 0),
      cloid: typeof o.cloid === 'string' ? o.cloid.toLowerCase() : null,
    };
    if (isChild || !ordersMap.has(oid)) ordersMap.set(oid, rec);
    for (const c of o.children || []) addOrder(c, oid);
  };
  for (const o of rawOrders) addOrder(o, null);
  const orders = [...ordersMap.values()];
  const activeTwaps = (record.ws?.twapStates?.states || []).length;

  // 6. Fills + TWAP slice fills
  const baseFills = Array.isArray(record.rest?.userFillsByTime) ? record.rest.userFillsByTime : record.ws?.userFills?.fills || [];
  const rawTwapFills = Array.isArray(record.rest?.userTwapSliceFills)
    ? record.rest.userTwapSliceFills
    : record.ws?.userTwapSliceFills?.twapSliceFills || [];
  const unwrappedTwapFills = rawTwapFills.map((row) =>
    row?.fill ? { ...row.fill, __isTwapSlice: true } : { ...row, __isTwapSlice: true },
  );

  const fillDedup = new Map();
  for (const f of [...baseFills, ...unwrappedTwapFills]) {
    if (!f || f.tid === undefined) continue;
    const key = `${f.time}:${f.coin}:${f.tid}:${f.side}`;
    if (!fillDedup.has(key)) fillDedup.set(key, f);
  }
  const allFills = [...fillDedup.values()].sort((a, b) => Number(a.time) - Number(b.time) || Number(a.tid) - Number(b.tid));

  let selfLiquidationsCount = 0;
  let counterpartyLiquidationsCount = 0;
  let nonUsdcFeeFillsCount = 0;
  let builderFeeFillsCount = 0;
  let negativeFeeFillsCount = 0;
  for (const f of allFills) {
    if (f.liquidation != null) {
      const lu = f.liquidation.liquidatedUser;
      if (!lu || String(lu).toLowerCase() === addr) selfLiquidationsCount += 1;
      else counterpartyLiquidationsCount += 1;
    }
    if (f.feeToken && f.feeToken !== 'USDC') nonUsdcFeeFillsCount += 1;
    if (f.builderFee && (parseDec(f.builderFee) ?? 0n) !== 0n) builderFeeFillsCount += 1;
    if ((parseDec(f.fee) ?? 0n) < 0n) negativeFeeFillsCount += 1;
  }

  // 7. Fundings
  const rawFundings = Array.isArray(record.rest?.userFunding) ? record.rest.userFunding : record.ws?.userFundings?.fundings || [];
  // Normalize WS vs REST shape (WS userFundings items are { time, coin, usdc, szi, fundingRate }, REST items are { time, hash, delta: { type: 'funding', coin, usdc, szi, fundingRate } })
  const allFundings = rawFundings
    .map((r) => {
      const d = r?.delta ?? r;
      if (d?.type && d.type !== 'funding') return null;
      const coin = String(d?.coin || '');
      const dex = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
      const col = meta.dexCollateral.get(dex)?.tokenName ?? 'USDC';
      return {
        time: Number(r.time),
        coin,
        dex,
        collateral: col,
        szi: parseDec(d?.szi) ?? 0n,
        rate: parseDec(d?.fundingRate) ?? 0n,
        usdc: parseDec(d?.usdc) ?? 0n,
        // External: a day's sum has a number, one hour's too, and stands at 00:00 UTC; an hourly row has none (165 of 165, 0 of 45,893, 1 January 2027).
        nSamples: typeof d?.nSamples === 'number' ? d.nSamples : 0,
      };
    })
    .filter((x) => x !== null)
    .sort((a, b) => a.time - b.time);
  const nonUsdcFundingCount = allFundings.filter((f) => f.collateral !== 'USDC').length;
  const dailyAggregatedFundingCount = allFundings.filter((f) => f.nSamples > 0).length;

  // 8. Moves
  const rawMoves = Array.isArray(record.rest?.userNonFundingLedgerUpdates)
    ? record.rest.userNonFundingLedgerUpdates
    : record.ws?.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates || [];
  const KNOWN_MOVE_TYPES = new Set([
    'deposit',
    'withdraw',
    'internalTransfer',
    'spotTransfer',
    'send',
    'subAccountTransfer',
    'accountClassTransfer',
    'liquidation',
    'vaultCreate',
    'vaultDeposit',
    'vaultWithdraw',
    'vaultDistribution',
    'vaultLeaderCommission',
    'cStakingTransfer',
    'spotGenesis',
    'rewardsClaim',
  ]);
  const unknownMoveSet = new Set();
  for (const m of rawMoves) {
    const t = m?.delta?.type;
    if (typeof t === 'string' && !KNOWN_MOVE_TYPES.has(t)) unknownMoveSet.add(t);
  }

  // 9. ORACLE 2: Independent Raw-Trades Accounting Calculator!
  // Reconstruct per-coin position chain from raw fills, check closedPnl formula, build exact roundTrips (true peakSize!), and check open position sinceOpen!
  const perpFillsByCoin = new Map();
  for (const f of allFills) {
    const coin = String(f.coin || '');
    // Skip spot pairs (@N, A/B, #N)
    if (coin.startsWith('@') || coin.startsWith('#') || coin.includes('/')) continue;
    if (!perpFillsByCoin.has(coin)) perpFillsByCoin.set(coin, []);
    perpFillsByCoin.get(coin).push(f);
  }
  const fundingsByCoin = new Map();
  for (const fn of allFundings) {
    if (!fundingsByCoin.has(fn.coin)) fundingsByCoin.set(fn.coin, []);
    fundingsByCoin.get(fn.coin).push(fn);
  }

  const roundTrips = [];
  const openPositionSinceOpen = new Map();

  for (const [coin, fills] of perpFillsByCoin) {
    const coinFundings = fundingsByCoin.get(coin) || [];
    // The exchange merges older funding into one row a day (`time` 00:00 UTC, nSamples = how many full hours it was charged). It used to be given
    // whole to EVERY trade that touched that day, so one payment counted several times (#5647, 26 Dec: 51 trades, up to $377.06; the exchange's own
    // rows confirmed the app on all 51). Funding is only charged at a full hour, so:
    //  - a trade that was open at no full hour of that day paid none of it;
    //  - the row is a trade's when the number of hours something was open is nSamples, the mean of the sizes held then is the row's szi, and all
    //    of those hours are this trade's;
    //  - anything else can't be shared out: null, and that trade's result isn't compared (counted as `olderFundingUnknown`).
    const chain = [];
    const heldAt = (ms) => {
      let held = null;
      for (const one of chain) {
        if (one.time >= ms) return held ?? one.before;
        held = one.after;
      }
      return held ?? 0n;
    };
    const fundingBetween = (fromMs, toMs) => {
      let sum = 0n;
      for (const fn of coinFundings) {
        if (fn.nSamples === 0) {
          if (fn.time > fromMs && fn.time <= toMs) sum += fn.usdc;
          continue;
        }
        const hours = Array.from({ length: 24 }, (_, h) => fn.time + h * 3_600_000);
        const mine = hours.filter((ms) => ms > fromMs && ms <= toMs);
        if (mine.length === 0) continue;
        const sizes = hours.map((ms) => ({ ms, size: heldAt(ms) })).filter((one) => one.size !== 0n);
        const total = sizes.reduce((all, one) => all + one.size, 0n);
        // nSamples counts the hours, and szi is their mean to the exchange's own last digits.
        const proven = sizes.length === fn.nSamples && absB(total - fn.szi * BigInt(fn.nSamples)) * 1_000_000n <= absB(total) + UNIT;
        if (!proven || !sizes.every((one) => mine.includes(one.ms))) return null;
        sum += fn.usdc;
      }
      return sum;
    };

    // Order fills inside identical millisecond using exact startPosition -> afterPosition Eulerian chaining
    const byMs = new Map();
    for (const f of fills) {
      const t = Number(f.time);
      if (!byMs.has(t)) byMs.set(t, []);
      byMs.get(t).push(f);
    }

    let trackedPos = null;
    let prevAfter = null;
    let avgEntry = null;
    const coinSzDecimals = meta.perps.get(coin)?.szDecimals ?? null;
    const hlEntryDp = coinSzDecimals === null ? null : Math.max(0, 6 - coinSzDecimals);
    let currentTrip = null;

    const addFee = (map, tok, amt) => {
      map.set(tok, (map.get(tok) ?? 0n) + amt);
    };

    for (const [ms, group] of [...byMs].sort(([a], [b]) => a - b)) {
      // Find true start of chain in this ms (trackedPos if matched, else node with in-degree < out-degree)
      let startPos = trackedPos;
      if (startPos === null || !group.some((f) => parseDec(f.startPosition) === startPos)) {
        const balance = new Map();
        for (const f of group) {
          const sp = parseDec(f.startPosition);
          const sz = parseDec(f.sz) ?? 0n;
          if (sp === null) continue;
          const af = f.side === 'B' ? sp + sz : sp - sz;
          balance.set(sp, (balance.get(sp) ?? 0) + 1);
          balance.set(af, (balance.get(af) ?? 0) - 1);
        }
        const roots = [...balance.entries()].filter(([, d]) => d > 0);
        startPos = roots.length > 0 ? roots[0][0] : (parseDec(group[0]?.startPosition) ?? null);
      }
      const ordered = [];
      const rem = [...group];
      let curPos = startPos;
      while (rem.length > 0) {
        let idx = curPos !== null ? rem.findIndex((f) => parseDec(f.startPosition) === curPos) : 0;
        if (idx === -1) idx = 0;
        const [picked] = rem.splice(idx, 1);
        ordered.push(picked);
        const sp = parseDec(picked.startPosition);
        const sz = parseDec(picked.sz) ?? 0n;
        if (sp !== null) curPos = picked.side === 'B' ? sp + sz : sp - sz;
      }
      trackedPos = curPos;

      for (const f of ordered) {
        const before = parseDec(f.startPosition);
        const sz = parseDec(f.sz) ?? 0n;
        const px = parseDec(f.px) ?? 0n;
        const fee = parseDec(f.fee) ?? 0n;
        const feeTok = String(f.feeToken || 'USDC');
        const hlClosedPnl = parseDec(f.closedPnl) ?? 0n;
        if (before === null || sz === 0n) continue;
        const after = f.side === 'B' ? before + sz : before - sz;
        chain.push({ time: ms, before, after });

        // Detect continuity gap (missing fills due to 2000-fill cap or unmerged TWAP slices): break chain instead of comparing stale avgEntry!
        if (currentTrip && prevAfter !== null && before !== prevAfter) {
          currentTrip = null;
          avgEntry = null;
        }
        prevAfter = after;

        if (before === 0n) {
          // Fresh open from flat!
          const side = after > 0n ? 'long' : 'short';
          avgEntry = px;
          currentTrip = {
            side,
            openedAt: ms,
            peakSize: absB(after),
            totalAdded: sz,
            addCost: mulB(sz, px),
            totalClosed: 0n,
            closeProceeds: 0n,
            grossRealizedPnl: 0n,
            calcGrossRealizedPnl: 0n,
            feesByToken: new Map(),
            fillCount: 1,
            completeFromFlat: true,
          };
          addFee(currentTrip.feesByToken, feeTok, fee);
        } else {
          const sameDir = after !== 0n && before > 0n === after > 0n;
          const isAdd = sameDir && absB(after) > absB(before);
          const isFlip = after !== 0n && before > 0n !== after > 0n;
          const closeQty = isAdd ? 0n : isFlip ? absB(before) : sz;
          const openQty = isFlip ? absB(after) : isAdd ? sz : 0n;

          if (currentTrip && avgEntry !== null && closeQty > 0n) {
            const dirSign = before > 0n ? 1n : -1n;
            const calcPnlExact = mulB((px - avgEntry) * dirSign, closeQty, 'half-up');
            // Hyperliquid's fixed-point matching engine stores entryPx truncated to (6 - szDecimals) decimals (floor(entryNtl / size)).
            const hlEntry = hlEntryDp !== null ? roundToDp(avgEntry, hlEntryDp, 'trunc') : avgEntry;
            const calcPnlTrunc = mulB((px - hlEntry) * dirSign, closeQty, 'half-up');
            const calcPnl = absB(calcPnlTrunc - hlClosedPnl) < absB(calcPnlExact - hlClosedPnl) ? calcPnlTrunc : calcPnlExact;
            // Not held to the exchange's own closedPnl here any more (it was ORACLE2_FILL_PNL_MISMATCH). This guesses the exchange's entry price by
            // cutting it to a few decimals, and one step of that on 6.1 million PUMP is $6.10. replay-independent.mjs keeps the cost of the position
            // the way the exchange does, and confirmed the exchange on all 81 fills this guess was off on (#5647, 26 Dec). It compares every fill.
            const nextFee = isFlip ? (fee * openQty) / sz : 0n;
            const closeFee = fee - nextFee;
            currentTrip.totalClosed += closeQty;
            currentTrip.closeProceeds += mulB(closeQty, px);
            currentTrip.grossRealizedPnl += hlClosedPnl;
            currentTrip.calcGrossRealizedPnl += calcPnl;
            addFee(currentTrip.feesByToken, feeTok, closeFee);
            currentTrip.fillCount += 1;

            if (after === 0n || isFlip) {
              // Trade ended!
              const onlyUsdcFees = [...currentTrip.feesByToken.keys()].every((k) => k === 'USDC');
              const usdcFee = currentTrip.feesByToken.get('USDC') ?? 0n;
              roundTrips.push({
                coin,
                side: currentTrip.side,
                openedAt: currentTrip.openedAt,
                closedAt: ms,
                peakSize: currentTrip.peakSize,
                totalAdded: currentTrip.totalAdded,
                weightedEntry: divB(currentTrip.addCost, currentTrip.totalAdded),
                weightedExit: divB(currentTrip.closeProceeds, currentTrip.totalClosed),
                grossRealizedPnl: currentTrip.grossRealizedPnl,
                calcGrossRealizedPnl: currentTrip.calcGrossRealizedPnl,
                feesByToken: currentTrip.feesByToken,
                fundingTotal: null,
                netPnlUsdc: onlyUsdcFees ? currentTrip.grossRealizedPnl - usdcFee : null, // its funding comes below, once the whole day is known
                fillCount: currentTrip.fillCount,
              });
              if (isFlip) {
                avgEntry = px;
                currentTrip = {
                  side: after > 0n ? 'long' : 'short',
                  openedAt: ms,
                  peakSize: openQty,
                  totalAdded: openQty,
                  addCost: mulB(openQty, px),
                  totalClosed: 0n,
                  closeProceeds: 0n,
                  grossRealizedPnl: 0n,
                  calcGrossRealizedPnl: 0n,
                  feesByToken: new Map(),
                  fillCount: 1,
                  completeFromFlat: true,
                };
                addFee(currentTrip.feesByToken, feeTok, nextFee);
              } else {
                currentTrip = null;
                avgEntry = null;
              }
            }
          } else if (currentTrip && avgEntry !== null && isAdd) {
            const newSize = absB(after);
            avgEntry = divB(mulB(absB(before), avgEntry) + mulB(sz, px), newSize);
            currentTrip.totalAdded += sz;
            currentTrip.addCost += mulB(sz, px);
            if (newSize > currentTrip.peakSize) currentTrip.peakSize = newSize;
            addFee(currentTrip.feesByToken, feeTok, fee);
            currentTrip.fillCount += 1;
          } else {
            // We don't have the open from flat
            if (after === 0n) {
              currentTrip = null;
              avgEntry = null;
            } else if (isFlip) {
              avgEntry = px;
              const openQ = absB(after);
              const nextFee = (fee * openQ) / sz;
              currentTrip = {
                side: after > 0n ? 'long' : 'short',
                openedAt: ms,
                peakSize: openQ,
                totalAdded: openQ,
                addCost: mulB(openQ, px),
                totalClosed: 0n,
                closeProceeds: 0n,
                grossRealizedPnl: 0n,
                calcGrossRealizedPnl: 0n,
                feesByToken: new Map(),
                fillCount: 1,
                completeFromFlat: true,
              };
              addFee(currentTrip.feesByToken, feeTok, nextFee);
            }
          }
        }
      }
    }

    for (const trip of roundTrips) {
      if (trip.coin !== coin) continue;
      trip.fundingTotal = fundingBetween(trip.openedAt, trip.closedAt);
      if (trip.netPnlUsdc !== null) trip.netPnlUsdc = trip.fundingTotal === null ? null : trip.netPnlUsdc + trip.fundingTotal;
    }
    if (currentTrip && currentTrip.completeFromFlat) {
      const openPos = positions.find((p) => p.coin === coin);
      if (openPos) {
        const fnSinceOpen = fundingBetween(currentTrip.openedAt, Number.MAX_SAFE_INTEGER);
        openPositionSinceOpen.set(coin, {
          openedAt: currentTrip.openedAt,
          realizedPartialPnl: currentTrip.grossRealizedPnl,
          feesByToken: currentTrip.feesByToken,
          fundingSinceOpen: fnSinceOpen,
          hlCumFundingSinceOpen: openPos.cumFundingSinceOpen,
          completeFromFlat: true,
        });
      }
    }
  }

  // 10. Fee rates from userFees
  let feeRates = null;
  if (record.rest?.userFees && !record.rest.userFees.__error) {
    const uf = record.rest.userFees;
    const disc = parseDec(uf.activeReferralDiscount) ?? 0n;
    const toBps = (v, applyDisc) => {
      const r = parseDec(v);
      if (r === null) return null;
      const bps = r * 10000n;
      if (applyDisc && bps > 0n && disc > 0n) return mulB(bps, UNIT - disc, 'ceil');
      return bps;
    };
    let vlm = null;
    if (Array.isArray(uf.dailyUserVlm)) {
      vlm = 0n;
      for (const d of uf.dailyUserVlm) vlm += (parseDec(d.userCross) ?? 0n) + (parseDec(d.userAdd) ?? 0n);
    }
    feeRates = {
      perpTakerBps: toBps(uf.userCrossRate, true),
      perpMakerBps: toBps(uf.userAddRate, true),
      spotTakerBps: toBps(uf.userSpotCrossRate, true),
      spotMakerBps: toBps(uf.userSpotAddRate, true),
      referralDiscount: disc,
      volume14d: vlm,
    };
  }

  // 11. activeAssetData ground truth
  const activeAssetAvailable = new Map();
  for (const [coin, aad] of Object.entries(record.activeAssetData || {})) {
    const d = aad;
    if (!d || !Array.isArray(d.availableToTrade)) continue;
    activeAssetAvailable.set(coin, {
      buyMargin: parseDec(d.availableToTrade[0]) ?? 0n,
      sellMargin: parseDec(d.availableToTrade[1]) ?? 0n,
      leverage: Number(d.leverage?.value ?? 1),
      isolated: d.leverage?.type === 'isolated',
      markPx: parseDec(d.markPx) ?? 0n,
    });
  }

  return {
    id: record.id,
    mode,
    isUnifiedLike,
    isDexAbstraction,
    isVault,
    dexes,
    spotBalances,
    mainPerpAccountValue,
    allPerpAccountValueUsd,
    hip3PerpAccountValueUsd,
    spotUsdcTotal,
    spotUsdcFree,
    spotAllValueUsd,
    spotNonUsdcValueUsd,
    hasUnpricedSpot,
    totalOpenProfitUsd,
    vaultEquityUsd,
    stakingEquityUsd,
    borrowTotalRaw,
    loansUsd,
    hasBorrows,
    portfolioDayWorthUsd,
    portfolioPerpAllTimePnl,
    exchangeTradingEquityUsd,
    oracleVsPortfolioDiffUsd,
    positions,
    orders,
    activeTwaps,
    allFills,
    twapSliceFillsCount: unwrappedTwapFills.length,
    selfLiquidationsCount,
    counterpartyLiquidationsCount,
    nonUsdcFeeFillsCount,
    builderFeeFillsCount,
    negativeFeeFillsCount,
    allFundings,
    nonUsdcFundingCount,
    dailyAggregatedFundingCount,
    wsExchangeTradingEquityUsd,
    allMoves: rawMoves,
    unknownMoveTypes: [...unknownMoveSet],
    oracle2: { roundTrips, openPositionSinceOpen },
    feeRates,
    activeAssetAvailable,
    tokenAvailableAfterMaint,
  };
}

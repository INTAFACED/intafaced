// END-TO-END AUDIT HARNESS FOR TRUTH WINS
// Feeds every real Hyperliquid account snapshot through ALL 5 layers of INTAFACED's own code
// and compares EVERY figure to the last digit against BOTH:
//   Oracle 1: Hyperliquid's own direct ground truth
//   Oracle 2: Independent zero-shared-code raw-trades calculator
// NEVER logs raw addresses. All output is anonymized by hash id.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import * as accountReaderAnswers from '@intafaced/account-reader/answers';
import * as addressReaderAnswers from '@intafaced/address-reader/answers';
import { writeCopy, DOLLAR } from '@intafaced/venue-practice/copy';
import * as copies from '@intafaced/venue-practice/copies';
import { pastOf } from '@intafaced/venue-practice/past';
import { newAccount, entryPriceOf } from '@intafaced/venue-practice/account';
import { AccountChange } from '@intafaced/venue-practice/change';
import { practiceMarket, symbolOf } from '@intafaced/venue-practice/market';
import { coinName } from '@intafaced/contracts/coin-name';
import { encodeVenueWire } from '@intafaced/venue-contracts';

import { soFar } from '@APP@/apps/customer/src/next/live/orders/so-far.ts';
import { walked } from '@APP@/apps/customer/src/next/live/trades-of.ts';
import { freeIn } from '@APP@/apps/customer/src/next/base/free-in.ts';
import { didOf } from '@APP@/apps/customer/src/next/live/markets/did.ts';
import { haveOf } from '@APP@/apps/customer/src/next/live/money/have.ts';
import { movedOf } from '@APP@/apps/customer/src/next/live/money/moved.ts';
import { rowsOf, sumsOf } from '@APP@/apps/customer/src/next/live/money/activity.ts';
import { factsOf } from '@APP@/apps/customer/src/next/night/facts.ts';
import { positionOf } from '@APP@/apps/customer/src/next/live/account.ts';
import { percent, money as fmtMoney } from '@APP@/apps/customer/src/next/base/format.ts';
import { cash as fmtNightCash } from '@APP@/apps/customer/src/next/ui/night/say.ts';
import { dollars as fmtSheetDollars } from '@APP@/apps/customer/src/next/ui/sheet/figures.ts';
import { roundTrips as journalRoundTrips, journalTrade } from '@APP@/services/svc-trade/src/venue/trade-journal.ts';

const WORKTREE_ROOT = '@APP@';
const deskHistorySrc = fs.readFileSync(path.join(WORKTREE_ROOT, 'apps/customer/src/next/ui/desk/parts/History.tsx'), 'utf8');
const deskHistoryUsesNetEffect = /e\.effect\s*\?\?\s*e\.amount/.test(deskHistorySrc);
import { absB, buildMetaIndex, buildOracle, fmtDec, fmtUsdCents, parseDec, UNIT } from './independent-oracle.mjs';

// What the app reads: the service's own way of writing an answer out, then the check that takes in only the fields the app knows.
// Nothing here lists fields by hand, or a figure the app gets would be missing from the comparison.
const received = (schema, one) => {
  const sent = encodeVenueWire(one);
  const read = schema.safeParse(sent);
  return read.success ? read.data : sent; // a refusal is counted where the answers are checked
};
const toVenueFill = (f) => received(venueFillSchema, f);
const toVenueFunding = (f) => received(venueFundingPaymentSchema, f);
const toVenuePosition = (p) => received(venuePositionSchema, p);

/** Every kind of move the exchange listed for these accounts until 27 Dec 2026. What the app does with each was read and settled in #5647. */
const KNOWN_MOVES = new Set([
  'deposit',
  'withdraw',
  'internalTransfer',
  'spotTransfer',
  'send',
  'accountClassTransfer',
  'subAccountTransfer',
  'vaultCreate',
  'vaultDeposit',
  'vaultWithdraw',
  'vaultDistribution',
  'vaultLeaderCommission',
  'liquidation',
  'cStakingTransfer',
  'rewardsClaim',
  'spotGenesis',
  'borrowLend',
  'deployGasAuction',
  'gossipPriorityGasAuction',
  'accountActivationGas',
  'activateDexAbstraction',
  'reserveRequestWeight',
]);

/** What changes what lies in the account without a trade or a transfer. The other two of #19172 change nothing there: see `ownMoves` in `reads.ts`. */
const GIVEN_MOVES = new Set([
  'rewardsClaim',
  'spotGenesis',
  'accountActivationGas',
  'deployGasAuction',
  'gossipPriorityGasAuction',
  'borrowLend',
]);

/** Builds a pure offline mock fetch answering every Hyperliquid /info call from the captured snapshot + market meta. */
function makeMockFetch(record, metaRaw) {
  const dexStateMap = new Map();
  for (const [dex, st] of record.ws?.allDexsClearinghouseState?.clearinghouseStates || []) {
    dexStateMap.set(String(dex), st);
  }
  // Use WS allDexsClearinghouseState for ALL dexes so main & HIP-3 are from the exact same snapshot instant!
  const spotState =
    record.rest?.spotClearinghouseState && !record.rest.spotClearinghouseState.__error
      ? record.rest.spotClearinghouseState
      : (record.ws?.spotState?.spotState ?? { balances: [] });

  const wsOrders = record.ws?.openOrders?.orders || [];
  const ordersByDex = new Map();
  for (const o of wsOrders) {
    const coin = String(o.coin || '');
    const dex = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
    if (!ordersByDex.has(dex)) ordersByDex.set(dex, []);
    ordersByDex.get(dex).push(o);
  }

  const fillsArr = Array.isArray(record.rest?.userFillsByTime) ? record.rest.userFillsByTime : record.ws?.userFills?.fills || [];

  const fundingArr = Array.isArray(record.rest?.userFunding)
    ? record.rest.userFunding
    : (record.ws?.userFundings?.fundings || []).map((f) =>
        f.delta ? f : { time: f.time, hash: '0x' + '0'.repeat(64), delta: { type: 'funding', ...f } },
      );

  const movesArr = Array.isArray(record.rest?.userNonFundingLedgerUpdates)
    ? record.rest.userNonFundingLedgerUpdates
    : record.ws?.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates || [];

  const abstraction =
    (typeof record.rest?.userAbstraction === 'string' ? record.rest.userAbstraction : null) ||
    (typeof record.ws?.webData3?.userState?.abstraction === 'string' ? record.ws.webData3.userState.abstraction : null) ||
    'disabled';

  const ok = (data) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(data),
  });

  return async (_url, init) => {
    const req = JSON.parse(init.body);
    const type = String(req.type);
    const dex = typeof req.dex === 'string' ? req.dex : '';

    switch (type) {
      case 'userTwapSliceFillsByTime':
      case 'userTwapSliceFills': {
        const source = record.rest?.userTwapSliceFills ?? record.ws?.userTwapSliceFills?.twapSliceFills ?? [];
        return ok(
          source
            .filter((r) => r.fill.time >= (req.startTime ?? 0) && r.fill.time <= (req.endTime ?? Infinity))
            .sort((a, b) => a.fill.time - b.fill.time)
            .slice(0, 2000),
        );
      }
      case 'meta':
        return ok(dex === '' ? metaRaw.meta : metaRaw.metaAndAssetCtxs[dex][0]);
      case 'spotMeta':
        return ok(metaRaw.spotMeta);
      case 'spotMetaAndAssetCtxs':
        return ok(metaRaw.spotMetaAndAssetCtxs);
      case 'perpDexs':
        return ok(metaRaw.perpDexs);
      case 'allPerpMetas':
        return ok(metaRaw.allPerpMetas);
      case 'predictedFundings':
        return ok(metaRaw.predictedFundings);
      case 'allMids':
        return ok(metaRaw.allMids[dex] ?? {});
      case 'metaAndAssetCtxs':
        return ok(metaRaw.metaAndAssetCtxs[dex] ?? [{ universe: [], marginTables: [] }, []]);
      case 'clearinghouseState':
        return ok(
          dexStateMap.get(dex) ?? {
            marginSummary: { accountValue: '0', totalNtlPos: '0', totalRawUsd: '0', totalMarginUsed: '0' },
            crossMarginSummary: { accountValue: '0', totalNtlPos: '0', totalRawUsd: '0', totalMarginUsed: '0' },
            crossMaintenanceMarginUsed: '0',
            withdrawable: '0',
            assetPositions: [],
            time: record.wsFinishedAtMs,
          },
        );
      case 'spotClearinghouseState':
        return ok(spotState);
      case 'userAbstraction':
        return ok(abstraction);
      // The plain list names the same orders. The app asks for it where the detailed one may lack some.
      case 'openOrders':
      case 'frontendOpenOrders':
        return ok(ordersByDex.get(dex) ?? []);
      case 'historicalOrders':
        return ok(Array.isArray(record.rest?.historicalOrders) ? record.rest.historicalOrders : []);
      case 'userFillsByTime': {
        const startTime = Number(req.startTime || 0);
        const filtered = fillsArr.filter((f) => Number(f.time) >= startTime);
        return ok(filtered.sort((a, b) => a.time - b.time).slice(0, 2000));
      }
      case 'userFunding': {
        const startTime = Number(req.startTime || 0);
        const filtered = fundingArr.filter((f) => Number(f.time) >= startTime);
        return ok(filtered.sort((a, b) => a.time - b.time).slice(0, 500));
      }
      case 'userNonFundingLedgerUpdates': {
        const startTime = Number(req.startTime || 0);
        const filtered = [...(record.rest?.loanMoves ?? []), ...movesArr].filter((m) => Number(m.time) >= startTime);
        return ok(filtered.sort((a, b) => a.time - b.time).slice(0, 500));
      }
      case 'portfolio':
        return ok(Array.isArray(record.rest?.portfolio) ? record.rest.portfolio : []);
      case 'twapHistory':
        // Not saved is no empty list: the app then has no answer either.
        return Array.isArray(record.rest?.twap?.history) ? ok(record.rest.twap.history) : { ...ok(null), ok: false, status: 400 };
      case 'userFees':
        return ok(
          record.rest?.userFees && !record.rest.userFees.__error
            ? record.rest.userFees
            : {
                userCrossRate: '0.00045',
                userAddRate: '0.00015',
                userSpotCrossRate: '0.0007',
                userSpotAddRate: '0.0004',
                dailyUserVlm: [],
              },
        );
      case 'subAccounts':
        return ok(Array.isArray(record.rest?.subAccounts) ? record.rest.subAccounts : null);
      case 'borrowLendUserState':
        // Not saved is no zero: the app then has no answer either.
        return record.rest?.borrowLendUserState ? ok(record.rest.borrowLendUserState) : { ...ok(null), ok: false, status: 400 };
      case 'extraAgents':
        return ok(Array.isArray(record.rest?.extraAgents) ? record.rest.extraAgents : []);
      case 'activeAssetData': {
        const coin = String(req.coin);
        const aad = record.activeAssetData?.[coin];
        if (aad) return ok(aad);
        // What wasn't saved is known only where a trade is open: the exchange names its leverage there too. In any other market an order that waits
        // gets a made-up one, so that the rest of it can be compared. What it keeps is never held to anything then (`blind`).
        const list = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
        const state = record.ws?.allDexsClearinghouseState?.clearinghouseStates.find(([dex]) => dex === list)?.[1];
        const held = state?.assetPositions.find((x) => x.position.coin === coin)?.position;
        return ok({
          user: req.user,
          coin,
          leverage: held?.leverage ?? { type: 'cross', value: 10 },
          maxTradeSzs: ['0', '0'],
          availableToTrade: ['0', '0'],
          markPx: '1',
        });
      }
      default:
        return ok(null);
    }
  };
}

/** Shared helper: builds PracticeMarket map from real mainnet market meta once. */
export function buildPracticeMarkets(metaRaw) {
  const markets = new Map();
  const marks = new Map();
  // Every list, in the shape the app's exchange takes today. Nothing is swallowed: a market in an old shape once left all of them out, and no trade of
  // a public account was held to anything.
  for (const [list, both] of Object.entries(metaRaw.metaAndAssetCtxs)) {
    const tables = new Map((both?.[0]?.marginTables ?? []).map(([id, t]) => [Number(id), t.marginTiers]));
    (both?.[0]?.universe ?? []).forEach((u, i) => {
      if (u.isDelisted) return;
      const coin = String(u.name),
        maxLeverage = Number(u.maxLeverage);
      const marginTiers = (tables.get(Number(u.marginTableId)) ?? [{ lowerBound: '0', maxLeverage }]).map((one) => ({
        from: String(one.lowerBound),
        maxLeverage: Number(one.maxLeverage),
      }));
      markets.set(
        symbolOf(coin),
        practiceMarket({
          coin,
          dex: list || null,
          szDecimals: Number(u.szDecimals),
          maxLeverage,
          onlyIsolated: u.onlyIsolated === true,
          marginTiers,
        }),
      );
      const mark = both[1]?.[i]?.markPx;
      if (typeof mark === 'string') marks.set(symbolOf(coin), parseAmount(mark));
    });
  }
  return { markets, marks };
}

/** Shared helper: builds AccountReader MarketsAnswer maps for night/factsOf once. */
export function buildNightLook(metaRaw, atMs) {
  const marketRules = new Map();
  const livePrices = new Map();
  const dexNames = (metaRaw.perpDexs || []).map((d) => (d === null ? '' : d.name)).filter((x) => typeof x === 'string');
  for (const dex of dexNames) {
    const both = metaRaw.metaAndAssetCtxs[dex];
    if (!Array.isArray(both)) continue;
    try {
      const parsed = accountReaderAnswers.marketsOf(both, atMs);
      for (const m of parsed.markets) marketRules.set(m.coin, { ...m, money: parsed.money });
      for (const p of parsed.prices) livePrices.set(p.coin, p);
    } catch {}
  }
  return {
    now: atMs,
    market: (id) => marketRules.get(id) ?? null,
    mark: (id) => livePrices.get(id)?.mark ?? null,
    live: (id) => livePrices.get(id) ?? null,
    price: (id) => livePrices.get(id) ?? null,
  };
}

export async function auditAccount(record, metaRaw, metaIndex, practiceCtx, nightLookBase) {
  const diffs = [];
  const oracle = buildOracle(record, metaIndex);
  const addDiff = (d) => diffs.push(d);

  const hip3Dexs = (metaRaw.perpDexs || []).map((d) => (d ? d.name : null)).filter((x) => typeof x === 'string');
  const mockFetch = makeMockFetch(record, metaRaw);
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: mockFetch,
    clock: () => new Date(record.wsFinishedAtMs || Date.now()),
    perpDexs: hip3Dexs,
    warn: () => {},
  });
  const acct = { venueId: venue.venue.id, owner: record.address, subAccount: null };

  // =========================================================================
  // CHECK 0: ORACLE SELF-CHECK (Exchange portfolio & Oracle 2 raw-trades)
  // =========================================================================
  if (oracle.oracleVsPortfolioDiffUsd !== null && !oracle.hasUnpricedSpot && !oracle.isVault) {
    const d = absB(oracle.oracleVsPortfolioDiffUsd);
    // Tolerance: 1% + $2 (timestamps between portfolio & WS can differ by seconds while marks move, plus borrowLend interest)
    const tol = absB(oracle.portfolioDayWorthUsd ?? 0n) / 100n + 2n * UNIT;
    if (d > tol) {
      addDiff({
        code: 'ORACLE_PORTFOLIO_DISCREPANCY',
        layer: 'oracle-check',
        severity: 'high',
        detail: `Oracle (trading+vaults+staking) differs from HL portfolio.day.accountValueHistory (mode=${oracle.mode}, hasBorrows=${oracle.hasBorrows})`,
        expected: fmtDec(oracle.portfolioDayWorthUsd ?? 0n, 6),
        actual: fmtDec(
          oracle.exchangeTradingEquityUsd + (oracle.loansUsd ?? 0n) + (oracle.vaultEquityUsd ?? 0n) + (oracle.stakingEquityUsd ?? 0n),
          6,
        ),
      });
    }
  }
  // Each fill's result: only replay-independent.mjs is held to the exchange (`replayed` below). The older guess is out, see independent-oracle.mjs.
  // =========================================================================
  // LAYER 1: packages/venue-hyperliquid
  // =========================================================================
  let vhMode = null;
  let vhSummary = null;
  let vhBalances = [];
  let vhPositions = [];
  let vhOrders = [];
  let vhFills = [];
  let vhFunding = [];
  let vhArrivals = [];
  let vhDepartures = [];
  let vhOwnMoves = [];

  try {
    vhMode = (await venue.accountMode(acct)).value;
    const expectedVhMode =
      oracle.mode === 'unifiedAccount'
        ? 'unified'
        : oracle.mode === 'portfolioMargin'
          ? 'portfolio_margin'
          : oracle.mode === 'default' || oracle.mode === 'disabled'
            ? 'standard'
            : oracle.mode === 'dexAbstraction'
              ? 'dex_abstraction_or_standard'
              : null;
    if (vhMode.mode === null && oracle.mode !== 'unknown') {
      addDiff({
        code: 'VH_UNHANDLED_ABSTRACTION_MODE',
        layer: 'venue-hyperliquid',
        severity: 'high',
        detail: `venue-hyperliquid.reportedMode returned null for HL userAbstraction="${oracle.mode}"`,
        expected: expectedVhMode ?? oracle.mode,
        actual: 'null',
      });
    }
  } catch (err) {
    addDiff({ code: 'VH_ACCOUNT_MODE_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhBalances = (await venue.balances(acct)).value;
    // Compute USD value of vhBalances using metaIndex token prices
    let vhBalTotalUsd = 0n;
    const perpAssetNames = new Set(['USDC-PERP']);
    for (const b of vhBalances) {
      if (perpAssetNames.has(b.asset) || b.asset === 'USDC') {
        vhBalTotalUsd += b.total;
      } else {
        const tokIdx = metaIndex.tokenByName.get(b.asset);
        const px = tokIdx != null ? (metaIndex.tokens.get(tokIdx)?.priceUsd ?? null) : null;
        if (px !== null) vhBalTotalUsd += (b.total * px) / UNIT;
      }
    }
    // An account whose lists have money of their own: its balances name the main one, and the summary names the others (checked below).
    const balDiff = absB(vhBalTotalUsd + (oracle.isUnifiedLike ? 0n : oracle.hip3PerpAccountValueUsd) - oracle.exchangeTradingEquityUsd);
    if (balDiff > 10n ** 12n && !oracle.hasUnpricedSpot) {
      // > $0.000001
      const why =
        oracle.hip3PerpAccountValueUsd !== 0n && !oracle.isUnifiedLike
          ? 'missing HIP-3 perp DEX collateral in standard/dexAbstraction balances'
          : oracle.isDexAbstraction
            ? 'dexAbstraction mode balance mismatch'
            : 'balances USD total disagrees with HL ground truth';
      addDiff({
        code: oracle.hip3PerpAccountValueUsd !== 0n && !oracle.isUnifiedLike ? 'VH_BALANCES_MISS_HIP3_DEX' : 'VH_BALANCES_TOTAL_MISMATCH',
        layer: 'venue-hyperliquid',
        severity: 'critical',
        detail: `${why} (mode=${oracle.mode})`,
        expected: fmtDec(oracle.exchangeTradingEquityUsd, 6),
        actual: fmtDec(vhBalTotalUsd, 6),
      });
    }
  } catch (err) {
    addDiff({ code: 'VH_BALANCES_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhSummary = (await venue.accountSummary(acct)).value;
    // Check equity!
    if (oracle.mode === 'portfolioMargin') {
      // In portfolioMargin, venue-hyperliquid sets one=null and falls back to main perp clearinghouseState.accountValue instead of whole equity!
      // The app says that it doesn't know what such an account is worth; `exact` below checks that it says so everywhere.
      if (vhSummary.whole?.known !== false && absB(vhSummary.equity - oracle.exchangeTradingEquityUsd) > 10n ** 12n) {
        addDiff({
          code: 'VH_SUMMARY_PORTFOLIO_MARGIN_BROKEN',
          layer: 'venue-hyperliquid',
          severity: 'critical',
          detail: `accountSummary in portfolioMargin falls back to main perp slice & whole.known=false instead of true equity/withdrawable`,
          expected: fmtDec(oracle.exchangeTradingEquityUsd, 6),
          actual: `${fmtDec(vhSummary.equity, 6)} (whole.known=${String(vhSummary.whole?.known)})`,
        });
      }
    } else if (oracle.mode === 'unifiedAccount') {
      // In unifiedAccount, oneBalance only reads USDC spot total, omitting non-USDC spot collateral and main-only usedMargin/maintenanceMargin!
      const totalUsedAllDexes = oracle.dexes.reduce((s, d) => s + d.totalMarginUsed, 0n);
      if (absB(vhSummary.usedMargin - totalUsedAllDexes) > 10n ** 12n) {
        addDiff({
          code: 'VH_SUMMARY_USED_MARGIN_MISSES_HIP3',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `accountSummary.usedMargin only reads main dex clearinghouseState, missing HIP-3 margin used in unifiedAccount`,
          expected: fmtDec(totalUsedAllDexes, 6),
          actual: fmtDec(vhSummary.usedMargin, 6),
        });
      }
      const totalCrossMaintAllDexes = oracle.dexes.reduce((s, d) => s + d.crossMaintenanceMarginUsed, 0n);
      if (absB(vhSummary.maintenanceMargin - totalCrossMaintAllDexes) > 10n ** 12n) {
        addDiff({
          code: 'VH_SUMMARY_MAINT_MISSES_HIP3',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `accountSummary.maintenanceMargin misses HIP-3 maintenance margin`,
          expected: fmtDec(totalCrossMaintAllDexes, 6),
          actual: fmtDec(vhSummary.maintenanceMargin, 6),
        });
      }
    } else {
      // standard / dexAbstraction
      // `equity` is the main list; the others stand beside it in `dexEquity`, each held to the exchange's own figure.
      const beside = new Map((vhSummary.dexEquity?.known ? vhSummary.dexEquity.value : []).map((one) => [one.dex, one.equity]));
      if (oracle.dexes.some((d) => d.dex !== '' && d.accountValue !== 0n && beside.get(d.dex) !== d.accountValue)) {
        addDiff({
          code: 'VH_SUMMARY_EQUITY_MISSES_HIP3',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `the money of a separate list is missing or differs (${fmtDec(oracle.hip3PerpAccountValueUsd, 2)})`,
          expected: fmtDec(oracle.allPerpAccountValueUsd, 6),
          actual: fmtDec(vhSummary.equity, 6),
        });
      }
    }
    // Check freeToTrade vs Hyperliquid activeAssetData.availableToTrade (when available for a main cross market!)
    // What a new order may use: `exact` below holds it to this figure in every market, to one lot. This allowed $1 and 1% in one market.
    // Check marginRatio numerator vs denominator mismatch when account has isolated positions!
    // `marginRatio` divides by all margin where the exchange divides by the shared part. No screen and no message reads it (26 Dec, #5647).
  } catch (err) {
    addDiff({ code: 'VH_ACCOUNT_SUMMARY_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhPositions = (await venue.positions(acct)).value;
    if (vhPositions.length !== oracle.positions.length) {
      addDiff({
        code: 'VH_POSITIONS_COUNT_MISMATCH',
        layer: 'venue-hyperliquid',
        severity: 'critical',
        detail: `positions() returned ${vhPositions.length} positions, HL has ${oracle.positions.length}`,
        expected: String(oracle.positions.length),
        actual: String(vhPositions.length),
      });
    }
    for (const op of oracle.positions) {
      const vp = vhPositions.find((p) => p.symbol === `${op.coin}-PERP` || p.symbol === op.coin);
      if (!vp) {
        addDiff({
          code: 'VH_POSITION_MISSING',
          layer: 'venue-hyperliquid',
          severity: 'critical',
          detail: `Position ${op.coin} missing from venue-hyperliquid.positions()`,
          expected: `${op.side} ${fmtDec(op.size, 6)}`,
          actual: 'missing',
        });
        continue;
      }
      if (vp.size !== op.size || vp.side !== op.side) {
        addDiff({
          code: 'VH_POSITION_SIZE_MISMATCH',
          layer: 'venue-hyperliquid',
          severity: 'critical',
          detail: `Position ${op.coin} size/side mismatch`,
          expected: `${op.side} ${fmtDec(op.size, 8)}`,
          actual: `${vp.side} ${fmtDec(vp.size, 8)}`,
        });
      }
      if (vp.entryPrice !== op.entryPx) {
        addDiff({
          code: 'VH_POSITION_ENTRY_MISMATCH',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `Position ${op.coin} entryPrice mismatch`,
          expected: fmtDec(op.entryPx, 8),
          actual: fmtDec(vp.entryPrice, 8),
        });
      }
      if (vp.unrealisedPnl !== op.unrealizedPnl) {
        addDiff({
          code: 'VH_POSITION_UPNL_MISMATCH',
          layer: 'venue-hyperliquid',
          severity: 'critical',
          detail: `Position ${op.coin} unrealisedPnl mismatch`,
          expected: fmtDec(op.unrealizedPnl, 6),
          actual: fmtDec(vp.unrealisedPnl, 6),
        });
      }
      // Isolated margin check: venue-hyperliquid intentionally returns posted margin = marginUsed - unrealisedPnl
      // (matching venue-contracts & live/risk/walk.ts). It is below zero where somebody took out more than they put in: 16 real positions.
      if (op.isolated && vp.margin !== op.marginUsed - op.unrealizedPnl) {
        addDiff({
          code: 'VH_ISOLATED_MARGIN_NEGATIVE',
          layer: 'venue-hyperliquid',
          severity: 'critical',
          detail: `Isolated ${op.coin}: positions().margin is not marginUsed - uPnL (HL marginUsed=${fmtDec(op.marginUsed, 6)})`,
          expected: fmtDec(op.marginUsed - op.unrealizedPnl, 6),
          actual: fmtDec(vp.margin, 6),
        });
      }
      // maintenanceMargin missing check (breaks svc-trade risk-alerts!)
      if (vp.maintenanceMargin === undefined) {
        addDiff({
          code: 'VH_POSITION_MAINT_MARGIN_MISSING',
          layer: 'venue-hyperliquid',
          severity: 'medium',
          detail: `positions() omits maintenanceMargin on ${op.coin}, leaving svc-trade margin-call risk-alerts blind`,
          expected: op.calcMaintenanceMargin !== null ? fmtDec(op.calcMaintenanceMargin, 6) : 'known',
          actual: 'undefined',
        });
      }
      // Mark price reconstructed from positionValue / size vs HL meta markPx (when position is tiny, 6-dp positionValue rounding drifts!)
      if (op.metaMarkPx !== null && op.metaMarkPx > 0n) {
        const markDiff = absB(vp.markPrice - op.markFromValue);
        if (markDiff > 10n ** 12n) {
          addDiff({
            code: 'VH_POSITION_MARK_ROUNDING',
            layer: 'venue-hyperliquid',
            severity: 'low',
            detail: `Position ${op.coin} markOfPosition rounded away digits`,
            expected: fmtDec(op.markFromValue, 8),
            actual: fmtDec(vp.markPrice, 8),
          });
        }
      }
    }
  } catch (err) {
    addDiff({ code: 'VH_POSITIONS_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhOrders = (await venue.openOrders(acct)).value;
    await ordersInPieces(record, metaRaw, hip3Dexs);
    const nonChildOracleOrders = oracle.orders.filter((o) => !o.isWaitingChild);
    const waitingChildOrders = oracle.orders.filter((o) => o.isWaitingChild);
    if (waitingChildOrders.length > 0) {
      const vhWaitingCount = vhOrders.filter((o) => o.waitsForEntry === true).length;
      if (vhWaitingCount !== waitingChildOrders.length) {
        addDiff({
          code: 'VH_WAITING_CHILD_ORDERS_MISMATCH',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `openOrders() waitsForEntry count (${vhWaitingCount}) != HL children count (${waitingChildOrders.length})`,
          expected: String(waitingChildOrders.length),
          actual: String(vhWaitingCount),
        });
      }
    }
    if (vhOrders.length !== oracle.orders.length && nonChildOracleOrders.length !== vhOrders.length) {
      addDiff({
        code: 'VH_OPEN_ORDERS_COUNT_MISMATCH',
        layer: 'venue-hyperliquid',
        severity: 'medium',
        detail: `openOrders() returned ${vhOrders.length} vs HL ${oracle.orders.length} (${waitingChildOrders.length} children)`,
        expected: String(oracle.orders.length),
        actual: String(vhOrders.length),
      });
    }
  } catch (err) {
    addDiff({ code: 'VH_OPEN_ORDERS_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  if (Array.isArray(record.rest?.historicalOrders) && record.rest.historicalOrders.length > 0) {
    try {
      await venue.orderHistory(acct);
    } catch (err) {
      addDiff({
        code: 'VH_ORDER_HISTORY_CRASH',
        layer: 'venue-hyperliquid',
        severity: 'critical',
        detail: `orderHistory() crashed on real HL historicalOrders: ${String(err?.message ?? err)}`,
      });
    }
  }

  try {
    vhFills = (await venue.fills(acct, new Date(0))).value;
    if (oracle.twapSliceFillsCount > 0) {
      // Check if TWAP slice fills are missing from vhFills (userFillsByTime vs userTwapSliceFills)
      const vhIds = new Set(vhFills.map((f) => f.fillId));
      let missingTwap = 0;
      for (const f of oracle.allFills) {
        if (!f.__isTwapSlice) continue;
        const id = `${f.time}:${f.coin}:${f.tid}`;
        if (!vhIds.has(id)) missingTwap += 1;
      }
      if (missingTwap > 0) {
        addDiff({
          code: 'VH_TWAP_SLICE_FILLS_MISSING',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `${missingTwap}/${oracle.twapSliceFillsCount} TWAP slice fills are missing from venue-hyperliquid.fills()`,
          expected: String(oracle.allFills.length),
          actual: String(vhFills.length),
        });
      }
    }
    // Check if any perp fill lost its realisedPnl or positionBefore because market was delisted/0-OI HIP-3!
    const vhByKey = new Map(vhFills.map((f) => [f.fillId, f]));
    let lostPerpPnl = 0;
    let lostPosBefore = 0;
    for (const f of oracle.allFills) {
      if (f.__isTwapSlice) continue;
      const coin = String(f.coin || '');
      if (coin.startsWith('@') || coin.startsWith('#') || coin.includes('/')) continue;
      const id = `${f.time}:${coin}:${f.tid}`;
      const vf = vhByKey.get(id);
      if (!vf) continue;
      const dir = String(f.dir || '');
      const hlClosed = parseDec(f.closedPnl) ?? 0n;
      if (!dir.startsWith('Open') && hlClosed !== 0n && vf.realisedPnl === null) lostPerpPnl += 1;
      if (typeof f.startPosition === 'string' && vf.positionBefore === undefined) lostPosBefore += 1;
    }
    if (lostPerpPnl > 0 || lostPosBefore > 0) {
      addDiff({
        code: 'VH_FILL_UNLISTED_PERP_DROPS_PNL',
        layer: 'venue-hyperliquid',
        severity: 'high',
        detail: `fills() dropped realisedPnl on ${lostPerpPnl} and positionBefore on ${lostPosBefore} delisted/0-OI perp fills`,
        expected: '0 dropped',
        actual: `pnl=${lostPerpPnl}, posBefore=${lostPosBefore}`,
      });
    }
  } catch (err) {
    addDiff({ code: 'VH_FILLS_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhFunding = (await venue.fundingPayments(acct, new Date(0))).value;
    if (oracle.nonUsdcFundingCount > 0) {
      const mislabeled = vhFunding.filter((f) => {
        const coin = f.symbol.replace(/-PERP$/, '');
        const dex = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
        const col = metaIndex.dexCollateral.get(dex)?.tokenName ?? 'USDC';
        return col !== 'USDC' && f.asset === 'USDC-PERP';
      }).length;
      if (mislabeled > 0) {
        addDiff({
          code: 'VH_FUNDING_NON_USDC_MISLABELED',
          layer: 'venue-hyperliquid',
          severity: 'high',
          detail: `${mislabeled} HIP-3 funding payments in non-USDC collateral (USDH/USDE/USDT0) are mislabeled as USDC-PERP`,
          expected: 'actual DEX collateral token',
          actual: 'USDC-PERP',
        });
      }
    }
  } catch (err) {
    addDiff({ code: 'VH_FUNDING_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    vhArrivals = (await venue.arrivals(acct)).value;
    vhDepartures = (await venue.departures(acct)).value;
    vhOwnMoves = (await venue.ownMoves(acct)).value;
    // What went into staking and came back, in the coin itself.
    const stakes = oracle.allMoves.filter((one) => one?.delta?.type === 'cStakingTransfer');
    const told = vhOwnMoves.filter((one) => one.with === 'staking');
    inc(counts, 'comparisons', stakes.length);
    if (told.length !== stakes.filter((one) => parseDec(one.delta.amount) !== 0n).length) problem('stakeMissing');
    for (const one of stakes)
      if (
        parseDec(one.delta.amount) !== 0n &&
        !told.some(
          (m) =>
            m.movedAt.getTime() === one.time &&
            m.asset === one.delta.token &&
            m.amount === parseDec(one.delta.amount) &&
            (m.direction === 'out') === one.delta.isDeposit,
        )
      )
        problem('stakeDiffers');
    // What the exchange gives, lends or takes itself. A version of the app that lists none of it tells the days before too high (intafaced #19172):
    // `pastDays` finds each of those days, and this counts the accounts.
    const given = oracle.allMoves.filter((one) => GIVEN_MOVES.has(one?.delta?.type) && parseDec(one.delta.amount) !== 0n);
    if (given.length > 0) inc(counts, 'accountsWithGivenMoves');
    if (given.some((one) => !vhOwnMoves.some((m) => m.movedAt.getTime() === one.time && m.amount === absB(parseDec(one.delta.amount)))))
      inc(counts, 'gapMovesUnlisted');
    // A kind of move that the exchange began to list after this was written: the app would leave it out without a word.
    const strange = oracle.allMoves.map((one) => String(one?.delta?.type)).filter((type) => !KNOWN_MOVES.has(type));
    if (strange.length > 0) {
      addDiff({
        code: 'VH_UNKNOWN_LEDGER_UPDATE_TYPES',
        layer: 'venue-hyperliquid',
        severity: 'medium',
        detail: `Real HL account has unhandled userNonFundingLedgerUpdates delta.type: ${[...new Set(strange)].join(', ')}`,
      });
    }
  } catch (err) {
    addDiff({ code: 'VH_MOVES_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  try {
    await venue.accountHistory(acct, 'day');
    // On one balance this record holds only the futures' part, and the app doesn't draw it: `joined` in live/money/then.ts works the line out from the
    // account's own lists.
  } catch (err) {
    addDiff({ code: 'VH_HISTORY_CRASH', layer: 'venue-hyperliquid', severity: 'critical', detail: String(err?.message ?? err) });
  }

  // =========================================================================
  // LAYER 2: packages/account-reader + apps/customer/src/next/night/
  // =========================================================================
  try {
    const arPlaces = accountReaderAnswers.placesOf(record.ws.allDexsClearinghouseState);
    const arOrders = accountReaderAnswers.ordersOf(record.ws.openOrders ?? { orders: [] });
    const arSliced = accountReaderAnswers.slicedOrdersOf(record.ws.twapStates ?? { states: [] });
    const arMode = accountReaderAnswers.marginModeOf(oracle.mode);
    const arSpot =
      record.rest?.spotClearinghouseState && !record.rest.spotClearinghouseState.__error
        ? record.rest.spotClearinghouseState
        : (record.ws?.spotState?.spotState ?? { balances: [] });
    const arDollars = accountReaderAnswers.dollarsOf(arSpot, arPlaces);
    const arLoans =
      record.rest?.borrowLendUserState && !record.rest.borrowLendUserState.__error
        ? accountReaderAnswers.loansOf(record.rest.borrowLendUserState)
        : 0n;

    // Bug check: dexAbstraction mapped to 'unknown' by account-reader!
    if (oracle.mode === 'dexAbstraction' && arMode === 'unknown') {
      addDiff({
        code: 'AR_DEX_ABSTRACTION_UNKNOWN',
        layer: 'account-reader',
        severity: 'high',
        detail: `account-reader.marginModeOf("dexAbstraction") returns "unknown" (refuses risk check)`,
        expected: 'by list',
        actual: 'unknown',
      });
    }
    // Bug check: account-reader ignores order.children (treats unarmed waiting child stop as live!)
    const waitingChildren = oracle.orders.filter((o) => o.isWaitingChild && o.isTrigger);
    if (waitingChildren.length > 0) {
      const arIds = new Set(arOrders.map((o) => o.id));
      const leaked = waitingChildren.filter((c) => arIds.has(c.oid));
      if (leaked.length > 0) {
        addDiff({
          code: 'AR_CHILDREN_UNARMED_STOPS_TREATED_LIVE',
          layer: 'account-reader',
          severity: 'critical',
          detail: `account-reader.ordersOf does not inspect children: ${leaked.length} unarmed exit(s) waiting behind unfilled entries appear as live stops`,
          expected: 'marked waiting/excluded',
          actual: `${leaked.length} emitted as live`,
        });
      }
    }
    // Bug check: account-reader.dollarsOf subtracts non-USDC DEX position profits from USDC!
    const nonUsdcProfit = oracle.positions.filter((p) => p.collateralName !== 'USDC').reduce((s, p) => s + p.unrealizedPnl, 0n);
    if (oracle.mode === 'unifiedAccount' && nonUsdcProfit !== 0n) {
      addDiff({
        code: 'AR_DOLLARS_SUBTRACTS_NON_USDC_PROFIT',
        layer: 'account-reader',
        severity: 'high',
        detail: `account-reader.dollarsOf subtracts non-USDC DEX uPnL (${fmtDec(nonUsdcProfit, 2)}) from spot USDC`,
        expected: fmtDec(
          oracle.spotUsdcTotal - oracle.positions.filter((p) => p.collateralName === 'USDC').reduce((s, p) => s + p.unrealizedPnl, 0n),
          6,
        ),
        actual: fmtDec(arDollars, 6),
      });
    }
    // Run night/factsOf on real account to check odd() forced-close verification!
    if (oracle.positions.length > 0 && arMode !== 'unknown' && arMode !== 'portfolio') {
      const atMs = record.wsFinishedAtMs || Date.now();
      const pubAccount = {
        atMs,
        places: arPlaces,
        orders: arOrders,
        slicedOrders: arSliced,
        dollarsAtMs: atMs,
        terms: {
          role: 'person',
          marginMode: arMode,
          tradingKeys: [],
          dollars: arDollars,
          loans: arLoans,
          subAccountsInUse: 0,
          fullMarkets: [],
        },
      };
      const look = { ...nightLookBase, now: atMs };
      const facts = factsOf({
        until: atMs + 8 * 3600_000,
        account: pubAccount,
        look,
        pricedAt: (id) => (look.mark(id) !== null ? atMs : null),
        book: () => null,
        known: new Set(),
      });
      const oddDoubt = facts.doubts.find((d) => d.words.includes('forced close'));
      // The app itself says that it can't work out this forced close the way the exchange does, and names no price: not known, said so.
      if (oddDoubt) inc(counts, 'unknownForcedClose');
    }
  } catch (err) {
    addDiff({ code: 'AR_CRASH', layer: 'account-reader', severity: 'critical', detail: String(err?.message ?? err) });
  }

  // =========================================================================
  // LAYER 3: packages/address-reader + packages/venue-practice
  // =========================================================================
  try {
    const tokens = addressReaderAnswers.tokensOf(metaRaw.allPerpMetas);
    const coinsMeta = addressReaderAnswers.coinPricesOf(metaRaw.spotMetaAndAssetCtxs);
    const adrMoney = addressReaderAnswers.moneyOf(oracle.mode);
    const adrPlaces = addressReaderAnswers.placesOf(record.ws.allDexsClearinghouseState);
    const adrCoins = addressReaderAnswers.coinsOf(record.ws.spotState ?? { spotState: { balances: [] } });
    const adrOrders = addressReaderAnswers.ordersOf(record.ws.openOrders ?? { orders: [] });
    const adrSliced = addressReaderAnswers.slicedOf(record.ws.twapStates ?? { states: [] });

    const withoutLoans = {
      money: adrMoney,
      atMs: adrPlaces.atMs,
      lists: adrPlaces.lists.flatMap((l) => {
        const tok = tokens.get(l.list);
        return tok !== undefined ? [{ ...l, token: tok }] : [];
      }),
      coins: adrCoins,
      orders: adrOrders,
      sliced: adrSliced,
      leverage: new Map(),
      steady: true,
    };

    // What is lent and owed there, as the page of a public account counts it in. A version from before that page asked has neither.
    const lent = record.rest?.borrowLendUserState?.tokenToState ? record.rest.borrowLendUserState : null;
    const realAccount =
      lent && copies.withLoans ? copies.withLoans(withoutLoans, addressReaderAnswers.loansOf(lent), coinsMeta) : withoutLoans;
    if (Array.isArray(record.rest?.portfolio)) inc(counts, 'historySupplied');
    const realRecord =
      Array.isArray(record.rest?.portfolio) && record.rest.portfolio.length > 0
        ? addressReaderAnswers.recordOf(record.rest.portfolio)
        : null;

    // Run writeCopy on a fresh in-memory practice AccountState!
    const freshState = newAccount(1, record.address, new Date(record.wsFinishedAtMs || Date.now()));
    const tx = new AccountChange(freshState, new Date(record.wsFinishedAtMs || Date.now()));
    const found = writeCopy(
      tx,
      { address: record.address, shown: true, real: realAccount, coins: coinsMeta, volume: null, record: realRecord },
      {
        marketOf: (sym) => practiceCtx.markets.get(sym),
        markOf: (sym) => practiceCtx.marks.get(sym) ?? null,
        cloidOf: (id) => `0x${id.padStart(32, '0').slice(-32)}`,
        epoch: 'audit',
      },
    );

    if (found) {
      inc(counts, 'copyAvailable');
      if (found.dollars < 0n) inc(counts, 'copyNegative');
      // Check `there` vs Oracle WS trading equity (zero timestamp skew: both use WS spotState + allDexsClearinghouseState!)
      const worth = oracle.wsExchangeTradingEquityUsd + (oracle.loansUsd ?? 0n);
      const thereDiff = absB(found.there - worth);
      if (oracle.loansUsd) inc(counts, 'copiesWithLoans');
      if (!oracle.hasUnpricedSpot) inc(counts, 'comparisons');
      if (thereDiff > UNIT / 100n && !oracle.hasUnpricedSpot) {
        problem('copyWorth');
        addDiff({
          code: 'VP_COPY_THERE_MISMATCH',
          layer: 'venue-practice',
          severity: 'high',
          detail: `writeCopy().there differs from HL WS trading equity (mode=${oracle.mode})`,
          expected: fmtDec(worth, 6),
          actual: fmtDec(found.there, 6),
        });
      }
      // Each trade on the page of a public account, as the exchange prints it. Its dollars have six decimals.
      for (const [, state] of record.ws.allDexsClearinghouseState?.clearinghouseStates ?? [])
        for (const { position: p } of state.assetPositions) {
          const shown = found.positions.find((one) => one.symbol === symbolOf(p.coin));
          if (!shown) {
            inc(counts, 'copyTradeNotThere');
            continue;
          }
          const near = (name, app, said) => {
            inc(counts, 'comparisons');
            if (absB(app - said) > UNIT / 500000n) {
              problem(name);
              fs.appendFileSync(
                path.join(SCRATCH, 'today-copy.jsonl'),
                JSON.stringify({
                  file: record.__file,
                  k: name,
                  coin: p.coin,
                  mode: oracle.mode,
                  kind: p.leverage.type,
                  app: fmtDec(app),
                  said: fmtDec(said),
                  value: p.positionValue,
                  size: p.szi,
                }) + '\n',
              );
            }
          };
          inc(counts, 'copyTrades');
          near('copyEntry', shown.entry, parseAmount(String(p.entryPx)));
          near('copySize', shown.size, absB(parseAmount(p.szi)));
          near('copyValue', shown.value, parseAmount(p.positionValue));
          near('copyResult', shown.result, parseAmount(p.unrealizedPnl));
          near(
            'copyMargin',
            shown.margin,
            parseAmount(p.marginUsed) - (p.leverage.type === 'isolated' ? parseAmount(p.unrealizedPnl) : 0n),
          );
          near('copyEnd', shown.liquidation ?? 0n, parseAmount(String(p.liquidationPx ?? 0)));
        }
      // What is put behind a trade with its own margin (`copyMargin` above) and the cash beside it can both be below zero: the exchange names a margin
      // with its open profit in one figure. So neither's sign says anything, and the cash is held to what the exchange's figures come to: its dollars,
      // less the open results and what is put behind single trades. Other dollars and loans were turned into dollars, which the app names.
      if (oracle.mode !== 'portfolioMargin') {
        const spotRows = record.ws.spotState?.spotState?.balances ?? [];
        let cash = spotRows.filter((one) => one.token === 0).reduce((sum, one) => sum + parseAmount(String(one.total)), 0n);
        for (const [list, state] of record.ws.allDexsClearinghouseState?.clearinghouseStates ?? []) {
          if (tokens.get(list) !== DOLLAR) continue;
          if (adrMoney === 'by list') cash += parseAmount(String(state.marginSummary.accountValue));
          for (const { position: p } of state.assetPositions)
            cash -= p.leverage.type === 'isolated' ? parseAmount(p.marginUsed) : parseAmount(p.unrealizedPnl);
        }
        for (const [token, one] of lent?.tokenToState ?? [])
          if (token === 0) cash += parseAmount(String(one.supply.value)) - parseAmount(String(one.borrow.value));
        for (const one of found.turned) cash += one.dollars;
        inc(counts, 'comparisons');
        inc(counts, 'copyCashes');
        if (absB(tx.state.cash - cash) > UNIT / 10000n) {
          problem('copyCash');
          fs.appendFileSync(
            path.join(SCRATCH, 'today-copy.jsonl'),
            JSON.stringify({
              file: record.__file,
              k: 'copyCash',
              mode: oracle.mode,
              app: fmtDec(tx.state.cash),
              said: fmtDec(cash),
              turned: found.turned.length,
              left: found.left.map((one) => one.what + ' ' + one.why),
            }) + '\n',
          );
        }
      }
      // The exchange writes an exit for the whole position with size 0. On a page that would read as an exit for nothing, so it has to have a size there.
      const zeroSizeOrders = found.orders.filter((o) => o.size === 0n);
      if (zeroSizeOrders.length > 0) {
        addDiff({
          code: 'VP_COPY_ZERO_SIZE_ORDER',
          layer: 'venue-practice',
          severity: 'medium',
          detail: `writeCopy() wrote ${zeroSizeOrders.length} order(s) with size=0`,
          expected: '0 zero-size orders',
          actual: String(zeroSizeOrders.length),
        });
      }
    }

    // Check address-reader.movesOf unknown types & venue-practice.pastOf!
    const rawMoves = Array.isArray(record.rest?.userNonFundingLedgerUpdates)
      ? record.rest.userNonFundingLedgerUpdates
      : record.ws?.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates || [];
    const adrMoves = rawMoves.length > 0 ? addressReaderAnswers.movesOf(rawMoves, record.address.toLowerCase()) : [];
    if (rawMoves.length > 0) {
      const nulls = adrMoves.filter((m) => m.move === null);
      if (nulls.length > 0 && !oracle.isVault) {
        const types = [
          ...new Set(
            rawMoves
              .filter((_, i) => adrMoves[i]?.move === null)
              .map((r) => r?.delta?.type)
              .filter(Boolean),
          ),
        ];
        // The copy of an account goes back as far as the newest move whose worth nobody can tell, and says so (`past.told`).
        if (types.some((type) => KNOWN_MOVES.has(type))) inc(counts, 'unknownCopiedPastBefore');
        if (types.some((type) => !KNOWN_MOVES.has(type))) {
          addDiff({
            code: 'ADR_MOVES_UNKNOWN_DELTA_TYPE',
            layer: 'address-reader',
            severity: 'medium',
            detail: `address-reader.movesOf returned null (truncating history) for delta.type: ${types.join(', ')}`,
          });
        }
      }
    }
    // Layer 3B: venue-practice.pastOf() on real fills, funding, moves & record!
    if (realRecord && (oracle.allFills.length > 0 || oracle.allFundings.length > 0)) {
      try {
        const rawFillsForAdr = Array.isArray(record.rest?.userFillsByTime)
          ? record.rest.userFillsByTime
          : record.ws?.userFills?.fills || [];
        const adrFills = addressReaderAnswers.fillsOf(rawFillsForAdr, record.address.toLowerCase());
        const rawFundForAdr = Array.isArray(record.rest?.userFunding)
          ? record.rest.userFunding
          : (record.ws?.userFundings?.fundings || []).map((f) =>
              f.delta ? f : { time: f.time, hash: '0x' + '0'.repeat(64), delta: { type: 'funding', ...f } },
            );
        const adrFund = addressReaderAnswers.fundingOf(rawFundForAdr);
        const cleanMoves = adrMoves.flatMap((m) => (m.move && m.move !== 'nothing' ? [m.move] : []));
        const past = pastOf(
          {
            record: realRecord,
            fills: { fromMs: adrFills[0]?.atMs ?? null, lines: adrFills },
            coins: coinsMeta,
            funding: { fromMs: adrFund[0]?.atMs ?? null, lines: adrFund },
            moves: { fromMs: cleanMoves[0]?.atMs ?? null, lines: cleanMoves },
          },
          {
            at: new Date(record.wsFinishedAtMs || Date.now()),
            begins: found ? { value: found.there, pnl: 0n } : null,
            madeThen: realRecord.now.futures,
            cloidOf: (id) => `0x${id.padStart(32, '0').slice(-32)}`,
          },
        );
        const nonUsdcPerpFills = adrFills.filter(
          (f) => !coinsMeta.pairs.has(f.coin) && !f.coin.startsWith('#') && !f.coin.startsWith('+') && f.feeCoin !== 'USDC',
        );
        // Nothing wrong is shown where the copy says how many trades it left out.
        if (nonUsdcPerpFills.length > 0 && past.told.left >= nonUsdcPerpFills.length) inc(counts, 'gapCopiedPastLeavesOut');
        else if (nonUsdcPerpFills.length > 0) {
          addDiff({
            code: 'VP_PAST_DROPS_NON_USDC_FEE_PERP_FILLS',
            layer: 'venue-practice',
            severity: 'high',
            detail: `pastOf() silently dropped ${nonUsdcPerpFills.length} perp fill(s) whose feeCoin != USDC (${[...new Set(nonUsdcPerpFills.map((f) => f.feeCoin))].join(',')})`,
            expected: 'preserved with actual feeAsset',
            actual: `${nonUsdcPerpFills.length} dropped (told.left=${past.told.left})`,
          });
        }
      } catch (err) {
        addDiff({ code: 'VP_PAST_CRASH', layer: 'venue-practice', severity: 'critical', detail: String(err?.message ?? err) });
      }
    }
  } catch (err) {
    addDiff({ code: 'ADR_VP_CRASH', layer: 'venue-practice', severity: 'critical', detail: String(err?.message ?? err) });
  }

  // =========================================================================
  // LAYER 4: services/svc-trade (trade-journal roundTrips + journalTrade)
  // =========================================================================
  if (vhFills.length > 0) {
    try {
      // The journal keeps futures only (`trade-journal.ts`), so it gets no coins here either: 184 rows failed on fees in two coins, none of them shown.
      const trips = journalRoundTrips(
        vhFills.filter((one) => one.symbol.endsWith('-PERP')),
        new Map(),
      );
      for (const trip of trips) {
        try {
          const j = journalTrade(trip, { stop: null, target: null }, { candles: [], funding: vhFunding });
          const coin = trip.symbol.replace(/-PERP$/, '');
          const o2 = oracle.oracle2.roundTrips.find((rt) => rt.coin === coin && rt.closedAt === trip.closedAt.getTime());
          if (!o2) continue;
          if ([...o2.feesByToken.keys()].some((k) => k !== 'USDC') && j.netPnl !== null) {
            addDiff({
              code: 'SVCTRADE_JOURNAL_SUBTRACTS_NON_USD_FEE',
              layer: 'next-app',
              severity: 'high',
              detail: `svc-trade journalTrade(${trip.symbol}) subtracted non-USD fee (${trip.feeAsset}) directly from USD realisedPnl`,
              expected: 'null',
              actual: j.netPnl,
            });
          } else if (o2.netPnlUsdc !== null && j.netPnl !== null) {
            const jNet = parseDec(j.netPnl) ?? 0n;
            if (absB(jNet - o2.netPnlUsdc) > 10n ** 13n) {
              addDiff({
                code: 'SVCTRADE_JOURNAL_NET_MISMATCH',
                layer: 'next-app',
                severity: 'high',
                detail: `svc-trade journalTrade(${trip.symbol}) netPnl disagrees with Oracle 2 raw-trades net PnL`,
                expected: fmtDec(o2.netPnlUsdc, 6),
                actual: j.netPnl,
              });
            }
          }
        } catch (e) {
          addDiff({
            code: 'JOURNAL_ROW_FAILURE',
            detail:
              String(e?.message) +
              ' | ' +
              (e?.stack ?? '')
                .split('\n')
                .slice(1, 4)
                .map((x) => x.replace(/.*\//, ''))
                .join(' < '),
          });
        }
      }
    } catch (err) {
      addDiff({ code: 'SVCTRADE_JOURNAL_CRASH', layer: 'next-app', severity: 'critical', detail: String(err?.message ?? err) });
    }
  }

  // =========================================================================
  // LAYER 5: apps/customer/src/next/ (live math -> words & digits on screen!)
  // =========================================================================
  const strFills = vhFills.map(toVenueFill);
  const strFunding = vhFunding.map(toVenueFunding);
  const strPositions = vhPositions.map(toVenuePosition);
  exact({
    record,
    metaIndex,
    oracle,
    vhSummary,
    vhBalances,
    vhPositions,
    vhOrders,
    vhFills,
    vhFunding,
    strFills,
    strPositions,
    strFunding,
    walked,
    soFar,
    positionOf,
    percent,
    fmtMoney,
    accountReaderAnswers,
    addressReaderAnswers,
  });

  // 5A. soFar() vs Oracle 2 openPositionSinceOpen
  for (const vp of strPositions) {
    const coin = vp.symbol.replace(/-PERP$/, '');
    const sf = soFar(vp, strFills, strFunding);
    const o2 = oracle.oracle2.openPositionSinceOpen.get(coin);
    if (sf && o2) {
      // Check non-USDC fee mixing in soFar!
      const hasNonUsdcFee = [...o2.feesByToken.keys()].some((k) => k !== 'USDC');
      if (hasNonUsdcFee) {
        const usdcOnlyFee = o2.feesByToken.get('USDC') ?? 0n;
        const sfFee = parseDec(sf.fees) ?? 0n;
        if (absB(sfFee - usdcOnlyFee) > 10n ** 12n) {
          addDiff({
            code: 'NEXT_SOFAR_MIXES_FEE_TOKENS',
            layer: 'next-app',
            severity: 'high',
            detail: `soFar(${vp.symbol}) mixes non-USDC fee tokens into USDC fees`,
            expected: fmtDec(usdcOnlyFee, 6),
            actual: sf.fees,
          });
        }
      }
      // Check funding sign & amount vs Oracle 2! (soFar.funding is positive=paid, Oracle 2 fundingSinceOpen is negative=paid -> sf.funding === -o2.fundingSinceOpen!)
      const sfFund = parseDec(sf.funding) ?? 0n;
      const expectedSfFund = o2.fundingSinceOpen === null ? null : -o2.fundingSinceOpen;
      if (expectedSfFund === null) inc(counts, 'olderFundingUnknown');
      else if (absB(sfFund - expectedSfFund) > 10n ** 12n) {
        addDiff({
          code: 'NEXT_SOFAR_FUNDING_MISMATCH',
          layer: 'next-app',
          severity: 'high',
          detail: `soFar(${vp.symbol}).funding disagrees with independent raw-trades funding`,
          expected: fmtDec(expectedSfFund, 6),
          actual: sf.funding,
        });
      }
    }
  }

  // 5B. walked() / tradesOf() vs Oracle 2 roundTrips!
  const walkedRes = walked(strFills, strFunding);
  for (const ended of walkedRes.ended) {
    const coin = ended.trade.market.replace(/-PERP$/, '');
    const o2 = oracle.oracle2.roundTrips.find((rt) => rt.coin === coin && rt.closedAt === ended.trade.closedAt);
    if (!o2) continue;
    // Check Trade.size (documented "the largest it was" = peakSize vs trades-of.ts cumulative totalAdded!)
    const appSize = parseDec(ended.trade.size) ?? 0n;
    if (appSize !== o2.peakSize && o2.totalAdded !== o2.peakSize) {
      addDiff({
        code: 'NEXT_TRADE_SIZE_SUMS_ADDS_NOT_PEAK',
        layer: 'next-app',
        severity: 'high',
        detail: `trades-of.ts reports Trade.size=${ended.trade.size} (sum of adds) instead of peak position size ${fmtDec(o2.peakSize, 8)} on ${ended.trade.market}`,
        expected: fmtDec(o2.peakSize, 8),
        actual: ended.trade.size,
      });
    }
    // Check Trade.result vs Oracle 2 netPnlUsdc (catches non-USDC fee mixing & sign errors!)
    if (o2.netPnlUsdc !== null) {
      const appRes = parseDec(ended.trade.result) ?? 0n;
      if (absB(appRes - o2.netPnlUsdc) > 10n ** 13n) {
        addDiff({
          code: 'NEXT_TRADE_RESULT_MISMATCH',
          layer: 'next-app',
          severity: 'high',
          detail: `trades-of.ts Trade.result disagrees with Oracle 2 raw-trades net PnL on ${ended.trade.market}`,
          expected: fmtDec(o2.netPnlUsdc, 6),
          actual: ended.trade.result,
        });
      }
    } else if (![...o2.feesByToken.keys()].some((k) => k !== 'USDC')) inc(counts, 'olderFundingUnknown');
    else {
      addDiff({
        code: 'NEXT_TRADE_MIXES_NON_USDC_FEES',
        layer: 'next-app',
        severity: 'high',
        detail: `trades-of.ts sums non-USDC fee tokens directly into USDC Trade.result on ${ended.trade.market}`,
      });
    }
  }

  // 5C. What one market brought: the trades that are over, as the coin page adds them up. `total`, `open` and `funding` were wrong and on no screen,
  // and left the app with #5647.
  for (const market of new Set(walkedRes.ended.map((one) => one.trade.market))) {
    const results = walkedRes.ended.filter((one) => one.trade.market === market).map((one) => parseDec(one.trade.result));
    const did = didOf([market], { positions: [], trades: walkedRes.ended.map((one) => one.trade), untold: walkedRes.untold, sold: {} });
    const [closed, best, worst] = [did.closed, did.best, did.worst].map((one) => parseDec(one));
    inc(counts, 'comparisons', 3);
    if (closed !== results.reduce((sum, one) => sum + one, 0n) || results.some((one) => one > best || one < worst)) problem('marketResult');
  }

  // What lies there now as the app counts it, with what is lent and without what is owed: a past is counted back from that.
  let lying = null;
  // Without a balance only lists with money of their own can hold any. One that was refused is no such account.
  if (vhBalances.length === 0 && vhMode?.mode !== 'portfolioMargin')
    lying = {
      holdings: (vhSummary?.dexEquity?.known ? vhSummary.dexEquity.value : []).map((one) => ({
        where: 'trading',
        asset: coinName(one.asset),
        amount: formatAmount(one.equity),
      })),
      interest: 0n,
    };
  // 5D. haveOf() (Money Home everything / places / non-USDC stablecoins!)
  if (vhBalances.length > 0) {
    // Who lends or owes: every coin of one reading, as `liesIn` in live/money/index.ts takes it. `undefined`: that reading failed, and then the app
    // has no total. A version from before it asks for `loans` instead.
    const newer = venue.lentAndOwed;
    const lends = newer
      ? await newer.call(venue, acct).then(
          ({ value }) =>
            (value ?? []).map((one) =>
              Object.fromEntries(Object.entries(one).map(([k, v]) => [k, typeof v === 'bigint' ? formatAmount(v) : v])),
            ),
          () => undefined,
        )
      : [];
    const isOneSided = vhSummary?.asset !== 'USDC-PERP';
    const inTrading = vhBalances.map((b) => ({ asset: b.asset, total: formatAmount(b.total) }));
    const lies = !lends?.length ? inTrading : [...(isOneSided ? [] : inTrading.filter((b) => b.asset === 'USDC-PERP')), ...lends];
    const coinsInput = lies.map((b) => ({ asset: coinName(b.asset), amount: b.total, sure: true }));
    const besideOf = (of) =>
      (lends ?? []).flatMap((one) => ((parseDec(one[of]) ?? 0n) > 0n ? [{ asset: coinName(one.asset), amount: one[of], sure: true }] : []));
    const owedThere = besideOf('owed'),
      lentThere = besideOf('lentOut');
    const owesThere = owedThere.filter((one) => one.asset !== 'USDC'),
      owedDollars = owedThere.find((one) => one.asset === 'USDC')?.amount;
    const interest = (lends ?? [])
      .filter((one) => coinName(one.asset) === 'USDC')
      .reduce((sum, one) => sum + (parseDec(one.interest) ?? 0n), 0n);
    const priceFn = (asset) => {
      if (asset === 'USDC') return '1';
      // Realistic app priceFn: app does NOT price Hyperliquid prediction outcome tokens (+N), so haveOf() MUST emit a gap for each!
      if (asset.startsWith('+')) return null;
      const idx = metaIndex.tokenByName.get(asset);
      const px = idx != null ? (metaIndex.tokens.get(idx)?.priceUsd ?? null) : null;
      // The app knows a coin's price only by its pair for dollars. Without one it says so.
      const own = metaRaw.spotMeta.universe.some((one) => one.tokens[0] === idx && one.tokens[1] === 0);
      return px === null || !own ? null : fmtDec(px, 18);
    };
    // What is lent out and owed, from a version of the app that asks for it. One from before takes the balances for all of it.
    const asks = venue.loans;
    const loans = newer
      ? lends === undefined
        ? null
        : undefined
      : !asks
        ? undefined
        : await asks.call(venue, acct).then(
            ({ value }) => value.map((one) => ({ asset: one.asset, lent: formatAmount(one.lent), owed: formatAmount(one.owed) })),
            () => null,
          );
    const have = haveOf(
      {
        address: record.address,
        exchange: 'Hyperliquid',
        trading: {
          value: {
            coins: coinsInput,
            // Money in futures lists of their own, as live/money/index.ts passes it in.
            ...(vhSummary?.asset === 'USDC-PERP' && vhSummary.whole === undefined && vhSummary.dexEquity?.known
              ? {
                  separate: vhSummary.dexEquity.value
                    .filter((one) => one.equity !== 0n)
                    .map((one) => ({ asset: one.asset, amount: formatAmount(one.equity), sure: true })),
                }
              : {}),
            leaves: vhSummary?.withdrawable === undefined ? null : formatAmount(vhSummary.withdrawable),
            stays: false,
            apart: [],
            positions: [],
            orders: [],
            ...(loans === undefined ? {} : { loans }),
            ...(owedDollars ? { owed: owedDollars } : {}),
            ...(owesThere.length > 0 ? { owes: owesThere } : {}),
            ...(lentThere.length > 0 ? { lent: lentThere } : {}),
            ...(interest === 0n ? {} : { interest: fmtDec(interest) }),
          },
          at: record.wsFinishedAtMs || Date.now(),
          late: false,
        },
        wallet: [],
        spending: null,
        between: { value: [], at: record.wsFinishedAtMs || Date.now(), late: false },
        price: priceFn,
        change: () => null,
        name: (a) => a,
      },
      record.wsFinishedAtMs || Date.now(),
    );
    if (loans !== null) lying = { holdings: have.holdings, interest };
    // Without the saved answer nobody can hold the total to anything.
    if (oracle.loansUsd === null || (loans === null && (newer || have.everything === null))) inc(counts, 'unknownLoans');
    else if (have.everything !== null && !oracle.hasUnpricedSpot) {
      // Account for unpriced coins ONLY if haveOf() honestly listed each one in have.gaps!
      let explainedGapValueUsd = 0n;
      for (const h of have.holdings) {
        if (h.value !== null) continue;
        const hasGap = have.gaps.some((g) => g.asset === h.asset);
        if (!hasGap) {
          addDiff({
            code: 'NEXT_HAVE_SILENT_UNPRICED_COIN',
            layer: 'next-app',
            severity: 'critical',
            detail: `haveOf() omitted unpriced coin ${h.asset} without emitting a gap`,
          });
          continue;
        }
        const idx = metaIndex.tokenByName.get(h.asset);
        const px = idx != null ? (metaIndex.tokens.get(idx)?.priceUsd ?? null) : null;
        const amtB = parseDec(h.amount) ?? 0n;
        if (px !== null) explainedGapValueUsd += (amtB * px) / UNIT;
      }
      const appEverything = (parseDec(have.everything) ?? 0n) + explainedGapValueUsd;
      const said = oracle.exchangeTradingEquityUsd + oracle.loansUsd;
      const diff = absB(appEverything - said);
      inc(counts, 'comparisons');
      inc(counts, 'everything');
      if (oracle.loansUsd !== 0n && diff <= 10n ** 13n) inc(counts, 'withLoansAsExchange');
      if (diff > 10n ** 13n) {
        // Shown and wrong: borrowed money taken for their own, and lent money left out.
        problem(absB(appEverything - oracle.exchangeTradingEquityUsd) <= 10n ** 13n ? 'totalWithoutLoans' : 'everything');
        addDiff({
          code: 'NEXT_HAVE_EVERYTHING_MISMATCH',
          layer: 'next-app',
          severity: 'critical',
          detail: `haveOf().everything (+ explained gaps) disagrees with HL trading equity (mode=${oracle.mode})`,
          expected: fmtDec(said, 6),
          actual: fmtDec(appEverything, 6),
        });
      }
    }
  }

  // 5E. movedOf() + rowsOf() + sumsOf() (Activity page)
  if (strFills.length > 0 || strFunding.length > 0 || oracle.allMoves.length > 0) {
    const moved = movedOf({
      address: record.address,
      fills: strFills,
      funding: strFunding,
      arrivals: vhArrivals.map((a) => ({
        arrivalId: a.arrivalId,
        kind: a.kind,
        asset: a.asset,
        amount: formatAmount(a.amount),
        arrivedAt: a.arrivedAt.toISOString(),
      })),
      landings: [],
      left: [],
      departed: vhDepartures.map((d) => ({
        departureId: d.departureId,
        kind: d.kind,
        asset: d.asset,
        amount: formatAmount(d.amount),
        destination: d.destination,
        leftAt: d.leftAt.toISOString(),
        accountFee: d.accountFee === undefined ? undefined : formatAmount(d.accountFee),
        accountFeeAsset: d.accountFeeAsset,
      })),
      apart: vhOwnMoves.map((m) => ({
        moveId: m.moveId,
        with: m.with,
        direction: m.direction,
        asset: m.asset,
        amount: formatAmount(m.amount),
        place: m.place,
        movedAt: m.movedAt.toISOString(),
        accountFee: m.accountFee === undefined ? undefined : formatAmount(m.accountFee),
        ...(m.interest === undefined ? {} : { interest: formatAmount(m.interest) }),
        ...(m.debt === undefined ? {} : { debt: formatAmount(m.debt) }),
      })),
      passed: [],
      own: [],
      door: null,
    });
    await pastDays({ record, metaRaw, oracle, venue, acct, moved, lying, vhPositions });
    const rows = rowsOf(moved, (asset) => {
      if (asset === 'USDC') return UNIT;
      const idx = metaIndex.tokenByName.get(asset);
      return idx != null ? (metaIndex.tokens.get(idx)?.priceUsd ?? null) : null;
    });
    // Check cross-screen Gross (Desk History e.amount) vs Net (Glass/Phone/Columns e.effect) on closing perp fills with fees!
    const perpRowWithFee = rows.find(
      (r) => r.group === 'trades' && r.amount !== null && r.effect !== null && r.fee !== null && r.amount !== r.effect,
    );
    if (perpRowWithFee && !deskHistoryUsesNetEffect) {
      addDiff({
        code: 'SCREEN_DESK_VS_GLASS_ACTIVITY_GROSS_NET',
        layer: 'screen-format',
        severity: 'high',
        detail: `Desk History shows gross e.amount (${perpRowWithFee.amount}) with no fee column while Glass/Phone/Columns show net e.effect (${perpRowWithFee.effect})`,
        expected: perpRowWithFee.effect ?? '',
        actual: perpRowWithFee.amount ?? '',
      });
    }
    // Check sumsOf(rows) vs Oracle raw perp realized + funding - fees!
    const actSums = sumsOf(rows);
    const oracleFundingUsdc = oracle.allFundings.filter((f) => f.collateral === 'USDC').reduce((s, f) => s + f.usdc, 0n);
    const appFundingSum = parseDec(actSums.funding) ?? 0n;
    if (oracle.nonUsdcFundingCount === 0 && absB(appFundingSum - oracleFundingUsdc) > 10n ** 12n) {
      addDiff({
        code: 'NEXT_ACTIVITY_FUNDING_SUM_MISMATCH',
        layer: 'next-app',
        severity: 'high',
        detail: `Activity sumsOf().funding differs from HL funding sum`,
        expected: fmtDec(oracleFundingUsdc, 6),
        actual: actSums.funding,
      });
    }
  }

  // 5F. Screen formatters exact digit check on real account equity & PnL values!
  const testAmounts = [oracle.exchangeTradingEquityUsd, oracle.totalOpenProfitUsd, ...oracle.positions.map((p) => p.unrealizedPnl)];
  for (const val of testAmounts) {
    const rawStr = fmtDec(val, 18);
    const expectedHalfUp = fmtUsdCents(val, 'half-up').replace('-', '−');
    // base/format.ts:money()
    const gotMoney = `$${fmtMoney(rawStr)}`.replace('$−', '−$');
    if (gotMoney !== expectedHalfUp) {
      addDiff({
        code: 'FORMAT_BASE_MONEY_MISMATCH',
        layer: 'screen-format',
        severity: 'critical',
        detail: `base/format.ts:money(${rawStr}) disagreed with exact BigInt half-up cents`,
        expected: expectedHalfUp,
        actual: gotMoney,
      });
    }
    // ui/sheet/figures.ts:dollars(Number(rawStr)) — catches IEEE-754 float rounding/precision bugs on huge sums or half-cents!
    const gotSheet = fmtSheetDollars(Number(rawStr), 2, false);
    if (gotSheet !== expectedHalfUp) {
      addDiff({
        code: 'FORMAT_SHEET_FLOAT_DRIFT',
        layer: 'screen-format',
        severity: 'medium',
        detail: `ui/sheet/figures.ts:dollars(Number("${rawStr}")) drifted via float .toFixed(2)`,
        expected: expectedHalfUp,
        actual: gotSheet,
      });
    }
    // Check ui/night/say.ts:cash on exact BigInt
    if (absB(val) >= 10n ** 16n && absB(val) < 100n * UNIT) {
      const gotNight = fmtNightCash(rawStr, false, 'cents');
      if (gotNight !== expectedHalfUp) {
        addDiff({
          code: 'FORMAT_NIGHT_CASH_MISMATCH',
          layer: 'screen-format',
          severity: 'medium',
          detail: `ui/night/say.ts:cash("${rawStr}", false, "cents") disagreed with half-up cents`,
          expected: expectedHalfUp,
          actual: gotNight,
        });
      }
    }
  }

  return {
    id: oracle.id,
    mode: oracle.mode,
    posCount: oracle.positions.length,
    ordersCount: oracle.orders.length,
    spotCount: oracle.spotBalances.length,
    fillsCount: oracle.allFills.length,
    fundingsCount: oracle.allFundings.length,
    movesCount: oracle.allMoves.length,
    tags: record.tags || [],
    diffs,
  };
}

// CLI entrypoint when run directly

import { roundToDp, divB, mulB } from './independent-oracle.mjs';
import { replayCapture } from './replay-independent.mjs';
import { asideBeside, opensIn, pastBeside } from './aside-and-past.mjs';
import { venueBalanceSchema, venuePositionSchema, venueFillSchema, venueFundingPaymentSchema } from '@intafaced/contracts/trade-venue-door';
/**
 * What the app says a new order in this market may use, beside the exchange's own figure for it. Null: the exchange named none.
 * The figure may be read a moment after the account, so what prices moved between is allowed for, measured on the account's own markets.
 */
function freeOf(summary, coin, mode, only) {
  // The app asks this with its amounts as text.
  const text = (v) =>
    typeof v === 'bigint'
      ? fmtDec(v)
      : Array.isArray(v)
        ? v.map(text)
        : v && typeof v === 'object' && !(v instanceof Date)
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, text(x)]))
          : v;
  const now = text({ free: summary.free, freeIsolated: summary.freeIsolated, freeOn: summary.freeOn, heldAt: summary.heldAt });
  // The exchange names a figure for each side, and the smaller of the two is compared: from the version on that knows a side, so is the app's.
  const each = (only ? [only] : ['long', 'short']).map((side) => freeIn(now, coin + '-PERP', mode, side));
  return each.includes(null) ? null : each.map((one) => parseDec(one)).reduce((x, y) => (x < y ? x : y));
}
function freeBeside(raw, live, coin, summary, orders) {
  const dec = (v) => parseDec(v),
    a = live[coin],
    list = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
  const universe = metaRaw.metaAndAssetCtxs[list]?.[0],
    market = universe?.universe.find((x) => x.name === coin);
  if (!market || !a?.leverage || !a.availableToTrade) return null;
  if (list && metaRaw.spotMeta.tokens.find((t) => t.index === (universe.collateralToken ?? 0))?.name !== 'USDC') return 'anotherCoin';
  const held = raw.clearinghouseStates
    .flatMap(([, d]) => d.assetPositions)
    .map((x) => x.position)
    .filter((p) => dec(p.szi) !== 0n);
  let worth = 0n,
    moved = UNIT / 100000n;
  for (const p of held) {
    const at = (dec(p.positionValue) * UNIT) / absB(dec(p.szi)),
      now = live[p.coin]?.markPx;
    worth += dec(p.positionValue);
    if (now) moved = [moved, (absB(dec(now) - at) * UNIT) / at].reduce((x, y) => (x > y ? x : y));
  }
  const app = freeOf(summary, coin, a.leverage.type),
    said = a.availableToTrade.map((x) => dec(x)).reduce((x, y) => (x < y ? x : y));
  if (app === null) return { app, said, fits: false };
  // External: it rounds that figure down to the smallest order of the market (0.172 × 7401.9 / 10 = 127.31268), so it may be one of those lower.
  const least = dec(a.markPx) / BigInt(a.leverage.value) / 10n ** BigInt(market.szDecimals),
    slack = UNIT / 50n + (worth * moved) / UNIT;
  const close = (app, said) =>
    (app - said <= least + slack && said - app <= slack) ||
    inTwoSteps(raw, list, dec(a.markPx), BigInt(a.leverage.value) * 10n ** BigInt(market.szDecimals), app, said, slack);
  if (!close(app, said)) return { app, said, fits: false };
  // The smaller of the two can be right and the other one not. What adds to an open trade has a figure of its own (the other side also counts what
  // closing it sets free, which the app shows apart), unless orders that open something wait against it: what those hold is added in the form.
  const trade = held.find((p) => p.coin === coin),
    long = trade && dec(trade.szi) > 0n;
  if (!trade || orders.some((o) => o.coin === coin && !o.reduceOnly && !o.isTrigger && (o.side === 'A') === long))
    return { app, said, fits: true };
  const [mine, theirs] = [freeOf(summary, coin, a.leverage.type, long ? 'long' : 'short'), dec(a.availableToTrade[long ? 0 : 1])];
  return mine === null ? { app: mine, said: theirs, fits: false } : { app: mine, said: theirs, fits: close(mine, theirs) };
}
/**
 * External: with own orders waiting in the same list, the exchange counts in whole smallest orders twice. It adds what those orders hold to what is free
 * and cuts that down, then takes off what they hold, cut down by itself. So its figure can stand up to one smallest order above what is free to the
 * cent: 416.888 free beside 159.325 held is 635 - 175 = 460 thousandths of SP500, where 416.888 alone is 459. Held to 33 markets of accounts with
 * orders, both read at one moment, 1 January 2027: all 33 to the unit, 15 of them above what one cut gives. Only that very number of units fits.
 */
function inTwoSteps(raw, list, mark, perUnit, app, said, slack) {
  const dec = (v) => parseDec(v),
    state = raw.clearinghouseStates.find(([name]) => name === list)?.[1];
  // Where a list lets nothing go, its figures don't tell what the orders hold.
  if (!state || dec(state.withdrawable) <= 0n) return false;
  const cross = state.assetPositions.map((x) => x.position).filter((p) => p.leverage.type === 'cross');
  const kept = list
    ? dec(state.crossMarginSummary.totalMarginUsed)
    : cross.reduce((n, p) => {
        const [used, tenth] = [dec(p.marginUsed), dec(p.positionValue) / 10n];
        return n + (used > tenth ? used : tenth);
      }, 0n);
  const held = dec(state.crossMarginSummary.accountValue) - kept - dec(state.withdrawable);
  if (held <= 0n) return false;
  const units = (v) => ((v < 0n ? 0n : v) * perUnit) / mark,
    worth = (n) => (n * mark) / perUnit,
    cent = UNIT / 100n;
  const [low, high] = [app - slack, app + slack].map((free) => worth(units(free + held) - units(held)));
  return said >= low - cent && said <= high + cent;
}

const earliest = (rows) => rows.reduce((n, f) => Math.min(n, (f.fill ?? f).time), Infinity);
/**
 * From when on every trade of the account is known. A saved list is whole up to the moment it was saved, unless it stops at the exchange's page: that one
 * keeps the oldest, so nothing up to now is known (Infinity). The stream names the last thirty trades and the last thirty slices, each list by itself:
 * fewer are all there are, and both have to reach back.
 */
function knownSince(record, o) {
  const { deep, userFillsByTime: saved, userTwapSliceFills } = record.rest ?? {};
  if (deep) return deep.from;
  if (Array.isArray(saved) && saved.length > 0 && saved.length % 2000 === 0) return Infinity;
  const fills = o.allFills.filter((f) => !f.__isTwapSlice),
    slices = userTwapSliceFills ?? record.ws.userTwapSliceFills?.twapSliceFills ?? [];
  return Math.max(
    Array.isArray(saved) || fills.length < 30 ? -Infinity : earliest(fills),
    slices.length > 0 && slices.length % 30 === 0 ? earliest(slices) : -Infinity,
  );
}
/** What the app says of every moment the exchange recorded, beside what the exchange itself said then. */
async function pastDays({ record, metaRaw, oracle: o, venue, acct, moved, lying, vhPositions }) {
  const since = knownSince(record, o);
  if (since === Infinity || lying === null) {
    inc(counts, 'pastNotSaved');
    return;
  }
  const history = (await venue.accountHistory(acct, 'all')).value;
  const one = pastBeside({ record, moved, lying, vhPositions, history, metaRaw, fills: o.allFills, moves: o.allMoves, since, coinDays });
  if (one.not) {
    inc(counts, one.not);
    if (one.why) inc(counts, 'pastNotKnown_' + one.why);
    return;
  }
  inc(counts, 'pastListsAlone', one.alone.same);
  inc(counts, 'pastListsAloneOff', one.alone.off);
  inc(counts, 'pastAccounts');
  inc(counts, 'pastNoSecondSource', one.noSecondSource);
  inc(counts, 'pastWithCoins', one.withCoins);
  if (one.stops) inc(counts, 'pastStopsEarlier');
  inc(counts, 'comparisons', one.coins.same + one.coins.off + one.worth.same + one.worth.off.length);
  inc(counts, 'pastCoinsAsExchange', one.coins.same);
  inc(counts, 'pastWorthAsExchange', one.worth.same);
  for (let i = 0; i < one.coins.off; i++) {
    problem('pastCoins');
    fs.appendFileSync(path.join(SCRATCH, snap + '-wrong.jsonl'), JSON.stringify({ file: record.__file, k: 'pastCoins' }) + '\n');
  }
  for (const off of one.worth.off) {
    problem('pastWorth');
    fs.appendFileSync(
      path.join(SCRATCH, snap + '-past.jsonl'),
      JSON.stringify({
        file: record.__file,
        at: off.at,
        app: fmtDec(off.app),
        said: fmtDec(off.said),
        ...(off.low === undefined ? {} : { low: fmtDec(off.low), high: fmtDec(off.high) }),
      }) + '\n',
    );
  }
}
/**
 * Orders that the exchange carries out in small pieces (TWAP), beside its own live line of them. The app asks for a list of their history and for their
 * pieces, the live line names each running one with what it has done. The line was looked at before and after those two answers: what one of the
 * looks alone has began or ended in between, and where a piece went out in between, what the app says has to lie between the two.
 */
async function ordersInPieces(record, metaRaw, perpDexs) {
  const t = record.rest?.twap,
    note = (k, x) => {
      problem(k);
      fs.appendFileSync(path.join(SCRATCH, snap + '-twaps.jsonl'), JSON.stringify({ file: record.__file, k, ...x }) + '\n');
    };
  if (!Array.isArray(t?.before) || !Array.isArray(t.after) || !Array.isArray(t.history) || !t.whole) {
    inc(counts, 'twapNotSaved');
    return;
  }
  const own = { ...record, rest: { ...record.rest, userTwapSliceFills: t.pieces } };
  // As in the browser: the lists over requests, and the live line beside them, here with what it said at the first look.
  const line = () => {
    const socket = {
      send: (text) => {
        const { method, subscription: one } = JSON.parse(text);
        if (method !== 'subscribe') return;
        const say = (channel, data) => queueMicrotask(() => socket.onmessage?.({ data: JSON.stringify({ channel, data }) }));
        say('subscriptionResponse', { method, subscription: one });
        if (one.type === 'twapStates') say('twapStates', { user: one.user, dex: one.dex, states: t.before });
      },
      close: () => {},
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
    };
    queueMicrotask(() => socket.onopen?.());
    return socket;
  };
  const venue = new HyperliquidWalletReads({
    fetch: makeMockFetch(own, metaRaw),
    clock: () => new Date(),
    perpDexs,
    warn: () => {},
    accountStream: { onMoved: () => {}, over: { connect: line, every: () => () => {} } },
  });
  if (!venue.ordersOverTime) {
    if (t.before.length) inc(counts, 'gapOrdersInPieces');
    return;
  }
  const text = (v) => fmtDec(v);
  let app;
  try {
    app = (await venue.ordersOverTime({ venueId: venue.venue.id, owner: record.address, subAccount: null })).value;
  } catch (e) {
    inc(counts, 'unknownOrdersInPieces');
    fs.appendFileSync(
      path.join(SCRATCH, snap + '-twaps.jsonl'),
      JSON.stringify({ file: record.__file, k: 'unreadable', why: String(e?.message ?? e), runs: t.before.length }) + '\n',
    );
    return;
  }
  venue.closeMarketStream();
  inc(counts, 'twapAccounts');
  const [before, after] = [t.before, t.after].map((all) => new Map(all.map(([id, one]) => [String(id), one])));
  const named = (coin) => {
    const pair = metaRaw.spotMeta.universe.find((one) => one.name === coin);
    if (!pair) return coin + '-PERP';
    return pair.tokens.map((i) => coinName(metaRaw.spotMeta.tokens.find((one) => one.index === i).name)).join('-');
  };
  const check = (k, act, exp, x) => {
    inc(counts, 'comparisons');
    if (act !== exp) note(k, { act: String(act), exp: String(exp), ...x });
  };
  for (const [id, was] of before) {
    const now = after.get(id);
    if (!now) {
      inc(counts, 'twapEndedBetween');
      continue;
    }
    inc(counts, 'twaps');
    const one = app.find((x) => x.venueOrderId === id),
      x = { id, was, now };
    if (!one) {
      note('twapMissing', x);
      continue;
    }
    check('twapMarket', one.symbol, named(was.coin), x);
    check('twapSide', one.side, was.side === 'B' ? 'buy' : 'sell', x);
    check('twapSize', text(one.amount), text(parseDec(was.sz)), x);
    check('twapClosesOnly', one.reduceOnly, was.reduceOnly === true, x);
    // External: one that waits for a price stands in the live line with the time it was placed. Its history says `waitingForTrigger` (newest first) until
    // that price is reached: until then it has neither begun nor an end, and the price is what there is to say.
    const waits =
      t.history.find((row) => String(row.twapId) === id)?.status?.status === 'waitingForTrigger' && parseDec(was.executedSz) === 0n;
    check('twapStarted', one.startedAt?.getTime(), waits ? undefined : was.timestamp, x);
    check('twapEnds', one.endsAt?.getTime(), waits ? undefined : was.timestamp + was.minutes * 60000, x);
    check(
      'twapWaitsFor',
      one.startsAt ? `${one.startsAt.above} ${text(one.startsAt.price)}` : null,
      waits ? `${was.trigger?.above === true} ${text(parseDec(was.trigger?.px))}` : null,
      x,
    );
    if (one.filled === null) {
      inc(counts, 'twapDoneNotKnown');
      continue;
    }
    const [least, most] = [parseDec(was.executedSz), parseDec(now.executedSz)];
    if (least === most) {
      inc(counts, 'twapDone');
      check('twapDone', text(one.filled), text(least), x);
    } else {
      inc(counts, 'twapDoneBetween');
      inc(counts, 'comparisons');
      if (one.filled < least || one.filled > most) note('twapDone', { act: text(one.filled), exp: text(least) + '..' + text(most), ...x });
    }
  }
  for (const one of app) {
    if (before.has(one.venueOrderId)) continue;
    if (after.has(one.venueOrderId)) {
      inc(counts, 'twapBegunBetween');
      continue;
    }
    // One that waits for its price hasn't begun, and the live line names only what runs.
    if (one.startedAt === null) {
      inc(counts, 'twapWaitsForPrice');
      continue;
    }
    note('twapNotRunning', { id: one.venueOrderId, row: t.history.filter((x) => String(x.twapId) === one.venueOrderId) });
  }
  // The two other readers, which hear the live line itself.
  const said = { states: t.before },
    left = addressReaderAnswers.slicedOf(said),
    names = accountReaderAnswers.slicedOrdersOf(said);
  t.before.forEach(([id, was], i) => {
    check('twapLeft', text(left[i].left), text(parseDec(was.sz) - parseDec(was.executedSz)), { id });
    check('twapHeard', names[i].id + names[i].coin + names[i].closesOnly, String(id) + was.coin + (was.reduceOnly === true), { id });
  });
}
/** How far prices went between two reads, on the account's own markets. */
function priceMoves(raw, live) {
  let moved = UNIT / 100000n;
  for (const p of raw.clearinghouseStates.flatMap(([, d]) => d.assetPositions).map((x) => x.position)) {
    const size = parseDec(p.szi),
      now = live[p.coin]?.markPx;
    if (size === 0n || !now) continue;
    const at = (parseDec(p.positionValue) * UNIT) / absB(size),
      far = (absB(parseDec(now) - at) * UNIT) / at;
    if (far > moved) moved = far;
  }
  return moved;
}
function exact({
  record,
  metaIndex,
  oracle: o,
  vhSummary: summary,
  vhBalances,
  vhPositions,
  vhOrders,
  vhFills,
  vhFunding,
  strFills,
  strPositions,
  strFunding,
  walked,
  soFar,
  positionOf,
  percent,
  fmtMoney,
  accountReaderAnswers: ar,
  addressReaderAnswers: adr,
}) {
  const noted = (k, x) => {
    problem(k);
    fs.appendFileSync(
      path.join(SCRATCH, snap + '-wrong.jsonl'),
      JSON.stringify({ file: record.__file, k, ...x }, (_, v) => (typeof v === 'bigint' ? fmtDec(v) : v)) + '\n',
    );
  };
  const check = (k, act, exp, x = {}) => {
    inc(counts, 'comparisons');
    if (act !== exp) noted(k, { act, exp, ...x });
  };
  const dec = (v) => parseDec(v);
  const raw = record.ws.allDexsClearinghouseState;
  // A saved list is whole up to the moment it was saved, unless it stops at the exchange's page: then a gap follows it.
  const cutOff = (rows, page) => !record.rest?.deep && Array.isArray(rows) && rows.length > 0 && rows.length % page === 0;
  const fundingWhole = !cutOff(record.rest?.userFunding, 500);
  // An order that was placed before the first trade there is has nothing to be held to.
  const known = knownSince(record, o),
    oldestFill = record.rest?.deep ? known : Math.max(known, earliest(o.allFills.filter((f) => !f.__isTwapSlice)));
  const oldestFunding = !fundingWhole
    ? Infinity
    : o.allFundings.length < 100 && !record.rest?.userFunding
      ? -Infinity
      : (record.rest?.deep?.from ?? o.allFundings.reduce((n, f) => Math.min(n, f.time), Infinity));
  const indep = replayCapture(record, metaIndex.perps);
  for (const [key, v] of Object.entries(indep.byKind)) inc(counts, 'replayed_' + key, v.checked);
  for (const [key, v] of Object.entries(indep.closeReasons)) inc(counts, 'excludedClose_' + key, v);
  inc(counts, 'replayed', indep.total);
  inc(counts, 'replayedCloses', indep.closes.checked);
  inc(counts, 'independentMismatch', indep.mismatched);
  inc(counts, 'unresolved', indep.unresolved);
  for (const [k, n] of Object.entries(indep.reasons)) inc(counts, 'excluded_' + k, n);
  if (indep.mismatched) inc(counts, 'mismatchAccounts');
  if (!indep.seen) inc(counts, 'noPerpTrades');
  const verifyWire = (schema, rows, key) => {
    for (const one of rows) {
      const res = schema.safeParse(one);
      if (!res.success) inc(counts, 'refused_' + key + '_' + o.mode);
      if (!res.success) for (const i of res.error.issues) problem('wire_' + key + '_' + String(i.path[0]));
    }
  };
  verifyWire(
    venueBalanceSchema,
    vhBalances.map((b) => ({ asset: b.asset, total: fmtDec(b.total), free: fmtDec(b.free), locked: fmtDec(b.locked) })),
    'balance',
  );
  verifyWire(venuePositionSchema, strPositions, 'position');
  verifyWire(venueFillSchema, strFills, 'fill');
  verifyWire(venueFundingPaymentSchema, strFunding, 'funding');

  const byCoin = (s) => s.replace(/-PERP$/, '');
  const show = (n) => fmtUsdCents(n).replace('-', '−');
  const amount = (k, actual, expected) => {
    check(k, actual, expected);
    if (typeof actual !== 'bigint') return;
    const formatted = ('$' + fmtMoney(fmtDec(actual))).replace('$−', '−$');
    check('moneyFormatter', formatted, show(actual));
    inc(counts, 'amountStrings');
  };
  const usual = raw.clearinghouseStates.find(([d]) => !d)[1];
  const spot = record.rest?.spotClearinghouseState?.balances ?? record.ws.spotState.spotState.balances;
  const book = new Map(vhBalances.map((b) => [b.asset, b]));
  for (const b of spot) {
    const actual = book.get(b.coin);
    inc(counts, 'coins');
    if (!actual) {
      problem('coinMissing');
      continue;
    }
    amount('coinTotal', actual.total, dec(b.total));
    check('coinHold', actual.locked, dec(b.hold));
    check('coinFree', actual.free, dec(b.total) - dec(b.hold));
    if (b.borrowed != null && dec(b.borrowed) > 0n) inc(counts, 'borrowedCoins');
  }
  const u = spot.find((b) => b.coin === 'USDC');
  const unified = o.mode === 'unifiedAccount',
    pm = o.mode === 'portfolioMargin';
  if (!summary) problem('noSummary');
  else if (pm) {
    // Coins stand behind the futures too: the exchange names neither the worth, nor what is free, nor what may leave.
    check('pmRatio', summary.marginRatio.known, false);
    check('pmWhole', summary.whole?.known, false);
    check('pmFree', summary.free, null);
    check('pmWithdrawable', summary.withdrawable, undefined);
    inc(counts, 'unknownFree');
    const states = o.dexes.filter((x) => !x.dex || x.collateralName === 'USDC');
    amount(
      'pmMaintenance',
      summary.maintenanceMargin,
      states.reduce((n, d) => n + d.crossMaintenanceMarginUsed, 0n),
    );
    amount(
      'pmMarginUsed',
      summary.usedMargin,
      states.reduce((n, d) => n + d.totalMarginUsed, 0n),
    );
  } else {
    const states = o.dexes.filter((x) => !x.dex || (unified && x.collateralName === 'USDC'));
    const sum = (key) => states.reduce((n, d) => n + d[key], 0n);
    const free = u ? dec(u.total) - dec(u.hold) : 0n;
    amount('equity', summary.equity, unified ? (u ? dec(u.total) : 0n) : dec(usual.marginSummary.accountValue));
    amount('withdrawable', summary.withdrawable, unified ? (free > 0n ? free : 0n) : dec(usual.withdrawable));
    amount('maintenance', summary.maintenanceMargin, sum('crossMaintenanceMarginUsed'));
    amount('marginUsed', summary.usedMargin, sum('totalMarginUsed'));
    // What a new order may use, in each market the exchange named a figure for: by the app's own choice for that market (`freeIn`).
    const left = unified ? free : dec(usual.withdrawable),
      live = record.activeAssetData ?? {};
    if (!unified || left > 0n) check('freeBelowWhatMayLeave', summary.free === null || summary.free >= (left > 0n ? left : 0n), true);
    for (const [coin, a] of Object.entries(live)) {
      const one = freeBeside(raw, live, coin, summary, record.ws.openOrders?.orders ?? []);
      if (one === null) continue;
      if (one === 'anotherCoin') {
        inc(counts, 'freeInAnotherCoin');
        if (unified) check('freeInAnotherCoin', freeOf(summary, coin, a.leverage.type), null);
        continue;
      }
      if (one.app === null) {
        inc(counts, 'unknownFree');
        check(
          'freeUnknownOnlyWithOrders',
          (record.ws.openOrders?.orders ?? []).some((x) => x.reduceOnly !== true),
          true,
        );
        continue;
      }
      inc(counts, 'comparisons');
      inc(counts, one.fits ? 'freeAsExchange' : 'freeReadLater');
      // Orders come and go in the second between, on accounts that place hundreds. Each of these is asked again, both at one moment (`again`).
      if (!one.fits)
        fs.appendFileSync(
          path.join(SCRATCH, snap + '-free.jsonl'),
          JSON.stringify({ file: record.__file, coin, app: fmtDec(one.app), said: fmtDec(one.said) }) + '\n',
        );
    }
  }
  // Where somebody's own orders rest against an open position the exchange has a figure of its own, and hardly any of those markets was saved:
  // on each account the one that is furthest apart is asked live, both figures at one moment (`again`).
  const size = (v) => (v < 0n ? -v : v),
    apart = (summary.heldAt ?? [])
      .filter((x) => x.heldMore !== null && !record.activeAssetData?.[x.symbol.replace(/-PERP$/, '')])
      .sort((x, y) => (size(y.heldMore) > size(x.heldMore) ? 1 : -1))[0];
  if (!pm && apart) {
    inc(counts, 'freeOwnOrders');
    fs.appendFileSync(
      path.join(SCRATCH, snap + '-free.jsonl'),
      JSON.stringify({ file: record.__file, coin: apart.symbol.replace(/-PERP$/, '') }) + '\n',
    );
  }
  // What is set aside: behind open trades, and for orders that wait. The leverage of a market without a position was saved for one market at most, and
  // without it nobody can say what an order there keeps: such an account is asked live, like one whose two figures were read a moment apart.
  if (!pm && summary) {
    const orders = record.ws.openOrders?.orders ?? [],
      live = record.activeAssetData ?? {},
      open = new Set(o.positions.map((p) => p.coin));
    // Where orders wait, a new one in the main list may use a hundredth of what those there hold: asked live too, in the largest market.
    if (opensIn(orders).length > 0 && !live.BTC && apart?.symbol !== 'BTC-PERP') {
      inc(counts, 'freeOwnOrders');
      fs.appendFileSync(path.join(SCRATCH, snap + '-free.jsonl'), JSON.stringify({ file: record.__file, coin: 'BTC' }) + '\n');
    }
    const blind = opensIn(orders).filter((coin) => !open.has(coin) && !live[coin]);
    if (!blind.length) {
      const one = asideBeside({
        raw,
        spot: { balances: spot },
        orders,
        mode: o.mode,
        metaRaw,
        summary,
        vhOrders,
        vhPositions,
        moved: priceMoves(raw, live),
      });
      if (one.app === null) inc(counts, 'unknownAside');
      else if (one.said === null) inc(counts, 'asideNoSecondSource');
      // Shown and wrong: "Set aside" without the margin of the trades in a list with money of its own.
      // The exchange holds the whole balance and names no more than that, so what is set aside is at least all of it.
      else if (one.atLeast) {
        inc(counts, 'comparisons');
        inc(counts, one.fits ? 'asideAtLeastAsExchange' : 'asideReadLater');
      } else if (one.leavesOut) {
        inc(counts, 'comparisons');
        problem('asideWithoutOtherLists');
      } else {
        inc(counts, 'comparisons');
        inc(counts, one.fits ? 'asideAsExchange' : 'asideReadLater');
        if (one.fits && orders.length > 0) inc(counts, 'asideWithOrders');
      }
      if (one.app !== null && one.said !== null && !one.fits && !one.leavesOut)
        fs.appendFileSync(
          path.join(SCRATCH, snap + '-free.jsonl'),
          JSON.stringify({ file: record.__file, aside: true, app: fmtDec(one.app), said: fmtDec(one.said) }) + '\n',
        );
    } else {
      inc(counts, 'asideAsked');
      fs.appendFileSync(path.join(SCRATCH, snap + '-free.jsonl'), JSON.stringify({ file: record.__file, aside: true }) + '\n');
    }
  }
  if (!unified && !pm) {
    const b = book.get('USDC-PERP');
    check('mainPerps', b?.total, dec(usual.marginSummary.accountValue));
    const extra = o.dexes.filter((d) => d.dex && d.accountValue !== 0n);
    if (extra.length) inc(counts, 'separateCollateral');
  }
  const places = ar.placesOf(raw),
    lists = adr.placesOf(raw).lists;
  const all = new Map(strPositions.map((p) => [byCoin(p.symbol), p]));
  for (const [dex, state] of raw.clearinghouseStates) {
    const a = places.find((q) => q.list === dex),
      b = lists.find((q) => q.list === dex);
    check('readerCross', a?.equity, dec(state.crossMarginSummary.accountValue));
    check('addressGross', b?.worth, dec(state.marginSummary.accountValue));
    for (const { position: p } of state.assetPositions) {
      const szi = dec(p.szi);
      if (!szi) continue;
      inc(counts, 'positions');
      const size = absB(szi),
        pnl = dec(p.unrealizedPnl),
        value = dec(p.positionValue),
        margin = dec(p.marginUsed);
      for (const [name, which] of [
        ['reader', a],
        ['address', b],
      ]) {
        const r = which?.positions.find((q) => q.coin === p.coin);
        if (!r) {
          problem(name + 'PositionMissing');
          continue;
        }
        check(name + 'Size', r.size, name === 'reader' ? size : szi);
        check(name + 'Profit', r.profit, pnl);
        check(name + 'Margin', r.margin, margin);
        check(name + 'Value', r.value, name === 'address' && szi < 0n ? -value : value);
      }
      if (dec(p.liquidationPx) !== null) inc(counts, 'wireLiquidations');
      const app = all.get(p.coin);
      if (!app) {
        problem('positionMissing');
        continue;
      }
      const sf = soFar(app, strFills, strFunding);
      const v = positionOf(app, { at: record.wsFinishedAtMs, value: [] }, sf, undefined, null);
      check('side', v.side, szi > 0n ? 'long' : 'short');
      check('size', dec(v.size), size);
      check('entry', dec(v.entry), dec(p.entryPx));
      check('lev', dec(v.leverage), dec(String(p.leverage.value)));
      amount('profit', dec(v.profit), pnl);
      amount('postedMargin', dec(v.margin), p.leverage.type === 'isolated' ? margin - pnl : margin);
      check('liquidation', dec(v.liquidation), dec(p.liquidationPx));
      if (v.liquidation !== null && dec(p.liquidationPx) !== null) {
        const delta = (dec(p.liquidationPx) - dec(app.markPrice)) * szi;
        const loss = mulB(dec(v.liquidation) - dec(v.mark), v.side === 'long' ? size : -size);
        if (show(loss) !== show(delta / UNIT)) inc(counts, 'lossStringResidual');
      }
      check('mark', dec(v.mark), roundToDp(divB(value, size), 6));
      check('shownValue', show(dec(v.value)), show(value));
      if (dec(v.value) !== value) inc(counts, 'unroundedValueResidual');
      if (dec(p.returnOnEquity) !== null) {
        const roe = dec(p.returnOnEquity);
        check('returnAtWirePrecision', v.share === null ? null : roundToDp(dec(v.share), 10), roe);
        const tenth = roundToDp(roe * 100n, 1);
        const pct =
          (tenth < 0n ? '−' : tenth > 0n ? '+' : '') +
          (absB(tenth) / UNIT).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
          '.' +
          ((absB(tenth) / (UNIT / 10n)) % 10n) +
          '%';
        check('shownReturn', v.share === null ? null : percent(v.share, { places: 1 }), pct);
      }
      // The exchange's own sum of everything this position paid since it was opened.
      if (sf && p.cumFunding?.sinceOpen !== undefined && (sf.from < oldestFunding || !fundingWhole))
        inc(counts, 'openFundingNoSecondSource');
      else if (sf && p.cumFunding?.sinceOpen !== undefined) {
        inc(counts, 'openFunding');
        // The hour can be paid while the account is read: then the trade names it and the list of payments doesn't yet. That list is asked again (`again`).
        const [app, said] = [dec(sf.funding), dec(p.cumFunding.sinceOpen)];
        if (app === said || Math.floor((record.wsStartedAtMs - 60000) / 3600000) === Math.floor((record.wsFinishedAtMs + 60000) / 3600000))
          check('openFunding', app, said, { coin: p.coin, from: sf.from, oldestFunding });
        else {
          inc(counts, 'comparisons');
          inc(counts, 'openFundingAsked');
          fs.appendFileSync(
            path.join(SCRATCH, snap + '-funding.jsonl'),
            JSON.stringify({ file: record.__file, coin: p.coin, app: fmtDec(app), said: fmtDec(said) }) + '\n',
          );
        }
      }
      if (sf) {
        inc(counts, 'openCostHistory');
        check('paidNet', dec(sf.net), dec(sf.realised) - dec(sf.fees) - dec(sf.funding));
      }
    }
  }
  const orders = new Map(vhOrders.map((q) => [q.venueOrderId, q]));
  for (const ord of o.orders) {
    inc(counts, 'orders');
    const v = orders.get(ord.oid);
    if (!v) {
      problem('orderMissing');
      continue;
    }
    if (v.amount !== ord.origSz && !v.fillUnverified) {
      const actualFills = o.allFills.filter((f) => String(f.oid) === ord.oid).reduce((n, f) => n + dec(f.sz), 0n);
      inc(counts, v.reduceOnly && v.amount === actualFills + ord.sz ? 'resizedReduceOnly' : 'unexplainedOriginal');
    }
    check('remaining', v.remaining, ord.sz);
    check('originalSize', v.sentAmount ?? v.amount, ord.origSz);
    check('limit', v.price, ord.limitPx);
    // How much of it filled: the exchange's own list of trades decides, where that reaches back to before the order was sent.
    if (v.fillUnverified) inc(counts, 'unknownFilled');
    else {
      check('standingSize', v.amount, v.filled + ord.sz);
      if (ord.timestamp > oldestFill) {
        // The list of orders and the list of trades are two messages of one save. A trade in between is in the later one alone, so what the order says is
        // all of its trades up to one of those, and nothing else: each trade from before the save has to be in it.
        const own = o.allFills.filter((f) => String(f.oid) === ord.oid).sort((x, y) => x.time - y.time || x.tid - y.tid);
        const sum = own.filter((f) => f.time < record.wsStartedAtMs).reduce((n, f) => n + dec(f.sz), 0n);
        let all = sum,
          met = sum === v.filled;
        for (const f of own)
          if (f.time >= record.wsStartedAtMs) {
            all += dec(f.sz);
            met ||= all === v.filled;
          }
        if (met && all !== v.filled) inc(counts, 'orderFilledBetween');
        // The list of trades can also lag behind the list of orders by some seconds. Then the exchange is asked once more for the trades of this order.
        if (!met && v.filled > all) {
          inc(counts, 'comparisons');
          inc(counts, 'orderFilledAsked');
          fs.appendFileSync(
            path.join(SCRATCH, 'today-filled.jsonl'),
            JSON.stringify({
              file: record.__file,
              oid: ord.oid,
              from: ord.timestamp,
              until: record.wsFinishedAtMs,
              filled: fmtDec(v.filled),
            }) + '\n',
          );
        } else check('orderFilled', v.filled, met ? v.filled : all);
      } else if (v.filled !== 0n) inc(counts, 'orderFilledNoSecondSource');
    }
    check('orderSide', v.side, ord.side);
    check('heldExit', !!v.waitsForEntry, ord.isWaitingChild);
  }
  const fills = new Map(vhFills.map((q) => [q.fillId, q]));
  for (const f of o.allFills) {
    inc(counts, 'fills');
    if (f.__isTwapSlice) inc(counts, 'slices');
    const v = fills.get([f.time, f.coin, f.tid].join(':'));
    if (!v) {
      problem(f.__isTwapSlice ? 'missingSlice' : 'missingFill');
      continue;
    }
    check('fillSize', v.amount, dec(f.sz));
    check('fillPrice', v.price, dec(f.px));
    check('fillSide', v.side, f.side === 'B' ? 'buy' : 'sell');
    check('feeCurrency', v.feeAsset, f.feeToken);
    amount('fillFee', v.venueFee + v.builderFee, dec(f.fee));
    check('builderFee', v.builderFee, dec(f.builderFee ?? '0'));
    if (!/^[@#+]/.test(f.coin) && !f.coin.includes('/')) {
      check('openingSize', v.positionBefore, dec(f.startPosition));
      if (!f.dir.startsWith('Open')) amount('realized', v.realisedPnl, dec(f.closedPnl));
    }
  }
  const funding = new Map(vhFunding.map((q) => [q.paymentId, q]));
  for (const f of o.allFundings) {
    inc(counts, 'fundings');
    if (f.nSamples > 0) inc(counts, 'dailyBuckets');
    const v = funding.get(f.time + ':' + f.coin);
    if (!v) {
      problem('missingFunding');
      continue;
    }
    amount('funding', v.amount, f.usdc);
    check('fundingRate', v.rate, f.rate);
    check('fundedSize', v.size, absB(f.szi));
    if (f.collateral !== 'USDC') inc(counts, 'fundingInAnotherCoin');
    check('fundingCoin', v.asset, f.collateral === 'USDC' ? 'USDC-PERP' : f.collateral);
  }
  const wsFills = record.ws.userFills?.fills ?? [];
  const read = ar.fillsOf({ fills: wsFills }, record.address);
  for (const [i, f] of wsFills.entries()) {
    check('readPrice', read[i].price, dec(f.px));
    check('readSize', read[i].size, dec(f.sz));
    check('readFee', read[i].fee, dec(f.fee));
    check('readRealised', read[i].result, dec(f.closedPnl));
  }
  // Separate futures accounts, each with its own collateral: what the app is told of them is what the exchange lists.
  if (o.mode !== 'unifiedAccount' && o.mode !== 'portfolioMargin' && summary?.dexEquity) {
    if (!summary.dexEquity.known) inc(counts, 'unknownSeparateEquity');
    else
      for (const one of summary.dexEquity.value) {
        const state = raw.clearinghouseStates.find(([d]) => d === one.dex)?.[1];
        check('separateEquity', one.equity, state ? dec(state.marginSummary.accountValue) : 0n);
      }
  }
  const w = walked(strFills, strFunding);
  inc(counts, 'truncatedTradeWindows', w.untold.length - w.unshared.length);
  // What was held just before a moment: what the exchange says was held before the first trade from then on, else what is held now. No rule of the app is
  // in it, and no trade that a saved list lacks. Null: that moment had trades whose order isn't plain.
  const byFill = new Map();
  for (const f of o.allFills) {
    const l = byFill.get(f.coin);
    if (l) l.push(f);
    else byFill.set(f.coin, [f]);
  }
  const now = new Map(raw.clearinghouseStates.flatMap(([, st]) => st.assetPositions.map((a) => [a.position.coin, dec(a.position.szi)])));
  const oldest = new Map([...byFill].map(([c, l]) => [c, Math.min(...l.map((f) => f.time))]));
  const HOUR = 3600000,
    DAY = 86400000;
  const startsOf = new Map(
    [...byFill].map(([c, l]) => {
      const by = new Map();
      for (const f of l) {
        const g = by.get(f.time);
        if (g) g.push(f);
        else by.set(f.time, [f]);
      }
      return [
        c,
        [...by]
          .sort(([a], [b]) => a - b)
          .map(([at, g]) => {
            const legs = g.map((f) => [dec(f.startPosition), dec(f.startPosition) + (f.side === 'B' ? dec(f.sz) : -dec(f.sz))]);
            const first = [...new Set(legs.map(([a]) => a))].filter(
              (a) => legs.filter(([x]) => x === a).length > legs.filter(([, x]) => x === a).length,
            );
            return { at, before: first.length === 1 ? first[0] : legs.every(([a]) => a === legs[0][0]) ? legs[0][0] : null };
          }),
      ];
    }),
  );
  const heldBefore = (coin, m) => {
    if (m <= oldestFill || m <= (oldest.get(coin) ?? Infinity)) return null;
    const next = startsOf.get(coin)?.find((one) => one.at >= m);
    return next ? next.before : (now.get(coin) ?? 0n);
  };
  const rowsOf = new Map();
  for (const f of o.allFundings) {
    const l = rowsOf.get(f.coin);
    if (l) l.push(f);
    else rowsOf.set(f.coin, [f]);
  }
  const marksOf = new Map();
  // The hours of that day at which this side was held. Null: the list of trades doesn't reach back that far.
  const hoursOf = (f) => {
    if (marksOf.has(f)) return marksOf.get(f);
    const side = dec(String(f.szi)) > 0n,
      out = [];
    let known = true;
    for (let h = 0; h < 24; h++) {
      const m = f.time + h * HOUR;
      const q = heldBefore(f.coin, m);
      if (q === null) {
        known = false;
        continue;
      }
      if (q !== 0n && q > 0n === side) out.push(m);
    }
    const got = known ? out : null;
    marksOf.set(f, got);
    return got;
  };
  // What a trade paid by the exchange's own rows. Null: one of them is for more or for other hours than this trade was open.
  const paidBy = (coin, side, from, to) => {
    let sum = 0n;
    for (const f of rowsOf.get(coin) ?? []) {
      if (!(f.nSamples > 0)) {
        if (f.time > from && f.time <= to) sum += f.usdc;
        continue;
      }
      if (f.usdc === 0n || f.time > to || f.time + DAY <= from) continue;
      const all = hoursOf(f),
        its = (m) => m > from && m <= to;
      let own = 0;
      for (let h = 0; h < 24; h++) if (its(f.time + h * HOUR)) own++;
      if (!own) continue;
      // External: a market has one row a day for its longs and shorts together, its size their mean, so the side it reads says nothing (1,473 days of 87
      // accounts, none with two rows, 1 January 2027). One that reads the other way holds another trade's funding too.
      if (dec(String(f.szi)) > 0n !== (side === 'long')) return null;
      // Every hour it was open is in the row. So a row of exactly as many hours is this trade's alone, and what was held says the same.
      if (all === null) inc(counts, 'dailyRowNoSecondSource');
      if (own !== f.nSamples || (all !== null && (all.length !== own || !all.every(its)))) return null;
      sum += f.usdc;
    }
    return sum;
  };
  const tripOf = (trade) =>
    o.oracle2.roundTrips.filter(
      (r) => r.coin === byCoin(trade.market) && r.openedAt === trade.openedAt && r.closedAt === trade.closedAt && r.side === trade.side,
    );
  const resultById = new Map();
  for (const e of [...w.ended, ...w.unshared]) {
    const trade = e.trade,
      trips = tripOf(trade);
    resultById.set(trade.id.slice(trade.market.length + 1), e.funding === null ? null : dec(trade.result));
    if (trips.length !== 1) {
      inc(counts, 'ambiguousTrade');
      continue;
    }
    const t = trips[0];
    inc(counts, 'checkedTrades');
    check('peak', dec(trade.size), t.peakSize);
    check('averageEntry', dec(trade.entry), t.weightedEntry);
    check('averageExit', dec(trade.exit), t.weightedExit);
    check('gross', e.closed, t.grossRealizedPnl);
    if ([...t.feesByToken.keys()].some((k) => k !== 'USDC')) {
      problem('mixedFees');
      continue;
    }
    const fees = t.feesByToken.get('USDC') ?? 0n;
    check('costs', e.fees, fees);
    const funding = paidBy(byCoin(trade.market), trade.side, trade.openedAt, trade.closedAt);
    if (e.funding === null) {
      inc(counts, funding === null ? 'unknownFunding' : 'unknownFundingThatCouldBeKnown');
      continue;
    }
    if (funding === null) {
      noted('guessedFunding', { trade, funding: e.funding });
      continue;
    }
    check('tradeFunding', e.funding, funding);
    amount('netTrade', dec(trade.result), t.grossRealizedPnl - fees + funding);
  }
  for (const one of w.running) inc(counts, one.funding === null ? 'openUnknownFunding' : 'openKnownFunding');
  // The journal our service keeps says the same as the app, or that it isn't known.
  const journal = journalRoundTrips(vhFills, new Map());
  const windows = new Map();
  const add = (x) => {
    const l = windows.get(x.symbol);
    if (l) l.push(x);
    else windows.set(x.symbol, [x]);
  };
  for (const t of journal)
    add({ id: t.tradeId, symbol: t.symbol, side: t.side, openedAt: t.openedAt.getTime(), closedAt: t.closedAt.getTime() });
  for (const one of w.running) add({ id: null, symbol: one.market, side: one.side, openedAt: one.steps[0].at, closedAt: Infinity });
  for (const t of journal) {
    if (!resultById.has(t.tradeId)) continue;
    try {
      const j = journalTrade(
        t,
        { stop: null, target: null },
        { candles: [], funding: vhFunding, otherTrades: windows.get(t.symbol).filter((x) => x.id !== t.tradeId) },
      );
      inc(counts, 'journalTrades');
      if (j.netPnl === null || resultById.get(t.tradeId) === null) {
        inc(counts, j.netPnl === null ? 'journalUnknown' : 'journalKnownAppUnknown');
        continue;
      }
      // One fill can end a trade and begin the next, and the exchange names one fee for both: which of the two takes the last of eighteen digits is no fact.
      const off = dec(j.netPnl) - resultById.get(t.tradeId),
        most = BigInt(j.fills.filter((x) => x.split).length + 1);
      const digit = off !== 0n && j.fills.some((x) => x.split || x === j.fills[0]) && absB(off) <= most;
      if (digit) inc(counts, 'journalEighteenthDigit');
      check('journalNet', digit ? resultById.get(t.tradeId) : dec(j.netPnl), resultById.get(t.tradeId));
    } catch (e) {
      inc(counts, /more than one asset/.test(e.message) ? 'journalMixedFees' : 'journalFailsOther');
    }
  }
}

const RUN = process.env.RUN_DIR,
  SCRATCH = path.dirname(fileURLToPath(import.meta.url));
const snap = 'today',
  dir = path.join(RUN, 'accounts'),
  metaRaw = JSON.parse(fs.readFileSync(path.join(RUN, 'meta', 'market-meta.json'), 'utf8'));
/** The days of the coins that lay on these accounts, where they were read (`coin-days.mjs`). */
const coinDays = fs.existsSync(path.join(RUN, 'meta', 'coin-days.json'))
  ? JSON.parse(fs.readFileSync(path.join(RUN, 'meta', 'coin-days.json'), 'utf8'))
  : {};
const metaIndex = buildMetaIndex(metaRaw),
  practiceCtx = buildPracticeMarkets(metaRaw),
  night = buildNightLook(metaRaw, metaRaw.fetchedAtMs);
const counts = {},
  issues = {},
  flags = {},
  affected = {},
  modes = {},
  tags = {};
let checked = 0,
  failed = 0,
  hit = 0,
  inst = 0,
  maxPositions = 0,
  got = new Set();
function inc(obj, k, n = 1) {
  obj[k] = (obj[k] ?? 0) + n;
}
function problem(k) {
  inc(issues, k);
  got.add(k);
  inst++;
}
const report = () => ({ snap, checked, failed, hit, inst, maxPositions, modes, tags, counts, issues, affected, flags });
const save = () =>
  fs.writeFileSync(
    path.join(SCRATCH, snap + '-totals-' + (process.env.AUDIT_PART ?? 'all').replace('/', 'of') + '.json'),
    JSON.stringify(report()),
  );
async function run() {
  const [part, parts] = (process.env.AUDIT_PART ?? '0/1').split('/').map(Number);
  let files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .filter((_, i) => i % parts === part);
  if (+process.env.AUDIT_LIMIT > 0) files = files.slice(0, +process.env.AUDIT_LIMIT);
  const processed = new Set();
  for (;;) {
    for (const file of files) {
      if (processed.has(file)) continue;
      processed.add(file);
      const r = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      r.__file = file;
      got.clear();
      try {
        const a = await auditAccount(r, metaRaw, metaIndex, practiceCtx, night);
        for (const d of a.diffs) inc(flags, d.code);
        if (a.diffs.length)
          fs.appendFileSync(
            path.join(SCRATCH, snap + '-flags.jsonl'),
            a.diffs.map((d) => JSON.stringify({ file, mode: r.summary.mode, ...d }) + '\n').join(''),
          );
        inc(modes, r.summary.mode);
        for (const tag of r.tags) if (/^[\w:+]+$/.test(tag)) inc(tags, tag);
        maxPositions = Math.max(maxPositions, a.posCount);
        checked++;
        if (got.size) {
          hit++;
          fs.appendFileSync(path.join(SCRATCH, snap + '-hits.jsonl'), JSON.stringify({ file, got: [...got] }) + '\n');
        }
        for (const k of got) inc(affected, k);
      } catch (e) {
        failed++;
        if (failed < 3)
          console.log(
            'Incomplete',
            e.name,
            e.stack
              ?.split('\n')
              .filter((l) => /^ +at /.test(l))
              .slice(0, 3)
              .map((l) => l.replace(/.*\//, '').replace(/[^a-z0-9.(): -]/gi, '')),
          );
      }
      if (checked % 50 === 0) {
        save();
        console.log('processed', checked, 'incomplete', failed);
      }
      if (failed > 4) break;
    }
    save();
    if (processed.size >= Number(process.env.WAIT_COUNT ?? 0) || failed > 4) break;
    await new Promise((r) => setTimeout(r, 13000));
    files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  }
  save();
  console.log(JSON.stringify(report()));
  process.exit(failed ? 1 : 0);
}
/**
 * The rows whose two figures were read a moment apart, asked again: the exchange sends both over one line, each time either changes, and every pair
 * that comes together is held to the same rule. A row counts as settled by the first pair that fits; what never fits stays unexplained.
 * External: the exchange works out its sizes at a price a little finer or newer than the one it names. In io:OAI, 27 Dec, all eight accounts
 * with something free implied 1593.070 to 1593.086 at one moment where it named 1593.1, and once 1593.32 to 1593.38 beside 1593.5. Its amount is
 * its size times the named price, so it can stand up to about 0.01% beside ours, which comes straight from its balance. Such a row is counted by
 * itself, as `finer`: the price that makes both figures the same has to lie between the named one and the one named before it, to half of the last
 * digit. Anything further apart fits in none of the looks and stays unexplained. It spends no request, only a few subscriptions at a time.
 */
/** Whether the price at which both figures are the same is the named one before its last digit was cut, or one between it and the one before. */
function finerPrice(one, mark, before) {
  if (one.app === null || one.said <= 0n) return false;
  const half = UNIT / 10n ** BigInt((mark.split('.')[1] ?? '').length) / 2n,
    [now, was] = [parseDec(mark), parseDec(before ?? mark)],
    at = (now * one.app) / one.said;
  return at >= (now < was ? now : was) - half && at <= (now > was ? now : was) + half;
}
/**
 * Whether the exchange's record of an account fits its coins at the prices of that very minute. The market's prices were read once, before the accounts,
 * and who holds a coin with borrowed money is worth several times more or less by the same move (a debt of 6.8 million beside 17 million of HYPE). The
 * lowest and the highest trade of those minutes, as the exchange lists them, have to enclose what it wrote down.
 */
async function fitsItsMinute(flag) {
  const record = JSON.parse(fs.readFileSync(path.join(dir, flag.file), 'utf8')),
    saved = record.wsFinishedAtMs,
    dec = (v) => parseDec(v) ?? 0n;
  // The record names its own moment, which can be a minute after the account was saved.
  const named =
    (record.rest?.portfolio ?? record.ws?.portfolio ?? []).find(([range]) => range === 'day')?.[1]?.accountValueHistory?.at(-1)?.[0] ??
    saved;
  const [from, to] = [Math.min(saved, named) - 120000, Math.max(saved, named) + 60000];
  const marks = new Map(metaRaw.spotMetaAndAssetCtxs[1].map((one) => [one.coin, dec(one.markPx)]));
  let low = dec(flag.actual),
    high = low;
  // What nobody traded in those minutes: the exchange still moves its price, and lists no trade that would tell.
  const quiet = [];
  const moves = async (coin, much, was, digits = 0) => {
    const answer = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1m', startTime: from, endTime: to } }),
    });
    const rows = answer.ok ? await answer.json() : [];
    if (!rows.length) {
      if (answer.ok && digits) quiet.push({ much, was, step: UNIT / 10n ** BigInt(digits) });
      return;
    }
    const [least, most] = [
      rows.map((x) => dec(x.l)).reduce((x, y) => (x < y ? x : y)),
      rows.map((x) => dec(x.h)).reduce((x, y) => (x > y ? x : y)),
    ];
    low += (much * ((much > 0n ? least : most) - was)) / UNIT;
    high += (much * ((much > 0n ? most : least) - was)) / UNIT;
  };
  // Every coin the sum above counts: on the account, staked, and lent or owed. With portfolio margin the balances already hold what is lent and owed.
  const held = new Map(),
    add = (token, much) => held.set(token, (held.get(token) ?? 0n) + much),
    staked = record.rest?.delegatorSummary;
  for (const { token, total } of (record.rest?.spotClearinghouseState ?? record.ws.spotState.spotState).balances)
    if (token !== null) add(token, dec(total));
  add(150, dec(staked?.delegated) + dec(staked?.undelegated) + dec(staked?.totalPendingWithdrawal));
  if (flag.mode !== 'portfolioMargin')
    for (const [token, lent] of record.rest?.borrowLendUserState?.tokenToState ?? [])
      add(Number(token), dec(lent?.supply?.value) - dec(lent?.borrow?.value));
  for (const [token, much] of held) {
    const pair = metaRaw.spotMeta.universe.find((one) => one.tokens[0] === token && one.tokens[1] === 0)?.name,
      was = marks.get(pair);
    if (!was || much === 0n || (absB(much) * was) / UNIT < UNIT) continue;
    await moves(pair, much, was, 8 - metaRaw.spotMeta.tokens.find((one) => one.index === token).szDecimals);
  }
  // An open trade moves it too: 17.24 BTC short, and $17 on the price are $293.
  for (const [, state] of record.ws.allDexsClearinghouseState.clearinghouseStates)
    for (const { position: p } of state.assetPositions) {
      const size = dec(p.szi);
      if (size !== 0n && dec(p.positionValue) >= UNIT) await moves(p.coin, size, (dec(p.positionValue) * UNIT) / absB(size));
    }
  const said = dec(flag.expected);
  if (said >= low - 2n * UNIT && said <= high + 2n * UNIT) return true;
  // One such coin and nothing else that moved: what the exchange wrote down has to be a whole step of that coin's price, to the cent, and within a
  // twentieth of the price before. Only where one step is worth a hundred dollars or more, so that no other amount lands on a step by chance.
  const [one] = quiet;
  if (quiet.length !== 1 || low !== high || one.much <= 0n || (one.much * one.step) / UNIT < 100n * UNIT) return false;
  const { much, was, step } = one,
    off = ((said - low) * UNIT) / much,
    price = was + off,
    whole = ((price + step / 2n) / step) * step;
  return absB(off) * 20n < was && absB(((whole - price) * much) / UNIT) <= UNIT / 100n;
}
/**
 * The same account once more, with what it holds, the prices and the exchange's record of it asked within a second or two. A price that moved between two
 * answers of the save is out of it then, so it is held ten times closer: a tenth of a percent and a dollar. What the sum leaves out stays apart here too.
 */
async function fitsNow(flag) {
  const saved = JSON.parse(fs.readFileSync(path.join(dir, flag.file), 'utf8')),
    user = saved.address,
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const ask = async (body) => {
    for (let i = 0; i < 4; i++) {
      const answer = await fetch('https://api.hyperliquid.xyz/info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (answer.ok) return answer.json();
      await pause(5000 * (i + 1));
    }
    throw new Error('no answer');
  };
  const lists = (metaRaw.perpDexs || []).map((one) => one?.name ?? '');
  for (let look = 0; look < 3; look++, await pause(4000)) {
    const [staked, vaults, loans, ...states] = await Promise.all([
      ask({ type: 'delegatorSummary', user }),
      ask({ type: 'userVaultEquities', user }),
      ask({ type: 'borrowLendUserState', user }),
      ...lists.map((dex) => ask({ type: 'clearinghouseState', user, dex })),
    ]);
    const [spot, prices, portfolio] = await Promise.all([
      ask({ type: 'spotClearinghouseState', user }),
      ask({ type: 'spotMetaAndAssetCtxs' }),
      ask({ type: 'portfolio', user }),
    ]);
    const record = {
      ...saved,
      ws: {
        ...saved.ws,
        spotState: { spotState: spot },
        allDexsClearinghouseState: { clearinghouseStates: lists.map((dex, i) => [dex, states[i]]) },
      },
      rest: {
        ...saved.rest,
        spotClearinghouseState: spot,
        clearinghouseState: states[lists.indexOf('')],
        portfolio,
        delegatorSummary: staked,
        userVaultEquities: vaults,
        borrowLendUserState: loans,
      },
    };
    const now = buildOracle(record, buildMetaIndex({ ...metaRaw, spotMetaAndAssetCtxs: prices }));
    if (now.oracleVsPortfolioDiffUsd === null || now.hasUnpricedSpot) continue;
    if (absB(now.oracleVsPortfolioDiffUsd) <= absB(now.portfolioDayWorthUsd ?? 0n) / 1000n + UNIT) return true;
  }
  return false;
}
async function again() {
  const rows = fs
    .readdirSync(SCRATCH)
    .filter((f) => f.endsWith('-free.jsonl'))
    .flatMap((f) =>
      fs
        .readFileSync(path.join(SCRATCH, f), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    );
  const line = new WebSocket('wss://api.hyperliquid.xyz/ws'),
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  let hear = () => {};
  line.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m?.data) hear(m);
  };
  await new Promise((ok, no) => {
    line.onopen = ok;
    line.onerror = () => no(new Error('no line'));
  });
  const done = { settled: 0, leavesOut: 0, finer: 0, notKnown: 0, gone: 0, still: 0 },
    still = [];
  const hip3 = (metaRaw.perpDexs || []).map((d) => d?.name).filter((x) => typeof x === 'string');
  // Who trades without a pause changes something between two messages: six looks in all, and only what fits in none of them is left.
  for (let look = 1, left = rows; look <= 6 && left.length > 0; look++, left = look <= 6 ? still.splice(0) : [])
    for (const row of left) {
      const saved = JSON.parse(fs.readFileSync(path.join(dir, row.file), 'utf8')),
        user = saved.address;
      // What is set aside needs the leverage of every market an order waits in. Where a trade is open the exchange names it with that.
      const held = new Set(
        (saved.ws.allDexsClearinghouseState?.clearinghouseStates ?? []).flatMap(([, d]) => d.assetPositions.map((x) => x.position.coin)),
      );
      const markets = row.aside
        ? opensIn(saved.ws.openOrders?.orders ?? [])
            .filter((coin) => !held.has(coin))
            .slice(0, 90)
        : [row.coin];
      const ask = (coin) => {
        const one = { type: 'activeAssetData', user, coin };
        subs.push(one);
        line.send(JSON.stringify({ method: 'subscribe', subscription: one }));
      };
      const subs = [
        { type: 'allDexsClearinghouseState', user },
        { type: 'spotState', user },
        { type: 'openOrders', user, dex: 'ALL_DEXS' },
        ...markets.map((coin) => ({ type: 'activeAssetData', user, coin })),
      ];
      const now = {},
        live = {};
      let fresh = false,
        is = 'gone',
        last = null,
        finer = null,
        mark = '',
        before = null;
      hear = (m) => {
        if (subs.some((s) => s.type === m.channel) && (m.data.user ?? '').toLowerCase() === user.toLowerCase()) {
          now[m.channel] = m.data;
          if (m.channel === 'activeAssetData') live[m.data.coin] = m.data;
          fresh = true;
        }
      };
      for (const subscription of subs) line.send(JSON.stringify({ method: 'subscribe', subscription }));
      for (const until = Date.now() + 12000; Date.now() < until && is !== 'settled' && is !== 'leavesOut'; await pause(60)) {
        if (!fresh || subs.some((s) => (s.coin ? !live[s.coin] : !now[s.type]))) continue;
        fresh = false;
        const record = {
          address: user,
          ws: { ...saved.ws, ...now },
          activeAssetData: live,
          rest: { userAbstraction: saved.rest?.userAbstraction },
        };
        const venue = new HyperliquidTestnetUserVenue({
          appEnv: 'test',
          fetch: makeMockFetch(record, metaRaw),
          clock: () => new Date(),
          perpDexs: hip3,
          warn: () => {},
        });
        const summary = (await venue.accountSummary({ venueId: venue.venue.id, owner: user, subAccount: null })).value;
        let one;
        if (row.aside) {
          const acct = { venueId: venue.venue.id, owner: user, subAccount: null },
            raw = now.allDexsClearinghouseState,
            orders = now.openOrders.orders ?? [];
          const open = new Set(raw.clearinghouseStates.flatMap(([, d]) => d.assetPositions.map((x) => x.position.coin)));
          // An order in a market that nobody asked for yet: it came after the account was saved.
          const blind = opensIn(orders).filter((coin) => !open.has(coin) && !live[coin]);
          if (blind.length) {
            for (const coin of blind) if (subs.length < 100 && !subs.some((s) => s.coin === coin)) ask(coin);
            continue;
          }
          one = asideBeside({
            raw,
            spot: now.spotState.spotState,
            orders,
            mode: saved.summary.mode,
            metaRaw,
            summary,
            vhOrders: (await venue.openOrders(acct)).value,
            vhPositions: (await venue.positions(acct)).value,
            moved: priceMoves(raw, live),
          });
          if (one.said === null) one = { ...one, app: null };
        } else one = freeBeside(now.allDexsClearinghouseState, live, row.coin, summary, now.openOrders.orders ?? []);
        if (one === null || one === 'anotherCoin') continue;
        last = one;
        is = one.app === null ? 'notKnown' : one.fits ? 'settled' : one.leavesOut ? 'leavesOut' : 'still';
        if (row.aside) continue;
        const named = String(live[row.coin].markPx);
        if (named !== mark) {
          before = mark || null;
          mark = named;
        }
        if (is === 'still' && finerPrice(one, mark, before)) finer = one;
      }
      for (const subscription of subs) line.send(JSON.stringify({ method: 'unsubscribe', subscription }));
      hear = () => {};
      if (is === 'still' && look === 6 && finer) {
        is = 'finer';
        last = finer;
      }
      const over = is === 'settled' || is === 'leavesOut';
      if (over || look === 6) done[is]++;
      if (!over) still.push({ ...row, is, ...(last ? { app: last.app === null ? null : fmtDec(last.app), said: fmtDec(last.said) } : {}) });
      await pause(150);
    }
  line.close();
  for (const row of fs
    .readdirSync(SCRATCH)
    .filter((f) => f.endsWith('-filled.jsonl'))
    .flatMap((f) =>
      fs
        .readFileSync(path.join(SCRATCH, f), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    )) {
    const user = JSON.parse(fs.readFileSync(path.join(dir, row.file), 'utf8')).address;
    const answer = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'userFillsByTime', user, startTime: row.from, endTime: row.until }),
    });
    const fills = answer.ok ? await answer.json() : [];
    // All of its trades up to one of them have to come to what the order said, to the last digit.
    let sum = 0n,
      met = false;
    for (const f of fills.filter((f) => String(f.oid) === String(row.oid)).sort((x, y) => x.time - y.time || x.tid - y.tid)) {
      sum += parseDec(f.sz);
      met ||= sum === parseDec(row.filled);
    }
    done[met ? 'filled' : 'filledWrong'] = (done[met ? 'filled' : 'filledWrong'] ?? 0) + 1;
  }
  for (const row of fs
    .readdirSync(SCRATCH)
    .filter((f) => f.endsWith('-funding.jsonl'))
    .flatMap((f) =>
      fs
        .readFileSync(path.join(SCRATCH, f), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    )) {
    // Only the payment of the hour that fell into the save may be missing, and it has to be the whole difference, to the last digit.
    const saved = JSON.parse(fs.readFileSync(path.join(dir, row.file), 'utf8')),
      hour = Math.floor((saved.wsFinishedAtMs + 60000) / 3600000) * 3600000;
    const answer = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'userFunding', user: saved.address, startTime: hour, endTime: hour + 120000 }),
    });
    const paid = answer.ok ? (await answer.json()).filter((one) => one.delta.coin === row.coin) : [];
    const fits = paid.length === 1 && parseDec(row.app) + parseDec(paid[0].delta.usdc) === parseDec(row.said);
    done[fits ? 'fundingHour' : 'fundingWrong'] = (done[fits ? 'fundingHour' : 'fundingWrong'] ?? 0) + 1;
  }
  for (const flag of fs
    .readdirSync(SCRATCH)
    .filter((f) => f.endsWith('-flags.jsonl'))
    .flatMap((f) =>
      fs
        .readFileSync(path.join(SCRATCH, f), 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    ))
    if (flag.code === 'ORACLE_PORTFOLIO_DISCREPANCY') {
      const how = (await fitsItsMinute(flag)) ? 'recordAtItsPrices' : (await fitsNow(flag)) ? 'recordNow' : null;
      if (how) done[how] = (done[how] ?? 0) + 1;
    }
  fs.writeFileSync(path.join(SCRATCH, 'again.json'), JSON.stringify(done));
  fs.writeFileSync(path.join(SCRATCH, 'again-still.jsonl'), still.map((r) => JSON.stringify(r) + '\n').join(''));
  console.log(JSON.stringify(done));
  process.exit(0);
}
(process.env.AGAIN ? again() : run()).catch((e) => {
  console.log('run failed', e.name, process.env.AGAIN ? e.message : '');
  process.exit(1);
});

/**
 * Bridges INTAFACED's live account/market/history reads (`HurtAccount`, `VenueMarket`, `Depth`, `pastPrices`, `MarketDays`)
 * to the pure BEST CUT engine, reusing `live/risk/impact-adapter.ts`, `live/risk/margin.ts`, and `live/risk/draft-impact.ts`.
 *
 * Defaults to `basis: 'worst-day'` (the worst single day the pool's coins had together in the past year,
 * matching ONE LINE's `base/worst-day.ts`), while also exposing `'worst-week'` and `'ordinary-week'` for
 * REPLAY's 3-way real-account comparison.
 */
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { HurtAccount } from '../../../../features/trade/risk/hurt.ts';
import type { Draft, MarketId, Time } from '../../../plug.ts';
import type { Facts, Line, Speaker } from '../../../plug/lines.ts';
import type { Depth } from '../../orders/cost.ts';
import {
  parseDec,
  prepareCutContext,
  SCALE,
  type CrashScenario,
  type ImpactAccount,
  type ImpactMarket,
  type ImpactPosition,
} from '../../risk/draft-impact.ts';
import { buildImpactAccount, type ImpactVenueMarket } from '../../risk/impact-adapter.ts';
import { marginOnTheWay } from '../../risk/margin.ts';
import {
  barsFromPastPrices,
  barsFromVenueCandles,
  historicalMove,
  type DailyPriceBar,
  type FallBasis,
  type HistoricalMoveOptions,
  type HistoricalMoveSources,
  type MarketHistory,
  type OrdinaryFallOptions,
  type OrdinaryFallResult,
  type PastDailyPrices,
  type VenueDailyCandle,
} from './ordinary-fall.ts';
import {
  findBestCut,
  poolLiquidationDrop,
  poolLiquidationDropForCuts,
  type BestCutOptions,
  type BestCutResult,
  type PoolDropBenefit,
} from './solver.ts';
import { bestCutLine, reviewCutSentence, type CutWordsOptions, type FallLabel } from './words.ts';

export interface LiveCutInputs {
  readonly account: HurtAccount;
  readonly venueMarkets: readonly ImpactVenueMarket[] | null;
  /** Per-market live L2 books when available. Missing markets price conservatively at mark. */
  readonly booksBySymbol?: ReadonlyMap<MarketId, Depth | null>;
  readonly platformFeeBps?: string | null;
  /** Daily OHLC bars over the past year (preferred: from `market.pastPrices("SYMBOL 1d")`). */
  readonly dailyBars?: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null;
  /** Raw `pastPrices("SYMBOL 1d")` entries when not pre-parsed into `DailyPriceBar[]`. */
  readonly pastDailyBySymbol?: Readonly<Record<MarketId, PastDailyPrices | readonly VenueDailyCandle[]>> | null;
  /** Close-only fallback daily histories (from `everyDay` / `MarketDays` or `MarketHistory`). */
  readonly marketDays?: Readonly<Record<MarketId, MarketDays>> | null;
  readonly history?: Readonly<Record<MarketId, MarketHistory>> | null;
  /** Historical measure to evaluate (default `'worst-day'`). */
  readonly basis?: FallBasis;
  /** Optional explicit crash scenario (overrides historical extraction, e.g. for tests/REPLAY). */
  readonly scenario?: CrashScenario | null;
  readonly fallLabel?: FallLabel | null;
  /** Markets that are halted/closed or waiting on an unanswered order (same rule as `dangers.ts`). */
  readonly blockedSymbols?: ReadonlySet<MarketId>;
  readonly now: Time;
  readonly fallOptions?: OrdinaryFallOptions & Partial<HistoricalMoveOptions>;
  readonly cutOptions?: Omit<BestCutOptions, 'blockedSymbols'>;
  readonly quietOnUnknown?: boolean;
}

export interface LiveCutAssessment {
  readonly fall: OrdinaryFallResult | null;
  readonly cut: BestCutResult;
  readonly benefit: PoolDropBenefit | null;
  readonly reviewWords: string | null;
  readonly line: Line | null;
}

function poolKeyForPosition(mode: ImpactAccount['mode'], pos: ImpactPosition, mkt: ImpactMarket | undefined): string {
  if (pos.marginMode === 'isolated') return `own:${pos.symbol}:${pos.side}`;
  if (mode === 'standard') {
    const dex = mkt?.dex ?? '';
    return dex === '' ? 'shared:USDC' : `shared:dex:${dex}`;
  }
  return `shared:${mkt?.collateralAsset ?? 'USDC'}`;
}

function resolveDailyBars(
  dailyBars: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null | undefined,
  pastDailyBySymbol: Readonly<Record<MarketId, PastDailyPrices | readonly VenueDailyCandle[]>> | null | undefined,
): Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null {
  if (dailyBars) return dailyBars;
  if (!pastDailyBySymbol) return null;
  const out: Record<MarketId, readonly DailyPriceBar[]> = {};
  for (const [sym, raw] of Object.entries(pastDailyBySymbol)) {
    out[sym] = 'from' in raw ? barsFromPastPrices(raw) : barsFromVenueCandles(raw);
  }
  return out;
}

interface PoolEvaluation {
  readonly poolKey: string;
  readonly fall: OrdinaryFallResult;
  readonly cut: BestCutResult;
  readonly scenario: CrashScenario | null;
  readonly fallLabel: FallLabel | null;
}

/**
 * Evaluate each distinct margin pool against the historical move of the coins THAT SHARE THAT POOL.
 * When all open trades share one pool (the common case), this runs once across the whole account.
 * When an account holds both a cross pool and an isolated position, the isolated trade is evaluated
 * against its own coin's worst day rather than being diluted by unrelated cross positions.
 */
function solveByPoolHistory(
  account: ImpactAccount,
  sources: HistoricalMoveSources,
  moveOptions: HistoricalMoveOptions,
  cutOptions: BestCutOptions,
): {
  readonly fall: OrdinaryFallResult | null;
  readonly cut: BestCutResult;
  readonly scenario: CrashScenario | null;
  readonly fallLabel: FallLabel | null;
} {
  const mktBySym = new Map(account.markets.map((m) => [m.symbol, m]));
  const groups = new Map<string, ImpactPosition[]>();
  for (const p of account.positions) {
    const sz = parseDec(p.size);
    if (sz === null || sz <= 0n) continue;
    const key = poolKeyForPosition(account.mode, p, mktBySym.get(p.symbol));
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }

  if (groups.size === 0) {
    return { fall: { status: 'none' }, cut: { status: 'safe', pools: [] }, scenario: null, fallLabel: null };
  }

  const evals: PoolEvaluation[] = [];
  for (const [poolKey, members] of groups) {
    const shared = !poolKey.startsWith('own:');
    const memberSyms = new Set(members.map((m) => m.symbol));
    const extraSymbols = shared
      ? account.orders
          .filter((o) => !o.reduceOnly && !o.waitsForEntry && !memberSyms.has(o.symbol))
          .filter((o) => {
            const mkt = mktBySym.get(o.symbol);
            if (!mkt || mkt.kind !== 'perp') return false;
            const key =
              account.mode === 'standard' ? (mkt.dex === '' ? 'shared:USDC' : `shared:dex:${mkt.dex}`) : `shared:${mkt.collateralAsset}`;
            return key === poolKey;
          })
          .map((o) => ({ symbol: o.symbol, mark: mktBySym.get(o.symbol)?.mark ?? null }))
      : [];

    const fall = historicalMove(
      members.map((p) => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        mark: p.markPrice ?? mktBySym.get(p.symbol)?.mark ?? null,
      })),
      sources,
      { ...moveOptions, extraSymbols },
    );

    if (fall.status === 'none' || fall.status === 'calm') {
      evals.push({ poolKey, fall, cut: { status: 'safe', pools: [] }, scenario: null, fallLabel: null });
      continue;
    }
    if (fall.status === 'unknown') {
      evals.push({
        poolKey,
        fall,
        cut: { status: 'unknown', reasons: [fall.reason], pools: [] },
        scenario: null,
        fallLabel: null,
      });
      continue;
    }

    // Scope positions to this pool when solving per-pool history so cross orders/isolated pools remain exact.
    const poolAccount: ImpactAccount =
      groups.size === 1
        ? account
        : {
            ...account,
            positions: shared
              ? account.positions.filter((p) => {
                  const k = poolKeyForPosition(account.mode, p, mktBySym.get(p.symbol));
                  if (k === poolKey) return true;
                  // Keep isolated positions that share the same cross collateral pool so isoDrain orders stay exact.
                  if (p.marginMode === 'isolated') {
                    const mkt = mktBySym.get(p.symbol);
                    if (mkt && mkt.kind === 'perp') {
                      const ck =
                        account.mode === 'standard'
                          ? mkt.dex === ''
                            ? 'shared:USDC'
                            : `shared:dex:${mkt.dex}`
                          : `shared:${mkt.collateralAsset}`;
                      return ck === poolKey;
                    }
                  }
                  return false;
                })
              : members,
          };

    // Only keep results belonging to `poolKey` (an isolated member carried along for isoDrain is solved in its own group).
    const rawCut = findBestCut(poolAccount, fall.scenario, cutOptions);
    const ownPoolRes = rawCut.pools.find((r) => r.poolKey === poolKey);
    let scopedCut: BestCutResult = rawCut;
    if (groups.size > 1 && ownPoolRes) {
      if (ownPoolRes.status === 'cut') scopedCut = { status: 'cut', best: ownPoolRes.plan, pools: [ownPoolRes] };
      else if (ownPoolRes.status === 'safe') scopedCut = { status: 'safe', pools: [ownPoolRes] };
      else if (ownPoolRes.status === 'unknown') scopedCut = { status: 'unknown', reasons: [ownPoolRes.reason], pools: [ownPoolRes] };
      else if (ownPoolRes.status === 'blocked')
        scopedCut = {
          status: 'blocked',
          reason: ownPoolRes.reason,
          stake: ownPoolRes.stake,
          symbols: ownPoolRes.symbols,
          pools: [ownPoolRes],
        };
      else
        scopedCut = {
          status: 'cannot_survive',
          reason: ownPoolRes.reason,
          stake: ownPoolRes.stake,
          symbols: ownPoolRes.symbols,
          pools: [ownPoolRes],
        };
    }

    evals.push({
      poolKey,
      fall,
      cut: scopedCut,
      scenario: fall.scenario,
      fallLabel: {
        headlineMove: fall.headlineMove,
        direction: fall.direction,
        basis: fall.basis,
        dateMs: fall.windowStartMs,
      },
    });
  }

  if (evals.length === 1) {
    const only = evals[0]!;
    return { fall: only.fall, cut: only.cut, scenario: only.scenario, fallLabel: only.fallLabel };
  }

  const allPools = evals.flatMap((e) => e.cut.pools);
  const cutWinners = evals
    .filter((e): e is PoolEvaluation & { cut: Extract<BestCutResult, { status: 'cut' }> } => e.cut.status === 'cut')
    .sort((a, b) => {
      const sa = parseDec(a.cut.best.stake) ?? 0n;
      const sb = parseDec(b.cut.best.stake) ?? 0n;
      if (sa !== sb) return sb > sa ? 1 : -1;
      return a.poolKey < b.poolKey ? -1 : a.poolKey > b.poolKey ? 1 : 0;
    });
  if (cutWinners.length > 0) {
    const win = cutWinners[0]!;
    return {
      fall: win.fall,
      cut: { status: 'cut', best: win.cut.best, pools: allPools },
      scenario: win.scenario,
      fallLabel: win.fallLabel,
    };
  }

  const unknowns = evals.filter((e) => e.cut.status === 'unknown');
  if (unknowns.length > 0) {
    const first = unknowns[0]!;
    const reasons = unknowns.flatMap((u) => (u.cut.status === 'unknown' ? u.cut.reasons : []));
    return { fall: first.fall, cut: { status: 'unknown', reasons, pools: allPools }, scenario: null, fallLabel: null };
  }

  const blocked = evals
    .filter((e): e is PoolEvaluation & { cut: Extract<BestCutResult, { status: 'blocked' }> } => e.cut.status === 'blocked')
    .sort((a, b) => ((parseDec(b.cut.stake) ?? 0n) > (parseDec(a.cut.stake) ?? 0n) ? 1 : -1));
  if (blocked.length > 0) {
    const top = blocked[0]!;
    return {
      fall: top.fall,
      cut: { status: 'blocked', reason: top.cut.reason, stake: top.cut.stake, symbols: top.cut.symbols, pools: allPools },
      scenario: top.scenario,
      fallLabel: top.fallLabel,
    };
  }

  const impossible = evals
    .filter((e): e is PoolEvaluation & { cut: Extract<BestCutResult, { status: 'cannot_survive' }> } => e.cut.status === 'cannot_survive')
    .sort((a, b) => ((parseDec(b.cut.stake) ?? 0n) > (parseDec(a.cut.stake) ?? 0n) ? 1 : -1));
  if (impossible.length > 0) {
    const top = impossible[0]!;
    return {
      fall: top.fall,
      cut: { status: 'cannot_survive', reason: top.cut.reason, stake: top.cut.stake, symbols: top.cut.symbols, pools: allPools },
      scenario: top.scenario,
      fallLabel: top.fallLabel,
    };
  }

  return { fall: evals[0]!.fall, cut: { status: 'safe', pools: allPools }, scenario: null, fallLabel: null };
}

/**
 * Pure end-to-end BEST CUT assessment from INTAFACED's live `HurtAccount` + `VenueMarket` + 1-year daily OHLC.
 * Reuses `impact-adapter.ts` (`buildImpactAccount`), `draft-impact.ts` (crash walk + pricing), and
 * cross-checks `margin.ts` (`marginOnTheWay`).
 */
export function assessLiveBestCut(inputs: LiveCutInputs): LiveCutAssessment {
  if (inputs.account.positions.length === 0) {
    return { fall: { status: 'none' }, cut: { status: 'safe', pools: [] }, benefit: null, reviewWords: null, line: null };
  }

  if (inputs.account.mode === 'portfolio_margin' || inputs.account.mode === null) {
    const reason =
      inputs.account.mode === 'portfolio_margin'
        ? 'Portfolio margin accounts can’t be modeled from USDC alone.'
        : 'Account margin mode is unknown.';
    const cut: BestCutResult = { status: 'unknown', reasons: [reason], pools: [] };
    return {
      fall: null,
      cut,
      benefit: null,
      reviewWords: null,
      line: bestCutLine(cut, { quietOnUnknown: inputs.quietOnUnknown === true }),
    };
  }
  if (inputs.account.orders === null) {
    const cut: BestCutResult = { status: 'unknown', reasons: ['Open orders could not be read.'], pools: [] };
    return {
      fall: null,
      cut,
      benefit: null,
      reviewWords: null,
      line: bestCutLine(cut, { quietOnUnknown: inputs.quietOnUnknown === true }),
    };
  }

  const impactAccount: ImpactAccount = buildImpactAccount({
    account: inputs.account,
    venueMarkets: inputs.venueMarkets,
    tradingWithdrawable: null,
    safeOutsideCash: null,
    platformFeeBps: inputs.platformFeeBps ?? null,
    bills: [],
    draftBook: null,
    draftMarketId: '',
    ...(inputs.booksBySymbol ? { booksBySymbol: inputs.booksBySymbol } : {}),
    now: inputs.now,
  });

  const cutOptions: BestCutOptions = {
    ...inputs.cutOptions,
    ...(inputs.blockedSymbols ? { blockedSymbols: inputs.blockedSymbols } : {}),
  };

  let fall: OrdinaryFallResult | null = null;
  let cut: BestCutResult;
  let winningScenario: CrashScenario | null = null;
  let fallLabel: FallLabel | null = inputs.fallLabel ?? null;

  if (inputs.scenario) {
    winningScenario = inputs.scenario;
    cut = findBestCut(impactAccount, inputs.scenario, cutOptions);
  } else {
    const dailyBars = resolveDailyBars(inputs.dailyBars, inputs.pastDailyBySymbol);
    const solved = solveByPoolHistory(
      impactAccount,
      {
        dailyBars,
        marketDays: inputs.marketDays ?? null,
        history: inputs.history ?? null,
      },
      {
        basis: inputs.basis ?? 'worst-day',
        now: inputs.now,
        ...inputs.fallOptions,
      },
      cutOptions,
    );
    fall = solved.fall;
    cut = solved.cut;
    winningScenario = solved.scenario;
    fallLabel = solved.fallLabel;
  }

  // Cross-check `marginOnTheWay` (`live/risk/margin.ts`) when a scenario was evaluated and judged safe.
  if (cut.status === 'safe' && winningScenario) {
    const marginCheck = marginOnTheWay(inputs.account, winningScenario.prices);
    for (const [, state] of marginCheck) {
      if (state.is === 'runs out') {
        const unk: BestCutResult = {
          status: 'unknown',
          reasons: ['Margin safety could not be reconciled across waiting orders.'],
          pools: cut.pools,
        };
        return {
          fall,
          cut: unk,
          benefit: null,
          reviewWords: null,
          line: bestCutLine(unk, { fall: fallLabel, quietOnUnknown: inputs.quietOnUnknown === true }),
        };
      }
    }
  }

  const benefit = cut.status === 'cut' && winningScenario ? poolLiquidationDrop(impactAccount, winningScenario, cut.best) : null;
  const reviewWords = cut.status === 'cut' ? reviewCutSentence(cut.best, benefit) : null;
  const line = bestCutLine(cut, { fall: fallLabel, benefit, quietOnUnknown: inputs.quietOnUnknown === true });
  return { fall, cut, benefit, reviewWords, line };
}

/**
 * Headless pure entry point for REPLAY (no person, no UI, no network):
 * pass an `ImpactAccount` + either a `CrashScenario`, daily OHLC bars (`dailyBars`), or `MarketHistory`,
 * and select `basis: 'worst-day' | 'worst-week' | 'ordinary-week'` (defaults to `'worst-day'`).
 */
export function evaluateBestCutHeadless(input: {
  readonly account: ImpactAccount;
  readonly basis?: FallBasis;
  readonly now?: Time;
  readonly scenario?: CrashScenario | null;
  readonly dailyBars?: Readonly<Record<MarketId, readonly DailyPriceBar[]>> | null;
  readonly history?: Readonly<Record<MarketId, MarketHistory>> | null;
  readonly fallLabel?: FallLabel | null;
  readonly fallOptions?: OrdinaryFallOptions & Partial<HistoricalMoveOptions>;
  readonly cutOptions?: BestCutOptions;
  readonly wordsOptions?: Omit<CutWordsOptions, 'fall' | 'benefit'>;
}): LiveCutAssessment {
  if (input.account.positions.length === 0) {
    return { fall: { status: 'none' }, cut: { status: 'safe', pools: [] }, benefit: null, reviewWords: null, line: null };
  }

  let fall: OrdinaryFallResult | null = null;
  let cut: BestCutResult;
  let winningScenario: CrashScenario | null = null;
  let fallLabel: FallLabel | null = input.fallLabel ?? null;

  if (input.scenario) {
    winningScenario = input.scenario;
    cut = findBestCut(input.account, input.scenario, input.cutOptions);
  } else {
    const solved = solveByPoolHistory(
      input.account,
      {
        dailyBars: input.dailyBars ?? null,
        history: input.history ?? null,
      },
      {
        basis: input.basis ?? 'worst-day',
        ...(input.now !== undefined ? { now: input.now } : {}),
        ...input.fallOptions,
      },
      input.cutOptions ?? {},
    );
    fall = solved.fall;
    cut = solved.cut;
    winningScenario = solved.scenario;
    fallLabel = solved.fallLabel;
  }

  const benefit = cut.status === 'cut' && winningScenario ? poolLiquidationDrop(input.account, winningScenario, cut.best) : null;
  const reviewWords = cut.status === 'cut' ? reviewCutSentence(cut.best, benefit) : null;
  const line = bestCutLine(cut, { ...input.wordsOptions, fall: fallLabel, benefit });
  return { fall, cut, benefit, reviewWords, line };
}

/**
 * Pure `Speaker` adapter for `live/lines/index.ts`.
 * Optional `onAssessment` hook lets `createLines` cache the active cut's review sentence without re-solving on Review.
 */
export function makeCutSpeaker(
  readInputs: (facts: Facts) => LiveCutInputs | null,
  onAssessment?: (assessment: LiveCutAssessment | null) => void,
): Speaker {
  return (facts: Facts): Line | null => {
    if (facts.mode === 'watching') {
      onAssessment?.(null);
      return null;
    }
    const inputs = readInputs(facts);
    if (!inputs) {
      onAssessment?.(null);
      return null;
    }
    const assessed = assessLiveBestCut(inputs);
    onAssessment?.(assessed);
    return assessed.line;
  };
}

/**
 * Compute the exact plain review sentence ("Now an 8.8% drop force-sells SOL. After this, a 24.8% drop does.")
 * directly for ANY `close` or `close all` draft against the live account & past-year worst day.
 *
 * Immune to live mark-price ticks between button click and venue review round-trip, and works identically
 * on Home, Desk, Phone, and 20s review auto-refreshes. Returns `null` when the touched pool is calm/safe
 * or history isn't loaded yet.
 */
export function reviewCutForDraft(inputs: LiveCutInputs, draft: Draft): string | null {
  if (draft.do !== 'close' && draft.do !== 'close all') return null;
  if (inputs.account.positions.length === 0) return null;
  if (inputs.account.mode === 'portfolio_margin' || inputs.account.mode === null || inputs.account.orders === null) return null;

  const impactAccount: ImpactAccount = buildImpactAccount({
    account: inputs.account,
    venueMarkets: inputs.venueMarkets,
    tradingWithdrawable: null,
    safeOutsideCash: null,
    platformFeeBps: inputs.platformFeeBps ?? null,
    bills: [],
    draftBook: null,
    draftMarketId: '',
    ...(inputs.booksBySymbol ? { booksBySymbol: inputs.booksBySymbol } : {}),
    now: inputs.now,
  });

  const mktBySym = new Map(impactAccount.markets.map((m) => [m.symbol, m]));
  const cutsByPool = new Map<string, { cuts: Map<MarketId, bigint>; members: ImpactPosition[] }>();

  const posByPool = new Map<string, ImpactPosition[]>();
  for (const p of impactAccount.positions) {
    const sz = parseDec(p.size);
    if (sz === null || sz <= 0n) continue;
    const key = poolKeyForPosition(impactAccount.mode, p, mktBySym.get(p.symbol));
    const list = posByPool.get(key) ?? [];
    list.push(p);
    posByPool.set(key, list);
  }

  const cutQtyFor = (p: ImpactPosition, rawShare: string | undefined): bigint => {
    const absSize = parseDec(p.size);
    if (absSize === null || absSize <= 0n) return 0n;
    const share = rawShare === undefined ? SCALE : (parseDec(rawShare) ?? 0n);
    if (share <= 0n) return 0n;
    if (share >= SCALE) return absSize;
    const lot = parseDec(mktBySym.get(p.symbol)?.lotSize);
    const raw = (absSize * share) / SCALE;
    if (lot !== null && lot > 0n) return (raw / lot) * lot;
    return raw;
  };

  if (draft.do === 'close') {
    const pos = impactAccount.positions.find((p) => p.symbol === draft.market);
    if (!pos) return null;
    const q = cutQtyFor(pos, draft.share);
    if (q <= 0n) return null;
    const key = poolKeyForPosition(impactAccount.mode, pos, mktBySym.get(pos.symbol));
    const members = posByPool.get(key);
    if (!members || members.length === 0) return null;
    cutsByPool.set(key, { cuts: new Map([[pos.symbol, q]]), members });
  } else {
    const onlySet = draft.only ? new Set(draft.only) : null;
    const exceptSet = draft.except ? new Set(draft.except) : null;
    for (const [key, members] of posByPool) {
      const cuts = new Map<MarketId, bigint>();
      for (const p of members) {
        if (onlySet && !onlySet.has(p.symbol)) continue;
        if (exceptSet && exceptSet.has(p.symbol)) continue;
        const q = cutQtyFor(p, draft.share);
        if (q > 0n) cuts.set(p.symbol, q);
      }
      if (cuts.size > 0) cutsByPool.set(key, { cuts, members });
    }
  }

  if (cutsByPool.size === 0) return null;

  const dailyBars = resolveDailyBars(inputs.dailyBars, inputs.pastDailyBySymbol);
  const sources: HistoricalMoveSources = {
    dailyBars,
    marketDays: inputs.marketDays ?? null,
    history: inputs.history ?? null,
  };

  let best: { stake: bigint; sentence: string } | null = null;
  for (const [poolKey, { cuts, members }] of cutsByPool) {
    const shared = !poolKey.startsWith('own:');
    const memberSyms = new Set(members.map((m) => m.symbol));
    const extraSymbols = shared
      ? impactAccount.orders
          .filter((o) => !o.reduceOnly && !o.waitsForEntry && !memberSyms.has(o.symbol))
          .filter((o) => {
            const mkt = mktBySym.get(o.symbol);
            if (!mkt || mkt.kind !== 'perp') return false;
            const key =
              impactAccount.mode === 'standard'
                ? mkt.dex === ''
                  ? 'shared:USDC'
                  : `shared:dex:${mkt.dex}`
                : `shared:${mkt.collateralAsset}`;
            return key === poolKey;
          })
          .map((o) => ({ symbol: o.symbol, mark: mktBySym.get(o.symbol)?.mark ?? null }))
      : [];

    const scenario =
      inputs.scenario ??
      (() => {
        const fall = historicalMove(
          members.map((p) => ({
            symbol: p.symbol,
            side: p.side,
            size: p.size,
            mark: p.markPrice ?? mktBySym.get(p.symbol)?.mark ?? null,
          })),
          sources,
          { basis: inputs.basis ?? 'worst-day', now: inputs.now, ...inputs.fallOptions, extraSymbols },
        );
        return fall.status === 'fall' ? fall.scenario : null;
      })();
    if (!scenario) continue;

    const ctx = prepareCutContext(impactAccount, scenario);
    const pool = ctx.pools.get(poolKey);
    if (!ctx.modeSupported || !pool || pool.unknownEquity || pool.equity === null) continue;
    if (!pool.liquidatedInMove && !pool.liquidatedByHorizon) continue;

    const benefit = poolLiquidationDropForCuts(impactAccount, scenario, poolKey, cuts);
    if (!benefit) continue;
    const savesSymbols = pool.liquidatedSymbols.size > 0 ? [...pool.liquidatedSymbols].sort() : members.map((m) => m.symbol).sort();
    const sentence = reviewCutSentence(savesSymbols, benefit);
    if (!sentence) continue;

    const stake = pool.equity > 0n ? pool.equity : 1n;
    if (best === null || stake > best.stake) {
      best = { stake, sentence };
    }
  }

  return best?.sentence ?? null;
}

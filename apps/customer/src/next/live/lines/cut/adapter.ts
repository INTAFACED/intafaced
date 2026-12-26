/**
 * Bridges INTAFACED's live account/market/history reads (`HurtAccount`, `VenueMarket`, `Depth`, `MarketDays`)
 * to the pure BEST CUT engine, reusing `live/risk/impact-adapter.ts`, `live/risk/margin.ts`, and `live/risk/dangers.ts`.
 *
 * Also exposes `cutSpeaker` for `live/lines/index.ts` and a pure headless entry point for REPLAY.
 */
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { HurtAccount } from '../../../../features/trade/risk/hurt.ts';
import type { MarketId, Time } from '../../../plug.ts';
import type { Facts, Line, Speaker } from '../../../plug/lines.ts';
import type { Depth } from '../../orders/cost.ts';
import type { CrashScenario, ImpactAccount } from '../../risk/draft-impact.ts';
import { buildImpactAccount, type ImpactVenueMarket } from '../../risk/impact-adapter.ts';
import { marginOnTheWay } from '../../risk/margin.ts';
import {
  historyFromMarketDays,
  ordinaryFall,
  type MarketHistory,
  type OrdinaryFallOptions,
  type OrdinaryFallResult,
} from './ordinary-fall.ts';
import { findBestCut, type BestCutOptions, type BestCutResult } from './solver.ts';
import { bestCutLine, type CutWordsOptions, type FallLabel } from './words.ts';

export interface LiveCutInputs {
  readonly account: HurtAccount;
  readonly venueMarkets: readonly ImpactVenueMarket[] | null;
  /** Per-market live L2 books when available. Missing markets price conservatively at mark. */
  readonly booksBySymbol?: ReadonlyMap<MarketId, Depth | null>;
  readonly platformFeeBps?: string | null;
  /** Daily price histories (from `everyDay` / `MarketDays` or `MarketHistory`). */
  readonly marketDays?: Readonly<Record<MarketId, MarketDays>> | null;
  readonly history?: Readonly<Record<MarketId, MarketHistory>> | null;
  /** Optional explicit crash scenario (overrides historical ordinary-week extraction, e.g. for REPLAY). */
  readonly scenario?: CrashScenario | null;
  readonly fallLabel?: FallLabel | null;
  /** Markets that are halted/closed or waiting on an unanswered order (same rule as `dangers.ts`). */
  readonly blockedSymbols?: ReadonlySet<MarketId>;
  readonly now: Time;
  readonly fallOptions?: OrdinaryFallOptions;
  readonly quietOnUnknown?: boolean;
}

export interface LiveCutAssessment {
  readonly fall: OrdinaryFallResult | null;
  readonly cut: BestCutResult;
  readonly line: Line | null;
}

/**
 * Pure end-to-end BEST CUT assessment from INTAFACED's live `HurtAccount` + `VenueMarket` + `MarketDays`.
 * Reuses `impact-adapter.ts` (`buildImpactAccount`), `draft-impact.ts` (crash walk + pricing), and
 * cross-checks `margin.ts` (`marginOnTheWay`) for doubtful stops (limit/server stops).
 */
export function assessLiveBestCut(inputs: LiveCutInputs): LiveCutAssessment {
  if (inputs.account.positions.length === 0) {
    return { fall: { status: 'none' }, cut: { status: 'safe', pools: [] }, line: null };
  }

  // Honest unknown when account mode is unsupported or orders couldn't be read.
  if (inputs.account.mode === 'portfolio_margin' || inputs.account.mode === null) {
    const reason =
      inputs.account.mode === 'portfolio_margin'
        ? 'Portfolio margin accounts can’t be modeled from USDC alone.'
        : 'Account margin mode is unknown.';
    const cut: BestCutResult = { status: 'unknown', reasons: [reason], pools: [] };
    return { fall: null, cut, line: bestCutLine(cut, { quietOnUnknown: inputs.quietOnUnknown === true }) };
  }
  if (inputs.account.orders === null) {
    const cut: BestCutResult = { status: 'unknown', reasons: ['Open orders could not be read.'], pools: [] };
    return { fall: null, cut, line: bestCutLine(cut, { quietOnUnknown: inputs.quietOnUnknown === true }) };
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

  let scenario: CrashScenario;
  let fall: OrdinaryFallResult | null = null;
  let fallLabel: FallLabel | null = inputs.fallLabel ?? null;

  if (inputs.scenario) {
    scenario = inputs.scenario;
  } else {
    const history = inputs.history ?? (inputs.marketDays ? historyFromMarketDays(inputs.marketDays) : null);
    const extraSymbols = (inputs.account.orders ?? [])
      .filter((o) => !o.reduceOnly && !inputs.account.positions.some((p) => p.symbol === o.symbol))
      .map((o) => {
        const mkt = impactAccount.markets.find((m) => m.symbol === o.symbol);
        return { symbol: o.symbol, mark: mkt?.mark ?? null };
      });
    fall = ordinaryFall(
      impactAccount.positions.map((p) => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        mark: p.markPrice ?? impactAccount.markets.find((m) => m.symbol === p.symbol)?.mark ?? null,
      })),
      history,
      { ...inputs.fallOptions, extraSymbols },
    );
    if (fall.status === 'none' || fall.status === 'calm') {
      return { fall, cut: { status: 'safe', pools: [] }, line: null };
    }
    if (fall.status === 'unknown') {
      const cut: BestCutResult = { status: 'unknown', reasons: [fall.reason], pools: [] };
      return { fall, cut, line: bestCutLine(cut, { quietOnUnknown: inputs.quietOnUnknown === true }) };
    }
    scenario = fall.scenario;
    fallLabel = { headlineMove: fall.headlineMove, direction: fall.direction };
  }

  const cut = findBestCut(impactAccount, scenario, inputs.blockedSymbols ? { blockedSymbols: inputs.blockedSymbols } : {});

  // Cross-check `marginOnTheWay` (`live/risk/margin.ts`): if `margin.ts` reports a pool as `'unknown'` due to
  // missing data that `findBestCut` somehow called `'safe'`, never hide that uncertainty.
  if (cut.status === 'safe') {
    const marginCheck = marginOnTheWay(inputs.account, scenario.prices);
    for (const [, state] of marginCheck) {
      if (state.is === 'runs out') {
        // Reconciled conservatively: `draft-impact.ts` already includes fees + conservative stops, so if `margin.ts`
        // sees a liquidation (e.g. via a waitsForEntry child stop) that wasn't flagged, surface honestly as unknown.
        const unk: BestCutResult = {
          status: 'unknown',
          reasons: ['Margin safety could not be reconciled across waiting orders.'],
          pools: cut.pools,
        };
        return { fall, cut: unk, line: bestCutLine(unk, { fall: fallLabel, quietOnUnknown: inputs.quietOnUnknown === true }) };
      }
    }
  }

  const line = bestCutLine(cut, { fall: fallLabel, quietOnUnknown: inputs.quietOnUnknown === true });
  return { fall, cut, line };
}

/**
 * Headless pure entry point for REPLAY (no person, no UI, no network):
 * pass an `ImpactAccount` + either a `CrashScenario` or aligned `MarketHistory` and get back exact `BestCutResult` + `Line | null`.
 */
export function evaluateBestCutHeadless(input: {
  readonly account: ImpactAccount;
  readonly scenario?: CrashScenario | null;
  readonly history?: Readonly<Record<MarketId, MarketHistory>> | null;
  readonly fallLabel?: FallLabel | null;
  readonly fallOptions?: OrdinaryFallOptions;
  readonly cutOptions?: BestCutOptions;
  readonly wordsOptions?: Omit<CutWordsOptions, 'fall'>;
}): LiveCutAssessment {
  if (input.account.positions.length === 0) {
    return { fall: { status: 'none' }, cut: { status: 'safe', pools: [] }, line: null };
  }

  let scenario: CrashScenario;
  let fall: OrdinaryFallResult | null = null;
  let fallLabel: FallLabel | null = input.fallLabel ?? null;

  if (input.scenario) {
    scenario = input.scenario;
  } else {
    const extraSymbols = input.account.orders
      .filter((o) => !o.reduceOnly && !o.waitsForEntry && !input.account.positions.some((p) => p.symbol === o.symbol))
      .map((o) => {
        const mkt = input.account.markets.find((m) => m.symbol === o.symbol);
        return { symbol: o.symbol, mark: mkt?.mark ?? null };
      });
    fall = ordinaryFall(
      input.account.positions.map((p) => ({
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        mark: p.markPrice ?? input.account.markets.find((m) => m.symbol === p.symbol)?.mark ?? null,
      })),
      input.history,
      { ...input.fallOptions, extraSymbols },
    );
    if (fall.status === 'none' || fall.status === 'calm') {
      return { fall, cut: { status: 'safe', pools: [] }, line: null };
    }
    if (fall.status === 'unknown') {
      const cut: BestCutResult = { status: 'unknown', reasons: [fall.reason], pools: [] };
      return { fall, cut, line: bestCutLine(cut, input.wordsOptions) };
    }
    scenario = fall.scenario;
    fallLabel = { headlineMove: fall.headlineMove, direction: fall.direction };
  }

  const cut = findBestCut(input.account, scenario, input.cutOptions);
  const line = bestCutLine(cut, { ...input.wordsOptions, fall: fallLabel });
  return { fall, cut, line };
}

/**
 * Pure `Speaker` adapter for `live/lines/index.ts`.
 * Reads `facts.bestCut` when pre-populated by the live store or REPLAY; stays silent when positions are empty or unread.
 */
export function makeCutSpeaker(readInputs: (facts: Facts) => LiveCutInputs | null): Speaker {
  return (facts: Facts): Line | null => {
    if (facts.mode === 'watching') return null;
    const inputs = readInputs(facts);
    if (!inputs) return null;
    return assessLiveBestCut(inputs).line;
  };
}

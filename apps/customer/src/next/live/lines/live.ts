/**
 * Live wiring for `plug.lines`: reads the existing live feeds once, runs the registered speakers through `pick`,
 * persists silence & one-time offer state per account, and dispatches background-tab urgent notices when permitted.
 *
 * Behind the off-by-default switch `one-line`: when off, subscribes to nothing and returns `still(null)`.
 */
import type { MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { HurtAccount } from '../../../features/trade/risk/hurt.ts';
import {
  bestCutOn,
  chooseLine,
  EMPTY_SILENCE,
  isDraft,
  isMoneyMove,
  oneLineOn,
  recordDismiss,
  recordIgnore,
  urgencyOf,
} from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import type {
  Account,
  Bill,
  Change,
  Danger,
  Dec,
  Draft,
  Fill,
  Hold,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  Position,
  Preview,
  Quote,
  Time,
  Trade,
} from '../../plug.ts';
import type { Facts, Line, Lines, MoneyMove, Silence, Speaker, WorstDayMove } from '../../plug/lines.ts';
import type { Way } from '../../plug/markets.ts';
import type { Gap, Place } from '../../plug/money.ts';
import type { Rules } from '../../plug/rest.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import type { Depth } from '../orders/cost.ts';
import type { ImpactVenueMarket } from '../risk/impact-adapter.ts';
import { derive, has, type Answer, type Get, type Store } from '../store.ts';
import { makeCutSpeaker, reviewCutForDraft, type LiveCutInputs } from './cut/adapter.ts';
import {
  barsFromPastPrices,
  barsFromVenueCandles,
  type DailyPriceBar,
  type PastDailyPrices,
  type VenueDailyCandle,
} from './cut/ordinary-fall.ts';
import { SPEAKERS } from './speakers.ts';
import {
  deliverBrowserNotice,
  EMPTY_NOTICE_MEMORY,
  noticesAllowed,
  planUrgentNotice,
  type NoticeMemory,
  type UrgentNoticePayload,
} from './urgent-notice.ts';

export interface KeptValue<T> extends Live<T> {
  set(next: T): void;
}

export interface LinesDeps {
  readonly mode: () => 'practice' | 'test' | 'watching';
  readonly account: Live<Account>;
  readonly positions: Live<readonly Position[]>;
  readonly orders: Live<readonly Order[]>;
  readonly markets: Live<readonly Market[]>;
  readonly quotes: Live<Readonly<Record<MarketId, Quote>>>;
  readonly dangers: Live<readonly Danger[]>;
  readonly bills?: Live<readonly Bill[]>;
  readonly holds?: Live<readonly Hold[]>;
  readonly trades?: Live<readonly Trade[]>;
  readonly fills?: Live<readonly Fill[]>;
  readonly change1d?: Live<Change>;
  readonly usualStop?: Live<Dec | null>;
  readonly places?: Live<readonly Place[]>;
  readonly gaps?: Live<readonly Gap[]>;
  readonly rules?: Live<Rules>;
  readonly leaving?: Live<Leaving>;
  readonly walk?: Live<Walk>;
  /** Each open market's worst 24-hour adverse move over the past year from daily prices. */
  readonly worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>;
  /** Exact venue risk inputs for BEST CUT (`moment: 'open'`, `urgency: 'forced'`), subscribed only when `one-line` is on. */
  readonly risked?: Store<Answer<HurtAccount>>;
  readonly venueMarkets?: Store<Answer<readonly ImpactVenueMarket[]>>;
  /** True while supporting fee-tier / venue-status / account-mode / summary reads are still in flight (never blocks on permanent unread). */
  readonly cutLoading?: Store<boolean>;
  /** Past-year daily OHLC candles (`market.pastPrices("SYMBOL 1d")`), subscribed only when `one-line` is on. */
  readonly pastDaily?: (market: MarketId) => Store<Answer<PastDailyPrices | readonly VenueDailyCandle[]>>;
  /** Close-only daily history fallback when `pastDaily` is absent. */
  readonly marketDays?: Store<Answer<Readonly<Record<MarketId, MarketDays>>>>;
  readonly depth?: (market: MarketId) => Depth | null;
  readonly platformFeeBps?: () => string | null;
  /** Persistent silence memory per account. */
  readonly silence: KeptValue<Silence>;
  /** Persistent flag recording whether "On a bad day" already offered a daily limit once. */
  readonly dayOffered: KeptValue<boolean>;
  /** Persistent deduplication memory for urgent off-screen notices. */
  readonly noticed?: KeptValue<NoticeMemory>;
  /** Out-of-app notice channels (`alerts.ways`) + browser Notification permission. */
  readonly noticeWays?: Live<readonly Way[]>;
  readonly permission?: () => 'unsupported' | 'default' | 'granted' | 'denied';
  readonly isHidden?: () => boolean;
  readonly deliver?: (notice: UrgentNoticePayload) => boolean;
  readonly speakers?: readonly Speaker[];
  /** Additional live line feeds (such as `safeMoney.line`) arbitrated through the same single `chooseLine` priority order. */
  readonly extraLines?: readonly Live<Line | null>[];
  readonly on?: boolean;
  /** Separate switch for "Which trade to shrink" (BEST CUT); defaults to `bestCutOn()` (OFF everywhere by default). */
  readonly cutOn?: boolean;
  readonly now?: () => Time;
}

const OFF_LIVE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

const readVal = <T>(k: Known<T> | undefined, fallback: T): T => (k && 'value' in k ? k.value : fallback);

/** Structural equality for two winning `Line | null` values so React never re-renders on unchanged picks. */
function sameLine(a: Line | null, b: Line | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.moment === b.moment &&
    a.words === b.words &&
    a.button === b.button &&
    a.stake === b.stake &&
    a.until === b.until &&
    a.urgency === b.urgency &&
    a.unread === b.unread &&
    a.market === b.market &&
    JSON.stringify(a.press) === JSON.stringify(b.press)
  );
}

function sameCutDraft(a: Draft, b: Draft): boolean {
  if (a.do === 'close' && b.do === 'close') {
    return a.market === b.market && a.share === b.share && a.kind === b.kind && a.price === b.price;
  }
  if (a.do === 'close all' && b.do === 'close all') {
    if (a.share !== b.share) return false;
    const onlyA = [...(a.only ?? [])].sort();
    const onlyB = [...(b.only ?? [])].sort();
    return onlyA.length === onlyB.length && onlyA.every((sym, i) => sym === onlyB[i]);
  }
  return false;
}

/**
 * Create the live `Plug['lines']` service and its background urgent-notice watcher (`start`).
 * When `on` is `false` (default for everybody), subscribes to nothing and stays completely silent.
 */
export function createLines(deps: LinesDeps): {
  readonly lines: Lines;
  readonly start: () => () => void;
  /** Plain one-sentence explanation of what a BEST CUT press buys ("Now a 7.6% drop force-sells both trades. After this, a 10% drop does."). */
  readonly reviewNote: (draft: Draft) => string | null;
} {
  const on = deps.on ?? oneLineOn();
  const cutOn = on && (deps.cutOn ?? bestCutOn());
  const now = deps.now ?? Date.now;

  if (!on) {
    return {
      lines: {
        on: false,
        now: OFF_LIVE,
        withDraft: () => null,
        ignore: () => {},
        dismiss: () => {},
      },
      start: () => () => {},
      reviewNote: () => null,
    };
  }

  const parsedBarsCache = new WeakMap<object, readonly DailyPriceBar[]>();
  const parsePastDaily = (raw: PastDailyPrices | readonly VenueDailyCandle[]): readonly DailyPriceBar[] => {
    const hit = parsedBarsCache.get(raw);
    if (hit) return hit;
    const bars = 'from' in raw ? barsFromPastPrices(raw) : barsFromVenueCandles(raw);
    parsedBarsCache.set(raw, bars);
    return bars;
  };

  const recentCutReviews: { readonly draft: Draft; readonly words: string }[] = [];
  const rememberCutReview = (draft: Draft, words: string): void => {
    const existing = recentCutReviews.findIndex((entry) => sameCutDraft(entry.draft, draft));
    if (existing !== -1) recentCutReviews.splice(existing, 1);
    recentCutReviews.unshift({ draft, words });
    if (recentCutReviews.length > 16) recentCutReviews.length = 16;
  };

  const symbolsForCut = (account: HurtAccount): readonly MarketId[] => {
    const set = new Set<MarketId>();
    for (const p of account.positions) set.add(p.symbol);
    for (const o of account.orders ?? []) {
      if (!o.reduceOnly) set.add(o.symbol);
    }
    return [...set];
  };

  /**
   * Read live inputs for BEST CUT.
   * Stays completely silent (`null`) while full past-year OHLC (`pastDaily`), venue market metadata, or
   * supporting fee-tier / venue-status / account-mode / summary reads are still loading — NEVER falls back
   * to shorter close-only `marketDays` when `pastDaily` is wired, so figures never jump mid-load.
   */
  const readCutInputs = (facts?: Pick<Facts, 'now' | 'holds' | 'markets'>): LiveCutInputs | null => {
    if (!cutOn || !deps.risked) return null;
    if (deps.cutLoading?.read()) return null;
    const riskedAns = deps.risked.read();
    if (!has(riskedAns)) return null;

    const venueAns = deps.venueMarkets?.read();
    if (venueAns && 'missing' in venueAns && venueAns.missing === 'loading') return null;
    const venueMarkets = venueAns && has(venueAns) ? venueAns.value : null;

    const booksBySymbol = deps.depth
      ? new Map<MarketId, Depth | null>(riskedAns.value.positions.map((p) => [p.symbol, deps.depth!(p.symbol)]))
      : undefined;

    let dailyBars: Record<MarketId, readonly DailyPriceBar[]> | null = null;
    let marketDays: Readonly<Record<MarketId, MarketDays>> | null = null;
    let stillLoadingHistory = false;

    if (deps.pastDaily) {
      const syms = symbolsForCut(riskedAns.value);
      const map: Record<MarketId, readonly DailyPriceBar[]> = {};
      for (const sym of syms) {
        const ans = deps.pastDaily(sym).read();
        if (has(ans)) {
          map[sym] = parsePastDaily(ans.value);
        } else if ('missing' in ans && ans.missing === 'loading') {
          // Wait until ALL required symbols' 1-year daily OHLC bars have loaded before speaking at all.
          return null;
        }
      }
      if (Object.keys(map).length > 0) dailyBars = map;
    } else if (deps.marketDays) {
      const daysAns = deps.marketDays.read();
      if (has(daysAns)) marketDays = daysAns.value;
      else if ('missing' in daysAns && daysAns.missing === 'loading') stillLoadingHistory = true;
    }

    const blockedSymbols = new Set<MarketId>();
    const holds = facts?.holds ?? deps.holds?.read();
    if (holds) {
      if ('value' in holds) {
        for (const hold of holds.value) blockedSymbols.add(hold.market);
      } else if (holds.is === 'unknown') {
        for (const pos of riskedAns.value.positions) blockedSymbols.add(pos.symbol);
      }
    }
    const markets = facts?.markets ?? deps.markets.read();
    if ('value' in markets) {
      for (const m of markets.value) {
        if (m.closed !== null) blockedSymbols.add(m.id);
      }
    }

    return {
      account: riskedAns.value,
      venueMarkets,
      ...(booksBySymbol ? { booksBySymbol } : {}),
      platformFeeBps: deps.platformFeeBps ? deps.platformFeeBps() : null,
      ...(dailyBars ? { dailyBars } : {}),
      ...(marketDays ? { marketDays } : {}),
      ...(blockedSymbols.size > 0 ? { blockedSymbols } : {}),
      now: facts?.now ?? now(),
      quietOnUnknown: stillLoadingHistory,
    };
  };

  const cutSpeaker: Speaker | null =
    cutOn && deps.risked
      ? makeCutSpeaker(
          (facts) => readCutInputs(facts),
          (assessed) => {
            if (assessed && assessed.cut.status === 'cut' && assessed.reviewWords) {
              rememberCutReview(assessed.cut.best.draft, assessed.reviewWords);
            }
          },
        )
      : null;
  const speakers = deps.speakers ?? (cutSpeaker ? [cutSpeaker, ...SPEAKERS] : SPEAKERS);

  function snapshot(get: Get, extra: Partial<Facts> = {}): Facts {
    const dayOfferedKnown = get(deps.dayOffered);
    // When dayOffered is loading or offline/unread, treat the one-time offer as already offered so it never resurrects across devices.
    const dayLimitOffered = dayOfferedKnown.is === 'known' ? dayOfferedKnown.value : true;
    return {
      now: now(),
      mode: deps.mode(),
      account: get(deps.account),
      positions: get(deps.positions),
      orders: get(deps.orders),
      markets: get(deps.markets),
      // Read quotes without subscribing to every 200-market tick; dangers & positions already update on risk changes.
      quotes: deps.quotes.read(),
      dangers: get(deps.dangers),
      ...(deps.bills ? { bills: get(deps.bills) } : {}),
      ...(deps.holds ? { holds: get(deps.holds) } : {}),
      ...(deps.trades ? { trades: deps.trades.read() } : {}),
      ...(deps.fills ? { fills: deps.fills.read() } : {}),
      ...(deps.change1d ? { change1d: get(deps.change1d) } : {}),
      ...(deps.usualStop ? { usualStop: get(deps.usualStop) } : {}),
      ...(deps.places ? { places: deps.places.read() } : {}),
      ...(deps.gaps ? { gaps: deps.gaps.read() } : {}),
      ...(deps.rules ? { rules: get(deps.rules) } : {}),
      ...(deps.leaving ? { leaving: get(deps.leaving) } : {}),
      ...(deps.walk ? { walk: get(deps.walk) } : {}),
      ...(deps.worstDay ? { worstDay: readVal(get(deps.worstDay), {}) } : {}),
      dayLimitOffered,
      ...extra,
    };
  }

  const allowWhenSilenceUnread = (candidate: Line | null, silenceKnown: Known<Silence>): Line | null => {
    if (!candidate) return null;
    if (silenceKnown.is === 'known') return candidate;
    // When dismissal state is loading or offline/unread, never resurrect non-forced lines the user may have put away on another device.
    // Forced-close warnings (never silenced) and honest unread notices still speak.
    return urgencyOf(candidate) === 'forced' || candidate.unread === true ? candidate : null;
  };

  const pickAllowed = (facts: Facts, extras: readonly (Line | null)[], silenceKnown: Known<Silence>): Line | null => {
    const silence = readVal(silenceKnown, EMPTY_SILENCE);
    const candidates: (Line | null)[] = [];
    for (const speak of speakers) {
      candidates.push(allowWhenSilenceUnread(speak(facts), silenceKnown));
    }
    for (const extra of extras) {
      candidates.push(allowWhenSilenceUnread(extra, silenceKnown));
    }
    return chooseLine(candidates, facts.now, silence);
  };

  let lastKnown: Known<Line | null> = { is: 'known', value: null, at: 0 };
  const liveNow: Live<Line | null> = derive((get) => {
    const silenceKnown = get(deps.silence);
    const riskedAns = cutOn && deps.risked ? get(deps.risked) : null;
    const venueAns = cutOn && deps.venueMarkets ? get(deps.venueMarkets) : null;
    const auxCutLoading = cutOn && deps.cutLoading ? get(deps.cutLoading) : false;
    let historyLoading = false;
    if (cutOn && deps.pastDaily && riskedAns && has(riskedAns)) {
      for (const sym of symbolsForCut(riskedAns.value)) {
        const ans = get(deps.pastDaily(sym));
        if ('missing' in ans && ans.missing === 'loading') historyLoading = true;
      }
    } else if (cutOn && deps.marketDays) {
      const daysAns = get(deps.marketDays);
      if ('missing' in daysAns && daysAns.missing === 'loading') historyLoading = true;
    }
    const facts = snapshot(get);
    const openCount = riskedAns && has(riskedAns) ? symbolsForCut(riskedAns.value).length : 0;
    const cutInputsLoading =
      cutOn &&
      Boolean(deps.risked) &&
      ((riskedAns !== null && 'missing' in riskedAns && riskedAns.missing === 'loading') ||
        (openCount > 0 &&
          (auxCutLoading ||
            historyLoading ||
            (venueAns !== null && 'missing' in venueAns && venueAns.missing === 'loading') ||
            facts.account.is === 'loading')));
    if (cutInputsLoading) {
      // Say nothing while positions' full 1-year OHLC or venue risk figures are still loading,
      // so neither BEST CUT nor lower-priority speakers flash a temporary figure and jump a second later.
      if ('value' in lastKnown && lastKnown.value === null) return lastKnown;
      lastKnown = { is: 'known', value: null, at: facts.now };
      return lastKnown;
    }
    const extras = deps.extraLines && facts.mode !== 'watching' ? deps.extraLines.map((feed) => readVal(get(feed), null)) : [];
    const next = pickAllowed(facts, extras, silenceKnown);
    if ('value' in lastKnown && sameLine(lastKnown.value, next)) return lastKnown;
    lastKnown = { is: 'known', value: next, at: facts.now };
    return lastKnown;
  });

  const peek: Get = (store) => store.read();

  function withDraft(draft: Draft | MoneyMove | null, preview?: Preview | null): Line | null {
    const silenceKnown = deps.silence.read();
    const facts = snapshot(peek, {
      ...(draft && isDraft(draft) ? { draft } : {}),
      ...(draft && isMoneyMove(draft) ? { moneyDraft: draft } : {}),
      ...(preview !== undefined ? { preview } : {}),
    });
    const extras = deps.extraLines && facts.mode !== 'watching' ? deps.extraLines.map((feed) => readVal(peek(feed), null)) : [];
    return pickAllowed(facts, extras, silenceKnown);
  }

  function ignore(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = recordIgnore(currentKnown.value, line);
    if (next !== currentKnown.value) deps.silence.set(next);
  }

  function dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = recordDismiss(currentKnown.value, line, now());
    if (next !== currentKnown.value) deps.silence.set(next);
    if (line.id === 'day:offer') deps.dayOffered.set(true);
  }

  function start(): () => void {
    const checkUrgent = (): void => {
      const silenceKnown = deps.silence.read();
      const current = liveNow.read();
      const line = 'value' in current ? current.value : null;
      // While dismissal state is loading or unread, skip resetting notice memory on a suppressed null so reconnects never re-send pushes.
      if (silenceKnown.is !== 'known' && !(line && urgencyOf(line) === 'forced')) return;
      const ways = deps.noticeWays ? readVal(deps.noticeWays.read(), [] as readonly Way[]) : [];
      const perm = deps.permission
        ? deps.permission()
        : typeof Notification === 'undefined'
          ? 'unsupported'
          : (Notification.permission as 'default' | 'granted' | 'denied');
      const hidden = deps.isHidden ? deps.isHidden() : typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const memory = deps.noticed ? readVal(deps.noticed.read(), EMPTY_NOTICE_MEMORY) : EMPTY_NOTICE_MEMORY;
      const plan = planUrgentNotice(line, memory, {
        now: now(),
        allowed: noticesAllowed(ways, perm),
        hidden,
      });
      if (deps.noticed && plan.memory !== memory) deps.noticed.set(plan.memory);
      if (plan.send) {
        const deliver = deps.deliver ?? deliverBrowserNotice;
        deliver(plan.notice);
      }
    };

    const offLine = liveNow.watch(checkUrgent);
    const offWays = deps.noticeWays?.watch(checkUrgent);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') checkUrgent();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    checkUrgent();

    return () => {
      offLine();
      offWays?.();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    };
  }

  function reviewNote(draft: Draft): string | null {
    if (!cutOn) return null;
    if (draft.do !== 'close' && draft.do !== 'close all') return null;
    // Compute directly for the exact `draft` against live risk + 1-year OHLC so live price ticks during
    // `waiting.review(draft)` or 20s review auto-refreshes NEVER drop the sentence.
    const inputs = readCutInputs();
    if (inputs) {
      const liveSentence = reviewCutForDraft(inputs, draft);
      if (liveSentence) return liveSentence;
    }
    // Fallback to recently emitted BEST CUT drafts if `risked` is momentarily reloading.
    const cached = recentCutReviews.find((entry) => sameCutDraft(draft, entry.draft));
    return cached?.words ?? null;
  }

  return {
    lines: {
      on: true,
      now: liveNow,
      ...(deps.worstDay ? { worstDay: deps.worstDay } : {}),
      withDraft,
      ignore,
      dismiss,
    },
    start,
    reviewNote,
  };
}

/**
 * Live wiring for `plug.lines`: reads the existing live feeds once, runs the registered speakers through `pick`,
 * persists silence & one-time offer state per account, and dispatches background-tab urgent notices when permitted.
 *
 * Behind the off-by-default switch `one-line`: when off, subscribes to nothing and returns `still(null)`.
 */
import { chooseLine, EMPTY_SILENCE, isDraft, isMoneyMove, oneLineOn, recordDismiss, recordIgnore, urgencyOf } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import type {
  Account,
  Bill,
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
import type { Facts, Line, Lines, MoneyMove, Silence, Soon, Speaker, WorstDayMove } from '../../plug/lines.ts';
import type { Way } from '../../plug/markets.ts';
import type { Gap, Place } from '../../plug/money.ts';
import type { Rules } from '../../plug/rest.ts';
import type { Leaving, Walk } from '../../plug/waits.ts';
import { cell } from '../cell.ts';
import { derive, type Get } from '../store.ts';
import { leaveComes } from './leave.ts';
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
  readonly usualStop?: Live<Dec | null>;
  readonly places?: Live<readonly Place[]>;
  readonly gaps?: Live<readonly Gap[]>;
  readonly rules?: Live<Rules>;
  readonly leaving?: Live<Leaving>;
  readonly walk?: Live<Walk>;
  /** Each open market's worst 24-hour adverse move over the past year from daily prices. */
  readonly worstDay?: Live<Readonly<Record<MarketId, WorstDayMove>>>;
  /** Judge-verified wide stop prices for bare markets that hold jointly on their money. */
  readonly stops?: Live<Readonly<Record<MarketId, Dec>>>;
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
  readonly now?: () => Time;
}

const OFF_LIVE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

const SOON = {
  comes: { is: 'known', value: 'comes', at: 0 },
  maybe: { is: 'known', value: 'maybe', at: 0 },
  no: { is: 'known', value: 'no', at: 0 },
} as const satisfies Record<Soon, Known<Soon>>;

const LOADING = { is: 'loading' } as const;

/** What was found once, for everybody who asks about the same answers. A class, so that nobody compares two of them part by part. */
class Found {
  constructor(
    readonly facts: Facts,
    readonly silence: Known<Silence>,
    /** Everything the speakers and the other feeds would say, before anybody's silence counts. */
    readonly said: readonly Line[],
    readonly soon: { readonly comes: boolean; readonly reading: boolean },
  ) {}
}

/** Reads this part of the facts only when a speaker asks for it, and once. */
function onAsking<K extends keyof Facts>(facts: object, key: K, read: () => Facts[K]): void {
  Object.defineProperty(facts, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = read();
      Object.defineProperty(facts, key, { value, enumerable: true });
      return value;
    },
  });
}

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

/**
 * Create the live `Plug['lines']` service and its background urgent-notice watcher (`start`).
 * When `on` is `false` (default outside test-money pages), subscribes to nothing and stays completely silent.
 */
export function createLines(deps: LinesDeps): {
  readonly lines: Lines;
  readonly start: () => () => void;
} {
  const on = deps.on ?? oneLineOn();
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
    };
  }

  const speakers = deps.speakers ?? SPEAKERS;
  /** Non-forced episode keys deferred via "Later" during this session; cleared automatically once the underlying danger ends. */
  const deferredKeys = new Set<string>();
  const currentMarketsById = new Map<string, MarketId>();
  let deferredVersion = 0;
  const deferredTick = cell<number>({ is: 'known', value: 0, at: 0 });
  const episodeKeyOf = (
    line: { readonly id: string; readonly market?: MarketId | null | undefined },
    positions: Known<readonly Position[]>,
  ): string => {
    const market = line.market ?? currentMarketsById.get(line.id) ?? null;
    if (market && 'value' in positions) {
      const pos = positions.value.find((p) => p.market === market);
      if (pos?.openedAt !== undefined && pos.openedAt !== null) return `${line.id}@${pos.openedAt}`;
    }
    return line.id;
  };
  const addDeferred = (
    line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'> & { readonly market?: MarketId | null | undefined },
  ): void => {
    const key = episodeKeyOf(line, deps.positions.read());
    if (deferredKeys.has(key)) return;
    deferredKeys.add(key);
    deferredVersion += 1;
    deferredTick.set({ is: 'known', value: deferredVersion, at: now() });
  };

  function snapshot(get: Get, extra: Partial<Facts> = {}): Facts {
    const dayOfferedKnown = get(deps.dayOffered);
    // When dayOffered is loading or offline/unread, treat the one-time offer as already offered so it never resurrects across devices.
    const dayLimitOffered = dayOfferedKnown.is === 'known' ? dayOfferedKnown.value : true;
    const positions = get(deps.positions);
    // What the trades could lose is worked out from the trades. While nobody knows them it says nothing, so it isn't worked out either.
    const tradesCome = positions.is === 'loading';
    const facts = {
      now: now(),
      mode: deps.mode(),
      account: get(deps.account),
      positions,
      orders: get(deps.orders),
      markets: get(deps.markets),
      dangers: tradesCome ? LOADING : get(deps.dangers),
      ...(deps.bills ? { bills: get(deps.bills) } : {}),
      ...(deps.holds ? { holds: get(deps.holds) } : {}),
      ...(deps.usualStop ? { usualStop: get(deps.usualStop) } : {}),
      ...(deps.rules ? { rules: get(deps.rules) } : {}),
      ...(deps.leaving ? { leaving: tradesCome ? LOADING : get(deps.leaving) } : {}),
      ...(deps.walk ? { walk: tradesCome ? LOADING : get(deps.walk) } : {}),
      ...(deps.worstDay ? { worstDay: tradesCome ? {} : readVal(get(deps.worstDay), {}) } : {}),
      ...(deps.stops ? { stops: tradesCome ? {} : readVal(get(deps.stops), {}) } : {}),
      dayLimitOffered,
      ...extra,
    };
    // Read without subscribing to every 200-market tick; dangers & positions already update on risk changes.
    const { quotes, trades, fills, places, gaps } = deps;
    onAsking(facts, 'quotes', () => quotes.read());
    if (trades) onAsking(facts, 'trades', () => trades.read());
    if (fills) onAsking(facts, 'fills', () => fills.read());
    if (places) onAsking(facts, 'places', () => places.read());
    if (gaps) onAsking(facts, 'gaps', () => gaps.read());
    return facts as typeof facts & Pick<Facts, 'quotes'>;
  }

  const allowWhenSilenceUnread = (candidate: Line | null, silenceKnown: Known<Silence>): Line | null => {
    if (!candidate) return null;
    if (silenceKnown.is === 'known') return candidate;
    // When dismissal state is loading or offline/unread, never resurrect non-forced lines the user may have put away on another device.
    // Forced-close warnings (never silenced) and honest unread notices still speak.
    return urgencyOf(candidate) === 'forced' || candidate.unread === true ? candidate : null;
  };

  /** Goes through every rule once. */
  const collect = (facts: Facts, extras: readonly (Line | null)[]): Line[] =>
    [...speakers.map((speak) => speak(facts)), ...extras].filter((line) => line !== null);

  const pickAllowed = (
    facts: Facts,
    said: readonly Line[],
    silenceKnown: Known<Silence>,
    applyDeferred: boolean,
    pruneDeferred = false,
  ): Line | null => {
    const silence = readVal(silenceKnown, EMPTY_SILENCE);
    const all = said.filter((line) => allowWhenSilenceUnread(line, silenceKnown) !== null);
    if (pruneDeferred) {
      currentMarketsById.clear();
      const activeKeys = new Set<string>();
      for (const candidate of all) {
        if (candidate.market) currentMarketsById.set(candidate.id, candidate.market);
        activeKeys.add(episodeKeyOf(candidate, facts.positions));
      }
      for (const key of deferredKeys) {
        if (!activeKeys.has(key)) deferredKeys.delete(key);
      }
    }
    const candidates = applyDeferred
      ? all.filter((candidate) => urgencyOf(candidate) === 'forced' || !deferredKeys.has(episodeKeyOf(candidate, facts.positions)))
      : all;
    return chooseLine(candidates, now(), silence);
  };

  /** The sentence on the screen, whether one still comes, and the one for a notice all ask this, so each answer that comes is gone through once. */
  const found = derive((get): Found => {
    const silence = get(deps.silence);
    const facts = snapshot(get);
    const feeds = facts.mode === 'watching' ? [] : (deps.extraLines ?? []).map((feed) => get(feed));
    const said = collect(
      facts,
      feeds.map((feed) => readVal(feed, null)),
    );
    const deciding = [silence, facts.positions, facts.orders, facts.account, facts.dangers, ...feeds];
    return new Found(facts, silence, said, { comes: leaveComes(facts), reading: deciding.some((one) => one.is === 'loading') });
  });

  let lastKnown: Known<Line | null> = { is: 'known', value: null, at: 0 };
  const liveNow: Live<Line | null> = derive((get) => {
    const { facts, said, silence } = get(found);
    // "Later" changes only what is on the screen: what the rules said stands
    get(deferredTick);
    const next = pickAllowed(facts, said, silence, true, true);
    if ('value' in lastKnown && sameLine(lastKnown.value, next)) return lastKnown;
    lastKnown = { is: 'known', value: next, at: now() };
    return lastKnown;
  });

  const soon: Live<Soon> = derive((get): Known<Soon> => {
    const { facts, said, silence, soon: is } = get(found);
    get(deferredTick);
    if (facts.mode === 'watching') return SOON.no;
    if (is.comes) return SOON.comes;
    if (silence.is === 'loading' && pickAllowed(facts, said, { is: 'known', value: EMPTY_SILENCE, at: 0 }, true)) return SOON.comes;
    return is.reading ? SOON.maybe : SOON.no;
  });

  /** Unfiltered winner for off-screen urgent notices: pressing "Later" on screen never hides a bare trade from background alerts. */
  let lastUrgent: Known<Line | null> = { is: 'known', value: null, at: 0 };
  const liveUrgent: Live<Line | null> = derive((get) => {
    const { facts, said, silence } = get(found);
    const next = pickAllowed(facts, said, silence, false, false);
    if ('value' in lastUrgent && sameLine(lastUrgent.value, next)) return lastUrgent;
    lastUrgent = { is: 'known', value: next, at: now() };
    return lastUrgent;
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
    return pickAllowed(facts, collect(facts, extras), silenceKnown, true, false);
  }

  function ignore(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    if (urgencyOf(line) === 'forced') return;
    addDeferred(line);
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = recordIgnore(currentKnown.value, line);
    if (next !== currentKnown.value) deps.silence.set(next);
  }

  function dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    if (urgencyOf(line) === 'forced') return;
    addDeferred(line);
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = recordDismiss(currentKnown.value, line, now());
    if (next !== currentKnown.value) deps.silence.set(next);
    if (line.id === 'day:offer') deps.dayOffered.set(true);
  }

  function start(): () => void {
    const checkUrgent = (): void => {
      const silenceKnown = deps.silence.read();
      const current = liveUrgent.read();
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

    const offLine = liveUrgent.watch(checkUrgent);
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

  return {
    lines: {
      on: true,
      now: liveNow,
      soon,
      ...(deps.worstDay ? { worstDay: deps.worstDay } : {}),
      ...(deps.stops ? { stops: deps.stops } : {}),
      withDraft,
      ignore,
      dismiss,
    },
    start,
  };
}

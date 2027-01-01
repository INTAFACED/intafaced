/**
 * Live wiring for `plug.lines`: reads the existing live feeds once, runs the registered speakers through `pick`,
 * persists silence & one-time offer state per account, and dispatches background-tab urgent notices when permitted.
 *
 * Behind the off-by-default switch `one-line`: when off, subscribes to nothing and returns `still(null)`.
 */
import { SAFE_MONEY_SILENCE_KEY_MAX } from '@intafaced/contracts/safe-money-preferences';
import {
  chooseLine,
  EMPTY_SILENCE,
  isDraft,
  isMoneyMove,
  isSilenced,
  oneLineOn,
  recordDismiss,
  recordIgnore,
  tradeKey,
  urgencyOf,
} from '../../base/one-line.ts';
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
import { leave, leaveComes, leaveEach, nearKept, nearPast } from './leave.ts';
import { ofNow } from './of-now.ts';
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
  /** Whose trades these are. Once it is another person or account, nothing put off before counts. */
  readonly whose?: (get: Get) => string;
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
  /**
   * Non-forced episode keys deferred via "Later" during this session, with the line and, for a line about one trade, its market. Cleared once the
   * underlying danger ends, and not because it is being read again.
   */
  const deferredKeys = new Map<string, { readonly id: string; readonly market: MarketId | null }>();
  /** Every open trade as it was read last. After an order nobody knows for a moment when it was opened, and it is still the same trade. */
  const openTrades = new Map<MarketId, { readonly side: Position['side']; readonly openedAt: Time | null }>();
  let heldBy: string | undefined;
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
      if (pos?.openedAt !== undefined && pos.openedAt !== null) return tradeKey(line.id, pos.openedAt);
    }
    return line.id;
  };
  /**
   * What a line is remembered under once it was put away. A line about one trade (`leave`) belongs to that trade, so the next one in the
   * same market is told again. Every other line keeps its `id`, and so does a trade of which nobody knows when it was opened.
   */
  const silenceKeyOf = (
    line: Pick<Line, 'id' | 'moment'> & { readonly market?: MarketId | null | undefined },
    positions: Known<readonly Position[]>,
  ): string => {
    if (line.moment !== 'leave') return line.id;
    const key = episodeKeyOf(line, positions);
    return key.length <= SAFE_MONEY_SILENCE_KEY_MAX ? key : line.id;
  };
  /** What a line is put off under until the danger ends: as above, and while nobody knows when the trade was opened, as it was known last. */
  const deferKeyOf = (
    line: { readonly id: string; readonly market?: MarketId | null | undefined },
    positions: Known<readonly Position[]>,
  ): string => {
    const key = episodeKeyOf(line, positions);
    const market = line.market ?? currentMarketsById.get(line.id) ?? null;
    if (key !== line.id || !market || !('value' in positions)) return key;
    const [pos, last] = [positions.value.find((one) => one.market === market), openTrades.get(market)];
    return pos && last && last.side === pos.side && last.openedAt !== null ? tradeKey(line.id, last.openedAt) : key;
  };
  /** Reads the open trades into `openTrades`. What was put off before anybody knew when its trade was opened goes on under that time. */
  const followTrades = (positions: Known<readonly Position[]>): void => {
    // Nothing is read only before the first reading of an account, so what stands here was another one's.
    if (!('value' in positions)) return openTrades.clear();
    const open = new Map(positions.value.map((one) => [one.market, one] as const));
    for (const market of openTrades.keys()) if (!open.has(market)) openTrades.delete(market);
    for (const [market, { side, openedAt = null }] of open) {
      const last = openTrades.get(market);
      const same = last?.side === side;
      if (same && last.openedAt === null && openedAt !== null) {
        for (const [key, of] of [...deferredKeys]) {
          if (of.market !== market || key !== of.id) continue;
          deferredKeys.delete(key);
          deferredKeys.set(tradeKey(of.id, openedAt), of);
        }
      }
      openTrades.set(market, { side, openedAt: openedAt ?? (same ? last.openedAt : null) });
    }
  };
  const roomOf = (market: MarketId | null | undefined, positions: Known<readonly Position[]>): Dec | null =>
    ('value' in positions ? positions.value.find((one) => one.market === market)?.room : null) ?? null;
  const addDeferred = (
    line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'> & { readonly market?: MarketId | null | undefined },
  ): void => {
    const positions = deps.positions.read();
    const market = line.market ?? currentMarketsById.get(line.id) ?? null;
    const ofTrade = line.moment === 'leave';
    const fresh = [line.id, ...(ofTrade ? nearPast(line.id, roomOf(market, positions)) : [])]
      .map((id) => [deferKeyOf({ id, market }, positions), { id, market: ofTrade ? market : null }] as const)
      .filter(([key]) => !deferredKeys.has(key));
    if (!fresh.length) return;
    for (const [key, of] of fresh) deferredKeys.set(key, of);
    deferredVersion += 1;
    deferredTick.set({ is: 'known', value: deferredVersion, at: now() });
  };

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
      ...(deps.usualStop ? { usualStop: get(deps.usualStop) } : {}),
      ...(deps.places ? { places: deps.places.read() } : {}),
      ...(deps.gaps ? { gaps: deps.gaps.read() } : {}),
      ...(deps.rules ? { rules: get(deps.rules) } : {}),
      ...(deps.leaving ? { leaving: get(deps.leaving) } : {}),
      ...(deps.walk ? { walk: get(deps.walk) } : {}),
      ...(deps.worstDay ? { worstDay: readVal(get(deps.worstDay), {}) } : {}),
      ...(deps.stops ? { stops: readVal(get(deps.stops), {}) } : {}),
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

  const collectAllowed = (facts: Facts, extras: readonly (Line | null)[], silenceKnown: Known<Silence>): Line[] => {
    const out: Line[] = [];
    for (const speak of speakers) {
      const allowed = allowWhenSilenceUnread(speak(facts), silenceKnown);
      if (allowed) out.push(allowed);
    }
    for (const extra of extras) {
      const allowed = allowWhenSilenceUnread(extra, silenceKnown);
      if (allowed) out.push(allowed);
    }
    return out;
  };

  const pickAllowed = (
    facts: Facts,
    extras: readonly (Line | null)[],
    silenceKnown: Known<Silence>,
    applyDeferred: boolean,
    pruneDeferred = false,
  ): Line | null => {
    const silence = readVal(silenceKnown, EMPTY_SILENCE);
    const all = collectAllowed(facts, extras, silenceKnown);
    // `leave` names one trade at a time. What was put off about that one must not hide the others.
    const each = applyDeferred && speakers.includes(leave) ? leaveEach(facts) : null;
    const trades = each?.trades.filter(({ line }) => allowWhenSilenceUnread(line, silenceKnown)) ?? [];
    if (pruneDeferred) {
      followTrades(facts.positions);
      currentMarketsById.clear();
      const activeKeys = new Set<string>();
      for (const candidate of [...all, ...trades.flatMap(({ line, near }) => (near ? [line, near] : [line]))]) {
        if (candidate.market) currentMarketsById.set(candidate.id, candidate.market);
        activeKeys.add(deferKeyOf(candidate, facts.positions));
      }
      for (const { line } of trades) {
        for (const id of nearKept(line, roomOf(line.market, facts.positions))) activeKeys.add(deferKeyOf({ ...line, id }, facts.positions));
      }
      for (const [key, of] of deferredKeys) {
        // After an order the figures of every trade are read again. Until they are there, nobody can say that the danger has ended.
        const isOpen = of.market !== null && !!each?.unjudged.has(of.market) && deferKeyOf(of, facts.positions) === key;
        if (!activeKeys.has(key) && !isOpen) deferredKeys.delete(key);
      }
    }
    const isQuiet = (candidate: Line): boolean =>
      isSilenced({ ...candidate, id: silenceKeyOf(candidate, facts.positions) }, silence, facts.now);
    const isTold = (candidate: Line): boolean =>
      !(applyDeferred && urgencyOf(candidate) !== 'forced' && deferredKeys.has(deferKeyOf(candidate, facts.positions))) &&
      !isQuiet(candidate);
    const told = all.filter(isTold);
    // A trade whose sentence was put off is named again when its liquidation comes near. That one goes first, then the trades nobody put off.
    // While nobody knows when it was opened, nobody knows either which step was put away for good with it.
    const comesNear = ({ line, near }: (typeof trades)[number]): boolean =>
      !!near && !isTold(line) && isTold(near) && !(silenceKeyOf(line, facts.positions) === line.id && isQuiet(line));
    const next = trades.find(comesNear)?.near ?? trades.find(({ line }) => isTold(line))?.line;
    if (next) told.splice(0, told.length, next, ...told.filter(({ moment }) => moment !== 'leave'));
    // What goes to a closed app stays the warning it was: a page that can't read is no reason to take it back, or to send it a second time.
    return chooseLine(applyDeferred ? told.map((candidate) => ofNow(candidate, facts)) : told, facts.now);
  };

  let lastKnown: Known<Line | null> = { is: 'known', value: null, at: 0 };
  const liveNow: Live<Line | null> = derive((get) => {
    const silenceKnown = get(deps.silence);
    get(deferredTick);
    const holder = deps.whose?.(get);
    if (holder !== heldBy) {
      heldBy = holder;
      deferredKeys.clear();
      openTrades.clear();
    }
    const facts = snapshot(get);
    const extras = deps.extraLines && facts.mode !== 'watching' ? deps.extraLines.map((feed) => readVal(get(feed), null)) : [];
    const next = pickAllowed(facts, extras, silenceKnown, true, true);
    if ('value' in lastKnown && sameLine(lastKnown.value, next)) return lastKnown;
    lastKnown = { is: 'known', value: next, at: facts.now };
    return lastKnown;
  });

  const soon: Live<Soon> = derive((get): Known<Soon> => {
    const silenceKnown = get(deps.silence);
    const facts = snapshot(get);
    if (facts.mode === 'watching') return SOON.no;
    if (leaveComes(facts)) return SOON.comes;
    const extras = deps.extraLines?.map((feed) => get(feed)) ?? [];
    if (silenceKnown.is === 'loading') {
      const told = extras.map((one) => readVal(one, null));
      if (pickAllowed(facts, told, { is: 'known', value: EMPTY_SILENCE, at: 0 }, true)) return SOON.comes;
    }
    const deciding = [silenceKnown, facts.positions, facts.orders, facts.account, facts.dangers, ...extras];
    return deciding.some((one) => one.is === 'loading') ? SOON.maybe : SOON.no;
  });

  /** Unfiltered winner for off-screen urgent notices: pressing "Later" on screen never hides a bare trade from background alerts. */
  type Urgent = { readonly line: Line; readonly key: string };
  let lastUrgent: Known<Urgent | null> = { is: 'known', value: null, at: 0 };
  const liveUrgent: Live<Urgent | null> = derive((get) => {
    const silenceKnown = get(deps.silence);
    const facts = snapshot(get);
    const extras = deps.extraLines && facts.mode !== 'watching' ? deps.extraLines.map((feed) => readVal(get(feed), null)) : [];
    const line = pickAllowed(facts, extras, silenceKnown, false, false);
    const next = line && { line, key: silenceKeyOf(line, facts.positions) };
    if ('value' in lastUrgent && lastUrgent.value?.key === next?.key && sameLine(lastUrgent.value?.line ?? null, line)) return lastUrgent;
    lastUrgent = { is: 'known', value: next, at: facts.now };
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
    return pickAllowed(facts, extras, silenceKnown, true, false);
  }

  /**
   * Remember a line as put away. One about a trade counts for that trade and, as before, for its bare `id` too: only that one is
   * asked while nobody knows yet when the trade was opened, so a trade that was put away stays quiet while the page still reads.
   */
  const putAway = (silence: Silence, line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>, record: typeof recordIgnore): Silence => {
    const next = record(silence, line);
    const positions = deps.positions.read();
    const key = silenceKeyOf(line, positions);
    if (key === line.id) return next;
    const market = currentMarketsById.get(line.id) ?? null;
    const past = nearPast(line.id, roomOf(market, positions)).map((id) => silenceKeyOf({ id, moment: line.moment, market }, positions));
    return [...new Set([key, ...past])].reduce((kept, id) => record(kept, { ...line, id }), next);
  };

  function ignore(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    if (urgencyOf(line) === 'forced') return;
    // Today's offer belongs to this account. A tab-wide deferral would hide it for another person on the same day.
    const forToday = line.moment === 'day' && line.id.startsWith('day:lost:');
    if (!forToday) addDeferred(line);
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = forToday ? recordDismiss(currentKnown.value, line, now()) : putAway(currentKnown.value, line, recordIgnore);
    if (next !== currentKnown.value) deps.silence.set(next);
  }

  function dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): void {
    if (urgencyOf(line) === 'forced') return;
    addDeferred(line);
    const currentKnown = deps.silence.read();
    if (currentKnown.is !== 'known') return;
    const next = putAway(currentKnown.value, line, (silence, one) => recordDismiss(silence, one, now()));
    if (next !== currentKnown.value) deps.silence.set(next);
    if (line.id === 'day:offer') deps.dayOffered.set(true);
  }

  function start(): () => void {
    const checkUrgent = (): void => {
      const silenceKnown = deps.silence.read();
      const current = liveUrgent.read();
      const urgent = 'value' in current ? current.value : null;
      const line = urgent?.line ?? null;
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
        ...(urgent ? { key: urgent.key } : {}),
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
